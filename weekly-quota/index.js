/**
 * dsh-weekly-quota — a read-only weekly allowance source for dsh-cost-meter's
 * "custom provider balance" slot.
 *
 * The allowance is a fixed amount per week (default 120 CNY). The spent part is
 * read from cost-meter's own ledger (~/.dsh/storages/cost-meter/ledger.json,
 * per-day aggregated CNY cost), so the sidebar figure is exactly
 * "amount − this week's recorded spend" and it resets every Monday 00:00.
 *
 * Nothing here writes files or calls the network: one local JSON route only.
 */
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'weekly-quota'

const DEFAULTS = {
  amount: 120,
  currency: 'CNY',
  timeZone: 'Asia/Shanghai',
  weekStartsOn: 1, // Monday
}

const ROUTE_PATH = '/weekly-quota/summary.json'
const CACHE_MS = 30_000

let cache = { at: 0, revision: null, payload: null }

function dshHome() {
  const fromEnv = process.env.DSH_HOME
  return typeof fromEnv === 'string' && fromEnv.length > 0 ? fromEnv : join(homedir(), '.dsh')
}

function ledgerPath() {
  return join(dshHome(), 'storages', 'cost-meter', 'ledger.json')
}

function localDate(timeZone) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    const now = new Date()
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  }
}

function weekdayOf(dateKey) {
  return new Date(`${dateKey}T00:00:00Z`).getUTCDay() // 0 = Sunday
}

function shiftDays(dateKey, delta) {
  const date = new Date(`${dateKey}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + delta)
  return date.toISOString().slice(0, 10)
}

function weekBounds(timeZone, weekStartsOn) {
  const today = localDate(timeZone)
  const diff = (weekdayOf(today) - weekStartsOn + 7) % 7
  const start = shiftDays(today, -diff)
  return { today, start, end: shiftDays(start, 6) }
}

function readLedger() {
  const path = ledgerPath()
  let revision = null
  try {
    const info = statSync(path)
    revision = `${info.size}:${info.mtimeMs}`
  } catch {
    return { ledger: null, revision }
  }
  try {
    return { ledger: JSON.parse(readFileSync(path, 'utf8')), revision: `${revision}` }
  } catch {
    return { ledger: null, revision: `${revision}:unreadable` }
  }
}

function summarize(config) {
  const timeZone = typeof config.timeZone === 'string' && config.timeZone ? config.timeZone : DEFAULTS.timeZone
  const weekStartsOn = Number.isInteger(config.weekStartsOn) ? config.weekStartsOn : DEFAULTS.weekStartsOn
  const amount = Number.isFinite(Number(config.amount)) ? Number(config.amount) : DEFAULTS.amount
  const currency = typeof config.currency === 'string' && config.currency ? config.currency : DEFAULTS.currency
  const { today, start, end } = weekBounds(timeZone, weekStartsOn)

  const { ledger, revision } = readLedger()
  if (cache.payload !== null && cache.revision === revision && Date.now() - cache.at < CACHE_MS) {
    return cache.payload
  }

  let spend = 0
  if (ledger && ledger.days && typeof ledger.days === 'object') {
    const fx = Number(ledger?.config?.exchangeRate) > 0 ? Number(ledger.config.exchangeRate) : 7
    for (const [dateKey, day] of Object.entries(ledger.days)) {
      if (typeof dateKey !== 'string' || dateKey < start || dateKey > end) continue
      const costCny = Number(day?.costCny ?? day?.apiCostCny)
      if (Number.isFinite(costCny)) {
        spend += costCny
        continue
      }
      const costUsd = Number(day?.cost ?? day?.apiCost)
      if (Number.isFinite(costUsd)) spend += costUsd * fx
    }
  }

  const round = (value) => Math.round(value * 10000) / 10000
  const payload = {
    ok: true,
    remaining: round(amount - spend),
    spend: round(spend),
    maxBudget: round(amount),
    unit: currency,
    currency,
    weekStart: start,
    weekEnd: end,
    today,
    updatedAt: new Date().toISOString(),
  }
  cache = { at: Date.now(), revision, payload }
  return payload
}

export function apply(ctx, config) {
  const cfg = { ...DEFAULTS, ...(config && typeof config === 'object' ? config : {}) }
  ctx.inject(['webServer'], (hostCtx) => {
    const dispose = hostCtx.webServer.register({
      kind: 'exact',
      path: ROUTE_PATH,
      handler: (req, res) => {
        let body
        try {
          body = JSON.stringify(summarize(cfg))
        } catch (error) {
          body = JSON.stringify({ ok: false, error: String(error?.message ?? error) })
        }
        try {
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
          })
          res.end(body)
        } catch {
          /* client went away */
        }
      },
    })
    return () => {
      try {
        dispose?.()
      } catch {
        /* already disposed */
      }
    }
  })
}
