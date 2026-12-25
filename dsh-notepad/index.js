/**
 * Host half of dsh-notepad.
 *
 * Stores the user's notepad tasks in $DSH_HOME/data/dsh-notepad/notes.json and
 * serves a small same-origin JSON route under /dsh-notepad for the floating
 * Client widget (list + atomic add/update/remove/clearDone operations).
 * Nothing here touches the network or reads credentials.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const name = 'dsh-notepad'

const BASE_PATH = '/dsh-notepad'
const MAX_BODY = 256 * 1024
const MAX_ITEMS = 500
const MAX_TEXT = 500

class NotepadFailure extends Error {
  constructor(message, code = 'NOTEPAD_ERROR', status = 500) {
    super(message)
    this.name = 'NotepadFailure'
    this.code = code
    this.status = status
  }
}

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return typeof fromEnv === 'string' && fromEnv.trim() !== '' ? fromEnv.trim() : join(homedir(), '.dsh')
}

function notesPath() {
  return join(dshHome(), 'data', 'dsh-notepad', 'notes.json')
}

function describe(error) {
  return error && typeof error.message === 'string' ? error.message : String(error)
}

function sendJson(res, status, body) {
  if (!res || res.writableEnded || res.destroyed) return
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
  if (origin === undefined) return true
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
    if (size > MAX_BODY) throw new NotepadFailure('Request body is too large.', 'BODY_TOO_LARGE', 413)
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  } catch {
    throw new NotepadFailure('Request body is not valid JSON.', 'BAD_JSON', 400)
  }
}

function normalizeRemindAt(raw) {
  if (raw === null || raw === undefined || raw === '') return null
  const value = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isFinite(value) || value <= 0) {
    throw new NotepadFailure('`remindAt` must be a positive millisecond timestamp or null.', 'INVALID_REMIND_AT', 400)
  }
  return Math.round(value)
}

function normalizeText(raw) {
  if (typeof raw !== 'string') throw new NotepadFailure('`text` is required and must be a string.', 'INVALID_TEXT', 400)
  const text = raw.trim()
  if (text === '' || text.length > MAX_TEXT) {
    throw new NotepadFailure(`\`text\` must be between 1 and ${MAX_TEXT} characters.`, 'INVALID_TEXT', 400)
  }
  return text
}

function normalizeStored(item) {
  if (item === null || typeof item !== 'object' || Array.isArray(item)) return null
  if (typeof item.id !== 'string' || item.id === '' || item.id.length > 80) return null
  if (typeof item.text !== 'string') return null
  const text = item.text.trim()
  if (text === '' || text.length > MAX_TEXT) return null
  const createdAt = Number.isFinite(item.createdAt) ? Math.round(item.createdAt) : Date.now()
  const remindAt = Number.isFinite(item.remindAt) && item.remindAt > 0 ? Math.round(item.remindAt) : null
  return { id: item.id, text, done: item.done === true, createdAt, remindAt }
}

function loadNotes(file) {
  let raw
  try {
    raw = readFileSync(file, 'utf8')
  } catch (error) {
    if (error && error.code === 'ENOENT') return []
    console.warn(`[dsh-notepad] could not read ${file}: ${describe(error)}`)
    return []
  }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    console.warn(`[dsh-notepad] ignoring unreadable notes file ${file}: ${describe(error)}`)
    return []
  }
  const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.notes) ? parsed.notes : []
  const seen = new Set()
  const notes = []
  for (const entry of list) {
    const item = normalizeStored(entry)
    if (item === null || seen.has(item.id)) continue
    seen.add(item.id)
    notes.push(item)
    if (notes.length >= MAX_ITEMS) break
  }
  return notes
}

function saveNotes(file, notes) {
  mkdirSync(dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, JSON.stringify({ version: 1, notes }, null, 2), 'utf8')
  renameSync(temp, file)
}

function newId(notes) {
  for (let i = 0; i < 8; i++) {
    const id = `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    if (!notes.some((n) => n.id === id)) return id
  }
  return `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
}

function applyOp(notes, body) {
  const op = body.op
  if (op === 'add') {
    if (notes.length >= MAX_ITEMS) throw new NotepadFailure(`At most ${MAX_ITEMS} tasks can be stored.`, 'TOO_MANY_ITEMS', 409)
    const text = normalizeText(body.text)
    const remindAt = normalizeRemindAt(body.remindAt)
    const item = { id: newId(notes), text, done: false, createdAt: Date.now(), remindAt }
    return [item, ...notes]
  }
  if (op === 'update') {
    const id = typeof body.id === 'string' ? body.id : ''
    if (id === '') throw new NotepadFailure('`id` is required.', 'INVALID_ID', 400)
    const index = notes.findIndex((n) => n.id === id)
    if (index < 0) throw new NotepadFailure(`Task ${id} does not exist.`, 'NOT_FOUND', 404)
    const patch = body.patch
    if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new NotepadFailure('`patch` must be an object.', 'INVALID_PATCH', 400)
    }
    const next = { ...notes[index] }
    if ('text' in patch) next.text = normalizeText(patch.text)
    if ('done' in patch) {
      if (typeof patch.done !== 'boolean') throw new NotepadFailure('`done` must be a boolean.', 'INVALID_DONE', 400)
      next.done = patch.done
    }
    if ('remindAt' in patch) next.remindAt = normalizeRemindAt(patch.remindAt)
    const copy = notes.slice()
    copy[index] = next
    return copy
  }
  if (op === 'remove') {
    const id = typeof body.id === 'string' ? body.id : ''
    if (id === '') throw new NotepadFailure('`id` is required.', 'INVALID_ID', 400)
    return notes.filter((n) => n.id !== id)
  }
  if (op === 'clearDone') {
    return notes.filter((n) => !n.done)
  }
  throw new NotepadFailure('`op` must be one of: add, update, remove, clearDone.', 'INVALID_OP', 400)
}

export function apply(ctx) {
  const file = notesPath()
  let notes = loadNotes(file)

  ctx.inject(['webServer'], (serverCtx) => {
    const handleRoute = async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://localhost')
      const sub = url.pathname.startsWith(BASE_PATH) ? url.pathname.slice(BASE_PATH.length) : url.pathname
      try {
        if (!sameOrigin(req)) {
          return sendJson(res, 403, { ok: false, error: 'cross-origin request refused', code: 'CROSS_ORIGIN' })
        }
        if (sub === '/notes' || sub === '/notes/') {
          if (req.method !== 'GET') {
            res.setHeader('allow', 'GET')
            return sendJson(res, 405, { ok: false, error: 'method not allowed', code: 'METHOD_NOT_ALLOWED' })
          }
          return sendJson(res, 200, { ok: true, notes })
        }
        if (sub === '/op') {
          if (req.method !== 'POST') {
            res.setHeader('allow', 'POST')
            return sendJson(res, 405, { ok: false, error: 'method not allowed', code: 'METHOD_NOT_ALLOWED' })
          }
          const body = await readJson(req)
          const next = applyOp(notes, body)
          saveNotes(file, next)
          notes = next
          return sendJson(res, 200, { ok: true, notes })
        }
        return sendJson(res, 404, { ok: false, error: 'unknown notepad route', code: 'NOT_FOUND' })
      } catch (error) {
        if (error instanceof NotepadFailure) {
          return sendJson(res, error.status, { ok: false, error: error.message, code: error.code })
        }
        return sendJson(res, 500, { ok: false, error: describe(error), code: 'NOTEPAD_ERROR' })
      }
    }

    const dispose = serverCtx.webServer.register({
      auth: 'anonymous',
      kind: 'prefix',
      path: BASE_PATH,
      handler: handleRoute,
    })
    return () => {
      try { dispose?.() } catch { /* already disposed */ }
    }
  })
}
