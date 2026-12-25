/**
 * Device groups (Host half).
 *
 * DSH keeps remote workspaces on disk under
 *   $DSH_HOME/remote-workspaces/<ip>-<user>-<port>/<directory>
 * and registers every workspace (local and remote) in
 *   $DSH_HOME/storages/workspace.json
 * so the device a workspace belongs to is recoverable without asking anybody:
 * it is the IP segment of that path. Session titles come from the persisted
 * projection cache ($DSH_HOME/storages/session_projcache/sessions/<id>.json),
 * read through an mtime cache so the page stays cheap.
 *
 * This half only reads files and serves one read-only JSON route.
 */
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'

const BASE_PATH = '/dsh-device-groups'
const LOCAL_KEY = 'local'

function dshHome() {
  const fromEnv = typeof process.env.DSH_HOME === 'string' ? process.env.DSH_HOME.trim() : ''
  return fromEnv === '' ? join(homedir(), '.dsh') : fromEnv
}

function readJsonFile(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** `192.168.1.231-root-22` -> `192.168.1.231`; anything else keeps the first token. */
function ipOfSegment(segment) {
  const dash = segment.indexOf('-')
  return dash > 0 ? segment.slice(0, dash) : segment
}

/**
 * Workspace path -> device. A remote workspace lives under
 * `.../remote-workspaces/<segment>/...`; every other path is a local directory.
 */
function deviceOf(path) {
  const parts = String(path || '').split(/[\\/]+/)
  for (let i = 0; i < parts.length - 1; i++) {
    if (parts[i] === 'remote-workspaces') {
      const segment = parts[i + 1]
      if (segment === undefined || segment === '') break
      const ip = ipOfSegment(segment)
      return {
        key: `ip:${ip}`,
        label: ip,
        remote: true,
        segment,
        // The directory after the machine segment, e.g. `/mnt/qual`.
        relative: parts.slice(i + 2).join('/'),
      }
    }
  }
  return { key: LOCAL_KEY, label: '', remote: false, segment: '', relative: '' }
}

/** Numeric timestamps worth showing as "last activity", most specific first. */
function timeOf(record) {
  const identity = record?.identity ?? {}
  const candidates = [identity.lastActivityAt, identity.updatedAt, record?.updatedAt, identity.createdAt]
  for (const value of candidates) {
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) return value
  }
  return null
}

const sessionCache = new Map()

function sessionMeta(sessionId) {
  const file = join(dshHome(), 'storages', 'session_projcache', 'sessions', `${sessionId}.json`)
  let stat
  try {
    stat = statSync(file)
  } catch {
    return { title: '', time: null }
  }
  const cached = sessionCache.get(sessionId)
  if (cached !== undefined && cached.mtimeMs === stat.mtimeMs) return cached.meta
  const json = readJsonFile(file)
  const record = json?.record
  const meta = {
    title: typeof record?.rows?.title?.val === 'string' ? record.rows.title.val : '',
    time: timeOf(record),
  }
  sessionCache.set(sessionId, { mtimeMs: stat.mtimeMs, meta })
  return meta
}

function buildTree() {
  const registry = readJsonFile(join(dshHome(), 'storages', 'workspace.json'))
  const table = registry?.tables?.workspaces ?? {}
  const listed = registry?.global?.workspaceIds ?? []
  const ids = (Array.isArray(listed) && listed.length > 0 ? listed : Object.keys(table))
    .filter((id) => table[id] !== undefined)

  const groups = new Map()
  for (const workspaceId of ids) {
    const record = table[workspaceId]
    if (record === undefined) continue
    const device = deviceOf(record.path)
    let group = groups.get(device.key)
    if (group === undefined) {
      group = { key: device.key, label: device.label, remote: device.remote, workspaces: [] }
      groups.set(device.key, group)
    }
    const sessionIds = Array.isArray(record.sessionIds) ? record.sessionIds : []
    const sessions = sessionIds.map((sessionId) => {
      const meta = sessionMeta(sessionId)
      return { id: sessionId, title: meta.title, time: meta.time }
    }).sort((a, b) => (b.time ?? 0) - (a.time ?? 0))

    group.workspaces.push({
      id: workspaceId,
      title: typeof record.title === 'string' && record.title !== '' ? record.title : device.relative || workspaceId,
      path: record.path,
      deviceRelative: device.relative,
      updatedAt: typeof record.updatedAt === 'string' ? record.updatedAt : '',
      sessions,
    })
  }

  const list = [...groups.values()].map((group) => ({
    ...group,
    workspaces: group.workspaces.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
  }))
  list.sort((a, b) => {
    if (a.remote !== b.remote) return a.remote ? -1 : 1
    return a.label.localeCompare(b.label, 'en', { numeric: true })
  })
  return {
    ok: true,
    generatedAt: Date.now(),
    home: dshHome(),
    remoteRoot: join(dshHome(), 'remote-workspaces') + sep,
    groups: list,
  }
}

function sameOrigin(request) {
  const headers = request.headers ?? {}
  if (headers['sec-fetch-site'] === 'cross-site') return false
  const origin = headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === headers.host
  } catch {
    return false
  }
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

export function apply(ctx) {
  ctx.inject(['webServer'], (serverCtx) => {
    serverCtx.webServer.register({
      auth: 'anonymous',
      kind: 'prefix',
      path: BASE_PATH,
      handler(req, res) {
        const url = new URL(req.url ?? '/', 'http://localhost')
        const sub = url.pathname.startsWith(BASE_PATH) ? url.pathname.slice(BASE_PATH.length) : url.pathname
        if (!sameOrigin(req)) {
          sendJson(res, 403, { ok: false, error: 'cross-origin request refused' })
          return
        }
        if (sub !== '/tree') {
          sendJson(res, 404, { ok: false, error: 'unknown device-groups route' })
          return
        }
        if (req.method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'method not allowed' })
          return
        }
        try {
          sendJson(res, 200, buildTree())
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String(error && error.message ? error.message : error) })
        }
      },
    })
  })
}
