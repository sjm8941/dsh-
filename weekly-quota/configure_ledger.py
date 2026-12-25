import json, os, tempfile, time

LEDGER = r"C:\Users\Acer\.dsh\storages\cost-meter\ledger.json"

with open(LEDGER, encoding="utf-8") as fh:
    data = json.load(fh)

cfg = data["config"]
cfg["customBalances"] = [
    {
        "enabled": True,
        "adapter": "custom",
        "label": "本周额度",
        "labelEn": "Weekly allowance",
        "display": "sidebar",
        "unit": "CNY",
        "refreshMinutes": 15,
        "dashboardUrl": "",
        "convertToDisplayCurrency": False,
        "allowInsecureHttp": False,
        "request": {"url": "/weekly-quota/summary.json", "method": "GET", "headers": {}},
        "extract": {"remaining": "remaining", "spend": "spend", "maxBudget": "maxBudget", "unit": "CNY"},
        "allowedHosts": [],
    }
]
cfg["hideCustomBalance"] = False
bar = cfg.get("barDirections") or {}
bar["balance"] = "remaining"
cfg["barDirections"] = bar
order = [key for key in (cfg.get("sidebarOrder") or []) if key != "customBalance"]
if "balance" in order:
    order.insert(order.index("balance") + 1, "customBalance")
else:
    order.append("customBalance")
for key in ["today", "balance", "peak"]:
    if key not in order:
        order.append(key)
cfg["sidebarOrder"] = order

directory = os.path.dirname(LEDGER)
fd, tmp = tempfile.mkstemp(dir=directory, prefix="ledger.", suffix=".tmp")
with os.fdopen(fd, "w", encoding="utf-8") as fh:
    json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))
os.replace(tmp, LEDGER)
print("written", os.path.getsize(LEDGER), "bytes at", time.strftime("%H:%M:%S"))
print("customBalances:", json.dumps(data["config"]["customBalances"], ensure_ascii=False)[:300])
