# dsh-weekly-quota

给 dsh-cost-meter 的「自定义 Provider 余额」提供一条**只读的本地来源**：每周固定额度（默认 120 元，周一 00:00 重置）减去本周账本里已记录的花费。

## 它做什么

- 注册一个本地只读路由 `GET /weekly-quota/summary.json`，返回：

  ```json
  {
    "ok": true,
    "remaining": 109.36,
    "spend": 10.64,
    "maxBudget": 120,
    "unit": "CNY",
    "currency": "CNY",
    "weekStart": "2026-11-23",
    "weekEnd": "2026-11-29",
    "today": "2026-11-24",
    "updatedAt": "2026-11-24T01:30:00.000Z"
  }
  ```

- 数据来源是 cost-meter 自己的账本 `~/.dsh/storages/cost-meter/ledger.json` 里的 `days[].costCny`。
- 不写任何文件、不访问网络、不读凭据；30 秒缓存，账本变化后自动失效。

## 怎么接进侧栏

1. 安装本 bundle 并确认它在「插件」里已启用。
2. 打开 **设置 → 费用 → 额度 → 自定义 Provider 余额 → 添加配置**：
   - 名称：`本周额度`
   - 请求 URL：`/weekly-quota/summary.json`（以单个 `/` 开头，插件会访问本机宿主端口）
   - 方法：`GET`，请求头留空
   - 解析规则：`{"remaining":"remaining","spend":"spend","maxBudget":"maxBudget"}`
   - 币种：`CNY`
   - 显示位置：`侧栏`
3. 刷新页面。侧栏出现「本周额度 ¥剩余」一行，进度条设为「剩余方向」即满格递减。

## 配置项（`cordis.patch.yml`）

| 键 | 默认 | 说明 |
|---|---|---|
| `amount` | `120` | 每周额度 |
| `currency` | `CNY` | 只用于返回值标注，账本本身按 CNY 记录 |
| `timeZone` | `Asia/Shanghai` | 周界与「今天」所在时区 |
| `weekStartsOn` | `1` | 1 = 周一；0 = 周日 |

## 已知边界

- 只统计 cost-meter 已经记账的调用；插件未启用期间的花费不会计入。
- 若账本里缺少 `costCny`（很旧的记录），按 `cost × config.exchangeRate` 折算。
- 额度为 0 或超支时返回负数，交给 cost-meter 的进度条与超支提示处理。
