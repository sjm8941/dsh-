/**
 * Client half of dsh-serial.
 *
 * A PuTTY/SecureCRT-style serial terminal in the right sidebar (and the card
 * that opens it on the start page). Keystrokes go to the port as raw bytes;
 * received bytes go through a VT100-style screen model (cursor, SGR colors,
 * clear/erase, scrollback) drawn on a white 24-row screen. The column count
 * follows the pane width, and the 10,000-line scrollback is rendered through
 * a small visible window so large logs stay cheap.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-serial',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'dsh-serial'
    const API = '/dsh-serial'
    const DEFAULT_COLS = 80
    const DEFAULT_ROWS = 24
    const SB_CAP = 10000
    const LINE_H = 19
    const PAD_X = 10
    const PAD_Y = 8
    const SESSION_STORE_KEY = 'dsh-serial.sessions.v1'
    const LOG_PREFS_KEY = 'dsh-serial.logprefs.v1'
    const REMEMBER_PASS_KEY = 'dsh-serial.rememberpass.v1'
    const FG = '#1a1a1a'
    const BG = '#ffffff'
    // Background of a cell inside the current mouse selection.
    const SEL_BG = 'rgba(30, 108, 217, 0.28)'
    // ANSI 16 colors on a white background: normal colors darkened for
    // contrast, bright colors kept readable. 8..15 stay as the bright set.
    const PALETTE = [
      '#000000', '#b00000', '#007a3d', '#8a6d00', '#0050b0', '#8a008a', '#007a85', '#555555',
      '#555555', '#d00000', '#009e50', '#a67c00', '#1e6fd9', '#a41aa4', '#0099a8', '#8c8c8c',
    ]

    const en = {
      title: 'Serial port',
      guideDescription: 'Serial terminal: open a port, type directly into the device, and see its output.',
      port: 'Port',
      baudRate: 'Baud',
      refresh: 'Refresh',
      connect: 'Connect',
      disconnect: 'Disconnect',
      connecting: 'Opening…',
      connected: 'Connected',
      disconnected: 'Not connected',
      noPorts: 'No serial ports reported.',
      loading: 'Loading…',
      clear: 'Clear',
      localEcho: 'Echo',
      on: 'on',
      off: 'off',
      enter: 'Enter',
      modeSerial: 'Serial',
      modeSsh: 'SSH',
      mode: 'Mode',
      sshDisconnected: 'SSH not connected',
      sshHost: 'Host',
      sshPort: 'Port',
      sshUser: 'User',
      sshPass: 'Password',
      sshKey: 'Key file or PEM (optional)',
      sshConnecting: 'Connecting…',
      sshConnect: 'SSH connect',
      sshDisconnect: 'Disconnect',
      sshTitle: 'SSH terminal',
      newTab: 'New tab',
      session: 'Saved',
      sessionManual: '— Manual —',
      sessionName: 'Name this connection',
      sessionSave: 'Save',
      sessionDelete: 'Delete',
      sessionConnect: 'Connect',
      sessionEmpty: 'No saved connections yet',
      sessionHint: 'Saved here in this browser (no passwords). Pick one to apply it and connect.',
      sessionNeedPassword: 'Settings applied. Type the password, then click Connect.',
      sessionSaved: 'Saved "{name}"',
      sessionRemember: 'Remember password',
      sessionRememberNote: 'Stored as plain text in this browser only. Use it only on your own machine.',
      sessionRememberOn: 'Password saved — picking this entry connects directly.',
      sessionNote: 'Stored in this browser only; passwords are never saved',
      log: 'Log',
      logFolder: 'Log folder',
      logFolderPlaceholder: 'Click Browse to choose a folder',
      logChoose: 'Browse…',
      logFile: 'File name',
      logStart: 'Start log',
      logStop: 'Stop log',
      logSaving: 'Saving to {path} ({bytes} bytes)',
      logChooseFirst: 'Choose a log folder first (Browse…).',
      logNameRequired: 'Enter the log file name first.',
      terminal: 'Serial terminal',
      focusHint: 'Click the terminal, then type. Drag to select, Ctrl+C copies, Ctrl+V pastes.',
      sendFailed: 'Send failed',
      actionFailed: 'Action failed',
      refreshFailed: 'Could not list serial ports',
      stats: '{port} @ {baud} · 8N1 · {state} · RX {rx} / TX {tx}',
    }
    const zh = {
      title: '串口工具',
      guideDescription: '串口终端：打开端口后直接按键发送，并显示设备输出。',
      port: '端口',
      baudRate: '波特率',
      refresh: '刷新',
      connect: '连接',
      disconnect: '断开',
      connecting: '打开中…',
      connected: '已连接',
      disconnected: '未连接',
      noPorts: '没有可用的串口。',
      loading: '加载中…',
      clear: '清屏',
      localEcho: '回显',
      on: '开',
      off: '关',
      enter: '回车',
      modeSerial: '串口',
      modeSsh: 'SSH',
      mode: '模式',
      sshDisconnected: 'SSH 未连接',
      sshHost: '主机',
      sshPort: '端口',
      sshUser: '用户',
      sshPass: '密码',
      sshKey: '私钥路径或 PEM（可选）',
      sshConnecting: '连接中…',
      sshConnect: 'SSH 连接',
      sshDisconnect: '断开',
      sshTitle: 'SSH 终端',
      newTab: '新建标签',
      session: '已存连接',
      sessionManual: '— 手动输入 —',
      sessionName: '给这条连接起个名字',
      sessionSave: '保存',
      sessionDelete: '删除',
      sessionConnect: '连接',
      sessionEmpty: '还没有保存的连接',
      sessionHint: '保存在本机浏览器（不含密码）。选中即套用参数并连接。',
      sessionNeedPassword: '参数已填好，输入密码后点「连接」。',
      sessionSaved: '已保存「{name}」',
      sessionRemember: '记住密码',
      sessionRememberNote: '密码会以明文保存在本机浏览器里，只在自己的电脑上用。',
      sessionRememberOn: '已含密码，选中即直接连接。',
      sessionNote: '只保存在本机浏览器，不保存密码',
      log: '日志',
      logFolder: '日志文件夹',
      logFolderPlaceholder: '点「选择…」选一个文件夹',
      logChoose: '选择…',
      logFile: '文件名',
      logStart: '开始记录',
      logStop: '停止记录',
      logSaving: '正在保存到 {path}（已写入 {bytes} 字节）',
      logChooseFirst: '请先选择日志文件夹（点「选择…」）。',
      logNameRequired: '请先填写日志文件名。',
      terminal: '串口终端',
      focusHint: '点击终端后按键直接发送。按住鼠标拖动选中，Ctrl+C 复制，Ctrl+V 粘贴。',
      sendFailed: '发送失败',
      actionFailed: '操作失败',
      refreshFailed: '无法列出串口',
      stats: '{port} @ {baud} · 8N1 · {state} · RX {rx} / TX {tx}',
    }

    function apiPath(path) {
      // Same-origin, root-relative: the Host route is /dsh-serial/... both in
      // the Web UI and under the Desktop shell's dsh-app://app/ page, whose
      // protocol handler forwards non-static paths to the Host unchanged.
      return path.startsWith('/') ? path : `/${path}`
    }

    function portLabel(port) {
      const name = port.friendlyName && port.friendlyName !== port.path ? port.friendlyName : ''
      return name ? `${port.path} — ${name}` : port.path
    }

    /**
     * Saved connection profiles (like SecureCRT sessions), stored in this
     * browser's localStorage for the panel's origin. Passwords are never
     * written; serial port/baud and SSH host/port/user/key path are kept.
     */
    function loadSavedSessions() {
      try {
        const raw = window.localStorage.getItem(SESSION_STORE_KEY)
        if (raw === null || raw === '') return []
        const parsed = JSON.parse(raw)
        if (!Array.isArray(parsed)) return []
        return parsed.filter((item) => item && typeof item === 'object'
          && typeof item.id === 'string' && typeof item.name === 'string')
      } catch {
        return []
      }
    }

    function storeSavedSessions(list) {
      try {
        window.localStorage.setItem(SESSION_STORE_KEY, JSON.stringify(list))
      } catch { /* storage unavailable or full */ }
    }

    /** Whether saved SSH entries also keep their password (opt-in, plain text). */
    function loadRememberPass() {
      try {
        return window.localStorage.getItem(REMEMBER_PASS_KEY) === '1'
      } catch {
        return false
      }
    }

    function storeRememberPass(value) {
      try {
        window.localStorage.setItem(REMEMBER_PASS_KEY, value ? '1' : '0')
      } catch { /* storage unavailable or full */ }
    }

    function loadLogPrefs() {
      try {
        const raw = window.localStorage.getItem(LOG_PREFS_KEY)
        if (raw === null || raw === '') return null
        const parsed = JSON.parse(raw)
        if (parsed === null || typeof parsed !== 'object') return null
        return {
          folder: typeof parsed.folder === 'string' ? parsed.folder : '',
          filename: typeof parsed.filename === 'string' && parsed.filename !== '' ? parsed.filename : 'session1.log',
        }
      } catch {
        return null
      }
    }

    function storeLogPrefs(folder, filename) {
      try {
        window.localStorage.setItem(LOG_PREFS_KEY, JSON.stringify({ folder, filename }))
      } catch { /* storage unavailable or full */ }
    }

    // ------------------------------------------------------------ terminal model

    // Plain unstyled cells are shared per character so a 10,000-line log of
    // ordinary text costs references, not one object per character.
    const plainCells = new Map()
    function plainCell(ch) {
      let cell = plainCells.get(ch)
      if (cell === undefined) {
        cell = Object.freeze({ ch, fg: null, bg: null, b: false, u: false, inv: false })
        plainCells.set(ch, cell)
      }
      return cell
    }
    const BLANK = plainCell(' ')

    // A representative cell occupying the second column of a wide (CJK /
    // fullwidth / emoji) character. It carries no glyph of its own.
    const CONTINUATION = Object.freeze({ ch: '', cont: true, fg: null, bg: null, b: false, u: false, inv: false })

    /** Display width of one code point in terminal cells: 2 for wide, 0 for combining marks. */
    function charWidth(ch) {
      if (ch === '') return 0
      const code = ch.codePointAt(0)
      if (code === undefined) return 1
      if ((code >= 0x0300 && code <= 0x036F) || (code >= 0x1AB0 && code <= 0x1AFF)
        || (code >= 0x1DC0 && code <= 0x1DFF) || (code >= 0x20D0 && code <= 0x20FF)
        || (code >= 0xFE20 && code <= 0xFE2F) || code === 0x200B || code === 0xFEFF) return 0
      if (code >= 0x1100 && (
        code <= 0x115F
        || code === 0x2329 || code === 0x232A
        || (code >= 0x2E80 && code <= 0xA4CF && code !== 0x303F)
        || (code >= 0xAC00 && code <= 0xD7A3)
        || (code >= 0xF900 && code <= 0xFAFF)
        || (code >= 0xFE10 && code <= 0xFE19)
        || (code >= 0xFE30 && code <= 0xFE6F)
        || (code >= 0xFF00 && code <= 0xFF60)
        || (code >= 0xFFE0 && code <= 0xFFE6)
        || (code >= 0x1F300 && code <= 0x1FAFF)
        || (code >= 0x20000 && code <= 0x3FFFD)
      )) return 2
      return 1
    }

    function freshAttr() {
      return { fg: null, bg: null, b: false, u: false, inv: false }
    }

    function makeCell(ch, attr) {
      if (attr.fg === null && attr.bg === null && !attr.b && !attr.u && !attr.inv) return plainCell(ch)
      return { ch, fg: attr.fg, bg: attr.bg, b: attr.b, u: attr.u, inv: attr.inv }
    }

    function blankRow(cols) {
      const row = Array.from({ length: cols }, () => BLANK)
      row.wrapped = false
      return row
    }

    /** Repair the whole row after a splice/insert shifted cells sideways. */
    function repairRow(row) {
      for (let i = 0; i < row.length; i++) {
        const cell = row[i]
        if (cell === undefined) { row[i] = BLANK; continue }
        if (cell.cont === true) {
          if (i === 0 || row[i - 1] === undefined || charWidth(row[i - 1].ch) !== 2 || row[i - 1].cont === true) row[i] = BLANK
        } else if (charWidth(cell.ch) === 2) {
          if (i + 1 >= row.length || row[i + 1]?.cont !== true) row[i] = BLANK
        }
      }
    }

    function trimTrailingBlank(row) {
      let end = row.length
      while (end > 0 && row[end - 1] === BLANK) end--
      if (end !== row.length) row.length = end
      return row
    }

    function createTerminal(cols = DEFAULT_COLS, rows = DEFAULT_ROWS) {
      return {
        cols,
        rows,
        screen: Array.from({ length: rows }, () => blankRow(cols)),
        scrollback: [],
        row: 0,
        col: 0,
        saved: null,
        attr: freshAttr(),
        state: 'ground',
        csi: '',
        showCursor: true,
        alt: false,
        altSaved: null,
        onReply: null,
      }
    }

    function resetTerminal(term) {
      term.screen = Array.from({ length: term.rows }, () => blankRow(term.cols))
      term.scrollback = []
      term.row = 0
      term.col = 0
      term.saved = null
      term.attr = freshAttr()
      term.state = 'ground'
      term.csi = ''
      term.showCursor = true
      term.alt = false
      term.altSaved = null
    }

    function scrollUp(term) {
      const row = term.screen.shift()
      if (row.wrapped !== true) trimTrailingBlank(row)
      // The alternate screen (vim, less, top...) has no scrollback: scrolling
      // there must not leak editor content into the shell history.
      if (term.alt !== true) {
        term.scrollback.push(row)
        if (term.scrollback.length > SB_CAP) term.scrollback.shift()
      }
      term.screen.push(blankRow(term.cols))
    }

    function reverseIndex(term) {
      if (term.row > 0) {
        term.row--
      } else {
        term.screen.pop()
        term.screen.unshift(blankRow(term.cols))
      }
    }

    function lineFeed(term) {
      if (term.row < term.rows - 1) term.row++
      else scrollUp(term)
    }

    /**
     * Fit the live screen to a new row count (the pane height changed). The
     * SSH PTY is resized too, so full-screen programs can redraw themselves.
     */
    function resizeTerminalRows(term, newRows) {
      newRows = Math.max(2, Math.min(200, Math.floor(newRows)))
      if (newRows === term.rows) return false
      if (newRows > term.rows) {
        while (term.screen.length < newRows) term.screen.push(blankRow(term.cols))
      } else {
        while (term.screen.length > newRows && term.screen.length - 1 > term.row) term.screen.pop()
        while (term.screen.length > newRows) {
          const row = term.screen.shift()
          if (term.alt !== true) {
            if (row.wrapped !== true) trimTrailingBlank(row)
            term.scrollback.push(row)
            if (term.scrollback.length > SB_CAP) term.scrollback.shift()
          }
          term.row = Math.max(0, term.row - 1)
        }
      }
      term.rows = newRows
      if (term.row > newRows - 1) term.row = newRows - 1
      return true
    }

    /** Switch to the alternate screen (CSI ? 1049h / ? 47h / ? 1047h). */
    function enterAltScreen(term) {
      if (term.alt === true) return
      term.altSaved = {
        screen: term.screen,
        scrollback: term.scrollback,
        row: term.row,
        col: term.col,
        saved: term.saved,
      }
      term.alt = true
      term.screen = Array.from({ length: term.rows }, () => blankRow(term.cols))
      term.scrollback = []
      term.row = 0
      term.col = 0
      term.saved = null
    }

    /** Back to the main screen, restoring it and the cursor (CSI ? 1049l). */
    function leaveAltScreen(term) {
      if (term.alt !== true) return
      const saved = term.altSaved
      term.alt = false
      term.altSaved = null
      if (saved === null) return
      term.screen = saved.screen
      term.scrollback = saved.scrollback
      // Rows may have changed while in the alternate screen: fit the main
      // screen to the current height, moving the top rows to scrollback if
      // it shrank.
      let cursorRow = Math.min(saved.row, term.screen.length - 1)
      while (term.screen.length < term.rows) term.screen.push(blankRow(term.cols))
      while (term.screen.length > term.rows) {
        if (term.screen.length - 1 > cursorRow) {
          term.screen.pop()
        } else {
          const row = term.screen.shift()
          if (row.wrapped !== true) trimTrailingBlank(row)
          term.scrollback.push(row)
          if (term.scrollback.length > SB_CAP) term.scrollback.shift()
          cursorRow = Math.max(0, cursorRow - 1)
        }
      }
      term.row = Math.max(0, Math.min(cursorRow, term.rows - 1))
      term.col = Math.max(0, Math.min(saved.col, term.cols - 1))
      term.saved = saved.saved
    }

    function paletteColor(index) {
      if (index >= 0 && index < 16) return PALETTE[index]
      if (index >= 16 && index <= 231) {
        const n = index - 16
        const r = Math.floor(n / 36)
        const g = Math.floor((n % 36) / 6)
        const b = n % 6
        const level = (v) => (v === 0 ? 0 : 55 + v * 40)
        return `rgb(${level(r)},${level(g)},${level(b)})`
      }
      if (index >= 232 && index <= 255) {
        const v = 8 + (index - 232) * 10
        return `rgb(${v},${v},${v})`
      }
      return null
    }

    function applySgr(term, params) {
      const list = params.length === 0 ? [0] : params
      for (let i = 0; i < list.length; i++) {
        const p = list[i] || 0
        if (p === 0) term.attr = freshAttr()
        else if (p === 1) term.attr.b = true
        else if (p === 4) term.attr.u = true
        else if (p === 7) term.attr.inv = true
        else if (p === 22) term.attr.b = false
        else if (p === 24) term.attr.u = false
        else if (p === 27) term.attr.inv = false
        else if (p >= 30 && p <= 37) term.attr.fg = paletteColor(p - 30)
        else if (p === 39) term.attr.fg = null
        else if (p >= 40 && p <= 47) term.attr.bg = paletteColor(p - 40)
        else if (p === 49) term.attr.bg = null
        else if (p >= 90 && p <= 97) term.attr.fg = paletteColor(8 + p - 90)
        else if (p >= 100 && p <= 107) term.attr.bg = paletteColor(8 + p - 100)
        else if (p === 38 || p === 48) {
          const key = p === 38 ? 'fg' : 'bg'
          const mode = list[i + 1]
          if (mode === 5) {
            term.attr[key] = paletteColor(list[i + 2] || 0)
            i += 2
          } else if (mode === 2) {
            const r = Math.max(0, Math.min(255, list[i + 2] || 0))
            const g = Math.max(0, Math.min(255, list[i + 3] || 0))
            const b = Math.max(0, Math.min(255, list[i + 4] || 0))
            term.attr[key] = `rgb(${r},${g},${b})`
            i += 4
          }
        }
      }
    }

    function eraseDisplay(term, mode) {
      const cols = term.cols
      if (mode === 2 || mode === 3) {
        term.screen = Array.from({ length: term.rows }, () => blankRow(cols))
        if (mode === 3) term.scrollback = []
        return
      }
      if (mode === 0) {
        const row = term.screen[term.row]
        for (let c = term.col; c < cols; c++) row[c] = BLANK
        repairRow(row)
        for (let r = term.row + 1; r < term.rows; r++) term.screen[r] = blankRow(cols)
      } else if (mode === 1) {
        for (let r = 0; r < term.row; r++) term.screen[r] = blankRow(cols)
        const row = term.screen[term.row]
        for (let c = 0; c <= Math.min(term.col, cols - 1); c++) row[c] = BLANK
        repairRow(row)
      }
    }

    function eraseLine(term, mode) {
      const cols = term.cols
      const row = term.screen[term.row]
      if (mode === 2) {
        for (let c = 0; c < cols; c++) row[c] = BLANK
      } else if (mode === 0) {
        for (let c = term.col; c < cols; c++) row[c] = BLANK
      } else if (mode === 1) {
        for (let c = 0; c <= Math.min(term.col, cols - 1); c++) row[c] = BLANK
      }
      repairRow(row)
    }

    function handleCsi(term, raw, final) {
      const cols = term.cols
      let s = raw
      let priv = false
      if (s.startsWith('?')) { priv = true; s = s.slice(1) }
      else if (s.startsWith('>') || s.startsWith('!')) s = s.slice(1)
      const params = s === '' ? [] : s.split(';').map((x) => {
        const n = Number(x)
        return Number.isFinite(n) ? Math.floor(n) : 0
      })
      const n = (index, fallback) => Math.max(1, params[index] || fallback)
      const col = () => Math.min(Math.max(0, (params[1] || 1) - 1), cols - 1)
      const row = () => Math.min(Math.max(0, (params[0] || 1) - 1), term.rows - 1)
      const landingRow = () => term.screen[term.row]
      switch (final) {
        case 'A': term.row = Math.max(0, term.row - n(0, 1)); break
        case 'B': case 'e':
          term.row = Math.min(term.rows - 1, term.row + n(0, 1))
          break
        case 'C': case 'a': term.col = Math.min(cols - 1, term.col + n(0, 1)); break
        case 'D': {
          term.col = Math.max(0, term.col - n(0, 1))
          if (landingRow()[term.col] !== undefined && landingRow()[term.col].cont === true) term.col--
          break
        }
        case 'E': term.row = Math.min(term.rows - 1, term.row + n(0, 1)); term.col = 0; break
        case 'F': term.row = Math.max(0, term.row - n(0, 1)); term.col = 0; break
        case 'G': case '`': term.col = Math.min(Math.max(0, n(0, 1) - 1), cols - 1); break
        case 'd': term.row = row(); break
        case 'H': case 'f': term.row = row(); term.col = col(); break
        case 'J': eraseDisplay(term, params[0] || 0); break
        case 'K': eraseLine(term, params[0] || 0); break
        case 'm': applySgr(term, params); break
        case 's': term.saved = { row: term.row, col: term.col }; break
        case 'u': if (term.saved) { term.row = term.saved.row; term.col = term.saved.col } break
        case 'L': {
          const count = Math.min(n(0, 1), term.rows - term.row)
          for (let i = 0; i < count; i++) term.screen.splice(term.row, 0, blankRow(cols))
          term.screen.length = term.rows
          break
        }
        case 'M': {
          const count = Math.min(n(0, 1), term.rows - term.row)
          for (let i = 0; i < count; i++) term.screen.splice(term.row, 1)
          while (term.screen.length < term.rows) term.screen.push(blankRow(cols))
          break
        }
        case 'P': {
          const count = Math.min(n(0, 1), cols - term.col)
          const line = term.screen[term.row]
          line.splice(term.col, count)
          while (line.length < cols) line.push(BLANK)
          repairRow(line)
          break
        }
        case '@': {
          const count = Math.min(n(0, 1), cols - term.col)
          const line = term.screen[term.row]
          line.splice(term.col, 0, ...Array.from({ length: count }, () => BLANK))
          line.length = cols
          repairRow(line)
          break
        }
        case 'X': {
          const count = Math.min(n(0, 1), cols - term.col)
          const line = term.screen[term.row]
          for (let c = term.col; c < term.col + count; c++) clearCellPair(line, c)
          repairRow(line)
          break
        }
        case 'n':
          if ((params[0] || 0) === 6 && typeof term.onReply === 'function') {
            term.onReply(`\x1b[${term.row + 1};${Math.min(term.col, cols - 1) + 1}R`)
          }
          break
        case 'h': case 'l':
          if (priv) {
            for (const p of params) {
              if (p === 25) term.showCursor = final === 'h'
              // Alternate screen: vim / less / top / man switch to it, draw
              // freely, then switch back to the shell screen on exit.
              else if (p === 1049 || p === 47 || p === 1047) {
                if (final === 'h') {
                  if (p === 1049) term.saved = { row: term.row, col: term.col }
                  enterAltScreen(term)
                } else {
                  leaveAltScreen(term)
                  if (p === 1049 && term.saved) {
                    term.row = Math.min(term.saved.row, term.rows - 1)
                    term.col = Math.min(term.saved.col, term.cols - 1)
                    term.saved = null
                  }
                }
              }
            }
          }
          break
        default: break
      }
    }

    /**
     * Blank one cell and, when it belongs to a wide (2-cell) character, also
     * blank the other half so a half-erased glyph cannot be left behind.
     */
    function clearCellPair(row, index) {
      const cell = row[index]
      if (cell === undefined) return
      if (cell.cont === true) {
        if (index > 0) row[index - 1] = BLANK
      } else if (row[index + 1] !== undefined && row[index + 1].cont === true) {
        row[index + 1] = BLANK
      }
      row[index] = BLANK
    }

    function putChar(term, ch) {
      const width = charWidth(ch)
      if (width === 0) {
        // Combining mark: attach to the previous (non-continuation) cell.
        let prev = term.col - 1
        while (prev >= 0 && term.screen[term.row][prev] === CONTINUATION) prev--
        if (prev >= 0) {
          const cell = term.screen[term.row][prev]
          term.screen[term.row][prev] = { ...cell, ch: cell.ch + ch }
        }
        return
      }
      if (term.col + width > term.cols) {
        const oldRow = term.screen[term.row]
        oldRow.wrapped = true
        // Cells left unused because a wide character did not fit are padding,
        // not content: reflow must not treat them as real blanks.
        oldRow.wrapPad = term.cols - term.col
        term.col = 0
        lineFeed(term)
      }
      const row = term.screen[term.row]
      clearCellPair(row, term.col)
      if (width === 2) clearCellPair(row, term.col + 1)
      row[term.col] = makeCell(ch, term.attr)
      if (width === 2) row[term.col + 1] = CONTINUATION
      term.col += width
    }

    function feed(term, text) {
      for (let i = 0; i < text.length;) {
        const code = text.codePointAt(i)
        const ch = String.fromCodePoint(code)
        i += ch.length
        if (term.state === 'ground') {
          if (ch === '\x1b') { term.state = 'esc'; continue }
          if (ch === '\r') { term.col = 0; continue }
          if (ch === '\n') { lineFeed(term); continue }
          if (ch === '\b') {
            if (term.col > 0) term.col--
            // Step over the continuation half so erase/backspace clears the
            // whole wide character, never half of it.
            if (term.screen[term.row][term.col] !== undefined
              && term.screen[term.row][term.col].cont === true && term.col > 0) term.col--
            continue
          }
          if (ch === '\t') { term.col = Math.min(term.cols - 1, (Math.floor(term.col / 8) + 1) * 8); continue }
          if (ch === '\x07' || ch === '\x0e' || ch === '\x0f') continue
          if (ch === '\x7f') continue
          if (code < 0x20) continue
          putChar(term, ch)
          continue
        }
        if (term.state === 'esc') {
          if (ch === '[') { term.state = 'csi'; term.csi = ''; continue }
          if (ch === ']') { term.state = 'osc'; continue }
          if (ch === '(' || ch === ')' || ch === '*' || ch === '+' || ch === '#' || ch === '%') { term.state = 'charset'; continue }
          if (ch === '7') { term.saved = { row: term.row, col: term.col }; term.state = 'ground'; continue }
          if (ch === '8') { if (term.saved) { term.row = term.saved.row; term.col = term.saved.col } term.state = 'ground'; continue }
          if (ch === 'D') { lineFeed(term); term.state = 'ground'; continue }
          if (ch === 'M') { reverseIndex(term); term.state = 'ground'; continue }
          if (ch === 'E') { term.col = 0; lineFeed(term); term.state = 'ground'; continue }
          if (ch === 'c') { resetTerminal(term); term.state = 'ground'; continue }
          term.state = 'ground'
          continue
        }
        if (term.state === 'osc') {
          if (ch === '\x07') { term.state = 'ground'; continue }
          if (ch === '\x1b') { term.state = 'oscEsc'; continue }
          continue
        }
        if (term.state === 'oscEsc') {
          if (ch === '\\') { term.state = 'ground'; continue }
          if (ch === '\x1b') continue
          term.state = 'osc'
          continue
        }
        if (term.state === 'charset') { term.state = 'ground'; continue }
        if (term.state === 'csi') {
          if (code >= 0x40 && code <= 0x7e) {
            handleCsi(term, term.csi, ch)
            term.csi = ''
            term.state = 'ground'
            continue
          }
          term.csi += ch
          if (term.csi.length > 64) { term.csi = ''; term.state = 'ground' }
          continue
        }
      }
    }

    /**
     * Re-wrap the whole screen and scrollback at a new column count after the
     * pane width changes. Wrapped continuation rows (row.wrapped) join into
     * logical lines, are cut at the new width, and the cursor is mapped back.
     */
    function reflowTerminal(term, newCols) {
      newCols = Math.max(20, Math.floor(newCols))
      if (newCols === term.cols) return false
      const oldScroll = term.scrollback
      const oldScreen = term.screen
      const oldRows = oldScroll.concat(oldScreen)
      const cursorAbs = oldScroll.length + term.row

      // Join rows into logical lines: a row whose `wrapped` is true is
      // continued by the next row.
      const lines = []
      let line = []
      let cursorLine = 0
      let cursorOffset = 0
      for (let r = 0; r < oldRows.length; r++) {
        if (r > 0 && oldRows[r - 1].wrapped !== true) {
          lines.push(line)
          line = []
        }
        const row = oldRows[r]
        if (r === cursorAbs) {
          cursorLine = lines.length
          cursorOffset = line.length + Math.min(term.col, term.cols)
        }
        const usable = row.wrapped === true ? row.length - (row.wrapPad || 0) : row.length
        for (let c = 0; c < usable; c++) line.push(row[c])
      }
      lines.push(line)
      for (const logical of lines) {
        while (logical.length > 0 && logical[logical.length - 1] === BLANK) logical.pop()
      }
      const cursorData = lines[cursorLine] || (lines[cursorLine] = [])
      while (cursorData.length < cursorOffset) cursorData.push(BLANK)

      // Cut each logical line into new-width chunks.
      const rebuilt = []
      let newCursorRow = 0
      let newCursorCol = 0
      let placed = false
      for (let li = 0; li < lines.length; li++) {
        const logical = lines[li]
        if (logical.length === 0) {
          rebuilt.push(blankRow(newCols))
          if (li === cursorLine && !placed) {
            newCursorRow = rebuilt.length - 1
            newCursorCol = 0
            placed = true
          }
          continue
        }
        for (let start = 0; start < logical.length;) {
          let end = Math.min(logical.length, start + newCols)
          // Never cut a wide character in half: when the boundary falls
          // between a wide cell and its continuation, move the wide cell to
          // the next row (and leave one blank cell at the end of this one).
          if (end < logical.length && end > start
            && logical[end] !== undefined && logical[end].cont === true
            && logical[end - 1] !== undefined && logical[end - 1].cont !== true) {
            end--
          }
          const chunk = logical.slice(start, end)
          while (chunk.length < newCols) chunk.push(BLANK)
          const continues = end < logical.length
          chunk.wrapped = continues
          rebuilt.push(chunk)
          if (li === cursorLine && !placed && (cursorOffset < end || !continues)) {
            newCursorRow = rebuilt.length - 1
            newCursorCol = Math.min(newCols, Math.max(0, cursorOffset - start))
            placed = true
          }
          start = end
        }
      }
      if (!placed) {
        newCursorRow = rebuilt.length - 1
        newCursorCol = Math.min(newCols, cursorOffset)
      }
      // The cursor must sit on a character's head cell, never on the
      // continuation half of a wide character.
      if (rebuilt[newCursorRow] !== undefined && rebuilt[newCursorRow][newCursorCol] !== undefined
        && rebuilt[newCursorRow][newCursorCol].cont === true && newCursorCol > 0) newCursorCol--
      while (rebuilt.length < term.rows) rebuilt.push(blankRow(newCols))

      const scrollCount = Math.max(0, rebuilt.length - term.rows)
      const scrollback = rebuilt.slice(0, scrollCount)
      const screen = rebuilt.slice(scrollCount)
      // Only scrollback rows are trimmed; the live screen stays a full-width
      // grid so cursor placement never lands in a sparse hole.
      for (const row of scrollback) if (row.wrapped !== true) trimTrailingBlank(row)
      let localRow = newCursorRow - scrollCount
      if (localRow < 0) localRow = 0
      if (localRow > term.rows - 1) localRow = term.rows - 1

      term.cols = newCols
      term.scrollback = scrollback
      term.screen = screen
      term.row = localRow
      term.col = Math.min(newCols, Math.max(0, newCursorCol))
      return true
    }

    // ------------------------------------------------------------- rendering

    function cellStyle(cell, isCursor, focused, selected = false) {
      let fg = cell.fg || FG
      let bg = cell.bg
      if (cell.inv) {
        const newBg = fg
        fg = bg || BG
        bg = newBg
      }
      if (isCursor) {
        return {
          color: focused ? BG : FG,
          background: focused ? FG : 'transparent',
          outline: focused ? 'none' : `1px solid ${FG}`,
          fontWeight: cell.b ? 600 : 400,
          textDecoration: cell.u ? 'underline' : undefined,
        }
      }
      return {
        color: fg,
        background: selected ? SEL_BG : (bg || undefined),
        fontWeight: cell.b ? 600 : 400,
        textDecoration: cell.u ? 'underline' : undefined,
      }
    }

    const S = {
      page: {
        display: 'flex', flexDirection: 'column', minWidth: 0, minHeight: 0, height: '100%',
        overflow: 'hidden', color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        fontSize: '13px',
      },
      toolbar: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px', padding: '8px 10px',
        borderBottom: '1px solid var(--dsw-alias-border-l2)', background: 'var(--dsw-alias-bg-module-platform)',
      },
      field: { display: 'flex', alignItems: 'center', gap: '4px', minWidth: 0 },
      label: { color: 'var(--dsw-alias-label-secondary)', fontSize: '12px', whiteSpace: 'nowrap' },
      select: {
        height: '26px', padding: '0 6px', borderRadius: '6px', fontSize: '12px', maxWidth: '220px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', outline: 'none',
      },
      button: {
        height: '26px', padding: '0 10px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary)', background: 'transparent', whiteSpace: 'nowrap',
        border: '1px solid var(--dsw-alias-border-l2)',
      },
      activeButton: {
        height: '26px', padding: '0 10px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer',
        color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap', fontWeight: 600,
        background: 'var(--dsw-alias-interactive-bg-hover)',
        border: '1px solid var(--dsw-alias-label-tertiary)',
      },
      primaryButton: {
        height: '26px', padding: '0 12px', borderRadius: '6px', fontSize: '12px', cursor: 'pointer',
        fontWeight: 500, whiteSpace: 'nowrap', border: '1px solid transparent',
        color: 'var(--dsw-alias-label-primary-foreground)',
        background: 'var(--dsw-alias-button-primary-fill)',
      },
      error: {
        margin: '6px 10px 0', padding: '6px 8px', borderRadius: '6px', fontSize: '12px', whiteSpace: 'pre-wrap',
        color: 'var(--dsw-alias-state-error-primary)',
        border: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 30%, transparent)',
        background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent)',
      },
      terminalShell: {
        flex: '1 1 auto', minHeight: 0, display: 'flex', flexDirection: 'column',
        background: BG, overflow: 'hidden', position: 'relative',
      },
      terminalScroll: {
        flex: '1 1 auto', minHeight: 0, overflow: 'auto', padding: `8px ${PAD_X}px`, outline: 'none',
        fontFamily: '"Cascadia Mono", Consolas, "Courier New", monospace',
        fontSize: '13px', lineHeight: `${LINE_H}px`, cursor: 'text',
        tabSize: 8, caretColor: 'transparent', userSelect: 'text', WebkitUserSelect: 'text',
      },
      // Invisible IME host: it only exists so a Chinese/Japanese input method
      // has an editable element to compose in. It is never typed into
      // directly (keydown is handled by the terminal).
      ime: {
        position: 'absolute', left: '8px', bottom: '4px', width: '2px', height: '18px',
        padding: 0, margin: 0, border: 0, outline: 'none', resize: 'none', opacity: 0,
        background: 'transparent', color: 'transparent', caretColor: 'transparent',
        overflow: 'hidden', pointerEvents: 'none', zIndex: 0,
      },
      input: {
        height: '26px', padding: '0 6px', borderRadius: '6px', fontSize: '12px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', outline: 'none',
      },
      inputNarrow: {
        height: '26px', padding: '0 6px', borderRadius: '6px', fontSize: '12px', width: '64px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', outline: 'none',
      },
      row: { height: `${LINE_H}px`, whiteSpace: 'pre', margin: 0, padding: 0 },
      statusbar: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '5px 10px',
        borderTop: '1px solid var(--dsw-alias-border-l2)', fontSize: '11.5px',
        color: 'var(--dsw-alias-label-tertiary)', background: 'var(--dsw-alias-bg-module-platform)',
      },
      dot: (on) => ({
        width: '7px', height: '7px', borderRadius: '50%', display: 'inline-block',
        background: on ? 'var(--dsw-alias-state-success-primary)' : 'var(--dsw-alias-label-tertiary)',
      }),
      hint: { marginLeft: 'auto', color: 'var(--dsw-alias-label-tertiary)' },
      sessionBar: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', padding: '6px 10px',
        borderTop: '1px solid var(--dsw-alias-border-l2)', fontSize: '12px',
        background: 'var(--dsw-alias-bg-module-platform)',
      },
      sessionInput: {
        height: '26px', padding: '0 6px', borderRadius: '6px', fontSize: '12px',
        flex: '0 1 130px', minWidth: '70px', maxWidth: '180px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', outline: 'none',
      },
      folderInput: {
        height: '26px', padding: '0 6px', borderRadius: '6px', fontSize: '12px',
        flex: '0 1 190px', minWidth: '90px', maxWidth: '280px',
        color: 'var(--dsw-alias-label-primary)', background: 'var(--dsw-alias-bg-base)',
        border: '1px solid var(--dsw-alias-border-l2)', outline: 'none',
      },
      logSaving: { fontSize: '11.5px', color: 'var(--dsw-alias-state-success-primary)' },
      sessionNote: { fontSize: '11px', color: 'var(--dsw-alias-label-tertiary)' },
      remember: {
        display: 'flex', alignItems: 'center', gap: '4px', fontSize: '11.5px', whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer',
      },
    }

    function SerialIcon({ size }) {
      const edge = typeof size === 'number' && size > 0 ? size : 18
      return h('svg', {
        width: edge, height: edge, viewBox: '0 0 36 36', fill: 'none', 'aria-hidden': true,
        style: { display: 'block' },
      },
      h('rect', { x: 6, y: 14, width: 22, height: 14, rx: 3, stroke: 'currentColor', strokeWidth: 2 }),
      h('path', { d: 'M12 14v-3.5A2.5 2.5 0 0 1 14.5 8h6A2.5 2.5 0 0 1 23 10.5V14', stroke: 'currentColor', strokeWidth: 2 }),
      h('path', { d: 'M28 18h3a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-3', stroke: 'currentColor', strokeWidth: 2 }),
      h('path', { d: 'M11 21h12M11 25h8', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    }

    /**
     * The pane-tab entry registered for this plugin: reads the tab's own
     * actions from the injected hook and hands the panel a plain callback to
     * open another independent serial terminal tab.
     */
    function SerialPanelHost(props) {
      const info = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
      const actions = info && info.tab && info.tab.actions
      const openNewTab = actions && typeof actions.openTab === 'function'
        ? () => actions.openTab('dsh-serial')
        : undefined
      return h(SerialPanel, { ...props, openNewTab, pickDirectory: props.pickDirectory })
    }

    function SerialPanel(props) {
      const t = props.t
      const [ports, setPorts] = useState([])
      const [states, setStates] = useState([])
      const [port, setPort] = useState('')
      const [baud, setBaud] = useState(115200)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [error, setError] = useState('')
      const [ending, setEnding] = useState('cr')
      const [localEcho, setLocalEcho] = useState(false)
      const [mode, setMode] = useState('serial')
      const [sshHost, setSshHost] = useState('')
      const [sshPort, setSshPort] = useState('22')
      const [sshUser, setSshUser] = useState('')
      const [sshPass, setSshPass] = useState('')
      const [sshKey, setSshKey] = useState('')
      const [sshSession, setSshSession] = useState(null)
      const [sshBusy, setSshBusy] = useState(false)
      const [focused, setFocused] = useState(false)
      const [view, setView] = useState({ top: 0, height: 600 })
      const [saved, setSaved] = useState([])
      const [sessionName, setSessionName] = useState('')
      const [sessionId, setSessionId] = useState('')
      const [sessionFlash, setSessionFlash] = useState('')
      const [rememberPass, setRememberPass] = useState(false)
      const [logFolder, setLogFolder] = useState('')
      const [logName, setLogName] = useState('session1.log')
      const [logActive, setLogActive] = useState(null)
      const [logPrefsLoaded, setLogPrefsLoaded] = useState(false)
      const [logBusy, setLogBusy] = useState(false)
      const [, setTick] = useState(0)
      const cursorRef = useRef({ port: null, cursor: false })
      const aliveRef = useRef(true)
      const openPortRef = useRef(null)
      const termRef = useRef(null)
      if (termRef.current === null) termRef.current = createTerminal()
      const termElRef = useRef(null)
      const imeElRef = useRef(null)
      const composingRef = useRef(false)
      const justComposedRef = useRef(false)
      const autoScrollRef = useRef(true)
      const writeInFlightRef = useRef(false)
      const writeChunksRef = useRef([])
      const paintRef = useRef(null)
      // Mouse selection over the terminal grid. The DOM selection is lost as
      // soon as the pane re-renders (streaming output, scrolling while a drag
      // is in progress), so the terminal keeps its own anchor/focus cell pair
      // and paints the highlight itself.
      const selRef = useRef(null)
      const dragRef = useRef(false)
      const charWRef = useRef(7.8)
      const sshIdRef = useRef(null)
      sshIdRef.current = sshSession && sshSession.connected ? sshSession.id : null
      const sshPassRef = useRef(null)
      const logTargetRef = useRef(null)
      logTargetRef.current = logActive

      const stateFor = (path) => states.find((entry) => entry.port === path)
      const current = stateFor(port)
      // A tab owns a serial connection only when it opened the port itself:
      // another tab (or an Agent) may hold the same COM port, and this tab must
      // neither read its stream nor close it.
      const connected = current !== undefined && current.connected === true && openPortRef.current === port
      const sshConnected = sshSession !== null && sshSession.connected === true
      const active = mode === 'serial' ? connected : sshConnected
      // Coalesce terminal repaints into one per animation frame: a burst of
      // reads or keystrokes repaints the panel once instead of once per event.
      const bump = () => {
        if (paintRef.current !== null) return
        const run = () => {
          paintRef.current = null
          setTick((value) => (value + 1) % 1_000_000_000)
        }
        if (typeof requestAnimationFrame === 'function' && typeof document !== 'undefined' && !document.hidden) {
          paintRef.current = { kind: 'raf', id: requestAnimationFrame(run) }
        } else {
          paintRef.current = { kind: 'timeout', id: setTimeout(run, 0) }
        }
      }

      // ------------------------------------------------------ ports / state

      async function refresh() {
        try {
          const response = await fetch(apiPath(API + '/ports'), { cache: 'no-store' })
          const body = await response.json().catch(() => null)
          if (!response.ok || !body || body.ok !== true) {
            setError(`${(body && body.error) || t('refreshFailed')} (HTTP ${response.status})`)
            return
          }
          const nextPorts = Array.isArray(body.ports) ? body.ports : []
          const nextStates = Array.isArray(body.states) ? body.states : []
          setPorts((previous) => {
            if (previous.some((item) => item.path === port) || nextPorts.some((item) => item.path === port)) return nextPorts
            return previous
          })
          setStates(nextStates)
          if (body.error) setError(String(body.error))
          const open = nextStates.find((entry) => entry.connected === true && openPortRef.current === entry.port)
          setPort((previous) => {
            if (previous !== '') return previous
            if (open !== undefined) return open.port
            const listed = nextPorts[0]
            if (listed !== undefined) return listed.path
            return previous
          })
        } catch (failure) {
          if (aliveRef.current) setError(`${t('refreshFailed')}: ${String(failure && failure.message ? failure.message : failure)}`)
        } finally {
          if (aliveRef.current) setLoading(false)
        }
      }

      useEffect(() => {
        aliveRef.current = true
        setSaved(loadSavedSessions())
        setRememberPass(loadRememberPass())
        const prefs = loadLogPrefs()
        if (prefs !== null) {
          setLogFolder(prefs.folder)
          setLogName(prefs.filename)
        }
        refresh()
        return () => {
          aliveRef.current = false
          // Closing this tab releases the port / SSH session it owned. Other
          // tabs keep their own connections; the Host owns each one.
          const openPort = openPortRef.current
          const sshId = sshIdRef.current
          if (openPort) {
            fetch(apiPath(API + '/close'), {
              method: 'POST',
              cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ port: openPort }),
              keepalive: true,
            }).catch(() => {})
          }
          if (sshId) {
            fetch(apiPath(API + '/ssh/close'), {
              method: 'POST',
              cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ id: sshId }),
              keepalive: true,
            }).catch(() => {})
          }
          const logTarget = logTargetRef.current
          if (logTarget) {
            fetch(apiPath(API + '/log/stop'), {
              method: 'POST',
              cache: 'no-store',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ kind: logTarget.kind, id: logTarget.id }),
              keepalive: true,
            }).catch(() => {})
          }
          if (paintRef.current !== null) {
            if (paintRef.current.kind === 'raf' && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(paintRef.current.id)
            else clearTimeout(paintRef.current.id)
            paintRef.current = null
          }
        }
      }, [])

      // ---------------------------------------------------------- log file

      async function chooseLogFolder() {
        if (typeof props.pickDirectory !== 'function') {
          setError(t('logChooseFirst'))
          return
        }
        try {
          const picked = await props.pickDirectory()
          if (typeof picked === 'string' && picked !== '') {
            setLogFolder(picked)
            storeLogPrefs(picked, logName)
            setError('')
          }
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        }
      }

      function onChangeLogName(value) {
        setLogName(value)
        if (logFolder !== '') storeLogPrefs(logFolder, value)
      }

      function logTargetNow() {
        if (mode === 'serial') return connected && port !== '' ? { kind: 'serial', id: port } : null
        return sshConnected && sshSession ? { kind: 'ssh', id: sshSession.id } : null
      }

      async function startLog() {
        if (logBusy) return
        const target = logTargetNow()
        if (target === null) { setError(t('actionFailed')); return }
        if (logFolder.trim() === '') { setError(t('logChooseFirst')); return }
        if (logName.trim() === '') { setError(t('logNameRequired')); return }
        setLogBusy(true)
        setError('')
        try {
          const body = await post('/log/start', {
            kind: target.kind, id: target.id,
            folder: logFolder.trim(), filename: logName.trim(),
          })
          setLogActive({ kind: target.kind, id: target.id, path: body.log.path, bytes: 0, startedAt: body.log.startedAt || Date.now() })
          storeLogPrefs(logFolder.trim(), logName.trim())
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally {
          setLogBusy(false)
        }
      }

      async function stopLog() {
        const target = logActive
        setLogActive(null)
        if (target === null) return
        try {
          await post('/log/stop', { kind: target.kind, id: target.id })
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        }
      }

      // Refresh the Host's written-byte counter while a log is running.
      useEffect(() => {
        if (logActive === null) return undefined
        let cancelled = false
        const refreshLogState = async () => {
          try {
            const response = await fetch(apiPath(`${API}/log/state?kind=${logActive.kind}&id=${encodeURIComponent(logActive.id)}`), { cache: 'no-store' })
            const body = await response.json().catch(() => null)
            if (!cancelled && response.ok && body && body.ok === true) {
              if (body.log === null) {
                setLogActive((previous) => (previous && previous.kind === logActive.kind && previous.id === logActive.id ? null : previous))
              } else {
                setLogActive((previous) => (previous && previous.kind === logActive.kind && previous.id === logActive.id
                  ? { ...previous, bytes: body.log.bytes, path: body.log.path }
                  : previous))
                if (body.log.error) setError(String(body.log.error))
              }
            }
          } catch { /* ignore transient poll failure */ }
        }
        void refreshLogState()
        const timer = setInterval(() => { if (!cancelled) void refreshLogState() }, 2000)
        return () => { cancelled = true; clearInterval(timer) }
      }, [logActive && logActive.kind, logActive && logActive.id])

      // A log belongs to the connection it was started on: clear it when the
      // connection drops.
      useEffect(() => {
        if (logActive === null) return
        const stillOpen = logActive.kind === 'serial'
          ? connected && logActive.id === port
          : sshConnected && sshSession !== null && logActive.id === sshSession.id
        if (!stillOpen) setLogActive(null)
      }, [connected, sshConnected, port, sshSession && sshSession.id, logActive && logActive.kind, logActive && logActive.id])

      // ---------------------------------------------------------- sessions

      function sessionSnapshot(name) {
        return mode === 'serial'
          ? { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, mode: 'serial', port, baudRate: baud, lineEnding: ending }
          : {
              id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
              name,
              mode: 'ssh',
              host: sshHost.trim(),
              port: sshPort,
              username: sshUser.trim(),
              privateKey: sshKey.trim(),
              // Only when the user opted in: an entry WITH a password connects
              // from a single click, which is the whole point of saving it.
              ...(rememberPass && sshPass !== '' ? { password: sshPass } : {}),
            }
      }

      function saveSession() {
        const name = sessionName.trim()
        if (name === '') { setError(t('sessionName')); return }
        // Saving updates the selected session only when the name matches;
        // a different name adds a new session (it never renames/overwrites an
        // existing one by accident).
        const selected = sessionId === '' ? undefined : saved.find((item) => item.id === sessionId)
        const entry = sessionSnapshot(name)
        const overwrite = selected !== undefined && selected.name === name
        if (overwrite) entry.id = selected.id
        const next = overwrite
          ? saved.map((item) => (item.id === entry.id ? entry : item))
          : [...saved, entry]
        storeSavedSessions(next)
        setSaved(next)
        setSessionId(entry.id)
        setSessionName('')
        setError('')
        setSessionFlash(t('sessionSaved', { name }))
      }

      /**
       * Apply a saved connection and connect with it in one step. Selecting an
       * entry is the "open it again next time" action, so it also drops any
       * current connection first (you cannot be on two devices at once in one
       * tab) and then connects with the saved parameters.
       */
      async function applySession(id) {
        setSessionId(id)
        setSessionFlash('')
        if (id === '') return
        const entry = saved.find((item) => item.id === id)
        if (entry === undefined) return
        void stopLog()
        // Prefill the name so "select, type the password, tick remember, Save"
        // updates this very entry instead of creating a duplicate.
        setSessionName(entry.name)
        if (sshConnected) await sshDisconnect()
        if (connected) await disconnect()
        resetScreen()
        cursorRef.current = { port: null, cursor: false }
        if (entry.mode === 'ssh') {
          setMode('ssh')
          setSshHost(entry.host || '')
          setSshPort(String(entry.port || 22))
          setSshUser(entry.username || '')
          setSshKey(entry.privateKey || '')
          setSshPass(entry.password || '')
          bump()
          if (entry.privateKey || entry.password) {
            // Credentials are saved, so this connects from one click.
            await sshConnect({
              host: entry.host,
              port: entry.port,
              username: entry.username,
              privateKey: entry.privateKey,
              password: entry.password,
            })
          } else {
            // This entry has no saved credentials: fill everything else and ask.
            setSessionFlash(t('sessionNeedPassword'))
            setTimeout(() => { sshPassRef.current?.focus() }, 0)
          }
          return
        }
        setMode('serial')
        setPort(entry.port || '')
        setBaud(Number(entry.baudRate) || 115200)
        setEnding(entry.lineEnding || 'cr')
        bump()
        if (entry.port) await connectPort(entry.port, Number(entry.baudRate) || 115200)
      }

      function deleteSession() {
        if (sessionId === '') return
        setSaved((previous) => {
          const next = previous.filter((item) => item.id !== sessionId)
          storeSavedSessions(next)
          return next
        })
        setSessionId('')
        setSessionFlash('')
      }

      // Fit the column count to the pane width and track viewport height.
      // Changes are debounced so dragging the sash does not re-wrap per pixel.
      useEffect(() => {
        // A drag that ends outside the grid must still finish the selection.
        const finishDrag = () => {
          if (dragRef.current !== true) return
          dragRef.current = false
          const sel = selRef.current
          if (sel !== null && sel.aRow === sel.bRow && sel.aCol === sel.bCol) selRef.current = null
          bump()
        }
        document.addEventListener('mouseup', finishDrag)
        const el = termElRef.current
        if (el === null) return () => document.removeEventListener('mouseup', finishDrag)
        let timer = null
        const measure = () => {
          const height = el.clientHeight
          setView((previous) => (previous.height === height ? previous : { ...previous, height }))
          const term = termRef.current
          let changed = false
          // Fit the terminal row count to the visible pane height.
          const rows = Math.max(2, Math.min(200, Math.floor((height - PAD_Y * 2) / LINE_H)))
          if (rows !== term.rows) {
            resizeTerminalRows(term, rows)
            changed = true
          }
          const probe = document.createElement('span')
          probe.textContent = '0000000000'
          probe.style.cssText = 'position:absolute;visibility:hidden;white-space:pre;font:inherit;pointer-events:none'
          el.appendChild(probe)
          const width = probe.getBoundingClientRect().width / 10
          probe.remove()
          if (width > 0) {
            // Mouse selection maps pixels back to cells with this width.
            charWRef.current = width
            const cols = Math.max(20, Math.floor((el.clientWidth - PAD_X * 2) / width))
            if (cols !== term.cols) {
              reflowTerminal(term, cols)
              autoScrollRef.current = true
              changed = true
            }
          }
          if (changed) {
            bump()
            // Tell the SSH PTY its new window size so full-screen programs
            // (vim, less, top) redraw with the correct number of rows/cols.
            const sshId = sshIdRef.current
            if (sshId) void pushSshResize(sshId, term.cols, term.rows)
          }
        }
        const schedule = () => {
          if (timer !== null) clearTimeout(timer)
          timer = setTimeout(() => { timer = null; measure() }, 80)
        }
        measure()
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(schedule)
          observer.observe(el)
          return () => {
            document.removeEventListener('mouseup', finishDrag)
            observer.disconnect()
            if (timer !== null) clearTimeout(timer)
          }
        }
        window.addEventListener('resize', schedule)
        return () => {
          document.removeEventListener('mouseup', finishDrag)
          window.removeEventListener('resize', schedule)
          if (timer !== null) clearTimeout(timer)
        }
      }, [])

      // ----------------------------------------------- long-poll read loop

      // One read loop for whichever transport is active: serial (by port) or
      // SSH (by session id). Both stream bytes into the same terminal model.
      useEffect(() => {
        const channel = mode === 'serial'
          ? (connected && port !== '' ? `${API}/read?port=${encodeURIComponent(port)}` : null)
          : (sshConnected && sshSession ? `${API}/ssh/read?id=${encodeURIComponent(sshSession.id)}` : null)
        if (channel === null) return undefined
        const controller = new AbortController()
        let stopped = false
        const channelKey = mode === 'serial' ? port : `ssh:${sshSession.id}`
        let cursor = cursorRef.current.port === channelKey ? cursorRef.current.cursor : false
        if (cursorRef.current.port !== channelKey) cursorRef.current = { port: channelKey, cursor: false }

        async function loop() {
          while (!stopped && !controller.signal.aborted) {
            let query = `${channel}&waitMs=3000`
            if (cursor !== false) query += `&since=${encodeURIComponent(String(cursor))}`
            let body = null
            let response = null
            try {
              response = await fetch(apiPath(query), { cache: 'no-store', signal: controller.signal })
              body = await response.json().catch(() => null)
            } catch (failure) {
              if (controller.signal.aborted || stopped) return
              if (aliveRef.current) setError(String(failure && failure.message ? failure.message : failure))
              return
            }
            if (stopped || controller.signal.aborted) return
            if (!response.ok || !body || body.ok !== true) {
              if (aliveRef.current) setError((body && body.error) || t('actionFailed'))
              return
            }
            cursor = typeof body.cursor === 'number' ? body.cursor : cursor
            cursorRef.current = { port: channelKey, cursor }
            if (typeof body.data === 'string' && body.data.length > 0) {
              const chunk = body.data
              if (aliveRef.current) {
                feed(termRef.current, chunk)
                bump()
              }
            }
            if (body.warning) {
              if (aliveRef.current) setError(String(body.warning))
            } else if (body.error) {
              if (aliveRef.current) setError(String(body.error))
            }
            if (body.connected === false) {
              if (aliveRef.current) {
                if (mode === 'serial') void refresh()
                else setSshSession((previous) => (previous ? { ...previous, connected: false, error: body.error || '' } : previous))
              }
              return
            }
            if (typeof body.rxBytes === 'number' || typeof body.txBytes === 'number') {
              if (mode === 'serial') {
                setStates((previous) => {
                  let changed = false
                  const next = previous.map((entry) => {
                    if (entry.port !== port) return entry
                    const merged = {
                      ...entry,
                      connected: body.connected === true,
                      baudRate: typeof entry.baudRate === 'number' ? entry.baudRate : baud,
                      rxBytes: typeof body.rxBytes === 'number' ? body.rxBytes : entry.rxBytes,
                      txBytes: typeof body.txBytes === 'number' ? body.txBytes : entry.txBytes,
                      error: body.error || '',
                      warning: body.warning || '',
                    }
                    if (merged.connected === entry.connected && merged.baudRate === entry.baudRate
                      && merged.rxBytes === entry.rxBytes && merged.txBytes === entry.txBytes
                      && merged.error === entry.error && merged.warning === entry.warning) return entry
                    changed = true
                    return merged
                  })
                  return changed ? next : previous
                })
              } else {
                setSshSession((previous) => {
                  if (!previous || previous.id !== sshSession.id) return previous
                  const nextConnected = body.connected === true
                  const nextRx = typeof body.rxBytes === 'number' ? body.rxBytes : previous.rxBytes
                  const nextTx = typeof body.txBytes === 'number' ? body.txBytes : previous.txBytes
                  if (nextConnected === previous.connected && nextRx === previous.rxBytes
                    && nextTx === previous.txBytes && (body.error || '') === previous.error) return previous
                  return { ...previous, connected: nextConnected, rxBytes: nextRx, txBytes: nextTx, error: body.error || '' }
                })
              }
            }
          }
        }

        loop()
        return () => { stopped = true; controller.abort() }
      }, [mode, port, connected, sshConnected, sshSession && sshSession.id])

      // Keep the view pinned to the bottom unless the user scrolled up.
      useEffect(() => {
        const node = termElRef.current
        if (node && autoScrollRef.current) {
          node.scrollTop = node.scrollHeight
          const top = node.scrollTop
          setView((previous) => (previous.top === top ? previous : { ...previous, top }))
        }
      })

      // Focus the terminal once a connection opens.
      useEffect(() => {
        if (active) focusTerminal()
      }, [active])

      // Assign reply callback (cursor position reports) on every render so it
      // writes through the latest port/connected state.
      termRef.current.onReply = (text) => { void sendText(text) }

      // ------------------------------------------------------------ actions

      async function post(path, payload) {
        const response = await fetch(apiPath(API + path), {
          method: 'POST',
          cache: 'no-store',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
        const body = await response.json().catch(() => null)
        if (!response.ok || !body || body.ok !== true) {
          throw new Error((body && body.error) || `HTTP ${response.status}`)
        }
        return body
      }

      async function pushSshResize(id, cols, rows) {
        try {
          await post('/ssh/resize', { id, cols, rows })
        } catch { /* the session may already be closed; ignore */ }
      }

      function applyState(next) {
        if (!next || typeof next.port !== 'string') return
        setStates((previous) => {
          const rest = previous.filter((entry) => entry.port !== next.port)
          return [...rest, next]
        })
      }

      async function connectPort(path, rate) {
        if (path === '' || busy) return
        setBusy(true)
        setError('')
        setSessionFlash('')
        resetScreen()
        bump()
        try {
          const body = await post('/open', { port: path, baudRate: Number(rate) })
          cursorRef.current = { port: path, cursor: false }
          openPortRef.current = path
          applyState(body.state)
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally {
          setBusy(false)
        }
      }

      function connect() {
        return connectPort(port, baud)
      }

      async function disconnect() {
        if (port === '' || busy) return
        setBusy(true)
        setError('')
        try {
          await post('/close', { port })
          cursorRef.current = { port, cursor: false }
          openPortRef.current = null
          setStates((previous) => previous.filter((entry) => entry.port !== port))
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally {
          setBusy(false)
        }
      }

      // Serialized write pump: one POST in flight at a time; keystrokes typed
      // while a POST is on the wire are merged into one follow-up write
      // instead of one HTTP request per key.
      async function pumpWrites() {
        if (writeInFlightRef.current) return
        const queue = writeChunksRef.current
        if (queue.length === 0) return
        const head = queue[0]
        let text = ''
        while (queue.length > 0 && queue[0].mode === head.mode && queue[0].port === head.port && queue[0].sshId === head.sshId) {
          text += queue.shift().text
        }
        writeInFlightRef.current = true
        try {
          if (head.mode === 'serial') {
            const body = await post('/write', { port: head.port, data: text })
            if (body.state) applyState(body.state)
          } else {
            if (!head.sshId) return
            const body = await post('/ssh/write', { id: head.sshId, data: text })
            if (typeof body.bytes === 'number') {
              setSshSession((previous) => (previous ? { ...previous, txBytes: previous.txBytes + body.bytes } : previous))
            }
          }
        } catch (failure) {
          if (aliveRef.current) {
            setError(`${t('sendFailed')}: ${String(failure && failure.message ? failure.message : failure)}`)
          }
        } finally {
          writeInFlightRef.current = false
        }
        if (queue.length > 0) void pumpWrites()
      }

      function sendText(text) {
        if (!active || text === '') return
        const chunk = { mode, port, sshId: sshIdRef.current, text }
        const queue = writeChunksRef.current
        const last = queue[queue.length - 1]
        if (last && last.mode === chunk.mode && last.port === chunk.port && last.sshId === chunk.sshId) {
          last.text += text
        } else {
          queue.push(chunk)
        }
        void pumpWrites()
      }

      function localFeed(text) {
        if (!localEcho || text === '') return
        const term = termRef.current
        if (text === '\x7f' || text === '\b') {
          if (term.col > 0) {
            term.col--
            if (term.screen[term.row][term.col] !== undefined
              && term.screen[term.row][term.col].cont === true && term.col > 0) term.col--
            clearCellPair(term.screen[term.row], term.col)
          }
          bump()
          return
        }
        if (text.startsWith('\x1b')) return
        feed(term, text.replace(/\r/g, '\r\n'))
        bump()
      }

      function typeText(text) {
        if (text === '') return
        // A keystroke means "I'm typing at the live prompt now": snap back to
        // the bottom even if the view had been scrolled up to read history.
        // PageUp/PageDown are navigation, so they keep the current view.
        if (text !== '\x1b[5~' && text !== '\x1b[6~') snapToBottom()
        sendText(text)
        localFeed(text)
      }

      function snapToBottom() {
        autoScrollRef.current = true
        const node = termElRef.current
        if (!node) return
        node.scrollTop = node.scrollHeight
        const top = node.scrollTop
        setView((previous) => (previous.top === top ? previous : { ...previous, top }))
      }

      async function clearScreen() {
        resetScreen()
        bump()
        if (mode === 'serial' && port !== '') {
          try {
            const body = await post('/clear', { port })
            if (typeof body.cursor === 'number') cursorRef.current = { port, cursor: body.cursor }
          } catch (failure) {
            setError(String(failure && failure.message ? failure.message : failure))
          }
        } else if (mode === 'ssh' && sshSession) {
          try {
            const body = await post('/ssh/clear', { id: sshSession.id })
            if (typeof body.cursor === 'number') cursorRef.current = { port: `ssh:${sshSession.id}`, cursor: body.cursor }
          } catch { /* the screen is already cleared locally */ }
        }
      }

      async function sshConnect(preset) {
        if (sshBusy) return
        const target = preset === undefined
          ? {
              host: sshHost.trim(),
              port: Number(sshPort) || 22,
              username: sshUser.trim(),
              password: sshPass === '' ? undefined : sshPass,
              privateKey: sshKey.trim() === '' ? undefined : sshKey.trim(),
            }
          : {
              host: String(preset.host || '').trim(),
              port: Number(preset.port) || 22,
              username: String(preset.username || '').trim(),
              password: preset.password === '' || preset.password === undefined ? undefined : preset.password,
              privateKey: preset.privateKey === '' || preset.privateKey === undefined ? undefined : preset.privateKey,
            }
        if (target.host === '' || target.username === '') return
        if (target.password === undefined && target.privateKey === undefined) {
          setSessionFlash(t('sessionNeedPassword'))
          return
        }
        setSshBusy(true)
        setError('')
        setSessionFlash('')
        resetScreen()
        bump()
        try {
          const term = termRef.current
          const body = await post('/ssh/open', {
            host: target.host,
            port: target.port,
            username: target.username,
            password: target.password,
            privateKey: target.privateKey,
            // Start the PTY at the size the pane actually has, so vim/less are
            // laid out for the real window from the first frame.
            cols: term.cols,
            rows: term.rows,
          })
          cursorRef.current = { port: null, cursor: false }
          setSshSession(body.session)
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally {
          setSshBusy(false)
        }
      }

      async function sshDisconnect() {
        if (sshSession === null || sshBusy) return
        setSshBusy(true)
        setError('')
        try {
          await post('/ssh/close', { id: sshSession.id })
        } catch (failure) {
          setError(String(failure && failure.message ? failure.message : failure))
        } finally {
          setSshSession(null)
          cursorRef.current = { port: null, cursor: false }
          setSshBusy(false)
        }
      }

      function enterBytes() {
        if (ending === 'lf') return '\n'
        if (ending === 'crlf') return '\r\n'
        return '\r'
      }

      function terminalSelection() {
        const el = termElRef.current
        const domText = (() => {
          if (!el || typeof window === 'undefined' || typeof window.getSelection !== 'function') return ''
          const selection = window.getSelection()
          if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return ''
          const range = selection.getRangeAt(0)
          if (!el.contains(range.commonAncestorContainer)) return ''
          return selection.toString()
        })()
        if (domText !== '') return domText
        return modelSelectionText()
      }

      /** Reset the screen and drop any grid selection left over it. */
      function resetScreen() {
        resetTerminal(termRef.current)
        selRef.current = null
        dragRef.current = false
      }

      // -------------------------------------------------- grid mouse selection

      /** Every row the grid currently holds: scrollback first, then the screen. */
      function allRows() {
        const term = termRef.current
        return term.scrollback.length > 0 ? term.scrollback.concat(term.screen) : term.screen
      }

      /** Map a mouse event to a { row, col } cell of the grid. */
      function pointToCell(event) {
        const el = termElRef.current
        if (el === null) return null
        const rows = allRows()
        if (rows.length === 0) return null
        const rect = el.getBoundingClientRect()
        const charW = charWRef.current > 0 ? charWRef.current : 8
        const x = event.clientX - rect.left + el.scrollLeft - PAD_X
        const y = event.clientY - rect.top + el.scrollTop - PAD_Y
        let rowIndex = Math.floor(y / LINE_H)
        if (rowIndex < 0) rowIndex = 0
        if (rowIndex > rows.length - 1) rowIndex = rows.length - 1
        let col = Math.round(x / charW)
        if (col < 0) col = 0
        const width = rows[rowIndex] !== undefined ? rows[rowIndex].length : termRef.current.cols
        if (col > width) col = width
        return { row: rowIndex, col }
      }

      function onTermMouseDown(event) {
        if (event.button !== 0) return
        const cell = pointToCell(event)
        if (cell === null) return
        // Own the gesture: without this the browser starts its own selection,
        // which the next re-render wipes out.
        event.preventDefault()
        dragRef.current = true
        selRef.current = { aRow: cell.row, aCol: cell.col, bRow: cell.row, bCol: cell.col }
        bump()
      }

      function onTermMouseMove(event) {
        if (dragRef.current !== true) return
        const cell = pointToCell(event)
        if (cell === null) return
        const sel = selRef.current
        if (sel !== null && sel.bRow === cell.row && sel.bCol === cell.col) return
        selRef.current = { aRow: sel.aRow, aCol: sel.aCol, bRow: cell.row, bCol: cell.col }
        bump()
      }

      function onTermMouseUp() {
        if (dragRef.current !== true) return
        dragRef.current = false
        const sel = selRef.current
        const collapsed = sel === null || (sel.aRow === sel.bRow && sel.aCol === sel.bCol)
        if (collapsed) selRef.current = null
        bump()
        focusTerminal()
      }

      /** Double-click selects the whole logical line under the pointer. */
      function onTermDoubleClick(event) {
        const cell = pointToCell(event)
        if (cell === null) return
        const rows = allRows()
        let first = cell.row
        let last = cell.row
        while (first > 0 && rows[first - 1] !== undefined && rows[first - 1].wrapped === true) first--
        while (last < rows.length - 1 && rows[last] !== undefined && rows[last].wrapped === true) last++
        selRef.current = { aRow: first, aCol: 0, bRow: last, bCol: Math.max(0, (rows[last] ? rows[last].length : 1) - 1) }
        bump()
      }

      function clearSelection() {
        if (selRef.current === null) return
        selRef.current = null
        bump()
      }

      /** Text of the grid selection, line by line (wrapped rows stay joined). */
      function modelSelectionText() {
        const sel = selRef.current
        if (sel === null) return ''
        const rows = allRows()
        let startRow = sel.aRow
        let startCol = sel.aCol
        let endRow = sel.bRow
        let endCol = sel.bCol
        if (endRow < startRow || (endRow === startRow && endCol < startCol)) {
          startRow = sel.bRow; startCol = sel.bCol; endRow = sel.aRow; endCol = sel.aCol
        }
        const out = []
        for (let r = startRow; r <= endRow && r < rows.length; r++) {
          const row = rows[r]
          if (row === undefined) continue
          const from = r === startRow ? startCol : 0
          const to = r === endRow ? endCol : row.length - 1
          let line = ''
          for (let c = from; c <= to && c < row.length; c++) {
            const cell = row[c]
            if (cell === undefined || cell.cont === true) continue
            line += cell.ch
          }
          out.push(line.replace(/\s+$/, ''))
        }
        return out.join('\n')
      }

      function onImeKeyDown(event) {
        if (composingRef.current || event.isComposing || event.key === 'Process') return
        onKeyDown(event)
      }

      function onKeyDown(event) {
        if (!active) return
        if (event.isComposing || event.key === 'Process') return
        const key = event.key
        const ctrl = event.ctrlKey && !event.altKey && !event.metaKey
        if (event.metaKey) return
        // Ctrl+V: read the clipboard asynchronously and send it (a plain div
        // receives no native paste event).
        if (ctrl && (key === 'v' || key === 'V')) {
          event.preventDefault()
          void pasteFromClipboard()
          return
        }
        // Ctrl+C with a text selection copies it; with nothing selected it is
        // the usual break byte, 0x03.
        if (ctrl && (key === 'c' || key === 'C')) {
          const selected = terminalSelection()
          if (selected !== '') {
            event.preventDefault()
            void copyToClipboard(selected)
            return
          }
          if (event.shiftKey) return
        }
        let out = ''
        if (key === 'Enter') {
          out = enterBytes()
        }
        else if (key === 'Backspace') out = '\x7f'
        else if (key === 'Tab') out = event.shiftKey ? '\x1b[Z' : '\t'
        else if (key === 'Escape') out = '\x1b'
        else if (key === 'ArrowUp') out = '\x1b[A'
        else if (key === 'ArrowDown') out = '\x1b[B'
        else if (key === 'ArrowRight') out = '\x1b[C'
        else if (key === 'ArrowLeft') out = '\x1b[D'
        else if (key === 'Home') out = '\x1b[H'
        else if (key === 'End') out = '\x1b[F'
        else if (key === 'PageUp') out = '\x1b[5~'
        else if (key === 'PageDown') out = '\x1b[6~'
        else if (key === 'Insert') out = '\x1b[2~'
        else if (key === 'Delete') out = '\x1b[3~'
        else if (key.length === 1) {
          if (ctrl) {
            const lower = key.toLowerCase()
            if (lower >= 'a' && lower <= 'z') out = String.fromCharCode(lower.charCodeAt(0) - 96)
            else if (key === '[') out = '\x1b'
            else if (key === '\\') out = '\x1c'
            else if (key === ']') out = '\x1d'
            else if (key === '^') out = '\x1e'
            else if (key === '_') out = '\x1f'
            else if (key === '?') out = '\x7f'
            else if (key === ' ') out = '\x00'
            else out = ''
          } else if (event.altKey) {
            out = '\x1b' + key
          } else {
            out = key
          }
        }
        if (out === '') return
        event.preventDefault()
        typeText(out)
      }

      function onPaste(event) {
        event.preventDefault()
        event.stopPropagation()
        if (!active) return
        const clip = event.clipboardData ? event.clipboardData.getData('text/plain') : ''
        if (clip === '') return
        const normalized = clip.replace(/\r\n/g, '\r').replace(/\n/g, '\r')
        typeText(normalized)
      }

      // ---------------------------------------------------------- IME input

      function onCompositionStart() {
        composingRef.current = true
      }

      function onCompositionEnd(event) {
        composingRef.current = false
        justComposedRef.current = true
        // Clear the guard after the current task: browsers that fire a final
        // InputEvent right after compositionend must not resend the same text.
        setTimeout(() => { justComposedRef.current = false }, 0)
        const el = imeElRef.current
        const text = typeof event.data === 'string' && event.data !== ''
          ? event.data
          : (el ? el.value : '')
        if (el) el.value = ''
        if (text !== '' && active) typeText(text)
      }

      function onImeInput(event) {
        if (composingRef.current) return
        // A browser may fire a final input event after compositionend; that
        // text was already sent there, so ignore the duplicate.
        if (justComposedRef.current) {
          const el = event.currentTarget
          if (el) el.value = ''
          return
        }
        const el = event.currentTarget
        const text = el.value
        if (text === '') return
        el.value = ''
        if (active) typeText(text)
      }

      function focusTerminal() {
        const el = imeElRef.current
        if (el && typeof el.focus === 'function') el.focus({ preventScroll: true })
      }

      async function copyToClipboard(text) {
        try {
          if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            await navigator.clipboard.writeText(text)
            return
          }
        } catch { /* clipboard denied: fall through to execCommand */ }
        try {
          const area = document.createElement('textarea')
          area.value = text
          area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
          document.body.appendChild(area)
          area.select()
          document.execCommand('copy')
          area.remove()
        } catch { /* ignore copy failure */ }
      }

      async function pasteFromClipboard() {
        if (!active) return
        let clip = ''
        try {
          if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
            clip = await navigator.clipboard.readText()
          }
        } catch (failure) {
          if (aliveRef.current) setError(`${t('sendFailed')}: ${String(failure && failure.message ? failure.message : failure)}`)
          return
        }
        if (clip === '') return
        typeText(clip.replace(/\r\n/g, '\r').replace(/\n/g, '\r'))
      }

      function onScroll(event) {
        const el = event.currentTarget
        autoScrollRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 30
        const top = el.scrollTop
        setView((previous) => (previous.top === top ? previous : { ...previous, top }))
      }

      // -------------------------------------------------------------- render

      const options = ports.map((item) => ({ path: item.path, label: portLabel(item) }))
      if (port !== '' && !options.some((item) => item.path === port)) {
        options.unshift({ path: port, label: connected ? `${port} (${t('connected')})` : port })
      }
      // Does the selected saved entry already carry credentials? Then picking
      // it connects without asking for a password again.
      const selectedEntry = sessionId === '' ? undefined : saved.find((item) => item.id === sessionId)
      const selectedEntryHasPassword = selectedEntry !== undefined && typeof selectedEntry.password === 'string' && selectedEntry.password !== ''

      const term = termRef.current
      const scrollback = term.scrollback
      const cols = term.cols
      const rowsToRender = scrollback.length > 0 ? scrollback.concat(term.screen) : term.screen
      const totalRows = rowsToRender.length

      // Only rows in the viewport (plus a small overscan) become DOM.
      const visibleStart = Math.max(0, Math.floor(view.top / LINE_H) - 1)
      const visibleEnd = Math.min(totalRows, Math.ceil((view.top + view.height) / LINE_H) + 1)

      const renderRow = (row, rowIndex) => {
        const screenRow = rowIndex - scrollback.length
        // The cursor sits on the first cell of the character at term.col; if
        // that lands on the continuation half of a wide char, mark the head.
        let cursorCol = -1
        if (screenRow >= 0 && screenRow === term.row && term.showCursor) {
          cursorCol = Math.min(term.col, cols - 1)
          while (cursorCol > 0 && row[cursorCol] !== undefined && row[cursorCol].cont === true) cursorCol--
        }
        // Columns of this row covered by the grid selection.
        let selFrom = -1
        let selTo = -1
        const sel = selRef.current
        if (sel !== null) {
          const topRow = Math.min(sel.aRow, sel.bRow)
          const bottomRow = Math.max(sel.aRow, sel.bRow)
          if (rowIndex >= topRow && rowIndex <= bottomRow) {
            if (topRow === bottomRow) {
              selFrom = Math.min(sel.aCol, sel.bCol)
              selTo = Math.max(sel.aCol, sel.bCol)
            } else if (rowIndex === topRow) {
              selFrom = sel.aRow <= sel.bRow ? sel.aCol : sel.bCol
              selTo = cols - 1
            } else if (rowIndex === bottomRow) {
              selFrom = 0
              selTo = sel.aRow <= sel.bRow ? sel.bCol : sel.aCol
            } else {
              selFrom = 0
              selTo = cols - 1
            }
          }
        }
        const parts = []
        let sig = null
        let style = null
        let text = ''
        const flush = () => {
          if (text === '') return
          parts.push(h('span', { key: parts.length, style: style || undefined }, text))
          text = ''
        }
        for (let c = 0; c < cols; c++) {
          const cell = row[c] === undefined ? BLANK : row[c]
          const isCursor = cursorCol === c
          const isSelected = selFrom >= 0 && c >= selFrom && c <= selTo
          const nextStyle = cellStyle(cell, isCursor, focused, isSelected)
          const nextSig = `${isCursor ? 1 : 0}|${isSelected ? 1 : 0}|${cell.cont === true ? 1 : 0}|${nextStyle.color}|${nextStyle.background || ''}|${nextStyle.fontWeight || ''}|${nextStyle.textDecoration || ''}|${nextStyle.outline || ''}`
          if (nextSig !== sig) {
            flush()
            sig = nextSig
            style = nextStyle
          }
          // A continuation cell is covered by the two-column glyph in the
          // preceding cell, so it must not add another character (otherwise
          // the row would be one cell wider than the grid).
          if (cell.cont !== true) text += cell.ch
        }
        flush()
        return h('div', { key: `row-${rowIndex}`, style: S.row, 'data-serial-row': rowIndex }, parts)
      }

      const visibleRows = []
      for (let i = visibleStart; i < visibleEnd; i++) visibleRows.push(renderRow(rowsToRender[i], i))

      const statusText = t('stats', {
        port: port === '' ? '—' : port,
        baud: current && current.baudRate ? current.baudRate : baud,
        state: connected ? t('connected') : t('disconnected'),
        rx: `${current && typeof current.rxBytes === 'number' ? current.rxBytes : 0}`,
        tx: `${current && typeof current.txBytes === 'number' ? current.txBytes : 0}`,
      })

      return h('div', { style: S.page, 'data-serial-terminal-panel': true },
        h('div', { style: S.toolbar },
          h('span', { style: S.field },
            h('span', { style: S.label }, t('mode')),
            h('select', {
              style: S.select,
              value: mode,
              disabled: active || busy || sshBusy,
              'aria-label': 'mode',
              onChange: (event) => {
                setMode(event.target.value)
                setError('')
                resetScreen()
                cursorRef.current = { port: null, cursor: false }
                bump()
              },
            },
            h('option', { value: 'serial' }, `${t('modeSerial')} / ${t('port')}`),
            h('option', { value: 'ssh' }, 'SSH'))),
          mode === 'serial'
            ? [
                h('span', { style: S.field, key: 'port-field' },
                  h('span', { style: S.label }, t('port')),
                  h('select', {
                    style: S.select,
                    value: port,
                    disabled: connected || busy,
                    'aria-label': t('port'),
                    onChange: (event) => { setPort(event.target.value); setError('') },
                  },
                  options.length === 0
                    ? h('option', { value: '' }, loading ? t('loading') : t('noPorts'))
                    : options.map((item) => h('option', { key: item.path, value: item.path }, item.label)))),
                h('span', { style: S.field, key: 'baud-field' },
                  h('span', { style: S.label }, t('baudRate')),
                  h('select', {
                    style: S.select,
                    value: String(baud),
                    disabled: connected || busy,
                    'aria-label': t('baudRate'),
                    onChange: (event) => setBaud(Number(event.target.value)),
                  },
                  [...new Set([9600, 19200, 38400, 57600, 115200, 230400, 460800, 921600, Number(baud)])]
                    .sort((a, b) => a - b)
                    .map((rate) => h('option', { key: rate, value: String(rate) }, String(rate))))),
                h('button', {
                  key: 'refresh', type: 'button', style: S.button, disabled: busy || loading,
                  onClick: () => { setError(''); void refresh() },
                }, t('refresh')),
                connected
                  ? h('button', {
                      key: 'disconnect', type: 'button', style: S.button, disabled: busy, onClick: () => { void disconnect() },
                    }, t('disconnect'))
                  : h('button', {
                      key: 'connect', type: 'button', style: S.primaryButton, disabled: busy || port === '', onClick: () => { void connect() },
                    }, busy ? t('connecting') : t('connect')),
              ]
            : [
                h('span', { style: S.field, key: 'host-field' },
                  h('span', { style: S.label }, t('sshHost')),
                  h('input', {
                    style: S.input, value: sshHost, disabled: sshConnected || sshBusy,
                    placeholder: '192.168.1.44', 'aria-label': t('sshHost'),
                    onChange: (event) => setSshHost(event.target.value),
                    onKeyDown: (event) => { if (event.key === 'Enter' && !sshConnected && !sshBusy) { event.preventDefault(); event.stopPropagation(); void sshConnect() } },
                  })),
                h('span', { style: S.field, key: 'ssh-port-field' },
                  h('span', { style: S.label }, t('sshPort')),
                  h('input', {
                    style: S.inputNarrow, value: sshPort, disabled: sshConnected || sshBusy,
                    inputMode: 'numeric', 'aria-label': t('sshPort'),
                    onChange: (event) => setSshPort(event.target.value),
                  })),
                h('span', { style: S.field, key: 'user-field' },
                  h('span', { style: S.label }, t('sshUser')),
                  h('input', {
                    style: S.input, value: sshUser, disabled: sshConnected || sshBusy,
                    placeholder: 'root', 'aria-label': t('sshUser'),
                    onChange: (event) => setSshUser(event.target.value),
                  })),
                h('span', { style: S.field, key: 'pass-field' },
                  h('span', { style: S.label }, t('sshPass')),
                  h('input', {
                    ref: sshPassRef,
                    style: S.input, value: sshPass, disabled: sshConnected || sshBusy,
                    type: 'password', autoComplete: 'off', 'aria-label': t('sshPass'),
                    onChange: (event) => setSshPass(event.target.value),
                    onKeyDown: (event) => { if (event.key === 'Enter' && !sshConnected && !sshBusy) { event.preventDefault(); event.stopPropagation(); void sshConnect() } },
                  })),
                h('span', { style: S.field, key: 'key-field' },
                  h('span', { style: S.label }, t('sshKey')),
                  h('input', {
                    style: S.input, value: sshKey, disabled: sshConnected || sshBusy,
                    placeholder: '~/.ssh/id_rsa', 'aria-label': t('sshKey'),
                    onChange: (event) => setSshKey(event.target.value),
                  })),
                sshConnected
                  ? h('button', {
                      key: 'ssh-disconnect', type: 'button', style: S.button, disabled: sshBusy, onClick: () => { void sshDisconnect() },
                    }, t('sshDisconnect'))
                  : h('button', {
                      key: 'ssh-connect', type: 'button', style: S.primaryButton,
                      disabled: sshBusy || sshHost.trim() === '' || sshUser.trim() === '',
                      onClick: () => { void sshConnect() },
                    }, sshBusy ? t('sshConnecting') : t('sshConnect')),
              ],
          h('button', {
            type: 'button', style: S.button, disabled: busy || sshBusy, onClick: () => { void clearScreen() },
          }, t('clear')),
          mode === 'serial'
            ? h('span', { style: S.field },
                h('span', { style: S.label }, t('enter')),
                h('select', {
                  style: S.select, value: ending, 'aria-label': t('enter'),
                  onChange: (event) => setEnding(event.target.value),
                },
                h('option', { value: 'cr' }, 'CR'),
                h('option', { value: 'lf' }, 'LF'),
                h('option', { value: 'crlf' }, 'CRLF')))
            : null,
          h('button', {
            type: 'button', style: localEcho ? S.activeButton : S.button,
            'aria-pressed': localEcho,
            onClick: () => setLocalEcho((value) => !value),
            title: t('localEcho'),
          }, `${t('localEcho')}: ${localEcho ? t('on') : t('off')}`),
          typeof props.openNewTab === 'function'
            ? h('button', {
                type: 'button', style: S.button,
                onClick: props.openNewTab,
                title: t('newTab'),
              }, `+ ${t('newTab')}`)
            : null),
        error !== ''
          ? h('div', { role: 'alert', style: S.error }, error)
          : null,
        h('div', { style: S.terminalShell },
          h('div', {
            ref: termElRef,
            tabIndex: 0,
            role: 'textbox',
            'aria-readonly': true,
            'aria-multiline': true,
            'aria-label': t('terminal'),
            style: S.terminalScroll,
            onScroll,
            onKeyDown,
            // The grid owns its selection: dragging paints the highlight in the
            // cell model and Ctrl+C copies that text. (A native DOM selection
            // cannot survive the re-renders that streaming output causes.)
            onMouseDown: onTermMouseDown,
            onMouseMove: onTermMouseMove,
            onMouseUp: onTermMouseUp,
            onDoubleClick: onTermDoubleClick,
            onFocus: () => {
              setFocused(true)
              // Tabbing/clicking the grid itself moves focus to the IME host
              // so typed text (and IME composition) always has one target.
              if (typeof document !== 'undefined' && document.activeElement === termElRef.current) focusTerminal()
            },
            onBlur: (event) => {
              const next = event.relatedTarget
              if (!(next && imeElRef.current && next === imeElRef.current)) setFocused(false)
            },
          },
          h('div', { style: { height: `${totalRows * LINE_H}px`, position: 'relative', width: '100%' } },
            h('div', { style: { position: 'absolute', left: 0, right: 0, top: `${visibleStart * LINE_H}px` } }, visibleRows))),
          // Empty textarea so IME composition (Chinese etc.) works; all
          // normal keys are handled by its onKeyDown.
          h('textarea', {
            ref: imeElRef,
            style: S.ime,
            'aria-label': t('terminal'),
            autoComplete: 'off', autoCorrect: 'off', autoCapitalize: 'off', spellCheck: false,
            rows: 1, tabIndex: -1,
            onKeyDown: onImeKeyDown,
            onInput: onImeInput,
            onPaste,
            onCompositionStart,
            onCompositionEnd,
            onFocus: () => {
              setFocused(true)
              // Focus arriving directly on the host (not from the terminal
              // grid) must not move anywhere else.
            },
            onBlur: (event) => {
              if (event.relatedTarget !== termElRef.current) setFocused(false)
            },
          })),
        h('div', { style: S.statusbar },
          h('span', { style: S.dot(active) }),
          h('span', null, mode === 'serial'
            ? statusText
            : (sshSession === null
                ? t('sshDisconnected')
                : `${sshSession.username}@${sshSession.host}:${sshSession.port} · ${sshConnected ? t('connected') : t('disconnected')} · RX ${sshSession.rxBytes || 0} / TX ${sshSession.txBytes || 0}`)),
          active ? null : h('span', { style: S.hint }, t('focusHint'))),
        h('div', { style: S.sessionBar, 'data-serial-sessions': true, 'data-serial-logbar': true },
          h('span', { style: S.field },
            h('span', { style: S.label, title: t('sessionHint') }, t('session')),
            h('select', {
              style: S.select, value: sessionId, 'aria-label': t('session'), title: t('sessionHint'),
              // Picking a saved entry is how you reconnect, so this stays
              // usable while connected; only a connection attempt blocks it.
              disabled: busy || sshBusy,
              onChange: (event) => { void applySession(event.target.value) },
            },
            h('option', { value: '' }, t('sessionManual')),
            saved.length === 0
              ? h('option', { value: '__empty__', disabled: true }, t('sessionEmpty'))
              : null,
            saved.map((item) => h('option', { key: item.id, value: item.id },
              `${item.name} · ${item.mode === 'ssh'
                ? `${item.username || ''}@${item.host || ''}:${item.port || 22}`
                : `${item.port}@${item.baudRate}`}`)))),
          sessionId === ''
            ? null
            : h('button', {
                type: 'button', style: S.primaryButton,
                disabled: busy || sshBusy,
                onClick: () => { void applySession(sessionId) },
                title: t('sessionHint'),
              }, t('sessionConnect')),
          h('input', {
            style: S.sessionInput, value: sessionName, placeholder: t('sessionName'),
            // Typing a name must work while connected — that is exactly when
            // you decide the connection is worth keeping.
            disabled: busy || sshBusy, 'aria-label': t('sessionName'),
            onChange: (event) => setSessionName(event.target.value),
            onKeyDown: (event) => { if (event.key === 'Enter') { event.preventDefault(); saveSession() } },
          }),
          h('button', {
            type: 'button', style: S.button, disabled: busy || sshBusy || sessionName.trim() === '',
            onClick: saveSession, title: t('sessionNote'),
          }, t('sessionSave')),
          sessionId === ''
            ? null
            : h('button', {
                type: 'button', style: S.button, disabled: busy || sshBusy,
                onClick: deleteSession,
              }, t('sessionDelete')),
          h('label', { style: S.remember, title: t('sessionRememberNote') },
            h('input', {
              type: 'checkbox', checked: rememberPass,
              'aria-label': t('sessionRemember'),
              onChange: (event) => {
                const next = event.target.checked
                setRememberPass(next)
                storeRememberPass(next)
              },
            }),
            h('span', null, t('sessionRemember'))),
          h('span', { style: S.sessionNote, title: t('sessionRememberNote') },
            sessionFlash || (selectedEntryHasPassword ? t('sessionRememberOn') : t('sessionHint'))),
          h('span', { style: S.field },
            h('span', { style: S.label }, t('logFolder')),
            h('input', {
              style: S.folderInput, value: logFolder, readOnly: true,
              placeholder: t('logFolderPlaceholder'), 'aria-label': t('logFolder'),
              title: logFolder,
            }),
            h('button', {
              type: 'button', style: S.button,
              disabled: logActive !== null,
              onClick: () => { void chooseLogFolder() },
              title: t('logFolder'),
            }, t('logChoose'))),
          h('span', { style: S.field },
            h('span', { style: S.label }, t('logFile')),
            h('input', {
              style: S.sessionInput, value: logName,
              placeholder: 'session1.log', 'aria-label': t('logFile'),
              disabled: logActive !== null,
              onChange: (event) => onChangeLogName(event.target.value),
            })),
          logActive === null
            ? h('button', {
                type: 'button', style: S.primaryButton,
                disabled: logBusy || !active || logFolder.trim() === '' || logName.trim() === '',
                onClick: () => { void startLog() },
                title: t('log'),
              }, t('logStart'))
            : h('button', {
                type: 'button', style: S.activeButton,
                disabled: logBusy,
                onClick: () => { void stopLog() },
                title: t('log'),
              }, t('logStop')),
          logActive === null
            ? null
            : h('span', { style: S.logSaving, title: logActive.path },
                t('logSaving', { path: logActive.path, bytes: `${logActive.bytes || 0}` }))))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-serial: locale')

        // The start-page card grid lists each page type's guide entries (the
        // same source as 上下文 / 新建终端 / 浏览器). Register one page type
        // with a guide entry; clicking the card opens it in the right sidebar,
        // whose body and tab title are the two pane seats below.
        // The directory picker gives the log-file row a native folder dialog.
        let pickDirectory
        try {
          ctx.inject(['uiWorkspace'], (inner) => {
            const workspace = inner.uiWorkspace ?? (typeof inner.get === 'function' ? inner.get('uiWorkspace') : undefined)
            if (workspace && typeof workspace.pickDirectory === 'function') {
              pickDirectory = () => workspace.pickDirectory()
            }
          })
        } catch { /* picker unavailable: the log row asks for the path */ }
        ctx.effect(() => {
          const seat = ctx.inject(['sidebarRightTabs'], (inner) => {
            const tabs = inner.sidebarRightTabs ?? (typeof inner.get === 'function' ? inner.get('sidebarRightTabs') : undefined)
            if (tabs === undefined || typeof tabs.register !== 'function') return undefined
            const disposers = []
            const keep = (dispose) => {
              if (typeof dispose === 'function') disposers.push(dispose)
            }
            try {
              keep(tabs.register({
                id: 'dsh-serial',
                kind: 'dsh-serial',
                multiple: true,
                keepMounted: true,
                title: () => t('title'),
                guide: [{
                  id: 'dsh-serial',
                  order: 35,
                  title: () => t('title'),
                  description: () => t('guideDescription'),
                  icon: SerialIcon,
                }],
              }))
              keep(inner.slots.inject('sidebar.right.pane.tab', () => inner.slots.register({
                name: 'sidebar.right.pane.tab',
                key: 'dsh-serial',
                locale: NS,
              }, (props) => h(SerialPanelHost, { ...props, t, pickDirectory }))))
              keep(inner.slots.inject('sidebar.right.pane.tab.title', () => inner.slots.register({
                name: 'sidebar.right.pane.tab.title',
                key: 'dsh-serial',
                locale: NS,
              }, () => h('span', null, t('title')))))
            } catch (error) {
              for (const dispose of disposers.splice(0).reverse()) {
                try { dispose() } catch { /* keep the original failure */ }
              }
              throw error
            }
            return () => {
              for (const dispose of disposers.splice(0).reverse()) {
                try { dispose() } catch { /* ignore release failure */ }
              }
            }
          })
          return () => {
            try { seat?.dispose?.() } catch { /* ignore release failure */ }
          }
        }, 'dsh-serial: start-page card and right-sidebar page')
      },
    }
  },
})
