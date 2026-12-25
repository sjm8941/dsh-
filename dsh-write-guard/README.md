# dsh-write-guard

为每个 DSH 会话在输入框工具行（发送按钮左侧）增加两个开关：「设备可写」与「源码可写」。

## 行为

- 未动过开关的会话**照常工作**，不受限制；子代理、定时、API 等没有开关界面的会话也照常工作。
- 在某个会话里切换过任一开关后，该会话即进入受控状态：
  - 「设备可写」关闭时，拒绝向串口设备发送数据（`serial_send`、`serial_write`、`serial_send_file`、`serial_xmodem_send`）。
  - 「源码可写」关闭时，拒绝修改源码（本机 `write` / `edit` / `apply_patch` / `str_replace_editor` 的非 `view` 命令，以及 `dsh-remote` 的 `rw_write_file`、`rw_edit`、`rw_append`、`rw_mkdir`、`rw_remove`、`rw_move`、`rw_upload`、`rw_push`、`rw_dsh_install`）。
  - shell/终端工具（`pwsh`、`bash`、`rw_exec`、`terminal_open`、`terminal_send`、`terminal_signal`、`terminal_close`）需两个开关同时打开，否则拒绝，避免绕过。
  - 读取类工具（`read`、`glob`、`grep`、`rw_read_file`、`rw_list_dir`、`serial_read` 等）始终允许。
- 子代理、分身会话（`header.parentSession` 链）继承最近的受控祖先会话的开关状态。
- 所有状态只保存在 Host 进程内存中，DSH 重启后恢复为未受控（照常工作）。
- 状态接口 `GET/POST /dsh-write-guard/state` 只接受同源请求和真实存在的会话 ID，拒绝跨站与未知会话。

## 安装

在 DSH 的 **Plugins** 页面选择 **Add plugin** 并指向本目录；或使用 `plugin_manager` 的 `install_bundle`，`target` 填本目录绝对路径。

安装后打开任意会话，输入框工具行（发送按钮左侧）会出现两个开关，初始显示为「设备可写」「源码可写」（均为关闭样式）；切换一次后生效并显示「只读」标记（两个都关时）。

## 卸载

在 **Plugins** 页面停用或移除 `@local/dsh-write-guard`。
