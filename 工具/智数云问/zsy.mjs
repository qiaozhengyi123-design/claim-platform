#!/usr/bin/env node
// 智数云问（智能问数 V2）命令行客户端
// 依赖：Node.js 18+（内置 fetch）。不需要安装 npm 包。

import { parseArgs } from "node:util";
import process from "node:process";

const BASE_URL = (process.env.ZSY_BASE_URL || "https://bisdmzkbprd.minshenglife.com").replace(/\/+$/, "");
const DEFAULT_USER = process.env.ZSY_USER_CODE || "867130835";

const HELP = `智数云问 CLI

用法：
  node zsy.mjs "你的问题"                    新开会话并提问
  node zsy.mjs --session <id> "继续追问"     在已有会话里继续
  node zsy.mjs --list                         列出会话（最近 100 条）
  node zsy.mjs --json "你的问题"              stdout 只输出 JSON 结果

选项：
  --user <userCode>   用户工号（默认 $ZSY_USER_CODE 或 867130835）
  --session <id>      使用已有会话
  --timeout-ms <ms>   整个请求的超时时间（默认 300000）
  --json              以 JSON 输出 {sessionId, answer, ...}
  -h, --help          显示帮助

环境变量：
  ZSY_BASE_URL        覆盖服务地址（默认 https://bisdmzkbprd.minshenglife.com）
  ZSY_USER_CODE       默认用户工号
`;

let args;
try {
  args = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      user: { type: "string" },
      session: { type: "string" },
      list: { type: "boolean", default: false },
      json: { type: "boolean", default: false },
      "timeout-ms": { type: "string", default: "300000" },
      help: { type: "boolean", short: "h", default: false }
    }
  });
} catch (err) {
  console.error(`参数错误：${err.message}\n\n${HELP}`);
  process.exit(1);
}

const opts = args.values;
if (opts.help) {
  console.log(HELP);
  process.exit(0);
}

const userCode = String(opts.user || DEFAULT_USER).trim();
const timeoutMs = Number(opts["timeout-ms"]);
if (!userCode) throw new Error("缺少 userCode");
if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new Error("--timeout-ms 必须是正数");

function apiHeaders(accept = "application/json") {
  // 2026-12-23 实测：此接口不校验浏览器 cookie / AD_TOKEN / token。
  // 这里不带任何登录秘密；保持 token 为空字符串与 H5 v2 模块一致。
  return { "Content-Type": "application/json", Accept: accept, token: "" };
}

function unwrapEnvelope(payload) {
  if (!payload || typeof payload !== "object") throw new Error("接口返回格式异常");
  if (String(payload.code) !== "200") {
    throw new Error(`接口返回 code=${payload.code} message=${payload.message || ""}`);
  }
  let data = payload.data;
  if (typeof data === "string") {
    try { data = JSON.parse(data); } catch { throw new Error("接口 data 不是合法 JSON"); }
  }
  return data;
}

async function apiJson(path) {
  const response = await fetch(BASE_URL + path, { headers: apiHeaders() });
  const text = await response.text();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 500)}`);
  let payload;
  try { payload = JSON.parse(text); } catch { throw new Error(`接口返回非 JSON: ${text.slice(0, 300)}`); }
  return unwrapEnvelope(payload);
}

function formatTime(value) {
  if (!value) return "-";
  const date = new Date(String(value).replace(" ", "T"));
  if (Number.isNaN(date.getTime())) return String(value);
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hour12: false
  }).format(date);
}

function extractDelta(data) {
  if (typeof data === "string") return data;
  return data?.content || data?.delta || "";
}

async function streamChat({ sessionId, prompt, onEvent }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`请求超时（${timeoutMs}ms）`)), timeoutMs);
  const url = `${BASE_URL}/api/agent-worker/sessions${sessionId ? "/" + encodeURIComponent(sessionId) + "/chat" : ""}`;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: apiHeaders("text/event-stream"),
      body: JSON.stringify({ prompt, userCode }),
      signal: controller.signal
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 1000)}`);
    }
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/event-stream")) {
      const text = await response.text();
      let note = text.slice(0, 1000);
      try {
        const j = JSON.parse(text);
        note = `code=${j.code} message=${j.message}`;
      } catch { /* keep raw text */ }
      throw new Error(`没有返回 SSE：${note}`);
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;

    const emitFrame = (frame) => {
      let eventType = "";
      const dataLines = [];
      for (const rawLine of frame.split("\n")) {
        const line = rawLine.replace(/\r$/, "");
        if (line.startsWith("event:")) eventType = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!eventType) return;
      const dataStr = dataLines.join("\n");
      let data = dataStr;
      if (dataStr) {
        try { data = JSON.parse(dataStr); } catch { /* keep raw string */ }
      }
      onEvent(eventType, data);
      if (eventType === "done") finished = true;
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, "\n");
      for (;;) {
        const boundary = buffer.indexOf("\n\n");
        if (boundary < 0) break;
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        if (!frame.trim()) continue;
        emitFrame(frame);
        if (finished) {
          await reader.cancel().catch(() => {});
          return;
        }
      }
    }
    buffer = (buffer + decoder.decode()).replace(/\r\n/g, "\n");
    if (buffer.trim()) emitFrame(buffer);
  } finally {
    clearTimeout(timer);
  }
}

