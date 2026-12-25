/**
 * Host half of dsh-serial.
 *
 * Owns serial ports inside the DSH host process and exposes them in two ways:
 *   - Agent tools: serial_list / serial_open / serial_close / serial_write /
 *     serial_read / serial_status.
 *   - Same-origin HTTP routes under /dsh-serial for the Client panel
 *     (ports, state, open, close, write, read with long-polling, clear).
 *
 * One SerialPort instance per path, shared by both faces, so the Agent and the
 * panel talk to the same connection. Opening defaults to DTR and RTS low
 * (hupcl:false, rtscts:false, then an explicit set) to avoid resetting boards.
 * Nothing here writes to a port until a user or Agent explicitly asks.
 */
import { createRequire } from 'node:module'
import { createWriteStream } from 'node:fs'
import { isAbsolute, resolve as resolvePath } from 'node:path'

export const name = 'dsh-serial'
export const inject = ['tools']

const require = createRequire(import.meta.url)

const BASE_PATH = '/dsh-serial'
const TEXT_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['text'],
    properties: {
      text: { type: 'string', description: 'Human-readable result of the serial operation.' },
    },
  },
  render(_args, value) {
    const text = value && typeof value.text === 'string' ? value.text : ''
    return [{ type: 'text', text }]
  },
}

const DEFAULT_BAUD = 115200
const MAX_BAUD = 4_000_000
const MIN_BAUD = 50
const MAX_BUFFER = 512 * 1024
const MAX_READ_BYTES = 256 * 1024
const DEFAULT_READ_BYTES = 64 * 1024
const MAX_WAIT_MS = 5000
const MAX_BODY = 64 * 1024
const SSH_DEFAULT_PORT = 22
const SSH_CONNECT_TIMEOUT_MS = 20000

class SerialFailure extends Error {
  constructor(message, code = 'SERIAL_ERROR', status = 500) {
    super(message)
    this.name = 'SerialFailure'
    this.code = code
    this.status = status
  }
}

function describeError(error) {
  if (error === null || error === undefined) return 'unknown error'
  if (typeof error === 'string') return error
  return typeof error.message === 'string' && error.message !== '' ? error.message : String(error)
}

function validatePort(raw) {
  if (typeof raw !== 'string') {
    throw new SerialFailure('`port` is required and must be a string such as "COM57".', 'INVALID_PORT', 400)
  }
  const port = raw.trim()
  if (port === '' || port.length > 260 || /[\u0000\r\n]/.test(port)) {
    throw new SerialFailure('`port` must be a non-empty port name such as "COM57".', 'INVALID_PORT', 400)
  }
  return port
}

function validateBaud(raw) {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_BAUD
  const baud = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(baud) || baud < MIN_BAUD || baud > MAX_BAUD) {
    throw new SerialFailure(
      `\`baudRate\` must be an integer between ${MIN_BAUD} and ${MAX_BAUD} (usually 115200).`,
      'INVALID_BAUD',
      400,
    )
  }
  return baud
}

function lineEndingSuffix(ending) {
  switch (ending === undefined || ending === null ? 'none' : ending) {
    case 'none': return ''
    case 'lf': return '\n'
    case 'cr': return '\r'
    case 'crlf': return '\r\n'
    default:
      throw new SerialFailure('`lineEnding` must be one of: none, lf, cr, crlf.', 'INVALID_LINE_ENDING', 400)
  }
}

function parseHex(text) {
  if (typeof text !== 'string') {
    throw new SerialFailure('`data` must be a string of hexadecimal bytes when `hex` is true.', 'INVALID_DATA', 400)
  }
  const cleaned = text.replace(/0x/gi, '').replace(/[\s,;:_-]+/g, '')
  if (cleaned === '' || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    throw new SerialFailure('`data` is not valid hexadecimal: use pairs such as "01 03 00 00 00 0A C5 CD".', 'INVALID_DATA', 400)
  }
  return Buffer.from(cleaned, 'hex')
}

function sameOrigin(request) {
  const headers = request.headers ?? {}
  if (headers['sec-fetch-site'] === 'cross-site') return false
  const host = headers.host
  const origin = headers.origin
  if (origin === undefined) return true
  try {
    const url = new URL(origin)
    return host === undefined || url.host === host
  } catch {
    return false
  }
}

function sendJson(res, status, body, extraHeaders = {}) {
  if (!res || res.writableEnded || res.destroyed) return
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...extraHeaders,
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new SerialFailure('Request body is too large.', 'BODY_TOO_LARGE', 413)
    chunks.push(chunk)
  }
  if (size === 0) return {}
  let parsed
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new SerialFailure('Request body is not valid JSON.', 'BAD_JSON', 400)
  }
  return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
}

function formatBytes(bytes) {
  return `${Number.isFinite(bytes) ? bytes : 0} B`
}

