# dsh-serial

Serial-port panel and Agent tools for DeepSeek Harness.

## What it does

- Adds a **Serial port** (串口工具) card to the **start page** (the same grid
  that lists 文件 / 新建终端 / 上下文 / 浏览器). Clicking it opens a PuTTY /
  SecureCRT-style terminal in the right sidebar with a mode switch:
  **Serial** (COM port + baud rate) or **SSH** (host, port, username,
  password or private key path/PEM). The terminal is a white screen with
  black text and a 10,000-line scrollback, ANSI colors/cursor handling (CSI cursor movement,
  erase display/line, SGR colors incl. 256-color), and a scan-port toolbar.
  The screen has an **alternate screen** (CSI `?1049h/l`, `?47h/l`): full-screen
  programs such as `vi`/`vim`, `less`, `top` and `man` draw there without
  polluting the shell scrollback, and the shell screen and cursor come back on
  exit. The row count follows the pane height and the column count its width;
  both are pushed to the SSH PTY via window-change so full-screen programs lay
  out for the real window.
  The column count follows the pane width (reflowing wrapped lines when the
  sidebar is resized), and only the visible slice of the scrollback is rendered
  so long logs stay fast.
  Keystrokes go straight to the port as raw bytes (arrows, Backspace, Tab,
  Esc, Ctrl+A..Ctrl+Z, Enter picks CR/LF/CRLF); optional local Echo shows what
  you typed when the device does not echo. **Text selection is drawn by the
  terminal itself**: press and drag over the grid to select (the highlight is a
  cell range, so it survives the constant re-renders that streaming output
  causes), double-click selects the whole logical line, **Ctrl+C** copies the
  selection and **Ctrl+V** pastes into the port. With nothing selected, Ctrl+C
  sends the usual break byte `0x03`.
  **Unicode/IME input**: Chinese (and other IME) text is composed in an invisible
  textarea and the committed text is sent as UTF-8; the screen stores wide
  (CJK / fullwidth) characters in two cells, combining marks attach to the
  previous cell, and wide characters are never split when wrapping or
  reflowing. The Host also waits for a complete UTF-8 sequence instead of
  splitting a read in the middle of a character. Pressing **Enter** jumps the
  view back to the live bottom even when you had scrolled up.
  8N1, baud rate selectable.
- **Multiple terminal tabs**: the tab type is registered with `multiple: true`
  (like the built-in terminal and browser). Each open tab is an independent
  terminal with its own connection, settings, screen and scrollback; use the
  **+ 新建标签 / + New tab** button in the toolbar to open another one. Tabs
  survive switching (keepMounted) and closing a tab releases the COM port /
  SSH session that tab owns only (other tabs keep theirs). The Host still
  enforces one open handle per COM port, so two tabs cannot both connect to
  the same COM port; they can connect to different ports, or to SSH hosts.
- SSH mode runs an interactive shell (`xterm-256color` PTY) over the bundled
  `ssh2` library (`vendor/node_modules/ssh2`). Host keys are accepted on
  first connection (no known_hosts verification) — use it only for devices
  you trust. SSH sessions expose tools `ssh_list`, `ssh_open`, `ssh_read`,
  `ssh_write`, `ssh_close` to the Agent; the panel and tools share the same
  session stream and separate read cursors, exactly like serial.
- **Real-time log file** (SecureCRT-style): a second bottom bar has a
  **Log folder** (chosen through DSH's native directory picker, `选择…`) and a
  **File name** (default `session1.log`). Click **开始记录 / Start log** while
  a port or SSH session is connected and every received byte is appended to
  `<folder>/<file>` on the **Host machine** as it arrives; **停止记录 / Stop
  log** closes the file. The status shows the full path and written byte count
  (refreshed every 2 s). The folder and name are remembered in `localStorage`
  (`dsh-serial.logprefs.v1`). The log ends when its connection closes, when a
  different saved session is applied, or when the tab closes. The file is
  opened in append mode (existing content is kept); it stores the received byte
  stream (ANSI escape sequences included), not a cleaned-up screen snapshot.
- **Saved connections** (SecureCRT-style): the bottom bar has a **已存连接**
  dropdown, a name field, **保存** and **删除**. An entry stores the mode plus
  serial `port`/`baudRate`/`lineEnding`, or SSH `host`/`port`/`username`/
  `privateKey` (a key path or PEM). Entries are listed as
  `name · root@192.168.1.205:22` / `name · COM92@115200`.
  - **One-click reuse**: selecting an entry applies its settings and connects
    immediately — serial always, SSH when the entry has a saved private key or
    password. Entries saved without credentials fill everything except the
    password, focus the password field and say so; press **连接** after typing
    it. The **连接** button re-runs the selected entry, which is also the way to
    reconnect to the same entry (`change` does not fire twice).
  - **记住密码 / Remember password** (opt-in checkbox): when ticked, saving an
    SSH entry also stores its password **as plain text in this browser's
    localStorage**, so the entry connects on selection alone. Only use it on
    your own machine. Selecting an entry prefills the name field, so
    "select → type password → tick → 保存" upgrades that same entry instead of
    creating a duplicate.
  - Switching entries while connected drops the current connection first.
  - Saving works **while connected** (that is when you decide it is worth
    keeping); saving with the selected entry's name updates it in place, a
    different name adds a new entry. Passwords are **never** saved. Stored in
    this browser's `localStorage` under `dsh-serial.sessions.v1` (per Web
    origin, not synced between machines or browsers).
