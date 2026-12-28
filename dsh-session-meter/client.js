window.__ModuleLoader__.load({
  id: '@local/dsh-session-meter',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const pad2 = (value) => String(value).padStart(2, '0')

    /** Local wall-clock time of a completed reply: YYYY-MM-DD HH:mm:ss. */
    function clockText(ms) {
      const d = new Date(ms)
      return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate())
        + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds())
    }

    /** Elapsed time of a turn, e.g. 4分33秒 / 12秒. */
    function durationText(ms) {
      const total = Math.max(0, Math.round(ms / 1000))
      const hours = Math.floor(total / 3600)
      const minutes = Math.floor((total % 3600) / 60)
      const seconds = total % 60
      if (hours > 0) return hours + '小时' + minutes + '分' + seconds + '秒'
      if (minutes > 0) return minutes + '分' + seconds + '秒'
      return seconds + '秒'
    }

    const lineStyle = {
      fontSize: '12px',
      lineHeight: '16px',
      marginTop: '6px',
      color: 'var(--dsw-alias-label-secondary)',
      userSelect: 'none',
      fontVariantNumeric: 'tabular-nums',
      whiteSpace: 'nowrap',
    }

    /**
     * Rendered in `conversation.chat.turnTail`, i.e. directly after every
     * completed Turn's reply (next to the turn-cost line), not as a fixed bar
     * above the input. `turn.start` and `turn.end` are the durable turn events.
     */
    function TurnTime(props) {
      const turn = props.turn
      const start = turn && turn.start ? Number(turn.start.time) : NaN
      const end = turn && turn.end ? Number(turn.end.time) : NaN
      if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null
      return h(
        'div',
        {
          'data-session-meter': true,
          style: lineStyle,
          title: '开始 ' + clockText(start) + '，完成 ' + clockText(end),
        },
        clockText(end) + ' · 用时 ' + durationText(end - start),
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail',
          id: 'session-meter-turn-time',
          order: 15,
        }, TurnTime))
      },
    }
  },
})
