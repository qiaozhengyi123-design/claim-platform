# DSH 桌面版本地接口笔记（12-09 实测调通）

目标：让脚本往 DSH 桌面版某个会话追加一条用户消息，实现「CC git 推送后静默通知本对话」。结论：**有官方接口，已实测调通（POST 返回 accepted:true），不用 headless、不用刷新、不用改会话文件。**

## 一、完整流程（三步，已验证）

### 1) 鉴权：签名 cookie
- 密钥在 `%USERPROFILE%\.dsh\.credentials.yaml` → `client-connection/browser-session` 的 `secret`（32 字节 base64url）。**只从本机读，绝不进 Git（仓库公开）。**
- 造 cookie（源码 `@deepseek-ai/dsh-client-connection`）：
  - `authority = "127.0.0.1:65171"`
  - `payload = {"version":1,"authority":"127.0.0.1:65171","issuedAt":<毫秒>,"expiresAt":<毫秒>}`
  - `body = base64url(JSON.stringify(payload))`（去掉尾部 `=`）
  - `sig = base64url(HMAC-SHA256(secret, body))`（key=解码后的 32 字节）
  - cookie 名 `dsh-auth-` + `base64url(SHA256(authority))`；值 `v1.<body>.<sig>`
- **坑**：`expiresAt - issuedAt` 不能超过 30 天（`cookieMaxAgeDays` 默认 30），否则 `authenticate` 直接判过期 → 401。用「issuedAt=now-1s、expiresAt=now+1 天」最稳。

### 2) 发消息：POST /api/session/prompt
- URL `http://127.0.0.1:65171/api/session/prompt`
- 头：`Cookie: <上面那个>`、`Content-Type: application/json`
- body（typert RPC 信封，注意 `method` 必须 = `session/prompt`、payload 要套 `args.request`）：
```json
{
  "type": "client-request",
  "rpcId": "notify-<任意>",
  "method": "session/prompt",
  "payload": { "args": { "request": {
    "requestId": "notify-<任意>",
    "sessionId": "session-c1e426c7-6a59-4310-a98a-3debb37bac35",
    "mode": "queue",
    "content": [ { "type": "text", "text": "做 158 单" } ]
  } } }
}
```
- 成功返回 `{"type":"server-response","rpcId":"...","result":{"ok":true,"value":{"accepted":true}}}`。
- `sessionId` 就是 `数据\git通道-DSH会话.json` 里那个；`mode` 用 `queue`（下一轮跑，别用 steer）。

### 3) PowerShell 脚本
- `工具\git通道\notify-dsh.ps1`（已写好、已测通）。
- **别用 `Invoke-WebRequest` 发 Cookie**（会被 PowerShell 自己处理掉导致 401），改用 `curl.exe --data-binary @临时文件`。

## 二、类型定义（源码 `dsh-api-session-controller`）
- `SessionPromptRequest = { requestId, sessionId, mode:'queue'|'steer', content: PromptContentPart[], clientTimeZone? }`
- `PromptContentPart = { type:'text', text } | { type:'image', ... }`
- RPC 信封：`{type:'client-request', rpcId, method, payload:{args:{...}}}`（`payload` 必须且只能有一个 `args` 字段）。

## 三、为什么之前 headless 方案不行（159 撞的墙）
- 桌面这个对话是桌面版起的，跑在 agent preset **cordis** 下；命令行 `dsh --profile headless` 的一次性 runner 只认它自己起的那种（headless 预设）会话，报 `runs under agent preset "cordis", which the one-shot runner does not compose`。
- 所以「headless --session-id 写进这个对话」对桌面对话不成立；只有这条 HTTP `/api/session/prompt`（直接让桌面版收消息）才行。
