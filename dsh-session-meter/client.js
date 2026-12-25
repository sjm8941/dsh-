window.__ModuleLoader__.load({
  id: '@local/dsh-session-meter',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    /**
     * Provided by apply(): returns the session's event window (an observable
     * snapshot with getSnapshot/subscribe), or null when unavailable.
     */
    let sessionEvents = null

    function formatTokens(value) {
      const n = Number(value)
      if (!Number.isFinite(n) || n <= 0) return '0'
      const trim = (x) => x.toFixed(1).replace(/\.0$/, '')
      if (n >= 1e9) return trim(n / 1e9) + 'G'
      if (n >= 1e6) return trim(n / 1e6) + 'M'
      if (n >= 1e3) return trim(n / 1e3) + 'K'
      return String(Math.round(n))
    }

    function clockText(ms) {
      const d = new Date(ms)
      const p = (v) => String(v).padStart(2, '0')
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
        + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds())
    }

    function elapsedText(from, to) {
      if (!from || to <= from) return '00:00'
      const seconds = Math.floor((to - from) / 1000)
      const minutes = Math.floor(seconds / 60)
      return String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
    }

    /**
     * Tokens of one LLM call: the same buckets the cost-meter sums (input,
     * output, cache read, cache write). Falls back to totalTokens when a usage
     * object only carries the total.
     */
    function usageOf(event) {
      const data = event && event.data
      if (!data) return 0
      const buckets = data.usage || (data.stream && (() => {
        for (let i = data.stream.length - 1; i >= 0; i--) {
          const chunk = data.stream[i] && data.stream[i].chunk
          if (chunk && chunk.type === 'usage' && chunk.usage) return chunk.usage
        }
        return null
      })())
      if (!buckets) return 0
      const sum = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
        .reduce((n, key) => n + (Number(buckets[key]) || 0), 0)
      if (sum > 0) return sum
      const total = Number(buckets.totalTokens)
      return Number.isFinite(total) && total > 0 ? total : 0
    }

    function emptyBudget() {
      return {
        seqs: new Set(),
        total: 0,
        turnTotals: new Map(),
        turnFirst: new Map(),
        turnStart: new Map(),
        lastTurn: -1,
        lastTime: 0,
      }
    }

    /** Fold one durable entry into the running budget (idempotent per event seq). */
    function foldEntry(budget, entry) {
      if (!entry || entry.type !== 'event' || !entry.event) return false
      const event = entry.event
      if (event.type === 'turn/start' && event.data) {
        const turn = event.data.turn
        if (Number.isFinite(turn) && event.time > 0) {
          const prev = budget.turnStart.get(turn)
          if (prev === undefined || event.time < prev) budget.turnStart.set(turn, event.time)
        }
        return false
      }
      if (event.type !== 'assistant/message' && event.type !== 'assistant/attempt') return false
      if (event.seq !== undefined) {
        if (budget.seqs.has(event.seq)) return false
        budget.seqs.add(event.seq)
      }
      const tokens = usageOf(event)
      if (tokens <= 0) return false
      const turn = event.data && Number.isFinite(event.data.turn) ? event.data.turn : -1
      budget.total += tokens
      budget.turnTotals.set(turn, (budget.turnTotals.get(turn) || 0) + tokens)
      const first = budget.turnFirst.get(turn)
      if (first === undefined || event.time < first) budget.turnFirst.set(turn, event.time)
      if (event.time > budget.lastTime) budget.lastTime = event.time
      if (turn > budget.lastTurn) budget.lastTurn = turn
      return true
    }

    function rebuildBudget(snapshot) {
      const budget = emptyBudget()
      const entries = snapshot && Array.isArray(snapshot.entries) ? snapshot.entries : []
      for (const entry of entries) foldEntry(budget, entry)
      return budget
    }

    function summaryOf(budget, snapshot) {
      if (budget.total <= 0) return null
      const turn = budget.lastTurn
      return {
        total: budget.total,
        turnTotal: budget.turnTotals.get(turn) || 0,
        turn,
        lastTime: budget.lastTime,
        turnStart: budget.turnStart.get(turn) || budget.turnFirst.get(turn) || 0,
        partial: snapshot.hasMore === true,
      }
    }

    function sameSummary(a, b) {
      if (a === b) return true
      if (a === null || b === null) return false
      return a.total === b.total && a.turnTotal === b.turnTotal && a.turn === b.turn
        && a.lastTime === b.lastTime && a.turnStart === b.turnStart && a.partial === b.partial
    }

    const rootStyle = {
      display: 'flex',
      justifyContent: 'flex-end',
      alignItems: 'center',
      gap: '10px',
      padding: '0 8px 2px',
      fontSize: '11.5px',
      lineHeight: '16px',
      color: 'var(--dsw-alias-label-tertiary)',
      userSelect: 'none',
      whiteSpace: 'nowrap',
      fontVariantNumeric: 'tabular-nums',
    }

    function SessionMeter(props) {
      const sessionId = props.sessionId
      const running = props.session !== undefined && props.session !== null && props.session.running === true
      const [summary, setSummary] = useState(null)
      const [now, setNow] = useState(() => Date.now())
      const budgetRef = useRef(null)

      useEffect(() => {
        if (!sessionId || sessionEvents === null) return undefined
        const source = sessionEvents(sessionId)
        if (source === null) return undefined
        budgetRef.current = null
        // A different session must not inherit the previous one's numbers.
        setSummary(null)
        let alive = true

        const applySnapshot = (snapshot) => {
          if (!alive || snapshot === undefined || snapshot === null) return
          let budget = budgetRef.current
          let next
          if (budget === null || budget.revision === undefined) {
            budget = rebuildBudget(snapshot)
            next = snapshot
          } else if (snapshot.revision === budget.revision) {
            next = null
          } else {
            const change = snapshot.change
            if (change && (change.kind === 'append' || change.kind === 'prepend')) {
              for (const entry of change.entries || []) foldEntry(budget, entry)
            } else if (change && change.kind === 'settle-assistant') {
              if (change.entry) foldEntry(budget, change.entry)
            } else {
              budget = rebuildBudget(snapshot)
            }
            next = snapshot
          }
          if (next === null) return
          budget.revision = next.revision
          budgetRef.current = budget
          const result = summaryOf(budget, next)
          setSummary((previous) => (sameSummary(previous, result) ? previous : result))
        }

        try {
          applySnapshot(source.getSnapshot())
        } catch { /* ignore malformed window */ }
        const unsubscribe = typeof source.subscribe === 'function'
          ? source.subscribe(() => {
            try {
              applySnapshot(source.getSnapshot())
            } catch { /* ignore a partially published window */ }
          })
          : null
        return () => {
          alive = false
          budgetRef.current = null
          if (unsubscribe !== null) {
            try {
              unsubscribe()
            } catch {
              /* the source may already be disposed */
            }
          }
        }
      }, [sessionId])

      // The elapsed clock only needs to tick while a turn is running; when the
      // session is idle the displayed time is the last reply time and stays put.
      useEffect(() => {
        if (!running) return undefined
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [running])

      if (!sessionId || summary === null) return null

      const timeText = running && summary.turnStart > 0
        ? '用时 ' + elapsedText(summary.turnStart, now)
        : clockText(summary.lastTime || now)

      const line = '会话 ' + formatTokens(summary.total) + ' tok'
        + ' · 本轮 ' + formatTokens(summary.turnTotal) + ' tok'
        + (running ? ' · ' + timeText : ' · 最后回复 ' + timeText)

      return h(
        'div',
        {
          'data-session-meter': true,
          style: rootStyle,
          title:
            '会话累计 ' + summary.total + ' tok，本轮 ' + summary.turnTotal + ' tok'
            + (summary.lastTime > 0 ? '，最后回复 ' + clockText(summary.lastTime) : '')
            + (summary.partial ? '。只统计当前已加载的对话历史。' : ''),
        },
        h('span', null, line),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        // The sessions service holds the durable event window the conversation
        // already retains, so reading it adds no traffic and no retention.
        try {
          ctx.inject(['sessions'], (inner) => {
            const sessions = inner.sessions ?? (typeof inner.get === 'function' ? inner.get('sessions') : undefined)
            if (!sessions || typeof sessions.binding !== 'function') return
            sessionEvents = (id) => {
              try {
                const binding = sessions.binding(id)
                return binding && binding.eventSource ? binding.eventSource : null
              } catch {
                return null
              }
            }
          })
        } catch {
          /* no sessions service yet: the meter stays hidden */
        }

        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'session-meter',
          order: 110,
        }, SessionMeter))
      },
    }
  },
})
