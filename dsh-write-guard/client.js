window.__ModuleLoader__.load({
  id: '@local/dsh-write-guard',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-write-guard'
    const API = '/dsh-write-guard/state'

    const en = {
      title: 'Write guard',
      device: 'Device writable',
      source: 'Source writable',
      deviceHint: 'Allow writing to connected devices (serial send/flash).',
      sourceHint: 'Allow modifying source code on the local or remote server.',
      readOnly: 'Read-only',
      loading: 'Loading…',
      loadFailed: 'Switch state unavailable',
      failed: 'Switch failed',
    }
    const zh = {
      title: '写入开关',
      device: '设备可写',
      source: '源码可写',
      deviceHint: '允许向已连接的设备写入（串口发送/烧录）。',
      sourceHint: '允许修改本机或服务器上的源码。',
      readOnly: '只读',
      loading: '加载中…',
      loadFailed: '无法读取开关状态',
      failed: '切换失败',
    }

    function Toggle(props) {
      const { label, hint, checked, busy, onChange } = props
      const on = checked === true
      return h('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': on,
        'aria-label': label,
        'aria-busy': busy === true,
        'aria-disabled': busy === true,
        title: hint ?? label,
        onClick: () => { if (busy !== true) onChange() },
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '5px',
          height: '24px',
          padding: '0 6px',
          borderRadius: '999px',
          border: 'none',
          background: 'transparent',
          color: on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
          fontSize: '12px',
          lineHeight: '18px',
          fontFamily: 'inherit',
          cursor: busy === true ? 'default' : 'pointer',
          opacity: busy === true ? 0.5 : 1,
          whiteSpace: 'nowrap',
        },
      },
      h('span', {
        'aria-hidden': true,
        style: {
          position: 'relative',
          display: 'inline-block',
          width: '28px',
          height: '16px',
          flex: 'none',
          borderRadius: '999px',
          background: on ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l3)',
          transition: 'background 120ms',
        },
      }, h('span', {
        style: {
          position: 'absolute',
          top: '2px',
          left: on ? '14px' : '2px',
          width: '12px',
          height: '12px',
          borderRadius: '50%',
          background: on ? 'var(--dsw-alias-label-primary-foreground)' : 'var(--dsw-alias-switch-thumb)',
          transition: 'left 120ms',
        },
      })), h('span', null, label))
    }

    function WriteGuard(props) {
      const { ctx, sessionId } = props
      const t = useMemo(() => ctx.locale.bind(NS), [ctx])
      const [state, setState] = useState({ controlled: false, device: false, source: false })
      const [phase, setPhase] = useState('loading') // loading | ready | error
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState(null)
      const lastRequest = useRef(0)

      const load = useCallback(async () => {
        if (typeof sessionId !== 'string' || sessionId === '') return
        const seq = ++lastRequest.current
        try {
          const response = await fetch(`${API}?sessionId=${encodeURIComponent(sessionId)}`, { cache: 'no-store' })
          const body = await response.json().catch(() => null)
          if (seq !== lastRequest.current) return
          if (response.ok && body && body.ok === true && body.state) {
            setState(body.state)
            setPhase('ready')
          } else {
            setPhase('error')
          }
        } catch {
          if (seq === lastRequest.current) setPhase('error')
        }
      }, [sessionId])

      useEffect(() => {
        if (typeof sessionId !== 'string' || sessionId === '') return undefined
        let alive = true
        setPhase('loading')
        setError(null)
        void load()
        return () => { alive = false; lastRequest.current++ }
      }, [load, sessionId])

      const toggle = useCallback(async (field) => {
        if (busy || typeof sessionId !== 'string' || sessionId === '') return
        setBusy(true)
        setError(null)
        const seq = ++lastRequest.current
        try {
          const response = await fetch(API, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ sessionId, [field]: !state[field] }),
          })
          const body = await response.json().catch(() => null)
          if (seq !== lastRequest.current) return
          if (response.ok && body && body.ok === true && body.state) {
            setState(body.state)
            setPhase('ready')
          } else {
            setError(t('failed'))
          }
        } catch {
          if (seq === lastRequest.current) setError(t('failed'))
        } finally {
          setBusy(false)
        }
      }, [busy, sessionId, state, t])

      if (typeof sessionId !== 'string' || sessionId === '') return null

      if (phase === 'loading') {
        return h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-tertiary)' } }, t('loading'))
      }
      if (phase === 'error') {
        return h('button', {
          type: 'button',
          role: 'alert',
          onClick: () => { setPhase('loading'); void load() },
          title: t('loadFailed'),
          style: {
            height: '24px', padding: '0 6px', border: 'none', background: 'transparent',
            color: 'var(--dsw-alias-state-error-primary)', fontSize: '12px', cursor: 'pointer', fontFamily: 'inherit',
          },
        }, t('loadFailed'))
      }

      const readOnly = state.controlled === true && !state.device && !state.source
      return h('div', {
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: '2px',
          fontSize: '12px',
          lineHeight: '18px',
          color: 'var(--dsw-alias-label-secondary)',
        },
      },
      readOnly ? h('span', { style: { color: 'var(--dsw-alias-label-tertiary)', padding: '0 4px' } }, t('readOnly')) : null,
      h(Toggle, {
        label: t('device'),
        hint: t('deviceHint'),
        checked: state.device === true,
        busy,
        onChange: () => { void toggle('device') },
      }),
      h(Toggle, {
        label: t('source'),
        hint: t('sourceHint'),
        checked: state.source === true,
        busy,
        onChange: () => { void toggle('source') },
      }),
      error ? h('span', { role: 'alert', style: { color: 'var(--dsw-alias-state-error-primary)', padding: '0 4px' } }, error) : null)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-write-guard: locale')
        // 放在输入框工具行（发送按钮左侧），避免登记在输入框下方被窗口底边裁掉。
        ctx.effect(() => ctx.slots.inject('conversation.input.right', () => ctx.slots.register({
          name: 'conversation.input.right',
          id: 'dsh-write-guard',
          order: 9,
          label: () => t('title'),
          locale: NS,
        }, (props) => h(WriteGuard, { ...props, ctx }))), 'dsh-write-guard: composer toolbar')
      },
    }
  },
})
