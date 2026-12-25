/**
 * Client half of dsh-notepad.
 *
 * A floating, draggable notepad box in the frame-wide overlay layer
 * (`shell.overlay`). Tasks live on the Host (`/dsh-notepad/notes` and
 * `/dsh-notepad/op`), so they survive reloads and restarts. The widget keeps
 * its own open/closed state and position in localStorage, and runs a 1-second
 * ticker (only while the panel is open or a reminder is pending) that raises
 * an in-panel alarm, a beep and — when the browser already granted
 * permission — a system notification for due reminders while the page stays
 * open.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-notepad',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-notepad'
    const API = '/dsh-notepad'
    const POS_KEY = 'dsh-notepad.window.v1'
    const FIRED_KEY = 'dsh-notepad.fired.v1'
    const PANEL_ID = 'dsh-notepad-panel'
    const PANEL_WIDTH = 320
    const EDGE = 8
    const MAX_FIRED = 1000

    const en = {
      title: 'Notepad',
      launcherOpen: 'Open notepad',
      launcherClose: 'Hide notepad',
      launcherLabel: 'Notepad',
      hide: 'Hide',
      dragHint: 'Drag to move',
      loading: 'Loading…',
      loadFailed: 'Could not load tasks. Check that DSH is still running, then retry.',
      retry: 'Retry',
      addPlaceholder: 'Add a task…',
      add: 'Add',
      remindAt: 'Remind at',
      empty: 'No tasks yet — add one above.',
      markDone: 'Mark as done',
      markUndone: 'Mark as not done',
      edit: 'Edit',
      save: 'Save',
      cancel: 'Cancel',
      remove: 'Delete',
      confirmRemove: 'Confirm delete',
      clearDone: 'Clear finished',
      confirmClear: 'Confirm clear',
      pendingCount: '{n} pending',
      remindChip: '⏰ {time}',
      overdue: '⏰ Due',
      alarmTitle: 'Reminder',
      alarmDismiss: 'Dismiss',
      editPlaceholder: 'Task text',
      errorPastTime: 'The reminder time has passed — pick a later time.',
      opFailed: 'Action failed. Please try again.',
      noReminder: 'No reminder',
      textRequired: 'Enter a task first.',
      editTextRequired: 'Task text cannot be empty.',
      reminderNotification: 'Notepad reminder',
      savedLocally: 'Saved on this machine',
    }
    const zh = {
      title: '记事本',
      launcherOpen: '打开记事本',
      launcherClose: '收起记事本',
      launcherLabel: '记事本',
      hide: '收起',
      dragHint: '按住拖动',
      loading: '加载中…',
      loadFailed: '加载失败，请确认 DSH 仍在运行后重试。',
      retry: '重试',
      addPlaceholder: '添加一条待办…',
      add: '添加',
      remindAt: '提醒时间',
      empty: '暂无待办，添加一条吧',
      markDone: '标记为已完成',
      markUndone: '标记为未完成',
      edit: '编辑',
      save: '保存',
      cancel: '取消',
      remove: '删除',
      confirmRemove: '再点一次删除',
      clearDone: '清除已完成',
      confirmClear: '再点一次清除',
      pendingCount: '{n} 条待办',
      remindChip: '⏰ {time}',
      overdue: '⏰ 已到点',
      alarmTitle: '提醒',
      alarmDismiss: '知道了',
      editPlaceholder: '任务内容',
      errorPastTime: '提醒时间已经过去，请选择之后的时间。',
      opFailed: '操作失败，请重试。',
      noReminder: '不提醒',
      textRequired: '先输入任务内容。',
      editTextRequired: '任务内容不能为空。',
      reminderNotification: '记事本提醒',
      savedLocally: '保存在本机',
    }

    const CSS = `
      .dnp-root * { box-sizing: border-box; }
      .dnp-root { font-family: var(--dsw-font-family); color: var(--dsw-alias-label-primary); }
      .dnp-launcher {
        position: fixed; right: 20px; bottom: 76px; z-index: 60;
        min-height: 36px; padding: 0 12px 0 10px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        border: none; border-radius: 999px; cursor: pointer; pointer-events: auto;
        background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground);
        box-shadow: var(--dsw-elevation-panel); font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap;
      }
      .dnp-launcher:hover { background: var(--dsw-alias-button-primary-hover); }
      .dnp-launcher svg { flex: none; }
      .dnp-launcher-label { pointer-events: none; }
      .dnp-sidebtn {
        display: inline-flex; align-items: center; justify-content: center; gap: 6px;
        min-height: 32px; min-width: 32px; padding: 0 10px; border: none; border-radius: var(--dsw-radius-sm);
        background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer;
        font: inherit; font-size: 12px; line-height: 18px; white-space: nowrap;
      }
      .dnp-sidebtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .dnp-sidebtn:focus-visible {
        outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 1px;
      }
      .dnp-sidebtn svg { flex: none; }
      .dnp-launcher-badge {
        position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 4px;
        display: inline-flex; align-items: center; justify-content: center;
        border-radius: 999px; background: var(--dsw-alias-state-error-primary);
        color: var(--dsw-alias-label-primary-foreground);
        font-size: 11px; line-height: 16px; font-weight: 500;
      }
      .dnp-panel {
        position: fixed; z-index: 60; width: ${PANEL_WIDTH}px; max-width: calc(100vw - 16px);
        max-height: min(72vh, 560px); display: flex; flex-direction: column; overflow: hidden;
        background: var(--dsw-alias-bg-layer-2); border-radius: var(--dsw-radius-lg);
        box-shadow: var(--dsw-elevation-prominent); pointer-events: auto;
      }
      .dnp-header {
        display: flex; align-items: center; gap: 6px; padding: 8px 6px 8px 10px; flex: none;
        border-bottom: 0.5px solid var(--dsw-alias-border-l2);
        cursor: grab; user-select: none; -webkit-user-select: none; touch-action: none;
      }
      .dnp-header:active { cursor: grabbing; }
      .dnp-grip { flex: none; display: inline-flex; color: var(--dsw-alias-label-tertiary); }
      .dnp-title { font-size: 14px; line-height: 22px; font-weight: 500; color: var(--dsw-alias-label-primary); white-space: nowrap; }
      .dnp-count { flex: 1; min-width: 0; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: right; }
      .dnp-iconbtn {
        flex: none; width: 28px; height: 28px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
        border: none; border-radius: var(--dsw-radius-sm); background: transparent; cursor: pointer;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 18px;
      }
      .dnp-iconbtn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .dnp-alarms {
        flex: none; display: flex; flex-direction: column; gap: 4px; margin: 8px 10px 0; padding: 8px 10px;
        border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-state-warn-tertiary);
        color: var(--dsw-alias-state-warn-label);
      }
      .dnp-alarm-title { font-size: 12px; line-height: 18px; font-weight: 500; }
      .dnp-alarm-row { display: flex; align-items: flex-start; gap: 8px; font-size: 12px; line-height: 18px; }
      .dnp-alarm-text { flex: 1; min-width: 0; word-break: break-word; white-space: pre-wrap; }
      .dnp-alarm-btn {
        flex: none; min-height: 24px; padding: 0 8px; border: 0.5px solid currentColor; border-radius: var(--dsw-radius-sm);
        background: transparent; color: inherit; font: inherit; font-size: 11px; cursor: pointer; white-space: nowrap;
      }
      .dnp-body { flex: 1; min-height: 0; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
      .dnp-form { display: flex; flex-direction: column; gap: 6px; }
      .dnp-form-row { display: flex; align-items: center; gap: 6px; }
      .dnp-input, .dnp-time {
        min-width: 0; min-height: 30px; padding: 0 8px; border: 0.5px solid var(--dsw-alias-border-l4);
        border-radius: var(--dsw-radius-sm); background: var(--dsw-alias-bg-layer-1);
        color: var(--dsw-alias-label-primary); font-family: inherit; font-size: 13px; line-height: 20px;
      }
      .dnp-input { flex: 1; height: 30px; }
      .dnp-input::placeholder { color: var(--dsw-alias-label-tertiary); }
      .dnp-input:focus, .dnp-time:focus { outline: none; border-color: var(--dsw-alias-state-business-primary); }
      .dnp-time { flex: 1; font-size: 12px; color-scheme: light; }
      body[data-ds-dark-theme] .dnp-time { color-scheme: dark; }
      .dnp-primary {
        flex: none; height: 30px; padding: 0 12px; border: none; border-radius: var(--dsw-radius-sm);
        background: var(--dsw-alias-button-primary-fill); color: var(--dsw-alias-label-primary-foreground);
        font: inherit; font-size: 12px; line-height: 18px; cursor: pointer; white-space: nowrap;
      }
      .dnp-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover); }
      .dnp-primary:disabled { opacity: 0.5; cursor: default; }
      .dnp-field-label { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-tertiary); flex: none; }
      .dnp-list { display: flex; flex-direction: column; gap: 0; }
      .dnp-empty { padding: 14px 4px; text-align: center; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }
      .dnp-row { display: flex; align-items: flex-start; gap: 6px; padding: 6px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l1); }
      .dnp-row:last-child { border-bottom: none; }
      .dnp-check {
        flex: none; width: 24px; height: 24px; margin: 0; padding: 0; display: inline-flex; align-items: center; justify-content: center;
        border: none; background: transparent; cursor: pointer;
      }
      .dnp-box {
        width: 16px; height: 16px; display: inline-flex; align-items: center; justify-content: center;
        border: 0.5px solid var(--dsw-alias-border-l4); border-radius: var(--dsw-radius-xs);
        background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary-foreground);
      }
      .dnp-box.is-done { border-color: var(--dsw-alias-button-primary-fill); background: var(--dsw-alias-button-primary-fill); }
      .dnp-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; padding-top: 2px; }
      .dnp-text { font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary); word-break: break-word; white-space: pre-wrap; }
      .dnp-text.is-done { color: var(--dsw-alias-label-tertiary); text-decoration: line-through; }
      .dnp-chip {
        display: inline-flex; align-items: center; width: fit-content; padding: 0 6px; border-radius: 999px;
        background: var(--dsw-alias-state-warn-tertiary); color: var(--dsw-alias-state-warn-label);
        font-size: 11px; line-height: 16px;
      }
      .dnp-chip.is-overdue { padding: 0; background: transparent; color: var(--dsw-alias-state-error-primary); }
      .dnp-chip.is-done { padding: 0; background: transparent; color: var(--dsw-alias-label-tertiary); }
      .dnp-actions { flex: none; display: flex; gap: 0; }
      .dnp-textbtn {
        min-height: 24px; padding: 0 6px; border: none; border-radius: var(--dsw-radius-xs); background: transparent;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 11px; line-height: 16px; cursor: pointer; white-space: nowrap;
      }
      .dnp-textbtn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .dnp-textbtn:disabled { opacity: 0.4; cursor: default; }
      .dnp-textbtn.is-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
      .dnp-textbtn.is-confirm { color: var(--dsw-alias-state-error-primary); }
      .dnp-error { font-size: 12px; line-height: 18px; color: var(--dsw-alias-state-error-primary); word-break: break-word; }
      .dnp-edit { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
      .dnp-edit-row { display: flex; align-items: center; gap: 6px; }
      .dnp-edit-actions { display: flex; gap: 6px; justify-content: flex-end; }
      .dnp-footer {
        flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 6px 12px; border-top: 0.5px solid var(--dsw-alias-border-l2);
        font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary);
      }
      .dnp-btn-link {
        min-height: 28px; padding: 0 8px; border: none; border-radius: var(--dsw-radius-sm); background: transparent;
        color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; cursor: pointer; white-space: nowrap;
      }
      .dnp-btn-link:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
      .dnp-btn-link:disabled { opacity: 0.4; cursor: default; }
      .dnp-btn-link.is-danger:hover:not(:disabled) { color: var(--dsw-alias-state-error-primary); }
      .dnp-btn-link.is-confirm { color: var(--dsw-alias-state-error-primary); }
      .dnp-root button:focus-visible, .dnp-root input:focus-visible {
        outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
        outline-offset: 1px;
      }
    `

    function readLS(key) {
      try {
        const raw = window.localStorage.getItem(key)
        if (raw === null) return null
        return JSON.parse(raw)
      } catch {
        return null
      }
    }

    function writeLS(key, value) {
      try { window.localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage unavailable */ }
    }

    function readFired() {
      const raw = readLS(FIRED_KEY)
      return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : [])
    }

    function saveFired(set) {
      const list = [...set]
      const capped = list.length > MAX_FIRED ? list.slice(list.length - MAX_FIRED) : list
      writeLS(FIRED_KEY, capped)
    }

    function topInset() {
      try {
        const value = getComputedStyle(document.documentElement).getPropertyValue('--dsh-frame-overlay-top')
        const px = parseFloat(value)
        return Number.isFinite(px) && px > 0 ? px : EDGE
      } catch {
        return EDGE
      }
    }

    function clampPos(pos, width, height) {
      const maxLeft = Math.max(EDGE, window.innerWidth - width - EDGE)
      const maxTop = Math.max(topInset(), window.innerHeight - height - EDGE)
      const left = Math.min(Math.max(pos.left, EDGE), maxLeft)
      const top = Math.min(Math.max(pos.top, topInset()), maxTop)
      return left === pos.left && top === pos.top ? pos : { left, top }
    }

    function readInitialState() {
      const saved = readLS(POS_KEY)
      const open = saved && typeof saved.open === 'boolean' ? saved.open : false
      let pos = saved && saved.pos && Number.isFinite(saved.pos.left) && Number.isFinite(saved.pos.top)
        ? { left: saved.pos.left, top: saved.pos.top }
        : null
      if (pos === null) {
        pos = {
          left: Math.max(EDGE, window.innerWidth - PANEL_WIDTH - 20),
          top: Math.max(EDGE, window.innerHeight - 420 - 70),
        }
      }
      return { open, pos: clampPos(pos, PANEL_WIDTH, 420) }
    }

    function pad2(n) {
      return String(n).padStart(2, '0')
    }

    function toInputValue(ms) {
      if (ms === null || ms === undefined) return ''
      const d = new Date(ms)
      return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    }

    function fromInputValue(value) {
      if (typeof value !== 'string' || value.trim() === '') return null
      const ms = new Date(value).getTime()
      return Number.isFinite(ms) ? ms : null
    }

    function formatTime(ms) {
      const d = new Date(ms)
      const now = new Date()
      const date = d.getFullYear() === now.getFullYear()
        ? `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
        : `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
      return `${date} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
    }

    function beep() {
      try {
        const AC = window.AudioContext || window.webkitAudioContext
        if (typeof AC !== 'function') return
        const audio = new AC()
        const play = (offset, freq) => {
          const osc = audio.createOscillator()
          const gain = audio.createGain()
          osc.type = 'sine'
          osc.frequency.value = freq
          gain.gain.value = 0.08
          osc.connect(gain)
          gain.connect(audio.destination)
          osc.start(audio.currentTime + offset)
          osc.stop(audio.currentTime + offset + 0.18)
        }
        play(0, 880)
        play(0.25, 880)
        play(0.5, 1175)
        setTimeout(() => { try { audio.close() } catch { /* ignore */ } }, 1500)
      } catch {
        /* audio blocked or unavailable */
      }
    }

    function systemNotify(title, items) {
      try {
        const N = window.Notification
        if (typeof N !== 'function' || N.permission !== 'granted') return
        for (const item of items) new N(title, { body: item.text, tag: item.key })
      } catch {
        /* notifications unavailable */
      }
    }

    function SidebarButton(props) {
      const t = props.t
      const wide = props.wide !== false
      return h('button', {
        type: 'button',
        className: 'dnp-sidebtn',
        'aria-label': t('launcherOpen'),
        title: t('launcherOpen'),
        onClick: () => {
          window.dispatchEvent(new Event('dsh-notepad:toggle'))
        },
      },
      h('svg', { viewBox: '0 0 24 24', width: 18, height: 18, 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('rect', { x: 5, y: 4, width: 14, height: 16, rx: 2 }),
        h('path', { d: 'M8.5 9h7M8.5 13h7M8.5 17h4' })),
      wide ? h('span', null, t('launcherLabel')) : null)
    }

    function Notepad(props) {
      const t = props.t
      const tRef = useRef(t)
      tRef.current = t
      const Portal = typeof props.useDocumentPortal === 'function' ? props.useDocumentPortal() : null

      const initial = useRef(null)
      if (initial.current === null) initial.current = readInitialState()

      const [notes, setNotes] = useState([])
      const [loaded, setLoaded] = useState('loading') // loading | ready | error
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [open, setOpen] = useState(initial.current.open)
      const [pos, setPos] = useState(initial.current.pos)
      const [draftText, setDraftText] = useState('')
      const [draftTime, setDraftTime] = useState('')
      const [editing, setEditing] = useState(null) // { id, text, time }
      const [confirming, setConfirming] = useState(null) // note id | 'clear' | null
      const [ringing, setRinging] = useState([]) // [{ key, id, text }]
      const [now, setNow] = useState(() => Date.now())

      const panelRef = useRef(null)
      const launcherRef = useRef(null)
      const addInputRef = useRef(null)
      const dragRef = useRef(null)
      const firedRef = useRef(null)
      if (firedRef.current === null) firedRef.current = readFired()

      const persistWindow = useCallback((nextOpen, nextPos) => {
        writeLS(POS_KEY, { open: nextOpen, pos: nextPos })
      }, [])

      const load = useCallback(async () => {
        setLoaded('loading')
        setError('')
        try {
          const response = await fetch(`${API}/notes`, { cache: 'no-store' })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true && Array.isArray(body.notes)) {
            setNotes(body.notes)
            setLoaded('ready')
          } else {
            setLoaded('error')
            setError(tRef.current('loadFailed'))
          }
        } catch {
          setLoaded('error')
          setError(tRef.current('loadFailed'))
        }
      }, [])

      useEffect(() => {
        void load()
      }, [load])

      // Returns the new notes list on success, or null on failure.
      const callOp = useCallback(async (payload) => {
        setBusy(true)
        setError('')
        setConfirming(null)
        try {
          const response = await fetch(`${API}/op`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(payload),
          })
          const body = await response.json().catch(() => null)
          if (response.ok && body && body.ok === true && Array.isArray(body.notes)) {
            setNotes(body.notes)
            setLoaded('ready')
            return body.notes
          }
          setError(tRef.current('opFailed'))
          return null
        } catch {
          setError(tRef.current('opFailed'))
          return null
        } finally {
          setBusy(false)
        }
      }, [])

      const pruneFired = useCallback((predicate) => {
        const fired = firedRef.current
        let changed = false
        for (const key of [...fired]) {
          if (predicate(key)) {
            fired.delete(key)
            changed = true
          }
        }
        if (changed) saveFired(fired)
      }, [])

      // ---- reminder ticker -------------------------------------------------
      const hasPendingReminder = useMemo(
        () => notes.some((n) => !n.done && n.remindAt !== null && n.remindAt !== undefined),
        [notes],
      )

      useEffect(() => {
        if (!open && !hasPendingReminder) return
        const id = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(id)
      }, [open, hasPendingReminder])

      useEffect(() => {
        if (loaded !== 'ready') return
        const fired = firedRef.current
        const due = []
        let changed = false
        for (const note of notes) {
          if (note.done === true || note.remindAt === null || note.remindAt === undefined) continue
          if (note.remindAt > now) continue
          const key = `${note.id}:${note.remindAt}`
          if (fired.has(key)) continue
          fired.add(key)
          changed = true
          due.push({ key, id: note.id, text: note.text })
        }
        if (changed) saveFired(fired)
        if (due.length === 0) return
        setRinging((prev) => {
          const known = new Set(prev.map((r) => r.key))
          const add = due.filter((d) => !known.has(d.key))
          return add.length === 0 ? prev : [...prev, ...add]
        })
        setOpen(true)
        beep()
        systemNotify(tRef.current('reminderNotification'), due)
      }, [now, notes, loaded])

      // ---- focus & geometry -------------------------------------------------
      useEffect(() => {
        if (open) {
          const el = addInputRef.current
          if (el) el.focus({ preventScroll: true })
        } else {
          const el = launcherRef.current
          if (el) el.focus({ preventScroll: true })
        }
      }, [open])

      useEffect(() => {
        function onResize() {
          const el = panelRef.current
          const width = el ? el.offsetWidth : PANEL_WIDTH
          const height = el ? el.offsetHeight : 320
          setPos((prev) => clampPos(prev, width, height))
        }
        window.addEventListener('resize', onResize)
        return () => window.removeEventListener('resize', onResize)
      }, [])

      useEffect(() => {
        if (!open) return
        const el = panelRef.current
        if (!el) return
        setPos((prev) => clampPos(prev, el.offsetWidth, el.offsetHeight))
      }, [open, notes.length, ringing.length])

      const toggleOpen = useCallback(() => {
        setConfirming(null)
        setOpen((prev) => {
          const next = !prev
          persistWindow(next, pos)
          return next
        })
      }, [persistWindow, pos])

      useEffect(() => {
        const onToggle = () => toggleOpen()
        window.addEventListener('dsh-notepad:toggle', onToggle)
        return () => window.removeEventListener('dsh-notepad:toggle', onToggle)
      }, [toggleOpen])

      const startDrag = useCallback((event) => {
        if (event.button !== 0) return
        const target = event.target
        if (target && typeof target.closest === 'function' && target.closest('button, input, select, textarea, a')) return
        const el = panelRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        dragRef.current = {
          pointerId: event.pointerId,
          dx: event.clientX - rect.left,
          dy: event.clientY - rect.top,
          width: rect.width,
          height: rect.height,
        }
        try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ignore */ }
        event.preventDefault()
      }, [])

      const moveDrag = useCallback((event) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const next = clampPos(
          { left: event.clientX - drag.dx, top: event.clientY - drag.dy },
          drag.width,
          drag.height,
        )
        setPos((prev) => (prev.left === next.left && prev.top === next.top ? prev : next))
      }, [])

      const endDrag = useCallback((event) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ignore */ }
        const el = panelRef.current
        if (!el) return
        const rect = el.getBoundingClientRect()
        const next = { left: Math.round(rect.left), top: Math.round(rect.top) }
        setPos(next)
        persistWindow(true, next)
      }, [persistWindow])

      // ---- task actions ---------------------------------------------------
      const addTask = useCallback(async () => {
        if (busy || loaded !== 'ready') return
        const text = draftText.trim()
        if (text === '') {
          setError(t('textRequired'))
          return
        }
        const remindAt = fromInputValue(draftTime)
        if (remindAt !== null && remindAt <= Date.now()) {
          setError(t('errorPastTime'))
          return
        }
        const next = await callOp({ op: 'add', text, remindAt })
        if (next !== null) {
          setDraftText('')
          setDraftTime('')
        }
      }, [busy, loaded, draftText, draftTime, callOp, t])

      const toggleDone = useCallback(async (note) => {
        const next = await callOp({ op: 'update', id: note.id, patch: { done: !note.done } })
        if (next !== null) {
          setRinging((prev) => prev.filter((r) => r.id !== note.id))
        }
      }, [callOp])

      const removeTask = useCallback(async (note) => {
        const next = await callOp({ op: 'remove', id: note.id })
        if (next !== null) {
          pruneFired((key) => key.startsWith(`${note.id}:`))
          setRinging((prev) => prev.filter((r) => r.id !== note.id))
          setEditing((prev) => (prev && prev.id === note.id ? null : prev))
        }
      }, [callOp, pruneFired])

      const clearDone = useCallback(async () => {
        const next = await callOp({ op: 'clearDone' })
        if (next !== null) {
          setEditing(null)
          const remaining = new Set(next.map((n) => n.id))
          pruneFired((key) => !remaining.has(key.slice(0, key.lastIndexOf(':'))))
          setRinging((prev) => prev.filter((r) => remaining.has(r.id)))
        }
      }, [callOp, pruneFired])

      const beginEdit = useCallback((note) => {
        setConfirming(null)
        setEditing({ id: note.id, text: note.text, time: toInputValue(note.remindAt) })
        setError('')
      }, [])

      const saveEdit = useCallback(async () => {
        if (!editing) return
        const text = editing.text.trim()
        if (text === '') {
          setError(t('editTextRequired'))
          return
        }
        const remindAt = fromInputValue(editing.time)
        const previous = notes.find((n) => n.id === editing.id)
        if (remindAt !== null) {
          const unchanged = previous !== undefined && previous.remindAt === remindAt
          if (!unchanged && remindAt <= Date.now()) {
            setError(t('errorPastTime'))
            return
          }
        }
        const remindChanged = previous === undefined || previous.remindAt !== remindAt
        const next = await callOp({ op: 'update', id: editing.id, patch: { text, remindAt } })
        if (next !== null) {
          if (remindChanged) pruneFired((key) => key.startsWith(`${editing.id}:`))
          setRinging((prev) => prev.filter((r) => r.id !== editing.id))
          setEditing(null)
        }
      }, [editing, notes, callOp, t, pruneFired])

      const dismissAlarm = useCallback((key) => {
        setRinging((prev) => prev.filter((r) => r.key !== key))
      }, [])

      const pendingCount = useMemo(() => notes.filter((n) => !n.done).length, [notes])
      const doneCount = notes.length - pendingCount

      const launcher = h('button', {
        ref: launcherRef,
        type: 'button',
        className: 'dnp-launcher',
        'aria-label': open ? t('launcherClose') : t('launcherOpen'),
        'aria-expanded': open,
        'aria-controls': open ? PANEL_ID : undefined,
        title: open ? t('launcherClose') : t('launcherOpen'),
        onClick: toggleOpen,
      },
      h('svg', { viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('rect', { x: 5, y: 4, width: 14, height: 16, rx: 2 }),
        h('path', { d: 'M8.5 9h7M8.5 13h7M8.5 17h4' })),
      h('span', { className: 'dnp-launcher-label' }, t('launcherLabel')),
      pendingCount > 0 ? h('span', { className: 'dnp-launcher-badge', 'aria-hidden': true }, String(pendingCount)) : null)

      const rootWithLauncher = (extra) => {
        const content = h('div', { className: 'dnp-root', style: { pointerEvents: 'none' } },
          h('style', null, CSS),
          extra,
          launcher)
        return Portal ? h(Portal, null, content) : content
      }

      if (!open) {
        return rootWithLauncher(null)
      }

      const alarms = ringing.length > 0
        ? h('div', { className: 'dnp-alarms', role: 'alert' },
          h('div', { className: 'dnp-alarm-title' }, `⏰ ${t('alarmTitle')}`),
          ...ringing.map((item) => h('div', { className: 'dnp-alarm-row', key: item.key },
            h('span', { className: 'dnp-alarm-text' }, item.text),
            h('button', {
              type: 'button',
              className: 'dnp-alarm-btn',
              'aria-label': `${t('alarmDismiss')}: ${item.text}`,
              onClick: () => dismissAlarm(item.key),
            }, t('alarmDismiss')))))
        : null

      const body = []
      body.push(h('div', { className: 'dnp-form', key: 'form' },
        h('div', { className: 'dnp-form-row' },
          h('input', {
            ref: addInputRef,
            type: 'text',
            className: 'dnp-input',
            value: draftText,
            placeholder: t('addPlaceholder'),
            'aria-label': t('addPlaceholder'),
            autoComplete: 'off',
            maxLength: 500,
            onChange: (event) => { setDraftText(event.target.value); if (error) setError('') },
            onKeyDown: (event) => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                event.preventDefault()
                void addTask()
              }
            },
          }),
          h('button', {
            type: 'button',
            className: 'dnp-primary',
            disabled: busy || loaded !== 'ready',
            onClick: () => { void addTask() },
          }, t('add'))),
        h('div', { className: 'dnp-form-row' },
          h('span', { className: 'dnp-field-label' }, t('remindAt')),
          h('input', {
            type: 'datetime-local',
            className: 'dnp-time',
            value: draftTime,
            'aria-label': t('remindAt'),
            onChange: (event) => { setDraftTime(event.target.value); if (error) setError('') },
          }),
          draftTime !== ''
            ? h('button', {
                type: 'button',
                className: 'dnp-textbtn',
                onClick: () => setDraftTime(''),
              }, t('noReminder'))
            : null)))

      if (error !== '') {
        body.push(h('div', { className: 'dnp-error', role: 'alert', key: 'error' }, error))
      }

      if (loaded === 'loading') {
        body.push(h('div', { className: 'dnp-empty', key: 'loading' }, t('loading')))
      } else if (loaded === 'error') {
        body.push(h('div', { className: 'dnp-empty', key: 'load-error' },
          h('button', { type: 'button', className: 'dnp-btn-link', onClick: () => { void load() } }, t('retry'))))
      } else if (notes.length === 0) {
        body.push(h('div', { className: 'dnp-empty', key: 'empty' }, t('empty')))
      } else {
        const rows = notes.map((note) => {
          if (editing && editing.id === note.id) {
            return h('div', { className: 'dnp-row', key: note.id },
              h('div', { className: 'dnp-edit' },
                h('input', {
                  type: 'text',
                  className: 'dnp-input',
                  value: editing.text,
                  placeholder: t('editPlaceholder'),
                  'aria-label': t('editPlaceholder'),
                  autoComplete: 'off',
                  maxLength: 500,
                  onChange: (event) => setEditing((prev) => (prev ? { ...prev, text: event.target.value } : prev)),
                  onKeyDown: (event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      void saveEdit()
                    } else if (event.key === 'Escape') {
                      event.stopPropagation()
                      setEditing(null)
                    }
                  },
                }),
                h('div', { className: 'dnp-edit-row' },
                  h('span', { className: 'dnp-field-label' }, t('remindAt')),
                  h('input', {
                    type: 'datetime-local',
                    className: 'dnp-time',
                    value: editing.time,
                    'aria-label': t('remindAt'),
                    onChange: (event) => setEditing((prev) => (prev ? { ...prev, time: event.target.value } : prev)),
                  })),
                h('div', { className: 'dnp-edit-actions' },
                  h('button', { type: 'button', className: 'dnp-btn-link', disabled: busy, onClick: () => setEditing(null) }, t('cancel')),
                  h('button', { type: 'button', className: 'dnp-primary', disabled: busy, onClick: () => { void saveEdit() } }, t('save')))))
          }
          const overdue = !note.done && note.remindAt !== null && note.remindAt !== undefined && note.remindAt <= now
          const chip = note.remindAt !== null && note.remindAt !== undefined
            ? h('span', {
                className: `dnp-chip${note.done ? ' is-done' : overdue ? ' is-overdue' : ''}`,
              }, overdue ? `${t('overdue')} · ${formatTime(note.remindAt)}` : t('remindChip', { time: formatTime(note.remindAt) }))
            : null
          const armed = confirming === note.id
          return h('div', { className: 'dnp-row', key: note.id },
            h('button', {
              type: 'button',
              role: 'checkbox',
              'aria-checked': note.done === true,
              'aria-label': `${t(note.done ? 'markUndone' : 'markDone')}: ${note.text}`,
              className: 'dnp-check',
              disabled: busy,
              onClick: () => { if (!busy) void toggleDone(note) },
            }, h('span', { className: `dnp-box${note.done ? ' is-done' : ''}`, 'aria-hidden': true }, note.done
              ? h('svg', { viewBox: '0 0 12 12', width: 10, height: 10 },
                  h('path', { d: 'M2 6.2l2.6 2.6L10 3.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round' }))
              : null)),
            h('div', { className: 'dnp-main' },
              h('span', { className: `dnp-text${note.done ? ' is-done' : ''}` }, note.text),
              chip),
            h('div', { className: 'dnp-actions' },
              h('button', {
                type: 'button',
                className: 'dnp-textbtn',
                'aria-label': `${t('edit')}: ${note.text}`,
                disabled: busy,
                onClick: () => beginEdit(note),
              }, t('edit')),
              h('button', {
                type: 'button',
                className: `dnp-textbtn is-danger${armed ? ' is-confirm' : ''}`,
                'aria-label': `${t(armed ? 'confirmRemove' : 'remove')}: ${note.text}`,
                disabled: busy,
                onClick: () => {
                  if (busy) return
                  if (armed) void removeTask(note)
                  else setConfirming(note.id)
                },
              }, t(armed ? 'confirmRemove' : 'remove'))))
        })
        body.push(h('div', { className: 'dnp-list', key: 'list' }, ...rows))
      }

      const clearArmed = confirming === 'clear'
      const panel = h('div', {
        ref: panelRef,
        id: PANEL_ID,
        className: 'dnp-panel',
        role: 'region',
        'aria-label': t('title'),
        style: { left: `${pos.left}px`, top: `${pos.top}px` },
        onKeyDown: (event) => {
          if (event.key === 'Escape' && editing === null) {
            event.stopPropagation()
            toggleOpen()
          }
        },
      },
      h('div', {
        className: 'dnp-header',
        title: t('dragHint'),
        onPointerDown: startDrag,
        onPointerMove: moveDrag,
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
      },
        h('span', { className: 'dnp-grip', 'aria-hidden': true },
          h('svg', { viewBox: '0 0 10 16', width: 8, height: 14, fill: 'currentColor' },
            h('circle', { cx: 2.5, cy: 3, r: 1.1 }), h('circle', { cx: 7.5, cy: 3, r: 1.1 }),
            h('circle', { cx: 2.5, cy: 8, r: 1.1 }), h('circle', { cx: 7.5, cy: 8, r: 1.1 }),
            h('circle', { cx: 2.5, cy: 13, r: 1.1 }), h('circle', { cx: 7.5, cy: 13, r: 1.1 }))),
        h('span', { className: 'dnp-title' }, t('title')),
        h('span', { className: 'dnp-count' }, t('pendingCount', { n: pendingCount })),
        h('button', {
          type: 'button',
          className: 'dnp-iconbtn',
          'aria-label': t('hide'),
          title: t('hide'),
          onClick: toggleOpen,
        }, h('svg', { viewBox: '0 0 12 12', width: 12, height: 12, 'aria-hidden': true, fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }, h('path', { d: 'M2 6h8' })))),
      alarms,
      h('div', { className: 'dnp-body' }, ...body),
      h('div', { className: 'dnp-footer' },
        h('span', null, t('savedLocally')),
        h('button', {
          type: 'button',
          className: `dnp-btn-link is-danger${clearArmed ? ' is-confirm' : ''}`,
          disabled: busy || doneCount === 0,
          onClick: () => {
            if (busy || doneCount === 0) return
            if (clearArmed) void clearDone()
            else setConfirming('clear')
          },
        }, t(clearArmed ? 'confirmClear' : 'clearDone'))))

      return rootWithLauncher(panel)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-notepad: locale')
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'dsh-notepad',
          order: 60,
          label: () => t('title'),
          locale: NS,
        }, Notepad)), 'dsh-notepad: overlay widget')
        ctx.effect(() => ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'dsh-notepad',
          order: 5,
          label: () => t('title'),
          locale: NS,
        }, SidebarButton)), 'dsh-notepad: sidebar entry')
      },
    }
  },
})
