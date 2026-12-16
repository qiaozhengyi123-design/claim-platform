/**
 * 财务机器人.js —— 常驻：同事私聊飞书机器人发保单号/业务号 → 查「资金交易清单」→ 查到什么原样回什么（全部记录、全部列）
 * 由计划任务「理赔-财务机器人」在登录时用 node 启动（系统直接启动，不带 DSH 沙箱，ego 才能连）。
 * 配置：<平台>\数据\财务机器人.json
 *   { "enabled": true, "allowAll": false, "allow": ["ou_xxx"], "larkCli": "", "egoCmd": "ego-browser" }
 *   allow 里没有的人发消息会收到「没开通」；allowAll=true 则可用范围内的人都能查
 * 记录：数据\财务机器人记录.json（谁、几点、查了什么、几条）；心跳：数据\财务机器人状态.json
 * 用法：node 财务机器人.js          常驻
 *       node 财务机器人.js --selftest   只测消息解析和回复排版
 */
const fs = require("fs");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..", "..");
const DATA = path.join(ROOT, "数据");
const CFG_FILE = path.join(DATA, "财务机器人.json");
const LOG_FILE = path.join(DATA, "财务机器人记录.json");
const STATE_FILE = path.join(DATA, "财务机器人状态.json");
const QUERY_SCRIPT = path.join(__dirname, "财务查询.mjs");
const MAX_MSG_CHARS = 3500;    // 一条飞书消息别太长，超了分几条发

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8").replace(/^﻿/, "")); } catch (e) { return d; } };
const writeJson = (f, v) => { try { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2), "utf8"); } catch (e) { /* ignore */ } };
const MEMBERS_FILE = path.join(DATA, "飞书成员.json");   // 平台「飞书机器人 → 成员」页维护
const PLATFORM = "http://127.0.0.1:8772";
const members = () => { const v = readJson(MEMBERS_FILE, []); return Array.isArray(v) ? v : []; };
const config = () => {
  const c = { enabled: true, allowAll: false, allow: [], larkCli: "", egoCmd: "ego-browser", ...readJson(CFG_FILE, {}) };
  // 名单 = 配置文件里的 allow + 平台成员页里勾了「能查」的人
  c.allow = [...new Set([...(c.allow || []), ...members().filter((m) => m.query !== false && m.open_id).map((m) => m.open_id)])];
  c.admin = c.admin || (members().find((m) => m.me) || {}).open_id || "";
  return c;
};
const httpJson = async (url) => {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try { const r = await fetch(url, { signal: ctl.signal }); return await r.json(); } finally { clearTimeout(t); }
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/* ---------- 消息解析：认号码和日期 ---------- */
function parseAsk(text) {
  const s = String(text || "").replace(/[，。；、]/g, " ");
  // 日期：2026-11-01 / 2026.11.1 / 20261101 / 11月1日；两个日期就是区间
  const dates = [];
  for (const m of s.matchAll(/(20\d{2})[-./年](\d{1,2})[-./月](\d{1,2})日?|(?<!\d)(20\d{2})(\d{2})(\d{2})(?!\d)/g)) {
    const y = m[1] || m[4], mo = m[2] || m[5], d = m[3] || m[6];
    dates.push(`${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  }
  for (const m of s.matchAll(/(?<!\d)(\d{1,2})月(\d{1,2})日?/g)) dates.push(`${new Date().getFullYear()}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`);
  let from = dates[0] || today();
  let to = dates[1] || (dates[0] ? dates[0] : today());
  const near = s.match(/近\s*(\d{1,3})\s*天/);
  if (near) { const d = new Date(Date.now() - (Number(near[1]) - 1) * 86400000); from = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; to = today(); }
  if (from > to) [from, to] = [to, from];
  // 号码：去掉日期后，留下的 8 位以上字母数字串
  const rest = s.replace(/(20\d{2})[-./年](\d{1,2})[-./月](\d{1,2})日?/g, " ").replace(/(?<!\d)20\d{6}(?!\d)/g, " ");
  const nos = [...rest.matchAll(/[A-Za-z0-9]{8,30}/g)].map((m) => m[0]).filter((x) => /\d{6,}/.test(x));
  return { no: nos[0] || "", from, to };
}

/* ---------- 074：转发——管理员（成员页里标了「我」的人）私聊机器人「发给 张三、李四：内容」，机器人替他发 ----------
 * 收件人可以写成员名字，也可以写机构（如「发给孟津：…」发给绑定孟津的人）；名字和机构都从平台「成员」页来。
 * 有一个对不上就一条都不发，回告哪个没找到，免得发漏了不知道。 */
function parseForward(text) {
  const m = String(text || "").trim().match(/^(?:发给|转给|转发给|通知|告诉)\s*([^:：\n]+?)\s*[:：]\s*([\s\S]+)$/);
  if (!m) return null;
  const names = m[1].split(/[、,，;；\s]+|和/).map((x) => x.trim()).filter(Boolean);
  const body = m[2].trim();
  return names.length && body ? { names, body } : null;
}
function resolveRecipients(names, list) {
  const to = new Map(), missing = [];
  for (const n of names) {
    const byName = list.filter((x) => x.open_id && x.name === n);
    const byOrg = byName.length ? [] : list.filter((x) => x.open_id && x.org && (x.org === n || x.org.includes(n) || n.includes(x.org)));
    const hit = byName.length ? byName : byOrg;
    if (!hit.length) missing.push(n);
    for (const x of hit) if (!x.me) to.set(x.open_id, x.name || x.open_id.slice(-6));
  }
  return { to: [...to.entries()].map(([open_id, name]) => ({ open_id, name })), missing };
}

/* ---------- 回复排版：只发用户要的这几列（2026-12-02 用户口径） ---------- */
const FIN_KEEP = ["序号", "交易流水号", "收付费号", "业务类型", "业务号", "保单号/投保单号", "收付费方式", "交易结果", "失败原因", "金额", "银行编码", "开户行省", "开户行市", "户名", "银行账号", "系统接收时间", "交易发起时间"];
function formatResult(ask, r) {
  if (!r.ok) return [`没查成：${r.error || "未知原因"}\n（单号 ${ask.no}，${ask.from}${ask.to !== ask.from ? " 至 " + ask.to : ""}）`];
  const span = ask.from === ask.to ? ask.from : `${ask.from} 至 ${ask.to}`;
  if (!r.rows.length) return [`没查到记录：${r.field || "保单号"} ${ask.no}，交易日期 ${span}。\n要查别的日期，在单号后面写上日期，比如「${ask.no} 2026-11-01 2026-11-30」或「${ask.no} 近30天」。`];
  const head = `查到 ${r.rows.length} 条（${r.field} ${ask.no}，交易日期 ${span}${r.total > r.rows.length ? `，共 ${r.total} 条只取了前 ${r.rows.length} 条` : ""}）：`;
  const keepIdx = r.headers.map((h, j) => (FIN_KEEP.includes(h) ? j : -1)).filter((j) => j >= 0);
  const blocks = r.rows.map((row, i) => `【第 ${i + 1} 条】\n` + keepIdx.map((j) => `${r.headers[j]}：${row[j] == null || row[j] === "" ? "（空）" : row[j]}`).join("\n"));
  const msgs = [];
  let cur = head;
  for (const b of blocks) {
    if ((cur + "\n\n" + b).length > MAX_MSG_CHARS && cur !== head) { msgs.push(cur); cur = b; } else cur += "\n\n" + b;
  }
  msgs.push(cur);
  return msgs;
}

/* ---------- 飞书 ---------- */
function findLark(configured) {
  if (configured && fs.existsSync(configured)) return configured;
  const r = spawnSync(process.platform === "win32" ? "where" : "which", ["lark-cli"], { encoding: "utf8" });
  const hits = String(r.stdout || "").split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  for (const h of hits) {
    if (process.platform === "win32" ? /\.exe$/i.test(h) : !/\.(cmd|ps1)$/i.test(h)) return h;
    const exe = path.join(path.dirname(h), "node_modules", "@larksuite", "cli", "bin", process.platform === "win32" ? "lark-cli.exe" : "lark-cli");
    if (fs.existsSync(exe)) return exe;
  }
  return "";
}
function sendText(bin, ev, text) {
  const byChat = !!ev.chat_id;
  const args = ["api", "POST", "/open-apis/im/v1/messages", "--as", "bot",
    "--params", JSON.stringify({ receive_id_type: byChat ? "chat_id" : "open_id" }),
    "--data", JSON.stringify({ receive_id: byChat ? ev.chat_id : ev.sender_id, msg_type: "text", content: JSON.stringify({ text }) })];
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: 30000, windowsHide: true });
  return r.status === 0 && !/"code"\s*:\s*[1-9]/.test(String(r.stdout || "") + String(r.stderr || ""));
}

/* ---------- 查询（ego） ---------- */
function runQuery(ask, cfg) {
  return new Promise((resolve) => {
    const fileUrl = "file:///" + QUERY_SCRIPT.replace(/\\/g, "/");
    const code = `globalThis.FIN_ARGS={no:${JSON.stringify(ask.no)},from:'${ask.from}',to:'${ask.to}'};await import('${fileUrl}')`;
    const child = spawn(cfg.egoCmd, ["nodejs", "-e", code], { windowsHide: true });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const killer = setTimeout(() => { try { child.kill(); } catch (e) { /* ignore */ } }, 3 * 60000);
    child.on("error", (e) => { clearTimeout(killer); resolve({ ok: false, error: "启动 ego-browser 失败：" + e.message }); });
    child.on("close", () => {
      clearTimeout(killer);
      const line = out.split(/\r?\n/).reverse().find((l) => l.startsWith("FIN_RESULT="));
      if (!line) return resolve({ ok: false, error: "查询脚本没返回结果：" + out.trim().split(/\r?\n/).slice(-1)[0] });
      try { resolve(JSON.parse(line.slice("FIN_RESULT=".length))); } catch (e) { resolve({ ok: false, error: "结果解析失败" }); }
    });
  });
}

/* ---------- 事件处理 ---------- */
function pick(obj, keys) {
  // lark-cli 输出的字段可能在不同层级：递归找第一个出现的
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) if (typeof obj[k] === "string" && obj[k]) return obj[k];
  for (const v of Object.values(obj)) { const r = pick(v, keys); if (r) return r; }
  return "";
}
function normalizeEvent(raw) {
  let content = pick(raw, ["content", "text"]);
  try { const c = JSON.parse(content); if (c && c.text) content = c.text; } catch (e) { /* 本来就是纯文本 */ }
  let sender = pick(raw, ["sender_id", "open_id"]);
  if (!sender && raw.sender && raw.sender.sender_id) sender = raw.sender.sender_id.open_id || "";
  return { text: String(content || "").replace(/@_user_\d+/g, "").trim(), sender_id: sender, chat_id: pick(raw, ["chat_id"]), message_id: pick(raw, ["message_id"]) };
}

const queue = [];
const seen = new Set();
let busy = false;
async function handle(ev, bin) {
  const cfg = config();
  const log = readJson(LOG_FILE, []);
  const entry = { at: new Date().toISOString(), sender: ev.sender_id, text: ev.text.slice(0, 200) };
  const reply = (t) => sendText(bin, ev, t);
  // 074：管理员让机器人替他发消息（不受财务查询开关影响）
  const fwd = cfg.admin && ev.sender_id === cfg.admin ? parseForward(ev.text) : null;
  if (fwd) {
    const { to, missing } = resolveRecipients(fwd.names, members());
    if (missing.length || !to.length) {
      reply(missing.length ? `成员名单里没找到：${missing.join("、")}，这条一个都没发。到平台「飞书机器人 → 成员」页加上人（或填机构）再发。` : "收件人里只有你自己，没发。");
      log.push({ ...entry, kind: "转发", result: "没发：没找到 " + missing.join("、") }); writeJson(LOG_FILE, log.slice(-1000));
      return;
    }
    const sent = [], failed = [];
    for (const p of to) (sendText(bin, { sender_id: p.open_id }, fwd.body) ? sent : failed).push(p.name);
    reply((sent.length ? `📤 已发给 ${sent.join("、")}` : "") + (failed.length ? `${sent.length ? "；" : ""}❌ 没发成：${failed.join("、")}（多半是他不在机器人的可用范围里）` : ""));
    log.push({ ...entry, kind: "转发", result: `发给 ${sent.join("、") || "无"}${failed.length ? "，失败 " + failed.join("、") : ""}` }); writeJson(LOG_FILE, log.slice(-1000));
    return;
  }
  if (!cfg.enabled) { reply("财务查询暂时关了，请直接联系理赔岗。"); return; }
  if (!cfg.allowAll && !(cfg.allow || []).includes(ev.sender_id)) {
    reply("你还没开通财务查询，请联系理赔岗开通。");
    log.push({ ...entry, result: "没开通" }); writeJson(LOG_FILE, log.slice(-1000));
    return;
  }
  // 同事自己查补件：发「补件」→ 平台从台账里列出他机构今天的问题件（2026-12-02 用户要求）
  if (/补件/.test(ev.text) && !parseAsk(ev.text).no) {
    let r;
    try { r = await httpJson(`${PLATFORM}/api/bujian/pending?sender=${encodeURIComponent(ev.sender_id)}`); }
    catch (e) { reply("理赔平台现在没开，查不了补件，请稍后再试或直接问理赔岗。"); return; }
    reply(r.ok ? r.text : (r.error || "没查成"));
    log.push({ ...entry, result: r.ok ? `补件 ${r.count} 件` : (r.error || "没查成"), kind: "补件" }); writeJson(LOG_FILE, log.slice(-1000));
    return;
  }
  const ask = parseAsk(ev.text);
  if (!ask.no) { reply((cfg.admin && ev.sender_id === cfg.admin ? "让我替你发消息：「发给 张三、李四：内容」，也可以写机构「发给孟津：内容」。\n" : "") + "发「补件」查你机构今天的问题件；查财务记录请发保单号或业务号，比如「8610xxxxxxxx」；查别的日期在后面加上，比如「8610xxxxxxxx 2026-11-01 2026-11-30」或「8610xxxxxxxx 近30天」。默认查今天。"); return; }
  reply(`收到，正在查 ${ask.no}（${ask.from === ask.to ? ask.from : ask.from + " 至 " + ask.to}），大约一分钟。`);
  const r = await runQuery(ask, cfg);
  for (const m of formatResult(ask, r)) reply(m);
  log.push({ ...entry, no: ask.no, from: ask.from, to: ask.to, ok: !!r.ok, count: r.ok ? r.rows.length : 0, result: r.ok ? `查到 ${r.rows.length} 条` : r.error, headers: r.headers || [], rows: (r.rows || []).slice(0, 50) });
  writeJson(LOG_FILE, log.slice(-1000));
}
async function drain(bin) {
  if (busy) return;
  busy = true;
  try { while (queue.length) { await handle(queue.shift(), bin).catch(() => {}); } } finally { busy = false; }
}

function listen() {
  const cfg = config();
  const bin = findLark(cfg.larkCli);
  if (!bin) { writeJson(STATE_FILE, { at: new Date().toISOString(), ok: false, error: "找不到 lark-cli" }); setTimeout(listen, 60000); return; }
  // stdin 必须一直开着，lark-cli 把 stdin 关闭当成退出信号（032 R2 实测）
  const child = spawn(bin, ["event", "consume", "im.message.receive_v1", "--as", "bot"], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let buf = "";
  child.stdout.on("data", (c) => {
    buf += c.toString();
    const lines = buf.split(/\r?\n/);
    buf = lines.pop() || "";
    for (const line of lines) {
      let raw; try { raw = JSON.parse(line); } catch (e) { continue; }
      const ev = normalizeEvent(raw);
      if (!ev.text || !ev.sender_id) continue;
      if (ev.message_id && seen.has(ev.message_id)) continue;   // 同一条消息只处理一次
      if (ev.message_id) { seen.add(ev.message_id); if (seen.size > 2000) seen.clear(); }
      queue.push(ev);
      drain(bin);
    }
  });
  let errTail = "";
  child.stderr.on("data", (c) => { errTail = (errTail + c.toString()).slice(-300); });
  listenState = { ok: true, since: new Date().toISOString(), restarts: listenState.restarts || [] };
  heartbeat();
  child.on("close", (code) => {
    // 307：原来这里把整个状态写成 ok:false、不带 pid——①平台把「监听重连」当成「机器人死了」，立刻报掉线、30 秒后心跳又报恢复，来回刷；
    // ②单实例判断要 ok:true，这时计划任务再拉起一个就不退出，两个都去 lark-cli 收消息，互相顶掉，越重连越多。
    // 现在：心跳照写（带 pid），监听状态单独记在 listen 里，带 lark-cli 最后的报错和近一小时重连次数
    const now = Date.now();
    const restarts = (listenState.restarts || []).filter((t) => now - t < 3600000).concat(now);
    listenState = { ok: false, error: "监听退出 code=" + code + (errTail ? "：" + errTail.replace(/\s+/g, " ").trim().slice(-160) : "") + "，5 秒后重连", at: new Date().toISOString(), restarts };
    heartbeat();
    setTimeout(listen, 5000);
  });
  child.on("error", (e) => { listenState = { ...listenState, ok: false, error: e.message, at: new Date().toISOString() }; heartbeat(); });
}

let listenState = { ok: false, restarts: [] };
function heartbeat() {
  writeJson(STATE_FILE, { at: new Date().toISOString(), ok: true, pid: process.pid, queue: queue.length, busy,
    listen: { ok: listenState.ok, error: listenState.error || "", at: listenState.at || listenState.since || "", restartsLastHour: (listenState.restarts || []).length } });
}

// 平台停了：机器人发现后私聊提醒管理员（平台自己停了没法报，只能机器人报）；恢复了再说一声
let platformDownSince = 0, platformAlerted = false;
async function watchPlatform() {
  let up = false;
  try { const r = await httpJson(PLATFORM + "/api/health"); up = !!r; } catch (e) { up = false; }
  const cfg = config();
  const bin = findLark(cfg.larkCli);
  if (up) {
    if (platformAlerted && bin && cfg.admin) sendText(bin, { sender_id: cfg.admin }, "✅ 理赔平台恢复运行了。");
    platformDownSince = 0; platformAlerted = false;
    return;
  }
  if (!platformDownSince) platformDownSince = Date.now();
  if (!platformAlerted && Date.now() - platformDownSince > 5 * 60000 && bin && cfg.admin) {
    platformAlerted = sendText(bin, { sender_id: cfg.admin }, "⚠️ 理赔平台停了 5 分钟以上：自动付款结果、补件查询、工作台都用不了。请双击桌面「自动理赔平台」重新打开。");
  }
}

if (process.argv.includes("--selftest")) {
  const y = new Date().getFullYear();
  const checks = [
    ["只发单号默认今天", (() => { const a = parseAsk("8610123456789"); return a.no === "8610123456789" && a.from === today() && a.to === today(); })()],
    ["单号+日期区间", (() => { const a = parseAsk("8610123456789 2026-11-01 2026-11-30"); return a.from === "2026-11-01" && a.to === "2026-11-30"; })()],
    ["近30天", (() => { const a = parseAsk("帮我查下 8610123456789 近30天"); return a.to === today() && a.from < today(); })()],
    ["8 位日期不当单号", parseAsk("20261101 8610123456789").no === "8610123456789"],
    ["中文月日", parseAsk("8610123456789 11月3日").from === `${y}-11-03`],
    ["没单号", parseAsk("你好").no === ""],
    ["飞书 content 是 JSON 也能取到文本", normalizeEvent({ event: { message: { content: "{\"text\":\"8610123456789\"}", chat_id: "oc_1", message_id: "om_1" }, sender: { sender_id: { open_id: "ou_1" } } } }).text === "8610123456789"],
    ["扁平字段也能取", normalizeEvent({ content: "测试 退票", sender_id: "ou_2", chat_id: "oc_2" }).sender_id === "ou_2"],
    ["结果全列原样排版", formatResult({ no: "X1", from: "2026-12-01", to: "2026-12-01" }, { ok: true, field: "保单号/投保单号", headers: ["交易结果", "失败原因"], rows: [["失败", "账户已销户"]], total: 1 })[0].includes("失败原因：账户已销户")],
    ["空值写（空）", formatResult({ no: "X1", from: "a", to: "a" }, { ok: true, field: "保单号", headers: ["失败原因"], rows: [[""]], total: 1 })[0].includes("失败原因：（空）")],
    ["转发：发给两个人", (() => { const f = parseForward("发给 张三、李四：0531 缺发票，请补"); return f && f.names.join("|") === "张三|李四" && f.body === "0531 缺发票，请补"; })()],
    ["转发：英文冒号、和、多行内容", (() => { const f = parseForward("通知张三和李四: 第一行\n第二行"); return f && f.names.length === 2 && f.body === "第一行\n第二行"; })()],
    ["不是转发的话不当转发", parseForward("8610123456789") === null && parseForward("补件") === null],
    ["收件人按名字或机构找，自己不发", (() => { const r = resolveRecipients(["孟津", "李四"], [{ open_id: "a", name: "张三", org: "孟津" }, { open_id: "b", name: "李四" }, { open_id: "c", name: "我", me: true, org: "孟津" }]); return r.to.map((x) => x.name).join("|") === "张三|李四" && !r.missing.length; })()],
    ["有一个找不到就记下来", resolveRecipients(["王五"], [{ open_id: "a", name: "张三" }]).missing[0] === "王五"],
    ["记录多就分条发", formatResult({ no: "X1", from: "a", to: "a" }, { ok: true, field: "保单号", headers: ["失败原因"], rows: Array.from({ length: 200 }, () => ["很长的内容".repeat(10)]), total: 200 }).length > 1],
  ];
  let ok = 0;
  for (const [name, pass] of checks) { console.log((pass ? "  ✓ " : "  ✗ ") + name); ok += pass ? 1 : 0; }
  console.log(`\n自测：${ok}/${checks.length} 通过`);
  process.exit(ok === checks.length ? 0 : 1);
}

// 单实例：已经有一个在跑（心跳 90 秒内）就不再起
const st = readJson(STATE_FILE, {});
if (st.pid && st.pid !== process.pid && Date.now() - Date.parse(st.at || 0) < 90000) {   // 307：不看 ok，只看心跳和进程在不在
  try { process.kill(st.pid, 0); console.log("已经有一个财务机器人在跑，pid=" + st.pid); process.exit(0); } catch (e) { /* 那个进程已经没了 */ }
}
heartbeat();
setInterval(heartbeat, 30000);
// 307：代码更新了自己退出，计划任务几分钟内用新代码拉起（原来要手动杀进程才换新代码）；正在查询时不退
const BORN = (() => { try { return fs.statSync(__filename).mtimeMs; } catch (e) { return 0; } })();
setInterval(() => {
  let m = BORN; try { m = fs.statSync(__filename).mtimeMs; } catch (e) { /* ignore */ }
  if (m !== BORN && !busy && !queue.length) { writeJson(STATE_FILE, { at: new Date(0).toISOString(), ok: false, error: "代码更新，退出等计划任务用新代码拉起" }); process.exit(0); }
}, 60000);
setInterval(() => { watchPlatform().catch(() => {}); }, 60000);
listen();
