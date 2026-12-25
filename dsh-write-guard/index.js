/**
 * Host half of dsh-write-guard.
 *
 * A Session that has never used the two write switches runs normally.
 * Once a Session's switches have been toggled, that Session is "controlled":
 * writes and shell calls are denied unless the matching switch is on
 * (shell needs both). State lives in process memory and resets on restart.
 * Subagent / side Sessions inherit the nearest controlled ancestor Session.
 * Enforcement is a monotonic tool guard so no other policy can re-allow a call.
 */

export const name = 'dsh-write-guard'
export const inject = ['tools']

const DEVICE_WRITE = new Set([
  'mcp__acore__serial_send',
  'mcp__acore__serial_write',
  'mcp__acore__serial_send_file',
  'mcp__acore__serial_xmodem_send',
])

const SOURCE_WRITE = new Set([
  'write',
  'edit',
  'apply_patch',
  'rw_write_file',
  'rw_edit',
  'rw_append',
  'rw_mkdir',
  'rw_remove',
  'rw_move',
  'rw_upload',
  'rw_push',
  'rw_dsh_install',
])

// str_replace_editor `view` is a read; every other command mutates files.
const STR_REPLACE_EDITOR = 'str_replace_editor'

// A shell or terminal can both edit files and drive/flash devices, so it needs both switches.
const SHELL = new Set([
  'pwsh',
  'bash',
  'rw_exec',
  'terminal_open',
  'terminal_send',
  'terminal_signal',
  'terminal_close',
])

const ROUTE_PATH = '/dsh-write-guard/state'
const MAX_BODY = 16 * 1024
const MAX_SESSIONS = 1000

function defaultState() {
  return { controlled: false, device: false, source: false }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(payload),
  })
  res.end(payload)
}

function sameOrigin(req) {
  const headers = req.headers ?? {}
  if (headers['sec-fetch-site'] === 'cross-site') return false
  const host = headers.host
  const origin = headers.origin
  if (!origin) return true
  try {
    const url = new URL(origin)
    return host === undefined || url.host === host
  } catch {
    return false
  }
}

async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error('body too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function denyDevice(toolName) {
  return {
    reason: `只读保护：未打开“设备可写”开关，已拒绝 ${toolName}。请在该会话输入框工具行打开“设备可写”后重试；设备读取不受限制。 / Read-only guard: the "Device writable" switch is off, so ${toolName} was denied. Turn it on in that session's composer toolbar and retry; reading is still allowed.`,
    info: { name: 'dsh-write-guard', code: 'DEVICE_WRITE_DISABLED' },
  }
}

function denySource(toolName) {
  return {
    reason: `只读保护：未打开“源码可写”开关，已拒绝 ${toolName}。请在该会话输入框工具行打开“源码可写”后重试；源码查看不受限制。 / Read-only guard: the "Source writable" switch is off, so ${toolName} was denied. Turn it on in that session's composer toolbar and retry; reading is still allowed.`,
    info: { name: 'dsh-write-guard', code: 'SOURCE_WRITE_DISABLED' },
  }
}

function denyShell(toolName) {
  return {
    reason: `只读保护：shell/终端工具 ${toolName} 需同时打开“设备可写”和“源码可写”两个开关，当前已拒绝。请在该会话输入框工具行打开两个开关后重试；读取类工具不受限制。 / Read-only guard: shell/terminal tool ${toolName} needs both "Device writable" and "Source writable" on; it was denied. Turn on both switches in that session's composer toolbar and retry; read tools are unaffected.`,
    info: { name: 'dsh-write-guard', code: 'SHELL_WRITE_DISABLED' },
  }
}

