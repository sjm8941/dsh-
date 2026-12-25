/**
 * Client half of dsh-device-groups.
 *
 * Adds one navigation entry to the left sidebar ("设备分组") whose main panel
 * lists every workspace grouped by the device it lives on:
 *
 *   192.168.1.231            <- group (device IP)
 *     ├ 231_zyj-qual         <- workspace
 *     │   └ 查看205服务器…   <- session (click opens it)
 *     └ 231_zyj-OK-QLI2.1.1-linux-sdk
 *   本机（未分组）
 *
 * The grouping is computed on the Host from the workspace registry, so a new
 * remote workspace created on the same device appears under it automatically.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-device-groups',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'dsh-device-groups'
    const API = '/dsh-device-groups'
    const PANEL_ID = 'dsh-device-groups'

    const en = {
      title: 'Devices',
      loading: 'Loading…',
      refresh: 'Refresh',
      empty: 'No workspace found.',
      noSessions: 'No session in this workspace.',
      remote: 'Remote device',
      local: 'Local (ungrouped)',
      openSession: 'Open this session',
      openWorkspace: 'Open this workspace',
      sessions: '{n} sessions',
      failed: 'Failed to load workspaces',
    }

    const zh = {
      title: '设备分组',
      loading: '加载中…',
      refresh: '刷新',
      empty: '没有找到工作区。',
      noSessions: '这个工作区还没有会话。',
      remote: '远程设备',
      local: '本机（未分组）',
      openSession: '打开这个会话',
      openWorkspace: '打开这个工作区',
      sessions: '{n} 个会话',
      failed: '加载工作区失败',
    }

    function apiPath(path) {
      return path.startsWith('/') ? path : `/${path}`
    }

    function ageLabel(time) {
      if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return ''
      const seconds = Math.max(0, Math.round((Date.now() - time) / 1000))
      if (seconds < 60) return '刚刚'
      const minutes = Math.round(seconds / 60)
      if (minutes < 60) return `${minutes}分钟`
      const hours = Math.round(minutes / 60)
      if (hours < 24) return `${hours}小时`
      const days = Math.round(hours / 24)
      if (days < 30) return `${days}天`
      return `${Math.round(days / 30)}个月`
    }

    const S = {
      page: {
        display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, height: '100%',
        overflow: 'hidden', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        fontSize: '13px',
      },
      header: {
        display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px',
        borderBottom: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-module-platform)',
      },
      headerTitle: { fontWeight: 600, fontSize: '13px' },
      headerHint: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11.5px', marginLeft: 'auto' },
      button: {
        height: '24px', padding: '0 8px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary)', background: 'transparent', whiteSpace: 'nowrap',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      scroll: { flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: '8px 8px 16px' },
      group: { margin: '2px 0 10px' },
      groupHead: {
        display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 8px', borderRadius: '8px',
        cursor: 'pointer', userSelect: 'none', background: 'var(--dsw-alias-bg-module-platform)',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      caret: { color: 'var(--dsw-alias-label-tertiary)', width: '12px', textAlign: 'center' },
      groupName: { fontWeight: 600, fontSize: '12.5px' },
      groupMeta: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px', marginLeft: 'auto' },
      ws: { margin: '4px 0 2px 14px' },
      wsHead: {
        display: 'flex', alignItems: 'center', gap: '6px', padding: '5px 8px', borderRadius: '6px',
        cursor: 'pointer', userSelect: 'none',
      },
      wsName: { fontSize: '12.5px' },
      wsPath: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px' },
      session: {
        display: 'flex', alignItems: 'center', gap: '8px', padding: '5px 8px 5px 26px',
        borderRadius: '6px', cursor: 'pointer', fontSize: '12px',
      },
      dot: {
        width: '6px', height: '6px', borderRadius: '50%', flex: '0 0 auto',
        background: 'var(--dsw-alias-label-tertiary)', opacity: 0.5,
      },
      sessionTitle: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
      sessionAge: { marginLeft: 'auto', color: 'var(--dsw-alias-label-tertiary)', fontSize: '11px', whiteSpace: 'nowrap' },
      note: { color: 'var(--dsw-alias-label-tertiary)', fontSize: '11.5px', padding: '6px 10px' },
      error: {
        margin: '8px 12px', padding: '6px 8px', borderRadius: '6px', fontSize: '12px',
        color: 'var(--dsw-alias-state-error-primary)',
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent)',
      },
    }

    function onEnter(event) {
      event.currentTarget.style.background = 'var(--dsw-alias-interactive-bg-hover)'
    }

    function onLeave(event) {
      event.currentTarget.style.background = 'transparent'
    }

    function SessionRow({ session, t, onOpen }) {
      const label = session.title !== '' ? session.title : session.id.slice(-8)
      return h('div', {
        style: S.session,
        onClick: () => onOpen(session.id),
        onMouseEnter: onEnter,
        onMouseLeave: onLeave,
        title: t('openSession'),
      },
      h('span', { style: S.dot }),
      h('span', { style: S.sessionTitle }, label),
      h('span', { style: S.sessionAge }, ageLabel(session.time)))
    }

    function WorkspaceRow({ workspace, t, onOpenWorkspace, onOpenSession }) {
      const sessions = Array.isArray(workspace.sessions) ? workspace.sessions : []
      const sessionRows = sessions.map((session) => h(SessionRow, {
        key: session.id, session, t, onOpen: onOpenSession,
      }))
      return h('div', { style: S.ws },
        h('div', {
          style: S.wsHead,
          onClick: () => onOpenWorkspace(workspace.id),
          onMouseEnter: onEnter,
          onMouseLeave: onLeave,
          title: t('openWorkspace'),
        },
        h('span', null, '📁'),
        h('span', { style: S.wsName }, workspace.title),
        workspace.deviceRelative ? h('span', { style: S.wsPath }, workspace.deviceRelative) : null),
        sessions.length === 0
          ? h('div', { style: S.note }, t('noSessions'))
          : sessionRows)
    }

    function GroupBlock({ group, t, collapsed, onToggle, onOpenWorkspace, onOpenSession }) {
      const sessionCount = group.workspaces.reduce((sum, ws) => {
        return sum + (Array.isArray(ws.sessions) ? ws.sessions.length : 0)
      }, 0)
      const workspaceRows = group.workspaces.map((workspace) => h(WorkspaceRow, {
        key: workspace.id, workspace, t, onOpenWorkspace, onOpenSession,
      }))
      return h('div', { style: S.group },
        h('div', {
          style: S.groupHead,
          onClick: onToggle,
          title: group.remote ? t('remote') : t('local'),
        },
        h('span', { style: S.caret }, collapsed ? '▸' : '▾'),
        h('span', { style: S.groupName }, group.remote ? group.label : t('local')),
        h('span', { style: S.groupMeta },
          `${group.workspaces.length} · ${t('sessions', { n: String(sessionCount) })}`)),
        collapsed ? null : workspaceRows)
    }

    function DeviceGroupsPage(props) {
      const t = props.t
      const [tree, setTree] = useState(null)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [collapsed, setCollapsed] = useState({})
      const aliveRef = useRef(true)

      const load = useCallback(async () => {
        setBusy(true)
        try {
          const response = await fetch(apiPath(`${API}/tree`), { cache: 'no-store' })
          const body = await response.json().catch(() => null)
          if (!response.ok || body === null || body.ok !== true) {
            const detail = body && body.error ? `: ${body.error}` : ''
            setError(`${t('failed')} (HTTP ${response.status})${detail}`)
            return
          }
          setError('')
          setTree(body)
        } catch (failure) {
          if (aliveRef.current) {
            setError(`${t('failed')}: ${String(failure && failure.message ? failure.message : failure)}`)
          }
        } finally {
          if (aliveRef.current) setBusy(false)
        }
      }, [t])

      useEffect(() => {
        aliveRef.current = true
        void load()
        return () => { aliveRef.current = false }
      }, [load])

      const openSession = useCallback((sessionId) => {
        try {
          props.uiWorkspace.openSession(sessionId)
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        }
      }, [props.uiWorkspace])

      const openWorkspace = useCallback((workspaceId) => {
        Promise.resolve(props.uiWorkspace.openWorkspace(workspaceId)).catch((failure) => {
          if (aliveRef.current) setError(String(failure && failure.message ? failure.message : failure))
        })
      }, [props.uiWorkspace])

      const groups = tree === null || !Array.isArray(tree.groups) ? [] : tree.groups
      const blocks = groups.map((group) => h(GroupBlock, {
        key: group.key,
        group,
        t,
        collapsed: collapsed[group.key] === true,
        onToggle: () => setCollapsed((previous) => ({ ...previous, [group.key]: !(previous[group.key] === true) })),
        onOpenWorkspace: openWorkspace,
        onOpenSession: openSession,
      }))

      let body = null
      if (tree === null) body = h('div', { style: S.note }, t('loading'))
      else if (groups.length === 0) body = h('div', { style: S.note }, t('empty'))
      else body = blocks

      return h('div', { style: S.page, 'data-device-groups': true },
        h('div', { style: S.header },
          h('span', { style: S.headerTitle }, t('title')),
          h('button', {
            type: 'button', style: S.button, disabled: busy,
            onClick: () => { void load() },
          }, busy ? t('loading') : t('refresh')),
          h('span', { style: S.headerHint }, tree === null ? '' : String(groups.length))),
        error === '' ? null : h('div', { style: S.error, role: 'alert' }, error),
        h('div', { style: S.scroll }, body))
    }

    function DeviceGroupsIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 18
      return h('svg', {
        width: edge, height: edge, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true,
        style: { display: 'block' },
      },
      h('path', {
        d: 'M3 7.5A1.5 1.5 0 0 1 4.5 6h5l1.6 1.8h8.4A1.5 1.5 0 0 1 21 9.3v8.2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5v-10Z',
        stroke: 'currentColor', strokeWidth: 1.7,
      }),
      h('path', { d: 'M8 12.5h8M8 15.5h5', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-device-groups: locale')

        // A navigation row in the left sidebar (the panel list) …
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 40,
          label: () => t('title'),
          locale: NS,
        }, ({ size = 18 }) => h(DeviceGroupsIcon, { size })))

        // … and the main panel that row selects, keyed by the very same id.
        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({ t }),
        }, (props) => {
          let workspace
          try {
            workspace = ctx.get('uiWorkspace')
          } catch {
            workspace = undefined
          }
          const label = props && typeof props.t === 'function' ? props.t : t
          return h(DeviceGroupsPage, { t: label, uiWorkspace: workspace })
        }))
      },
    }
  },
})