export function apply(ctx) {
  /** Open (and recently closed) ports owned by this plugin instance. */
  const states = new Map()
  /** Paths whose openSerial() is in flight. */
  const opening = new Set()
  /** Read cursors keyed by `${agentId}\u0000${path}`. */
  const agentCursors = new Map()
  /** Live SSH terminal sessions keyed by session id. */
  const sshSessions = new Map()
  let sshCounter = 0
  /** Real-time log files keyed by `serial:<port>` or `ssh:<session id>`. */
  const logSinks = new Map()
  let serial = null
  let ssh2 = null
  let disposed = false

  // ------------------------------------------------------------------- logs

  function logKeyOf(kind, id) {
    return `${kind}:${id}`
  }

  function validateLogRequest(body) {
    const kind = body.kind === 'ssh' ? 'ssh' : (body.kind === 'serial' ? 'serial' : '')
    if (kind === '') {
      throw new SerialFailure('`kind` must be "serial" or "ssh".', 'INVALID_ARGUMENT', 400)
    }
    const id = kind === 'serial' ? validatePort(body.id) : (typeof body.id === 'string' ? body.id.trim() : '')
    if (id === '') {
      throw new SerialFailure('`id` is required (the port name or SSH session id).', 'INVALID_ARGUMENT', 400)
    }
    if (kind === 'serial') {
      const state = states.get(id)
      if (state === undefined || !state.open) {
        throw new SerialFailure(`${id} is not open in DSH Serial. Connect first, then start logging.`, 'NOT_OPEN', 409)
      }
    } else if (!sshSessions.has(id) || !sshSessions.get(id).open) {
      throw new SerialFailure(`SSH session ${id} is not open. Connect first, then start logging.`, 'NOT_OPEN', 409)
    }
    const folder = typeof body.folder === 'string' ? body.folder.trim() : ''
    if (folder === '') {
      throw new SerialFailure('请选择保存日志的文件夹。', 'INVALID_FOLDER', 400)
    }
    if (!isAbsolute(folder)) {
      throw new SerialFailure(`文件夹必须是绝对路径，例如 C:\\Users\\Acer\\logs：${folder}`, 'INVALID_FOLDER', 400)
    }
    const filename = typeof body.filename === 'string' ? body.filename.trim() : ''
    if (filename === '' || filename.length > 200 || /[\\/:*?"<>|]/.test(filename) || /[\u0000-\u001f]/.test(filename)
      || filename === '.' || filename === '..') {
      throw new SerialFailure('文件名无效：不能为空，也不能包含 \\ / : * ? " < > | 等字符。', 'INVALID_FILENAME', 400)
    }
    return { kind, id, key: logKeyOf(kind, id), folder, filename }
  }

  function logStateOf(key) {
    const sink = logSinks.get(key)
    if (sink === undefined) return null
    return { path: sink.path, bytes: sink.bytes, startedAt: sink.startedAt, error: sink.error || '' }
  }

  function writeLogChunk(key, chunk) {
    const sink = logSinks.get(key)
    if (sink === undefined || sink.ended || chunk === undefined || chunk === null) return
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    if (buffer.length === 0) return
    try {
      sink.bytes += buffer.length
      if (!sink.stream.write(buffer)) { /* backpressure: the OS buffers; keep recording */ }
    } catch (error) {
      sink.error = describeError(error)
    }
  }

  function endLogSink(key, reason = '') {
    const sink = logSinks.get(key)
    if (sink === undefined) return null
    logSinks.delete(key)
    sink.ended = true
    try { sink.stream.end() } catch { /* ignore */ }
    if (reason && !sink.error) sink.error = reason
    return { path: sink.path, bytes: sink.bytes, startedAt: sink.startedAt, error: sink.error || '' }
  }

  function startLogSink(body) {
    const request = validateLogRequest(body)
    const fullPath = resolvePath(request.folder, request.filename)
    if (logSinks.has(request.key)) endLogSink(request.key)
    const stream = createWriteStream(fullPath, { flags: 'a' })
    const sink = { path: fullPath, bytes: 0, startedAt: Date.now(), error: '', ended: false, stream }
    stream.on('error', (error) => {
      sink.error = describeError(error)
      if (logSinks.get(request.key) === sink) endLogSink(request.key)
    })
    logSinks.set(request.key, sink)
    return { key: request.key, path: fullPath, bytes: 0, startedAt: sink.startedAt }
  }

  function loadSerial() {
    if (serial !== null) return serial
    try {
      serial = require('./vendor/node_modules/serialport')
    } catch (error) {
      throw new SerialFailure(
        `The bundled serialport native module could not be loaded: ${describeError(error)}. `
        + 'Reinstall the dsh-serial bundle so its vendor directory is present.',
        'SERIAL_MODULE_UNAVAILABLE',
        500,
      )
    }
    if (!serial || typeof serial.SerialPort !== 'function') {
      throw new SerialFailure('The bundled serialport module has no SerialPort export.', 'SERIAL_MODULE_UNAVAILABLE', 500)
    }
    return serial
  }

  function loadSsh() {
    if (ssh2 !== null) return ssh2
    try {
      ssh2 = require('./vendor/node_modules/ssh2')
    } catch (error) {
      throw new SerialFailure(
        `The bundled ssh2 module could not be loaded: ${describeError(error)}. `
        + 'Reinstall the dsh-serial bundle so its vendor directory is present.',
        'SSH_MODULE_UNAVAILABLE',
        500,
      )
    }
    if (!ssh2 || typeof ssh2.Client !== 'function') {
      throw new SerialFailure('The bundled ssh2 module has no Client export.', 'SSH_MODULE_UNAVAILABLE', 500)
    }
    return ssh2
  }

  // ---------------------------------------------------------------- buffers

  function clearAgentCursors(path) {
    const suffix = `\u0000${path}`
    for (const key of [...agentCursors.keys()]) {
      if (key.endsWith(suffix)) agentCursors.delete(key)
    }
  }

  function scheduleNotify(state) {
    // Wake a waiting long-poll the moment a chunk arrives (the debounce timer
    // only ever delayed keystroke echo by up to 8 ms). With no waiter, the
    // bytes stay buffered and the next read returns immediately.
    if (state.waiters.length === 0) return
    flushWaiters(state)
  }

  function flushWaiters(state) {
    if (state.notifyTimer !== null) {
      clearTimeout(state.notifyTimer)
      state.notifyTimer = null
    }
    const waiters = state.waiters
    state.waiters = []
    for (const waiter of waiters) waiter.resolve()
  }

  function waitForNotification(state, ms) {
    let done = false
    let timer = null
    let settle
    const promise = new Promise((resolve) => { settle = resolve })
    const finish = () => {
      if (done) return
      done = true
      if (timer !== null) clearTimeout(timer)
      const index = state.waiters.indexOf(waiter)
      if (index >= 0) state.waiters.splice(index, 1)
      settle()
    }
    const waiter = { resolve: finish }
    state.waiters.push(waiter)
    timer = setTimeout(finish, Math.max(0, ms))
    return { promise, cancel: finish }
  }

  function appendRx(state, chunk) {
    if (!chunk || chunk.length === 0) return
    const copy = Buffer.from(chunk)
    state.chunks.push({ seq: state.nextSeq, buf: copy })
    state.nextSeq += copy.length
    state.rxBytes += copy.length

    let retained = state.nextSeq - state.firstSeq
    while (retained > MAX_BUFFER && state.chunks.length > 0) {
      const first = state.chunks[0]
      const excess = retained - MAX_BUFFER
      const take = Math.min(excess, first.buf.length)
      if (take === first.buf.length) {
        state.chunks.shift()
      } else {
        first.buf = first.buf.subarray(take)
        first.seq += take
      }
      state.firstSeq += take
      retained -= take
    }
  }

  function readSlice(state, start, maxBytes) {
    const parts = []
    let remaining = Math.max(4, maxBytes)
    for (const chunk of state.chunks) {
      const end = chunk.seq + chunk.buf.length
      if (end <= start) continue
      if (remaining <= 0) break
      const from = Math.max(0, start - chunk.seq)
      const take = Math.min(chunk.buf.length - from, remaining)
      if (take <= 0) continue
      parts.push(chunk.buf.subarray(from, from + take))
      remaining -= take
    }
    if (parts.length === 0) return { data: '', cursor: start }
    const buffer = Buffer.concat(parts)
    // Do not split a multi-byte UTF-8 character across two reads: the tail
    // bytes wait for their leading bytes on the next read. Without this, a
    // Chinese character cut at a chunk/limit boundary becomes two U+FFFD.
    let i = buffer.length - 1
    let continuation = 0
    while (i >= 0 && continuation < 3 && (buffer[i] & 0xc0) === 0x80) {
      i--
      continuation++
    }
    let complete = buffer.length
    if (i >= 0) {
      const lead = buffer[i]
      let need = 1
      if ((lead & 0x80) === 0) need = 1
      else if ((lead & 0xe0) === 0xc0) need = 2
      else if ((lead & 0xf0) === 0xe0) need = 3
      else if ((lead & 0xf8) === 0xf0) need = 4
      if (buffer.length - i < need) complete = i
    }
    return { data: buffer.subarray(0, complete).toString('utf8'), cursor: start + complete }
  }

  /**
   * Read bytes from `start`, optionally waiting up to `waitMs` for any to arrive.
   * Returns `{ data, cursor, dropped, pending, closed, aborted }`.
   */
  async function collect(state, { start, maxBytes, waitMs, signal }) {
    let from = Number.isFinite(start) ? Math.floor(start) : state.firstSeq
    let dropped = false
    if (from < state.firstSeq) {
      from = state.firstSeq
      dropped = true
    }
    if (from > state.nextSeq) from = state.nextSeq
    const deadline = Date.now() + Math.max(0, waitMs)

    for (;;) {
      if (state.nextSeq > from) {
        const { data, cursor } = readSlice(state, from, maxBytes)
        // cursor === from means the only pending bytes are an incomplete
        // UTF-8 character: wait for the rest instead of returning a broken one.
        if (cursor > from) {
          return { data, cursor, dropped, pending: state.nextSeq - cursor, closed: false, aborted: false }
        }
      }
      if (!state.open) {
        return { data: '', cursor: from, dropped, pending: 0, closed: true, aborted: false }
      }
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        return { data: '', cursor: from, dropped, pending: 0, closed: false, aborted: false }
      }
      const waiter = waitForNotification(state, remaining)
      if (signal !== undefined && signal !== null) {
        if (signal.aborted) {
          waiter.cancel()
          return { data: '', cursor: from, dropped, pending: 0, closed: false, aborted: true }
        }
        const onAbort = () => waiter.cancel()
        signal.addEventListener('abort', onAbort, { once: true })
        await waiter.promise
        signal.removeEventListener('abort', onAbort)
        if (signal.aborted) {
          return { data: '', cursor: from, dropped, pending: 0, closed: false, aborted: true }
        }
      } else {
        await waiter.promise
      }
    }
  }

  // ------------------------------------------------------------ port state

  function summary(state) {
    return {
      port: state.path,
      connected: state.open,
      baudRate: state.baudRate,
      dtr: state.dtr,
      rts: state.rts,
      rxBytes: state.rxBytes,
      txBytes: state.txBytes,
      firstSeq: state.firstSeq,
      nextSeq: state.nextSeq,
      error: state.error || '',
      warning: state.warning || '',
      openedAt: state.openedAt,
    }
  }

  function summaries() {
    return [...states.values()].map(summary)
  }

  function getState(rawPort) {
    const path = validatePort(rawPort)
    const state = states.get(path)
    if (state === undefined) {
      throw new SerialFailure(
        `${path} is not open in DSH Serial. Use serial_open (or the Serial port panel) first.`,
        'NOT_OPEN',
        409,
      )
    }
    return state
  }

  function attachListeners(state) {
    const port = state.port
    port.on('data', (chunk) => {
      if (state.disposed) return
      appendRx(state, chunk)
      writeLogChunk(logKeyOf('serial', state.path), chunk)
      scheduleNotify(state)
    })
    port.on('error', (error) => {
      if (state.disposed) return
      state.error = describeError(error)
      flushWaiters(state)
    })
    port.on('close', (error) => {
      if (state.disposed) return
      state.open = false
      if (error && !state.error) state.error = describeError(error)
      flushWaiters(state)
    })
  }

  /**
   * Stop taking callbacks from this port state: mark it disposed, cancel the
   * batched wake-up, and wake every pending read. The stream still keeps its
   * 'error' listener so an error after this point cannot become an unhandled
   * 'error' event that would take down the Host process.
   */
  function detachListeners(state) {
    state.disposed = true
    if (state.notifyTimer !== null) {
      clearTimeout(state.notifyTimer)
      state.notifyTimer = null
    }
    flushWaiters(state)
  }

  /** Drop a state without reporting errors (used for stale/closed states). */
  function discardState(state) {
    state.open = false
    detachListeners(state)
    endLogSink(logKeyOf('serial', state.path))
    try {
      if (state.port && state.port.isOpen) state.port.close(() => {})
    } catch { /* best effort */ }
    if (states.get(state.path) === state) states.delete(state.path)
    clearAgentCursors(state.path)
  }

  function openFailure(port, error) {
    const detail = describeError(error)
    if (/access is denied|access denied|permission denied|拒绝访问|EACCES|EBUSY|resource busy|busy/i.test(detail)) {
      return new SerialFailure(
        `Cannot open ${port}: ${detail}. The port is most likely held by another program — for example the old serial MCP server. Close it there first, then retry. `
        + `无法打开 ${port}：${detail}。该端口很可能被其它程序占用（例如仍打开它的串口 MCP），请先在那边关闭后重试。`,
        'PORT_BUSY',
        409,
      )
    }
    if (/not exist|no such file|file not found|ENOENT|找不到|does not exist/i.test(detail)) {
      return new SerialFailure(
        `Cannot open ${port}: ${detail}. The port does not exist right now; check serial_list or refresh the port list.`,
        'PORT_NOT_FOUND',
        404,
      )
    }
    return new SerialFailure(`Cannot open ${port}: ${detail}.`, 'OPEN_FAILED', 500)
  }

  async function openSerial(rawPort, options) {
    if (disposed) throw new SerialFailure('The dsh-serial plugin is shutting down.', 'DISPOSED', 503)
    const path = validatePort(rawPort)
    const baudRate = validateBaud(options?.baudRate)
    const dtr = options?.dtr === true
    const rts = options?.rts === true

    const existing = states.get(path)
    if (existing !== undefined) {
      if (existing.open) {
        throw new SerialFailure(
          `${path} is already open in DSH Serial at ${existing.baudRate} baud. Close it first (serial_close) to reopen with different settings.`,
          'ALREADY_OPEN',
          409,
        )
      }
      discardState(existing)
    }
    const { SerialPort } = loadSerial()
    if (opening.has(path)) {
      throw new SerialFailure(`${path} is already being opened; wait for that attempt to settle.`, 'OPENING', 409)
    }
    opening.add(path)

    let port
    try {
      port = new SerialPort({
        path,
        baudRate,
        dataBits: 8,
        stopBits: 1,
        parity: 'none',
        rtscts: false,
        xon: false,
        xoff: false,
        xany: false,
        hupcl: false,
        dtr: false,
        rts: false,
        lock: true,
        autoOpen: false,
        highWaterMark: 64 * 1024,
      })
    } catch (error) {
      opening.delete(path)
      throw openFailure(path, error)
    }

    const state = {
      path,
      port,
      baudRate,
      dtr,
      rts,
      open: false,
      disposed: false,
      chunks: [],
      firstSeq: 0,
      nextSeq: 0,
      rxBytes: 0,
      txBytes: 0,
      error: '',
      warning: '',
      waiters: [],
      notifyTimer: null,
      openedAt: null,
    }
    attachListeners(state)

    const cleanupFailedOpen = () => {
      detachListeners(state)
      try {
        if (port.isOpen) port.close(() => {})
      } catch { /* best effort */ }
      opening.delete(path)
    }

    try {
      await new Promise((resolve, reject) => {
        port.open((error) => { if (error) reject(error); else resolve() })
      })
      if (disposed) throw new SerialFailure('The dsh-serial plugin is shutting down.', 'DISPOSED', 503)

      // Explicitly drive the control lines to their requested levels. The
      // stream's .set() defaults DTR/RTS to true, so both are always passed.
      try {
        await new Promise((resolve, reject) => {
          port.set({ dtr, rts, brk: false, cts: false }, (error) => { if (error) reject(error); else resolve() })
        })
      } catch (error) {
        state.warning = `Opened the port but could not set DTR=${dtr ? 'high' : 'low'} / RTS=${rts ? 'high' : 'low'}: ${describeError(error)}`
      }
      if (!port.isOpen) throw new Error('the port closed immediately after opening')

      state.open = true
      state.openedAt = Date.now()
      states.set(path, state)
      clearAgentCursors(path)
      opening.delete(path)
      return state
    } catch (error) {
      cleanupFailedOpen()
      if (error instanceof SerialFailure) throw error
      throw openFailure(path, error)
    }
  }

  async function closeSerial(rawPort) {
    const path = validatePort(rawPort)
    const state = states.get(path)
    if (state === undefined) {
      throw new SerialFailure(`${path} is not open in DSH Serial.`, 'NOT_OPEN', 409)
    }
    endLogSink(logKeyOf('serial', path))
    states.delete(path)
    clearAgentCursors(path)
    detachListeners(state)
    const wasOpen = state.open
    state.open = false
    let closeError = null
    try {
      if (state.port && state.port.isOpen) {
        closeError = await new Promise((resolve) => {
          try {
            state.port.close((error) => resolve(error ?? null))
          } catch (error) {
            resolve(error)
          }
        })
      }
    } catch (error) {
      closeError = error
    }
    if (closeError) {
      throw new SerialFailure(`Failed to close ${path}: ${describeError(closeError)}. The port was removed from this plugin; check that the device is still usable before reopening.`, 'CLOSE_FAILED', 500)
    }
    if (!state.warning) state.warning = ''
    return { wasOpen, state }  }

  async function writeSerial(state, buffer) {
    if (!state.open || !state.port || !state.port.isOpen) {
      throw new SerialFailure(`${state.path} is not open in DSH Serial.`, 'NOT_OPEN', 409)
    }
    if (buffer.length === 0) {
      throw new SerialFailure('Nothing to write: `data` and the line ending are both empty.', 'EMPTY_WRITE', 400)
    }
    try {
      await new Promise((resolve, reject) => {
        state.port.write(buffer, (error) => { if (error) reject(error); else resolve() })
      })
      // Only wait for the kernel drain when a larger burst was written; a
      // keystroke-sized write is ready as soon as its write callback fires
      // (draining each small write just adds a round-trip before the UI hears
      // back). Errors surface through the port's error event / next write.
      if (buffer.length > 1024) {
        await new Promise((resolve) => {
          state.port.drain((error) => resolve(error ?? null))
        })
      }
    } catch (error) {
      state.error = describeError(error)
      throw new SerialFailure(`Write to ${state.path} failed: ${describeError(error)}`, 'WRITE_FAILED', 500)
    }
    state.txBytes += buffer.length
    return buffer.length
  }

  // ----------------------------------------------------------------- routes

  // ------------------------------------------------------------------- SSH

  function sshSummary(session) {
    return {
      id: session.id,
      host: session.host,
      port: session.port,
      username: session.username,
      connected: session.open,
      cols: session.cols,
      rows: session.rows,
      rxBytes: session.rxBytes,
      txBytes: session.txBytes,
      error: session.error || '',
    }
  }

  function sshSummaries() {
    return [...sshSessions.values()].map(sshSummary)
  }

  function makeSshSession(id, client, stream, fields) {
    return {
      id,
      client,
      stream,
      host: fields.host,
      port: fields.port,
      username: fields.username,
      cols: fields.cols,
      rows: fields.rows,
      open: true,
      disposed: false,
      chunks: [],
      firstSeq: 0,
      nextSeq: 0,
      rxBytes: 0,
      txBytes: 0,
      error: '',
      warning: '',
      waiters: [],
      notifyTimer: null,
    }
  }

  function dropSshSession(session) {
    if (session.disposed) return
    session.disposed = true
    session.open = false
    endLogSink(logKeyOf('ssh', session.id))
    if (session.notifyTimer !== null) {
      clearTimeout(session.notifyTimer)
      session.notifyTimer = null
    }
    flushWaiters(session)
    sshSessions.delete(session.id)
  }

  function readPemOrPath(value) {
    const raw = String(value || '').trim()
    if (raw === '') return undefined
    if (raw.includes('-----BEGIN')) return raw
    try {
      const fs = require('node:fs')
      const os = require('node:os')
      let p = raw
      if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = os.homedir() + p.slice(1)
      return fs.readFileSync(p, 'utf8')
    } catch (error) {
      throw new SerialFailure(`Cannot read private key file "${raw}": ${describeError(error)}`, 'SSH_KEY_UNREADABLE', 400)
    }
  }

  function validateSshFields(body) {
    const host = typeof body.host === 'string' ? body.host.trim() : ''
    if (host === '' || host.length > 255) {
      throw new SerialFailure('`host` is required (hostname or IP address).', 'INVALID_HOST', 400)
    }
    const portRaw = body.port === undefined || body.port === '' ? SSH_DEFAULT_PORT : Number(body.port)
    if (!Number.isInteger(portRaw) || portRaw < 1 || portRaw > 65535) {
      throw new SerialFailure('`port` must be an integer between 1 and 65535 (default 22).', 'INVALID_PORT', 400)
    }
    const username = typeof body.username === 'string' ? body.username.trim() : ''
    if (username === '' || username.length > 255) {
      throw new SerialFailure('`username` is required.', 'INVALID_USERNAME', 400)
    }
    const cols = Math.max(20, Math.min(500, Math.floor(Number(body.cols) || 80)))
    const rows = Math.max(2, Math.min(200, Math.floor(Number(body.rows) || 24)))
    const password = typeof body.password === 'string' && body.password !== '' ? body.password : undefined
    const privateKey = readPemOrPath(body.privateKey)
    const passphrase = typeof body.passphrase === 'string' && body.passphrase !== '' ? body.passphrase : undefined
    if (password === undefined && privateKey === undefined) {
      throw new SerialFailure('Provide `password` or `privateKey` (path or PEM text).', 'SSH_NO_AUTH', 400)
    }
    return { host, port: portRaw, username, password, privateKey, passphrase, cols, rows }
  }

  async function openSsh(body) {
    if (disposed) throw new SerialFailure('The dsh-serial plugin is shutting down.', 'DISPOSED', 503)
    const fields = validateSshFields(body)
    const { Client } = loadSsh()
    const client = new Client()
    const id = `ssh-${Date.now().toString(36)}-${++sshCounter}`
    await new Promise((resolve, reject) => {
      let settled = false
      const fail = (error) => {
        if (settled) return
        settled = true
        try { client.end() } catch { /* ignore */ }
        reject(error instanceof SerialFailure ? error : new SerialFailure(
          `SSH connection to ${fields.username}@${fields.host}:${fields.port} failed: ${describeError(error)}`,
          'SSH_CONNECT_FAILED',
          502,
        ))
      }
      client.once('ready', () => {
        client.shell({
          term: 'xterm-256color',
          cols: fields.cols,
          rows: fields.rows,
          height: 0,
          width: 0,
        }, {
          // Ask the server for a UTF-8 locale. Without it a minimal container
          // runs `ls` in the C locale, which prints non-ASCII file names as
          // $'\350\257\273...' octal escapes. The request is advisory: a
          // server with AcceptEnv disabled simply ignores it.
          env: { LANG: 'C.UTF-8' },
        }, (err, stream) => {
          if (err) return fail(err)
          if (settled) { try { stream.close() } catch { /* ignore */ } return }
          settled = true
          const session = makeSshSession(id, client, stream, fields)
          stream.on('data', (chunk) => {
            if (session.disposed) return
            appendRx(session, chunk)
            writeLogChunk(logKeyOf('ssh', session.id), chunk)
            scheduleNotify(session)
          })
          stream.stderr?.on('data', (chunk) => {
            if (session.disposed) return
            appendRx(session, chunk)
            writeLogChunk(logKeyOf('ssh', session.id), chunk)
            scheduleNotify(session)
          })
          stream.on('close', () => {
            if (session.disposed) return
            session.open = false
            flushWaiters(session)
          })
          stream.on('error', (error) => {
            session.error = describeError(error)
            flushWaiters(session)
          })
          client.on('error', (error) => {
            if (!session.disposed) session.error = describeError(error)
          })
          client.on('close', () => {
            if (!session.disposed) session.open = false
            flushWaiters(session)
          })
          client.on('end', () => {
            if (!session.disposed) session.open = false
            flushWaiters(session)
          })
          sshSessions.set(id, session)
          resolve(session)
        })
      })
      client.once('error', fail)
      try {
        client.connect({
          host: fields.host,
          port: fields.port,
          username: fields.username,
          password: fields.password,
          privateKey: fields.privateKey,
          passphrase: fields.passphrase,
          readyTimeout: SSH_CONNECT_TIMEOUT_MS,
          keepaliveInterval: 15000,
          keepaliveCountMax: 3,
        })
      } catch (error) {
        fail(error)
      }
    })
    const session = sshSessions.get(id)
    return session
  }

  function getSsh(id) {
    if (typeof id !== 'string' || id === '') {
      throw new SerialFailure('`id` is required for an SSH session.', 'INVALID_ID', 400)
    }
    const session = sshSessions.get(id)
    if (session === undefined) {
      throw new SerialFailure(`SSH session ${id} is not open. Connect again.`, 'NOT_OPEN', 409)
    }
    return session
  }

  async function handleRoute(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const sub = url.pathname.startsWith(BASE_PATH) ? url.pathname.slice(BASE_PATH.length) : url.pathname
    try {
      if (!sameOrigin(req)) {
        return sendJson(res, 403, { ok: false, error: 'cross-origin request refused', code: 'CROSS_ORIGIN' })
      }
      if (sub === '/ports' || sub === '/state') {
        if (req.method !== 'GET') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'GET' })
        }
        if (sub === '/state') return sendJson(res, 200, { ok: true, states: summaries() })
        const { SerialPort } = loadSerial()
        let list = []
        let listError = ''
        try {
          list = await SerialPort.list()
        } catch (error) {
          listError = describeError(error)
        }
        const ports = list.map((item) => ({
          path: item.path,
          friendlyName: item.friendlyName || item.path,
          manufacturer: item.manufacturer || '',
          serialNumber: item.serialNumber || '',
          pnpId: item.pnpId || '',
          vendorId: item.vendorId || '',
          productId: item.productId || '',
          locationId: item.locationId || item.location || '',
        }))
        return sendJson(res, 200, { ok: true, ports, states: summaries(), error: listError })
      }
      if (sub === '/log/state' || sub === '/log/start' || sub === '/log/stop') {
        if (sub === '/log/state' && req.method !== 'GET') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'GET' })
        }
        if (sub !== '/log/state' && req.method !== 'POST') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
        }
        if (sub === '/log/state') {
          const kind = url.searchParams.get('kind') === 'ssh' ? 'ssh' : 'serial'
          const id = url.searchParams.get('id') || ''
          return sendJson(res, 200, { ok: true, log: logStateOf(logKeyOf(kind, id)) })
        }
        const body = await readJson(req)
        if (sub === '/log/stop') {
          const kind = body.kind === 'ssh' ? 'ssh' : 'serial'
          const id = kind === 'serial' ? validatePort(body.id) : String(body.id || '')
          const result = endLogSink(logKeyOf(kind, id))
          return sendJson(res, 200, { ok: true, log: result })
        }
        const sink = startLogSink(body)
        return sendJson(res, 200, { ok: true, log: sink })
      }
      if (sub === '/open' || sub === '/close' || sub === '/write' || sub === '/clear') {
        if (req.method !== 'POST') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
        }
        const body = await readJson(req)
        const path = validatePort(body.port)
        if (sub === '/open') {
          const state = await openSerial(path, {
            baudRate: body.baudRate,
            dtr: body.dtr === true,
            rts: body.rts === true,
          })
          return sendJson(res, 200, { ok: true, state: summary(state) })
        }
        if (sub === '/close') {
          const result = await closeSerial(path)
          return sendJson(res, 200, { ok: true, port: path, wasOpen: result.wasOpen })
        }
        if (sub === '/clear') {
          const state = states.get(path)
          if (state === undefined) {
            throw new SerialFailure(`${path} is not open in DSH Serial.`, 'NOT_OPEN', 409)
          }
          state.chunks = []
          state.firstSeq = state.nextSeq
          clearAgentCursors(path)
          return sendJson(res, 200, { ok: true, port: path, cursor: state.nextSeq, state: summary(state) })
        }
        const state = getState(path)
        let data = body.data
        if (data === undefined || data === null) data = ''
        if (typeof data !== 'string') {
          throw new SerialFailure('`data` must be a string.', 'INVALID_DATA', 400)
        }
        const buffer = Buffer.concat([Buffer.from(data, 'utf8'), Buffer.from(lineEndingSuffix(body.lineEnding), 'utf8')])
        const bytes = await writeSerial(state, buffer)
        return sendJson(res, 200, { ok: true, port: path, bytes, state: summary(state) })
      }
      if (sub === '/read') {
        if (req.method !== 'GET') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'GET' })
        }
        const params = url.searchParams
        const path = validatePort(params.get('port'))
        const state = states.get(path)
        const sinceRaw = params.get('since')
        const since = sinceRaw !== null && sinceRaw !== '' && Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : null
        const maxBytesRaw = Number(params.get('maxBytes'))
        const maxBytes = Number.isFinite(maxBytesRaw) && maxBytesRaw > 0
          ? Math.min(MAX_READ_BYTES, Math.floor(maxBytesRaw))
          : DEFAULT_READ_BYTES
        const waitRaw = Number(params.get('waitMs'))
        const waitMs = Number.isFinite(waitRaw) ? Math.max(0, Math.min(MAX_WAIT_MS, Math.floor(waitRaw))) : 0
        if (state === undefined) {
          return sendJson(res, 200, {
            ok: true,
            port: path,
            connected: false,
            data: '',
            cursor: since ?? 0,
            firstSeq: 0,
            nextSeq: 0,
            rxBytes: 0,
            txBytes: 0,
            error: `${path} is not open in DSH Serial.`,
            warning: '',
            dropped: false,
            pending: 0,
          })
        }
        const backlog = params.get('backlog') === '1'
        const start = backlog
          ? Math.max(state.firstSeq, state.nextSeq - maxBytes)
          : (since !== null ? since : state.firstSeq)
        const controller = new AbortController()
        const onClose = () => {
          if (!res.writableEnded) controller.abort()
        }
        res.once('close', onClose)
        const result = await collect(state, { start, maxBytes, waitMs, signal: controller.signal })
        res.off('close', onClose)
        if (result.aborted) return
        return sendJson(res, 200, {
          ok: true,
          port: path,
          connected: state.open,
          data: result.data,
          cursor: result.cursor,
          firstSeq: state.firstSeq,
          nextSeq: state.nextSeq,
          rxBytes: state.rxBytes,
          txBytes: state.txBytes,
          error: state.error || '',
          warning: state.warning || '',
          dropped: result.dropped,
          pending: result.pending,
        })
      }
      if (sub === '/ssh/state') {
        if (req.method !== 'GET') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'GET' })
        }
        return sendJson(res, 200, { ok: true, sessions: sshSummaries() })
      }
      if (sub === '/ssh/open') {
        if (req.method !== 'POST') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
        }
        const body = await readJson(req)
        const session = await openSsh(body)
        return sendJson(res, 200, { ok: true, session: sshSummary(session) })
      }
      if (sub === '/ssh/close' || sub === '/ssh/write' || sub === '/ssh/resize' || sub === '/ssh/clear') {
        if (req.method !== 'POST') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'POST' })
        }
        const body = await readJson(req)
        const session = getSsh(body.id)
        if (sub === '/ssh/close') {
          dropSshSession(session)
          try { session.stream?.end?.() } catch { /* ignore */ }
          try { session.client?.end?.() } catch { /* ignore */ }
          return sendJson(res, 200, { ok: true, id: session.id })
        }
        if (sub === '/ssh/resize') {
          const cols = Math.max(20, Math.min(500, Math.floor(Number(body.cols) || session.cols)))
          const rows = Math.max(2, Math.min(200, Math.floor(Number(body.rows) || session.rows)))
          session.cols = cols
          session.rows = rows
          try { session.stream?.setWindow?.(rows, cols, 0, 0) } catch { /* ignore resize errors */ }
          return sendJson(res, 200, { ok: true, id: session.id, cols, rows })
        }
        if (sub === '/ssh/clear') {
          session.chunks = []
          session.firstSeq = session.nextSeq
          return sendJson(res, 200, { ok: true, id: session.id, cursor: session.nextSeq })
        }
        let data = body.data
        if (data === undefined || data === null) data = ''
        if (typeof data !== 'string') {
          throw new SerialFailure('`data` must be a string.', 'INVALID_DATA', 400)
        }
        if (!session.open || !session.stream) {
          throw new SerialFailure(`SSH session ${session.id} is no longer open.`, 'NOT_OPEN', 409)
        }
        const buffer = Buffer.from(data, 'utf8')
        await new Promise((resolve, reject) => {
          try {
            session.stream.write(buffer, (error) => { if (error) reject(error); else resolve() })
          } catch (error) { reject(error) }
        }).catch((error) => {
          session.error = describeError(error)
          throw new SerialFailure(`Write to SSH session ${session.id} failed: ${describeError(error)}`, 'WRITE_FAILED', 500)
        })
        session.txBytes += buffer.length
        return sendJson(res, 200, { ok: true, id: session.id, bytes: buffer.length })
      }
      if (sub === '/ssh/read') {
        if (req.method !== 'GET') {
          return sendJson(res, 405, { ok: false, error: 'method not allowed' }, { allow: 'GET' })
        }
        const params = url.searchParams
        const session = getSsh(params.get('id'))
        const sinceRaw = params.get('since')
        const since = sinceRaw !== null && sinceRaw !== '' && Number.isFinite(Number(sinceRaw)) ? Number(sinceRaw) : null
        const maxBytesRaw = Number(params.get('maxBytes'))
        const maxBytes = Number.isFinite(maxBytesRaw) && maxBytesRaw > 0
          ? Math.min(MAX_READ_BYTES, Math.floor(maxBytesRaw))
          : DEFAULT_READ_BYTES
        const waitRaw = Number(params.get('waitMs'))
        const waitMs = Number.isFinite(waitRaw) ? Math.max(0, Math.min(MAX_WAIT_MS, Math.floor(waitRaw))) : 0
        const start = since !== null ? since : session.firstSeq
        const controller = new AbortController()
        const onClose = () => { if (!res.writableEnded) controller.abort() }
        res.once('close', onClose)
        const result = await collect(session, { start, maxBytes, waitMs, signal: controller.signal })
        res.off('close', onClose)
        if (result.aborted) return
        return sendJson(res, 200, {
          ok: true,
          id: session.id,
          connected: session.open,
          data: result.data,
          cursor: result.cursor,
          firstSeq: session.firstSeq,
          nextSeq: session.nextSeq,
          rxBytes: session.rxBytes,
          txBytes: session.txBytes,
          error: session.error || '',
          dropped: result.dropped,
          pending: result.pending,
        })
      }
      return sendJson(res, 404, { ok: false, error: 'unknown serial route', code: 'NOT_FOUND' })
    } catch (error) {
      if (error instanceof SerialFailure) {
        return sendJson(res, error.status, { ok: false, error: error.message, code: error.code })
      }
      return sendJson(res, 500, { ok: false, error: describeError(error), code: 'SERIAL_ERROR' })
    }
  }

  // ------------------------------------------------------------------ tools

  const scanPorts = async () => loadSerial().SerialPort.list()

  function toolResult(text) {
    return { text }
  }

  const toolDefinitions = [
    {
      name: 'serial_list',
      description:
        'List the serial ports the operating system currently reports, with which ones are open in DSH Serial. '
        + 'Opening a port requires that no other process (for example an MCP serial server) holds it.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      async execute() {
        const list = await scanPorts()
        if (list.length === 0) return toolResult('No serial ports are reported by the operating system right now.')
        const lines = [`Serial ports (${list.length}):`]
        for (const item of list) {
          const state = states.get(item.path)
          const extra = []
          if (item.friendlyName && item.friendlyName !== item.path) extra.push(item.friendlyName)
          if (item.manufacturer) extra.push(item.manufacturer)
          if (state !== undefined && state.open) extra.push(`open at ${state.baudRate} baud in DSH Serial`)
          else if (state !== undefined) extra.push('disconnected in DSH Serial')
          lines.push(`- ${item.path}${extra.length > 0 ? ` — ${extra.join(' · ')}` : ''}`)
        }
        lines.push('Use serial_open with a port to connect; a port can be held by only one process.')
        return toolResult(lines.join('\n'))
      },
    },
    {
      name: 'serial_open',
      description:
        'Open a serial port in DSH Serial (8 data bits, no parity, 1 stop bit, no flow control). '
        + 'One COM port can be open in only one process: if another program (such as an MCP serial server) holds it, opening fails. '
        + 'DTR and RTS default to low to avoid resetting attached boards; pass dtr=true or rts=true only when the device requires it.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['port'],
        properties: {
          port: { type: 'string', description: 'Serial port path as shown by serial_list, for example "COM57".' },
          baudRate: { type: 'number', description: 'Baud rate (default 115200).' },
          dtr: { type: 'boolean', description: 'Drive DTR high on open. Default false (low), which avoids resetting many boards.' },
          rts: { type: 'boolean', description: 'Drive RTS high on open. Default false (low).' },
        },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args) {
        validateArgsShape(args)
        const state = await openSerial(args.port, {
          baudRate: args.baudRate,
          dtr: args.dtr === true,
          rts: args.rts === true,
        })
        const parts = [
          `Opened ${state.path} at ${state.baudRate} baud, 8N1, no flow control.`,
          `DTR is ${state.dtr ? 'high' : 'low'} and RTS is ${state.rts ? 'high' : 'low'}.`,
        ]
        if (state.warning) parts.push(`Warning: ${state.warning}`)
        parts.push('Use serial_read to read received data (it defaults to the bytes this Agent has not read yet), serial_write to send, serial_status to inspect, and serial_close to release the port.')
        return toolResult(parts.join(' '))
      },
    },
    {
      name: 'serial_close',
      description: 'Close a serial port opened in DSH Serial, releasing it for other programs.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['port'],
        properties: { port: { type: 'string', description: 'Serial port path to close.' } },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args) {
        validateArgsShape(args)
        const path = validatePort(args.port)
        const result = await closeSerial(path)
        return toolResult(result.wasOpen
          ? `Closed ${path}. It is no longer held by DSH Serial.`
          : `${path} was already disconnected; its state has been cleared.`)
      },
    },
    {
      name: 'serial_write',
      description:
        'Send bytes to a serial port opened in DSH Serial. Sends UTF-8 text (default) or bytes from a hexadecimal string (hex=true). '
        + 'Choose lineEnding to append none (default), lf, cr, or crlf; use data="\\r" or data="\\u0003" for a bare carriage return or Ctrl+C.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['port', 'data'],
        properties: {
          port: { type: 'string', description: 'Serial port path open in DSH Serial.' },
          data: { type: 'string', description: 'Text to send, or hexadecimal bytes when hex=true. May be empty only when a lineEnding is set.' },
          lineEnding: { type: 'string', enum: ['none', 'lf', 'cr', 'crlf'], description: 'Line ending appended after the data (default none).' },
          hex: { type: 'boolean', description: 'Treat data as hexadecimal bytes such as "01 03 00 00 00 0A C5 CD". Default false.' },
        },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args) {
        validateArgsShape(args)
        const state = getState(args.port)
        if (typeof args.data !== 'string') {
          throw new SerialFailure('`data` must be a string.', 'INVALID_DATA', 400)
        }
        if (args.hex !== undefined && typeof args.hex !== 'boolean') {
          throw new SerialFailure('`hex` must be a boolean.', 'INVALID_ARGUMENT', 400)
        }
        if (args.hex === true) {
          if (args.lineEnding !== undefined && args.lineEnding !== 'none') {
            throw new SerialFailure('`lineEnding` cannot be combined with `hex`: append the bytes to `data` instead.', 'INVALID_ARGUMENT', 400)
          }
          const buffer = parseHex(args.data)
          const bytes = await writeSerial(state, buffer)
          return toolResult(`Wrote ${bytes} bytes to ${state.path} (${bytes} B).`)
        }
        const buffer = Buffer.concat([
          Buffer.from(args.data, 'utf8'),
          Buffer.from(lineEndingSuffix(args.lineEnding), 'utf8'),
        ])
        const bytes = await writeSerial(state, buffer)
        return toolResult(`Wrote ${bytes} bytes to ${state.path}.`)
      },
    },
    {
      name: 'serial_read',
      description:
        'Read newly received bytes from a serial port opened in DSH Serial. Without `since`, each call resumes after the bytes this Agent read last '
        + '(the first call starts at the oldest buffered byte). Set waitMs up to 5000 to wait for data to arrive; empty responses say whether the port is still open. '
        + 'The UI panel and this tool share one connection and receive the same stream. Binary or non-UTF-8 bytes are decoded with replacement characters; '
        + 'if more than 512 KiB arrives before it is read, the oldest bytes are dropped.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['port'],
        properties: {
          port: { type: 'string', description: 'Serial port path open in DSH Serial.' },
          since: { type: 'number', description: 'Byte cursor to read from, as returned by a previous serial_read; normally omit to use this Agent\'s cursor.' },
          maxBytes: { type: 'number', description: 'Maximum bytes to return (default 65536, at most 262144).' },
          waitMs: { type: 'number', description: 'Wait up to this many milliseconds for new data (default 0, at most 5000).' },
        },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        validateArgsShape(args)
        const state = getState(args.port)
        const agentId = exec !== undefined && exec.agent !== undefined && typeof exec.agent.id === 'string' ? exec.agent.id : ''
        const cursorKey = `${agentId}\u0000${state.path}`
        const since = typeof args.since === 'number' && Number.isFinite(args.since)
          ? Math.max(0, Math.floor(args.since))
          : (agentCursors.has(cursorKey) ? agentCursors.get(cursorKey) : state.firstSeq)
        const maxBytesRaw = typeof args.maxBytes === 'number' && Number.isFinite(args.maxBytes) ? args.maxBytes : DEFAULT_READ_BYTES
        const maxBytes = Math.max(1, Math.min(MAX_READ_BYTES, Math.floor(maxBytesRaw)))
        const waitRaw = typeof args.waitMs === 'number' && Number.isFinite(args.waitMs) ? args.waitMs : 0
        const waitMs = Math.max(0, Math.min(MAX_WAIT_MS, Math.floor(waitRaw)))

        const result = await collect(state, { start: since, maxBytes, waitMs, signal: exec?.signal })
        if (result.aborted) {
          return toolResult(`serial_read on ${state.path} was cancelled before any new data arrived.`)
        }
        agentCursors.set(cursorKey, result.cursor)

        if (result.data !== '') {
          if (result.closed && !state.open) {
            const reason = state.error ? ` (${state.error})` : ''
            return toolResult(`${result.data}\n\n[serial_read: ${state.path} is no longer open${reason}; the port must be reopened to read more.]`)
          }
          return toolResult(result.data)
        }
        if (result.closed || !state.open) {
          const reason = state.error ? ` Last error: ${state.error}` : ''
          throw new SerialFailure(
            `${state.path} is no longer open; the device may have been unplugged or closed in another program.${reason} Reopen with serial_open.`,
            'PORT_CLOSED',
            409,
          )
        }
        if (waitMs > 0) {
          return toolResult(`No data received from ${state.path} within ${waitMs} ms. The port is still open at ${state.baudRate} baud.`)
        }
        return toolResult(`No new data from ${state.path}. The port is open at ${state.baudRate} baud.`)
      },
    },
    {
      name: 'serial_status',
      description: 'Show the serial ports currently open in DSH Serial, with baud rate, DTR/RTS levels, byte counters, and last errors.',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      async execute() {
        if (states.size === 0) return toolResult('No serial port is open in DSH Serial.')
        const lines = []
        for (const state of states.values()) {
          const bits = [
            `${state.path} @ ${state.baudRate}`,
            state.open ? 'open' : 'closed',
            `DTR ${state.dtr ? 'high' : 'low'}`,
            `RTS ${state.rts ? 'high' : 'low'}`,
            `RX ${formatBytes(state.rxBytes)}`,
            `TX ${formatBytes(state.txBytes)}`,
            `buffer ${formatBytes(state.nextSeq - state.firstSeq)}`,
          ]
          lines.push(`- ${bits.join(' · ')}`)
          if (state.error) lines.push(`  last error: ${state.error}`)
          if (state.warning) lines.push(`  warning: ${state.warning}`)
        }
        return toolResult(lines.join('\n'))
      },
    },
    {
      name: 'ssh_list',
      description: 'List the live SSH terminal sessions owned by DSH Serial (opened from the Serial port panel or ssh_open).',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => true,
      async execute() {
        if (sshSessions.size === 0) return toolResult('No SSH session is open in dsh-serial.')
        const lines = []
        for (const session of sshSessions.values()) {
          lines.push(`- ${session.id} · ${session.username}@${session.host}:${session.port} · ${session.open ? 'open' : 'closed'} · ${session.cols}x${session.rows} · RX ${formatBytes(session.rxBytes)} / TX ${formatBytes(session.txBytes)}`)
          if (session.error) lines.push(`  last error: ${session.error}`)
        }
        return toolResult(lines.join('\n'))
      },
    },
    {
      name: 'ssh_open',
      description:
        'Open an interactive SSH shell session from DSH (xterm-256color PTY). Authentication uses `password` or `privateKey` '
        + '(path to a private key file or PEM text, optional `passphrase`). Returns a session id used by ssh_read/ssh_write/ssh_close. '
        + 'Host keys are accepted as on the first connection (no known_hosts check) — only use this for devices you trust.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['host', 'username'],
        properties: {
          host: { type: 'string', description: 'Hostname or IP address of the SSH server.' },
          port: { type: 'number', description: 'SSH port (default 22).' },
          username: { type: 'string', description: 'SSH username.' },
          password: { type: 'string', description: 'Password authentication.' },
          privateKey: { type: 'string', description: 'Path to a private key file (supports ~/) or PEM/OpenSSH private key text.' },
          passphrase: { type: 'string', description: 'Passphrase for the private key, when it is encrypted.' },
          cols: { type: 'number', description: 'Terminal columns (default 80).' },
          rows: { type: 'number', description: 'Terminal rows (default 24).' },
        },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args) {
        validateArgsShape(args)
        const session = await openSsh(args)
        return toolResult(
          `Opened SSH session ${session.id} to ${session.username}@${session.host}:${session.port} (${session.cols}x${session.rows}). `
          + 'Use ssh_read with this id to read output, ssh_write to send input, ssh_close to end it.',
        )
      },
    },
    {
      name: 'ssh_read',
      description:
        'Read output from an SSH session. Without `since`, each call resumes after the bytes this Agent read last. '
        + 'Set waitMs up to 5000 to wait for data to arrive. The UI terminal and this tool share the same session stream.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: {
          id: { type: 'string', description: 'Session id returned by ssh_open or ssh_list.' },
          since: { type: 'number', description: 'Byte cursor to read from; normally omit to use this Agent\'s cursor.' },
          maxBytes: { type: 'number', description: 'Maximum bytes to return (default 65536, at most 262144).' },
          waitMs: { type: 'number', description: 'Wait up to this many milliseconds for data (default 0, at most 5000).' },
        },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        validateArgsShape(args)
        const session = getSsh(args.id)
        const agentId = exec !== undefined && exec.agent !== undefined && typeof exec.agent.id === 'string' ? exec.agent.id : ''
        const cursorKey = `${agentId}\u0000ssh:${session.id}`
        const since = typeof args.since === 'number' && Number.isFinite(args.since)
          ? Math.max(0, Math.floor(args.since))
          : (agentCursors.has(cursorKey) ? agentCursors.get(cursorKey) : session.firstSeq)
        const maxBytesRaw = typeof args.maxBytes === 'number' && Number.isFinite(args.maxBytes) ? args.maxBytes : DEFAULT_READ_BYTES
        const maxBytes = Math.max(1, Math.min(MAX_READ_BYTES, Math.floor(maxBytesRaw)))
        const waitRaw = typeof args.waitMs === 'number' && Number.isFinite(args.waitMs) ? args.waitMs : 0
        const waitMs = Math.max(0, Math.min(MAX_WAIT_MS, Math.floor(waitRaw)))
        const result = await collect(session, { start: since, maxBytes, waitMs, signal: exec?.signal })
        if (result.aborted) return toolResult(`ssh_read on ${session.id} was cancelled before any new data arrived.`)
        agentCursors.set(cursorKey, result.cursor)
        if (result.data !== '') return toolResult(result.data)
        if (!session.open) {
          throw new SerialFailure(`SSH session ${session.id} is no longer open${session.error ? ` (${session.error})` : ''}.`, 'PORT_CLOSED', 409)
        }
        if (waitMs > 0) return toolResult(`No data from SSH session ${session.id} within ${waitMs} ms.`)
        return toolResult(`No new data from SSH session ${session.id}.`)
      },
    },
    {
      name: 'ssh_write',
      description: 'Send text/keystrokes to an SSH session. Use "\\r" to press Enter, "\\u0003" for Ctrl+C, "\\t" for Tab.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'data'],
        properties: {
          id: { type: 'string', description: 'Session id returned by ssh_open or ssh_list.' },
          data: { type: 'string', description: 'Text to send to the shell.' },
          lineEnding: { type: 'string', enum: ['none', 'lf', 'cr', 'crlf'], description: 'Line ending appended after the data (default none).' },
        },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args) {
        validateArgsShape(args)
        const session = getSsh(args.id)
        if (typeof args.data !== 'string') throw new SerialFailure('`data` must be a string.', 'INVALID_DATA', 400)
        const buffer = Buffer.concat([Buffer.from(args.data, 'utf8'), Buffer.from(lineEndingSuffix(args.lineEnding), 'utf8')])
        if (buffer.length === 0) throw new SerialFailure('Nothing to write: `data` and the line ending are both empty.', 'EMPTY_WRITE', 400)
        if (!session.open || !session.stream) throw new SerialFailure(`SSH session ${session.id} is no longer open.`, 'NOT_OPEN', 409)
        await new Promise((resolve, reject) => {
          try { session.stream.write(buffer, (error) => { if (error) reject(error); else resolve() }) } catch (error) { reject(error) }
        }).catch((error) => {
          session.error = describeError(error)
          throw new SerialFailure(`Write to SSH session ${session.id} failed: ${describeError(error)}`, 'WRITE_FAILED', 500)
        })
        session.txBytes += buffer.length
        return toolResult(`Wrote ${buffer.length} bytes to SSH session ${session.id}.`)
      },
    },
    {
      name: 'ssh_close',
      description: 'Close an SSH session opened in DSH Serial.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        required: ['id'],
        properties: { id: { type: 'string', description: 'Session id returned by ssh_open or ssh_list.' } },
      },
      output: TEXT_OUTPUT,
      isConcurrencySafe: () => false,
      async execute(args) {
        validateArgsShape(args)
        const session = getSsh(args.id)
        dropSshSession(session)
        try { session.stream?.end?.() } catch { /* ignore */ }
        try { session.client?.end?.() } catch { /* ignore */ }
        return toolResult(`Closed SSH session ${session.id}.`)
      },
    },
  ]

  function validateArgsShape(args) {
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      throw new SerialFailure('Tool arguments must be a JSON object.', 'INVALID_ARGUMENTS', 400)
    }
  }

  for (const definition of toolDefinitions) {
    ctx.effect(() => ctx.tools.register(definition), `dsh-serial: tool ${definition.name}`)
  }

  ctx.inject(['webServer'], (serverCtx) => {
    const dispose = serverCtx.webServer.register({
      auth: 'anonymous',
      kind: 'prefix',
      path: BASE_PATH,
      handler: handleRoute,
    })
    return () => {
      dispose()
    }
  })

  ctx.effect(() => () => {
    disposed = true
    for (const state of [...states.values()]) discardState(state)
    states.clear()
    opening.clear()
    agentCursors.clear()
    for (const session of [...sshSessions.values()]) {
      dropSshSession(session)
      try { session.stream?.end?.() } catch { /* ignore */ }
      try { session.client?.end?.() } catch { /* ignore */ }
    }
    sshSessions.clear()
  }, 'dsh-serial: release serial ports')
}
