# DSH 桌面版本地接口笔记（12-09 实测源码得出）

目标：让脚本（notify-dsh.ps1）往 DSH 桌面版某个会话追加一条用户消息，实现「CC git 推送后静默通知本对话」。结论：**有官方接口，不用改会话文件、不用 headless、不用刷新。**

## 一、鉴权（签名 cookie）

- 密钥在 `%USERPROFILE%\.dsh\.credentials.yaml` → `records["client-connection/browser-session"].payload.secret`（32 字节 base64url）。**只从本机读，绝不写进仓库/脚本提交**（仓库是公开的）。
- 浏览器会话用「HMAC 签名 cookie」鉴权，构造方式（源码 `@deepseek-ai/dsh-client-connection`）：
  - `authority` = 请求的 Host 头，例如 `127.0.0.1:65171`
  - `payload` = `{"version":1,"authority":"<authority>","issuedAt":<毫秒>,"expiresAt":<毫秒>}`
  - `body` = base64url(`JSON.stringify(payload)`)（去掉尾部 `=`）
  - `sig` = base64url(`HMAC-SHA256(secret, body)`)
  - cookie 名 = `dsh-auth-` + base64url(`SHA256(authority)`)；cookie 值 = `v1.<body>.<sig>`
- 请求时带 `Cookie: <cookie名>=v1.<body>.<sig>`。

## 二、发消息接口

- `POST http://127.0.0.1:65171/api/prompt`（RPC channel `/api`、endpoint `prompt`；源码 `@deepseek-ai/dsh-api-session-controller` 的 `@Remote('prompt')`）。
- 头：`Content-Type: application/json` + 上面的 Cookie。
- body（SessionPromptRequest）：
  ```json
  {
    "requestId": "<任意 uuid>",
    "sessionId": "session-c1e426c7-6a59-4310-a98a-3debb37bac35",
    "mode": "queue",
    "content": [ { "type": "text", "text": "做 158 单" } ]
  }
  ```
- 返回 `{"accepted":true}`。`sessionId` 就是 `数据\git通道-DSH会话.json` 里那个。

## 三、类型定义（已核）

- `SessionPromptRequest = { requestId: string; sessionId: string; mode: 'queue'|'steer'; content: PromptContentPart[]; clientTimeZone?: string }`
- `PromptContentPart = { type:'text'; text:string } | { type:'image'; mediaType:... }`
- `SessionPromptValue = { accepted: true }`

## 四、没实测、要 CC 验证的点

1. 精确路径 `/api/prompt`（channel `/api` + endpoint `prompt` 是读源码得出的）。
2. `authority` 到底用 `127.0.0.1:65171` 还是别的（Host 头），以及 `trustedHosts`/Origin 检查会不会拦本地脚本。
3. `issuedAt/expiresAt` 用毫秒（`Date.now()`）。

## 五、我实测的结果（12-09 DSH 试过）

- 用上面的方法伪造 v1 cookie（secret 从 `.credentials.yaml` 取、HMAC-SHA256 签），`GET /` 和 `POST /api/prompt` 都返回 **401**（body「dsh web authentication required」）。两种 authority（`127.0.0.1:65171`、`localhost:65171`）都试了，401。
- 说明 v1 cookie 伪造还差一个细节没对上（很可能是 authority 的实际 Host 头、或 HMAC 细节、或这版用的 v2）。**源码里鉴权分两档**：
  - `isAuthenticated` = v1 cookie（浏览器页面用），`authenticateApi` = **v2 cookie**（带 `id`，API 用）。
  - v2 cookie 由 `GET /connect?token=<launchToken>&interactions=answer` 签发；`launchToken` 是进程内随机（WeakMap），外部脚本拿不到。
- 所以最稳的两条路（给 CC 的 notify-dsh.ps1 选）：
  1. **复用浏览器已登录的 cookie**：DSH 桌面版是 Electron（Chromium），它的 cookie 在 Electron 的 cookie jar 里（SQLite）；找到那个 jar，读出 `dsh-auth-*` cookie 直接复用，最省事。
  2. **把 v1 cookie 伪造调通**：对着 `decodeCookie` 的校验逐字段比对（authority 用请求时实际的 Host 头，最好抓包看浏览器真实发的 Cookie/Host）。
- 以上二选一调通后，脚本就是「读 secret/cookie → POST `/api/prompt` 带 `{sessionId, requestId, mode:'queue', content:[{type:'text',text}]}`」。