- Registers Host tools for the Agent that share the **same connection** as the
  panel:
  - `serial_list` — ports reported by the OS and which are open here.
  - `serial_open` — open a port (`baudRate`, optional `dtr`/`rts`).
  - `serial_close` — close it and release the port.
  - `serial_write` — send UTF-8 text (optional `lineEnding`) or hex bytes
    (`hex: true`).
  - `serial_read` — read new bytes; keeps a cursor per Agent, can wait up to
    5000 ms for data.
  - `serial_status` — open ports, baud rate, DTR/RTS, byte counters, errors.
  - `ssh_list` — live SSH terminal sessions and their counters.
  - `ssh_open` — open an interactive SSH shell (password or private key).
  - `ssh_read` — read new SSH output (per-Agent cursor, optional `waitMs`).
  - `ssh_write` — send keystrokes/text to the SSH shell.
  - `ssh_close` — end the SSH session.
- **Latency notes**: the read loop issues the next long-poll immediately
  after handling data (no fixed 50 ms sleep), repaints are coalesced to one
  per animation frame (and skipped while the tab is hidden), write responses
  only trigger state updates when a counter actually changed, rapid keystrokes
  are merged into a single `/write` POST (one request in flight at a time;
  keys typed during a request queue and go out together), the Host wakes
  waiting long-polls immediately on data (no 8 ms debounce), and a small
  write (< 1 KiB) completes on its write callback without waiting for `drain`.
- Received bytes are buffered in the Host (512 KiB per port) and streamed to the
  panel by one long-polling request at a time, so idle CPU and UI cost stay low.

## Usage

1. Refresh the Web UI and choose **串口工具 / Serial port** on the start page.
2. Pick a port and baud rate (default 115200), then **Connect**.
3. Click the terminal and type: keys go directly to the device. Enter sends
   CR by default (switch to LF / CRLF in the toolbar); **Clear** clears the
   screen; **Echo** mirrors typed characters locally.
4. The Agent can use `serial_open`, `serial_read`, etc. on the same port. The
   Agent's read cursor is separate from the panel's.

## Important limitations

- **A COM port can be opened by only one process.** If another program (for
  example the old MCP serial server or a terminal) holds the port, connecting
  fails with an error that says the port is busy. Close it there first.
- **Opening defaults to DTR and RTS low** (`hupcl: false`, then an explicit
  `set` with `dtr: false, rts: false`), because many boards reset when DTR goes
  high. Pass `dtr: true` / `rts: true` only when the device needs it. This
  default has **not been tested on the real board yet**.
- Received data is decoded as UTF-8 for both the panel and `serial_read`.
  Binary protocols that send arbitrary bytes will show replacement characters;
  use `serial_write` with `hex: true` for binary output. There is no hex display
  in the panel yet.
- If more than 512 KiB arrives before it is read, the oldest bytes are dropped
  (the tool reports this on the next read).
- The tools are **not** covered by the `dsh-write-guard` "Device writable"
  switch, because that plugin's list still names only the old `mcp__acore__serial_*`
  tools. Add the new tool names there if you want the switch to gate them.
- The panel works in the normal Web UI (same-origin `/dsh-serial/...`). A file
  scheme host might need the `/api` prefix that `apiPath()` handles; it has not
  been tested outside the local Web UI.

## Files

- `index.js` — Host: serial manager, tools, HTTP routes.
- `client.js` — Client: start-page card and right-sidebar panel.
- `vendor/node_modules` — minimal run-time dependencies (`serialport@13.0.0`
  and its parser/binding packages, Windows x64 prebuild only). Copied from the
  globally installed `@yuanchilin/mcp-serial`, which bundles `serialport`; the
  old MCP server is not otherwise used or modified.
- `locale/en.json`, `locale/zh.json`, `icon.svg` — plugin metadata and icon.