async function runChat() {
  const prompt = args.positionals.join(" ").trim();
  if (!prompt) {
    console.error(`缺少问题。\n\n${HELP}`);
    process.exit(1);
  }

  let sessionId = opts.session || null;
  let answer = "";
  let thinkingChars = 0;
  let toolCalls = 0;
  let askQuestion = null;
  let askToolUseId = null;
  let doneSeen = false;
  const progress = (line) => { if (!opts.json) console.error(line); };

  await streamChat({
    sessionId,
    prompt,
    onEvent(eventType, data) {
      switch (eventType) {
        case "session_created":
          if (!sessionId && data?.session_id) sessionId = data.session_id;
          progress(`[session] ${sessionId}`);
          break;
        case "text_delta": {
          const piece = extractDelta(data);
          if (piece) {
            answer += piece;
            if (!opts.json) process.stdout.write(piece);
          }
          break;
        }
        case "thinking_delta":
          thinkingChars += extractDelta(data).length;
          break;
        case "tool_start":
          toolCalls++;
          progress(`[工具] ${data?.tool_name || data?.tool || "(unknown)"}`);
          break;
        case "tool_end":
          break;
        case "ask_user":
          askQuestion = data?.question || "";
          askToolUseId = data?.tool_use_id || null;
          break;
        case "error": {
          const nested = (data && typeof data === "object" && data.error && typeof data.error === "object") ? data.error : {};
          const code = nested.code || data?.code || "";
          const message = nested.message || data?.message || code || "AI 回复出错";
          throw new Error(`SSE error${code ? " " + code : ""}: ${message}`);
        }
        case "turn_complete":
          break;
        case "done":
          doneSeen = true;
          break;
        default:
          progress(`[event] ${eventType}`);
      }
    }
  });

  if (!opts.json && answer && !answer.endsWith("\n")) process.stdout.write("\n");

  if (askQuestion) {
    if (opts.json) {
      console.log(JSON.stringify({ status: "needs_input", sessionId, question: askQuestion, toolUseId: askToolUseId, answer }, null, 2));
    } else {
      if (answer) process.stdout.write("\n");
      console.log(askQuestion);
      console.error(`[需要澄清] 请到智数云问页面回答，或用 --session ${sessionId} 继续追问。`);
    }
    process.exitCode = 2;
    return;
  }

  if (!doneSeen) progress("[警告] 流结束但未收到 done 事件，回答可能不完整");

  if (opts.json) {
    console.log(JSON.stringify({ status: "ok", sessionId, answer, toolCalls, thinkingChars }, null, 2));
  } else {
    console.error(`[完成] session_id=${sessionId || "(none)"} tools=${toolCalls}`);
  }
}

async function runList() {
  const data = await apiJson(`/api/agent-worker/sessions?limit=100&userCode=${encodeURIComponent(userCode)}`);
  const items = Array.isArray(data?.data) ? data.data : Array.isArray(data?.items) ? data.items : [];
  if (opts.json) {
    console.log(JSON.stringify(items, null, 2));
    return;
  }
  if (!items.length) {
    console.log("（没有会话）");
    return;
  }
  for (const s of items) {
    const id = s.session_id || s.id || "";
    const title = String(s.title || "(无标题)").replace(/\s+/g, " ").slice(0, 80);
    const when = formatTime(s.last_active_at || s.updatedAt || s.created_at || s.createdAt);
    console.log(`${when} | ${id} | ${s.message_count ?? "?"} 条 | ${title}`);
  }
}

async function main() {
  if (opts.list) {
    await runList();
    return;
  }
  await runChat();
}

main().catch((err) => {
  console.error(`失败：${err?.message || err}`);
  process.exitCode = 1;
});