export function apply(ctx) {
  const states = new Map()

  const sessionsService = () => {
    try { return typeof ctx.get === 'function' ? ctx.get('sessions') : undefined } catch { return undefined }
  }

  const parentOf = (sessionId) => {
    const sessions = sessionsService()
    const session = sessions?.get?.(sessionId)
    const parent = session?.header?.parentSession
    return typeof parent === 'string' && parent !== '' ? parent : ''
  }

  // Own entry, else the nearest controlled ancestor's state, else uncontrolled.
  const resolveState = (sessionId) => {
    let current = typeof sessionId === 'string' ? sessionId : ''
    const seen = new Set()
    for (let depth = 0; depth < 32 && current && !seen.has(current); depth++) {
      seen.add(current)
      const own = states.get(current)
      if (own) return own
      current = parentOf(current)
    }
    return defaultState()
  }

  const stateOf = (sessionId) => {
    const state = resolveState(sessionId)
    return { controlled: state.controlled, device: state.device, source: state.source }
  }

  // Monotonic guard: evaluated after extensible pre-execute policy.
  ctx.tools.guard((exec) => {
    const toolName = String(exec.name ?? '')
    let isShell = SHELL.has(toolName)
    let isDevice = DEVICE_WRITE.has(toolName)
    let isSource = SOURCE_WRITE.has(toolName)
    if (toolName === STR_REPLACE_EDITOR) {
      const args = exec.arguments
      const command = args && typeof args === 'object' ? args.command : undefined
      if (command === 'view') return undefined
      isSource = true
    }
    if (!isShell && !isDevice && !isSource) return undefined

    const sessionId = exec.agent && typeof exec.agent.id === 'string' ? exec.agent.id : ''
    const state = resolveState(sessionId)
    if (!state.controlled) return undefined

    if (isShell && !(state.device && state.source)) return denyShell(toolName)
    if (isDevice && !state.device) return denyDevice(toolName)
    if (isSource && !state.source) return denySource(toolName)
    return undefined
  })

  // Drop state when a Session leaves the live store; reopening starts uncontrolled.
  ctx.on('session/disposed', (session) => {
    const id = session && session.id ? String(session.id) : ''
    if (id) states.delete(id)
  })

  ctx.inject(['webServer'], (serverCtx) => {
    const liveSessionExists = (sessionId) => {
      const sessions = sessionsService()
      if (!sessions || typeof sessions.get !== 'function') return true
      return sessions.get(sessionId) !== undefined
    }

    const dispose = serverCtx.webServer.register({
      kind: 'exact',
      path: ROUTE_PATH,
      handler: async (req, res) => {
        try {
          if (req.method === 'GET') {
            const url = new URL(req.url ?? '/', 'http://localhost')
            const sessionId = (url.searchParams.get('sessionId') ?? '').trim()
            if (!sessionId) return sendJson(res, 400, { ok: false, error: 'sessionId required' })
            if (!liveSessionExists(sessionId)) return sendJson(res, 404, { ok: false, error: 'unknown session' })
            return sendJson(res, 200, { ok: true, sessionId, state: stateOf(sessionId) })
          }
          if (req.method !== 'POST') {
            res.setHeader('allow', 'GET, POST')
            return sendJson(res, 405, { ok: false, error: 'method not allowed' })
          }
          if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: 'cross-origin request refused' })

          let body
          try {
            body = await readJson(req)
          } catch {
            return sendJson(res, 400, { ok: false, error: 'invalid JSON body' })
          }
          const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
          if (!sessionId) return sendJson(res, 400, { ok: false, error: 'sessionId required' })
          if (!liveSessionExists(sessionId)) return sendJson(res, 404, { ok: false, error: 'unknown session' })

          const hasDevice = typeof body.device === 'boolean'
          const hasSource = typeof body.source === 'boolean'
          if (!hasDevice && !hasSource) return sendJson(res, 400, { ok: false, error: 'device or source boolean required' })

          const current = stateOf(sessionId)
          if (!states.has(sessionId) && states.size >= MAX_SESSIONS) {
            return sendJson(res, 429, { ok: false, error: 'too many controlled sessions' })
          }
          const next = {
            controlled: true,
            device: hasDevice ? body.device : current.device,
            source: hasSource ? body.source : current.source,
          }
          states.set(sessionId, next)
          return sendJson(res, 200, { ok: true, sessionId, state: { ...next } })
        } catch (error) {
          return sendJson(res, 500, { ok: false, error: String(error?.message ?? error) })
        }
      },
    })
    return () => {
      try { dispose?.() } catch { /* already disposed */ }
    }
  })
}
