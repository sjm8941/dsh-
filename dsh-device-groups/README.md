# dsh-device-groups (设备分组)

按**设备 IP** 归组显示所有工作区：左侧边栏多一个「设备分组」入口，点开后的面板是

```
192.168.1.231                 <- 分组（设备 IP）
  ├ 231_zyj-OK-QLI2.1.1-linux-sdk   <- 工作区（点标题：打开工作区）
  │    └ 测试设备U盘读写速率        <- 会话（点一下：打开会话）
  └ 231_zyj-qual
205 192.168.1.205
  ├ 192.168.1.205-T536
  ├ 205-OK-QLI2.1.1-linux-sdk-test
  └ 205_jm-yocto2.1.1
本机（未分组）
  └ default-workspace / dsh work / sessions
```

## 归属规则

DSH 把远程工作区放在 `$DSH_HOME/remote-workspaces/<ip>-<user>-<port>/<目录>`，
并把所有工作区登记在 `$DSH_HOME/storages/workspace.json`。插件读这两处：

- 路径里出现 `remote-workspaces/<段>/` → 取 `<段>` 的第一个 `-` 之前的部分作为设备 IP；
- 其余路径 → 归入「本机（未分组）」；
- 会话标题与时间来自 `$DSH_HOME/storages/session_projcache/sessions/<id>.json`（按 mtime 缓存）。

所以以后在 `192.168.1.231` 上新建的任何远程工作区，**自动**出现在该分组下，不需要手动归类。

## 边界

- 只读：不改工作区、不改会话、不写 DSH 的任何状态文件。
- 会话行只做「打开」；置顶、归档、重命名等仍在原来的左侧列表里用。
- 原来的左侧工作区列表保持不变，本插件是**额外入口**（不是原位分组）。
