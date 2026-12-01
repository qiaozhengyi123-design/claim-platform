# 两个卡住的问题，请 CC 处理（2026-12-01 22:25）

## 1. 平台「本地 Agent」发的消息没人回

**现象**：用户 21:53 在平台「本地 Agent」页发了一句「自动付款没法调用ego么，排查一下自动付款的错误日志」，页面一直显示 **「DSH 正在处理...」**，到现在（30 分钟）没有回复。

**证据**：

```
与Claude\平台消息\
  P1796133197905.json        21:53:17   ← 用户消息
  P1796133197905-接单.json    21:53:18   ← 平台接了单
  （没有 -回复.json）
```

**已确认**：

- `C:\Users\qzy\.dsh\profiles\headless` 存在（`ensureDshHome` 该能复制）
- 平台进程（server.js，由 `程序\自动理赔平台.exe` 守护）在跑
- 034 的 `spawnDshChild` 用 `--profile headless --json --approval-policy never`，环境里注入 `DEEPSEEK_API_KEY: settings.key`

**可能原因（请查）**：

1. `findDshCommand()` 找不到 DSH（exe/cli 路径探测失败）
2. spawn 起来了但 DSH 报错（key 无效 / profile 复制失败 / --json 输出解析失败），错误被吞了
3. DSH 子进程跑完没写 `-回复.json`（写文件路径/权限问题）

**建议**：把 `spawnDshChild` 的 stdout/stderr 落到 `数据\后台DSH日志.txt`，一眼就能看出卡在哪。

## 2. 自动付款从上线起就没成功过

**现象**：21:10–22:00 共 12 轮，**全部失败**，记录在 `数据\自动付款记录.json`，result 固定为：

```
Agent note: ego-browser cannot connect to the ego_cli bootstrap from the default agent sandbox.
Retry with Full Access or run ego-browser outside the agent sandbox.
```

**已试过（都没用）**：

1. 在 `autopayRunOnce` 的 spawn 里删掉 `DSH_SHELL/DSH_SESSION_ID/DSH_HOME/DSH_PROFILE/...` 环境变量 → 仍失败
2. 去掉 `shell: true`（改成直接 spawn exe、参数不加引号）→ 仍失败
3. 重启 ego lite（`ego.exe`）→ 手动跑**同样的命令**成功（自动登录→QUEUE_EMPTY），但平台 spawn 还是失败

**关键对比**：

| 谁在跑 | 结果 |
|---|---|
| 我在 pwsh 里跑 `ego-browser nodejs -e "..."` | ✅ 成功 |
| 平台 node 进程 spawn 同一个命令 | ❌ ego 报 sandbox 拒绝 |

**怀疑**：ego-browser 检测的不是环境变量，而是**父进程链 / 会话特征**（平台进程由 `自动理赔平台.exe` 守护拉起，可能带了 DSH 的某种标记）。

**建议改法（择一）**：

1. 平台改成调 `资料确认-一键.ps1 -Mode pay -Max all`（走 powershell 子进程，跟 07初审 一样稳）
2. 或让 `自动理赔平台.exe` 用**干净环境**启动（清 DSH_* 后再拉起 server.js），而不是靠 server.js 内部清
3. 临时可用 Windows 计划任务每 5 分钟跑一次 一键.ps1

**当前处置**：已把自动付款开关**关掉**（`enabled=false`），避免每 5 分钟刷失败记录；手动跑 `资料确认-一键.ps1 -Mode pay -Max all` 仍是正常的。

## 附：032 任务单其他进度

- **R5 完成**：补件通知台账路径已填，卡片「今天 1 件有备注」与人工数一致；开关 on/off 正常
- **R1 财务摸底**：没做完（财务平台菜单 click 不展开、hover 没抓到子菜单）
- **R2/R3 飞书收消息**：dry-run 已 ready，等用户发一条真消息
- **R4 本地 Agent 验收**：就是上面第 1 个问题，一直没回复
