/**
 * 07初审-传情况说明.mjs（211/212）
 * 用户 2026-12-12 授权：缺关系证明时生成的情况说明，自动传进该案影像（不用打开 EasyScan）。
 * 协议（DSH 204~211 反编译 + 218 用户手传一次抓到的真实报文）：
 *   ① 列表页左侧菜单「理赔处理 → 单证扫描」（要 page.click 真点）→ 浏览器新开 runner://…$<openEasyScanContainer?key=easyScan/uuid>!; 标签（一次性 key，不分案件）
 *   ② GET openEasyScanContainer?key= → JSON：activex.ServerUri（…/easyscan/init?token=JWT）、ManageCom、UserCode、Channel、Language…
 *   ③ multipart/form-data，字段 IndexXML = <?xml…?><data><head name="EASYSCAN" version="3.3.3"><action>码</action><sessionid>新 hex</sessionid>…</head><body>…</body></data>
 *      1009 准备（发 ServerUri）→ 1008 传图（发 /easyscan/uploads，加 Page 文件）→ 1010 登记（发 ServerUri）；返回 <result code="≥0 成功">
 * 224：用户 12-13「EasyScan 开着就能用，不用每次都点」——换到的配置存 私有\传情况说明\会话.json，下次直接用；
 *   服务器不认了（1009 失败）才去真点一次「单证扫描」换新的，再试一次。
 * 每步的请求和服务器原文都存 私有\传情况说明\（不进仓库）。
 *
 * 读请求：保单层与理赔层信息对比\_请求-传情况说明.json
 *   {"case_no": "完整立案号", "file": "情况说明 jpg 的完整路径", "mode": "probe" | "prepare" | "full"}
 *   373：可加 "busstype": "LP…", "subtype": "CA…"（两个都给才用），补传别的单证
 *   probe：只拿 key、换配置，不往服务器发任何上传消息
 *   prepare：再发 UploadPrepared（只预约，不传图不登记）
 *   full：UploadPrepared → UploadFiles → UploadIndex，哪步 code<0 就停
 * 输出最后一行：UP_PROBE / UP_PREPARED / UP_OK / UP_FAIL <原因>（不打印 token、工号）
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { ready, waitIdle } from "./等加载.mjs";   // 364

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
const PRIV = BASE + "/私有/传情况说明";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-传情况说明.json", "utf8")); } catch { /* 没请求 */ }
const WANT = String(req.case_no || "").trim();
const MODE = ["prepare", "full"].includes(req.mode) ? req.mode : "probe";   // 219：matrix 试探已完成使命，去掉
// 373：请求里可以指定单证类型（补传误删的发票，要放回它原来那一类）；不给就是情况说明的默认类
const DOC = /^LP\d+$/.test(req.busstype || "") && /^CA\d+$/.test(req.subtype || "") ? { busstype: req.busstype, subtype: req.subtype } : { busstype: "LP2", subtype: "CA00206" };   // LP2-理赔业务-补充资料；CA00206-补充资料-能证明事故性质的其他材料（用户 12-11 教的）
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function main() {
  if (!WANT) return "UP_FAIL 没给立案号";
  const file = String(req.file || "");
  let bytes;
  try { bytes = await readFile(file); } catch { return "UP_FAIL 读不到情况说明文件：" + file.split(/[\\/]/).pop(); }
  await mkdir(PRIV, { recursive: true });

  // 224：配置缓存——有就先用，不用点
  const CACHE = PRIV + "/会话.json";
  let cached = null;
  try { cached = JSON.parse(await readFile(CACHE, "utf8")); } catch { /* 没有 */ }
  const https = (u) => String(u).replace(/^http:/, "https:");   // 页面是 https，http 会被当混合内容拦掉（DSH 208 用 https 取到了）
  // 发请求用的页面：任一内网页签都行（付款/财务空间不碰）
  async function anyIntranetPage() {
    for (const s of await listTaskSpaces()) {
      if (s.id === 0 || s.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
      let t, tabs = [];
      try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
      const hit = tabs.find((x) => /minshenglife/.test(String(x.url)));
      if (hit) return hit.label ? t.page(hit.label) : await t.adopt(hit.page);
    }
    return null;
  }

  async function clickAx() {
    // 213：DSH 212 实测——runner 链接是浏览器开出来的新标签（不走 window.open），「07初审-自动」空间里点了不出；
    // 优先用「内网查采集」那种空间的初审列表页；按空间名挑，别按遍历顺序
    const spaces = (await listTaskSpaces()).filter((s) => s.id !== 0 && s.ownership === "agent" && !["autopay-zlqr", "fin-bot", "07初审-自动"].includes(String(s.name || "")));
    spaces.sort((x, y) => (/查采集|内网/.test(String(y.name)) ? 1 : 0) - (/查采集|内网/.test(String(x.name)) ? 1 : 0));
    let page = null, task = null;
    for (const s of spaces) {
      let t, tabs = [];
      try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
      const hit = tabs.find((x) => /minshenglife/.test(String(x.url)) && /firstApprove|home/i.test(String(x.url)) && !/Detail|imageQuery/i.test(String(x.url)));
      if (hit) { task = t; page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
    }
    if (!page) {
      // 225：值守时可能没有人工开的列表页（DSH 223 T4）→ 自己建/复用「内网查采集」空间开列表页（213 查明点不出是没用真点，不是空间问题）
      try {
        task = await taskSpace("内网查采集");
        const tabs = await task.tabs();
        page = tabs.length ? (tabs[0].label ? task.page(tabs[0].label) : await task.adopt(tabs[0].page)) : await task.newPage();
        await page.goto("https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove", { timeout: 90000 }).catch(() => {});
        await page.waitForLoadState({ timeout: 30000 }).catch(() => {});
        await waitIdle(page);
      } catch { page = null; }
    }
    if (!page) return "UP_FAIL 找不到也开不了初审列表页";

    // ① 先关掉旧的 runner 标签（免得读到用过的 key），再点「单证扫描」，从标签列表里抓新开的 runner:// 标签
    const runnerTabs = async () => (await task.tabs()).filter((x) => String(x.url).startsWith("runner:"));
    for (const x of await runnerTabs()) { try { await (x.label ? task.page(x.label) : await task.adopt(x.page)).close(); } catch { /* 关不掉就算了 */ } }
    await page.evaluate(() => {   // 兜底：万一走的是 window.open，也截一下
      window.__runner = "";
      if (window.__openHooked) return;
      const o = window.open.bind(window);
      window.open = (u, ...a) => { if (String(u || "").startsWith("runner:")) { window.__runner = String(u); } return o(u, ...a); };
      window.__openHooked = true;
    });
    const visibleText = (txt) => page.evaluate((txt) => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight) && r.width > 0 && r.height > 0; };
      return [...document.querySelectorAll(".el-menu-item, .el-submenu__title, li, a, span, div")].some((x) => vis(x) && t(x) === txt && x.children.length <= 3);
    }, txt);
    const clickText = (txt) => page.evaluate((txt) => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight) && r.width > 0 && r.height > 0; };
      const b = [...document.querySelectorAll(".el-menu-item, .el-submenu__title, li, a, span, div")].filter(vis).find((x) => t(x) === txt && x.children.length <= 3);
      if (!b) return false;
      b.click();
      return true;
    }, txt);
    await ready(page);
    if (!(await visibleText("单证扫描"))) {   // 菜单收着才点「理赔处理」，展开了就别再点（再点会收起）
      await clickText("理赔处理");
      await waitIdle(page, { appear: 1000 });
    }
    // 214：必须真点（page.click）——页面脚本里 el.click() 没有用户手势，浏览器会拦掉新开的 runner 标签（DSH 213 查出的根因）
    let real = false;
    try { await page.click("role:menuitem[name='单证扫描']"); real = true; } catch { /* 换文字定位再真点 */ }
    if (!real) { try { await page.click("text=单证扫描"); real = true; } catch { /* 没有 */ } }
    if (!real) return "UP_FAIL 左侧菜单里没找到「理赔处理 → 单证扫描」";
    let runner = "";
    for (let i = 0; i < 30 && !runner; i++) {
      await page.waitForTimeout(500);
      const rt = await runnerTabs();
      runner = rt.length ? String(rt[rt.length - 1].url) : await page.evaluate(() => window.__runner || "");
    }
    for (const x of await runnerTabs()) { try { await (x.label ? task.page(x.label) : await task.adopt(x.page)).close(); } catch { /* 无所谓 */ } }
    if (!runner) return "UP_FAIL 点了「单证扫描」没出 runner 标签";
    let raw = runner;
    try { raw = decodeURIComponent(runner); } catch { /* 原样 */ }
    const m = raw.match(/\$(https?:\/\/[^!]+openEasyScanContainer\?key=[^!]+)!?/);
    if (!m) return "UP_FAIL runner 链接里没有 openEasyScanContainer";

    // ② 一次性 key 换配置
    const cfgText = await page.evaluate(async (u) => { const r = await fetch(u, { credentials: "include" }); return r.ok ? await r.text() : "HTTP " + r.status; }, https(m[1]));
    let cfg;
    try { cfg = JSON.parse(cfgText); } catch { return "UP_FAIL 换配置没拿到 JSON（" + String(cfgText).slice(0, 40) + "）"; }
    const ax = cfg.activex || {};
    if (!ax.ServerUri) return "UP_FAIL 配置里没有 ServerUri";
    return { ax, page };
  }

  let ax, page, fresh = false;
  if (cached && cached.ServerUri) { ax = cached; page = await anyIntranetPage(); }
  if (!page) {
    const got = await clickAx();
    if (typeof got === "string") return got;
    ({ ax, page } = got); fresh = true;
    await writeFile(CACHE, JSON.stringify(ax), "utf8");
  }
  if (MODE === "probe") return "UP_PROBE 拿到配置（" + (fresh ? "新点的" : "用缓存") + "；字段：" + Object.keys(ax).join(",") + "）";

  // ③ 三步上传——219：照 DSH 218 抓到的 EasyScan 真实报文原样拼（之前按反编译猜的外形服务器不认）：
  //   head name="EASYSCAN" version="3.3.3"，子元素顺序 action→sessionid→channel→param→managecom→usercode→netaccess→language→systemid，
  //   sessionid 每个请求一个新的 32 位 hex；页元素是 <page>（小写）带 <markxml/><content/><remark/>；pagename/pagefile 用 32 位 hex；
  //   1009/1010 发 ServerUri（/easyscan/init?token=），1008 发 /easyscan/uploads；multipart 手拼：name="IndexXML"; 带分号，
  //   文件 part name="Page";filename=…，application/octet-stream
  const hex = () => randomUUID().replace(/-/g, "");
  const ids = { batch: hex(), doc: hex(), page: hex() };
  const pageKey = hex();
  const suffix = ((file.split(/[\\/]/).pop() || "").match(/\.[^.]+$/) || [".jpg"])[0].toLowerCase();
  const pageFile = pageKey + suffix;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const save = (tag, text) => writeFile(`${PRIV}/${stamp}-${tag}.txt`, String(text).split(String(ax.UserCode || "\u0000")).join("USER"), "utf8");
  const d8 = new Date(Date.now() + 8 * 3600e3);
  const ymd = d8.toISOString().slice(0, 10);
  const t0 = d8.toISOString().slice(0, 19).replace("T", " ");
  const tms = d8.toISOString().slice(0, 23).replace("T", " ");
  const headX = (action) => `<head name="EASYSCAN" version="3.3.3"><action>${action}</action><sessionid>${hex()}</sessionid><channel>${esc(ax.Channel || "1")}</channel><param /><managecom>${esc(ax.ManageCom)}</managecom><usercode>${esc(ax.UserCode)}</usercode><netaccess /><language>${esc(ax.Language || "zh-CHS")}</language><systemid /></head>`;
  const batch = (pg = {}) => {
    const page = `<page uniqueid="${ids.page}" pagecode="1" pageurl="${esc(pg.pageurl || "")}" filepath="${esc(pg.filepath || "")}" pagename="${pageKey}" pagesuffix="${suffix}" scanuser="${esc(ax.UserCode)}" scandate="${t0}" pageflag="0" format="" pagefile="${pageFile}" pagetext="" filekey="${esc(pg.filekey || "")}" boxno=""><markxml /><content /><remark /></page>`;
    const doc = `<doc doccode="${esc(WANT)}" caseno="${esc(WANT)}" busstype="${DOC.busstype}" subtype="${DOC.subtype}" pagecount="1" scanuser="${esc(ax.UserCode)}" scancom="${esc(ax.ManageCom)}" managecom="${esc(ax.ManageCom)}" scandate="${t0}" uniqueid="${ids.doc}" createdate="${tms}" updatedate="${tms}" boxno="" docversion="0" printcode="" scanorder="1" docsource="" permission="" extradata="" prop1="" prop2="" prop3=""><props /><pages>${page}</pages></doc>`;
    return `<uploadbatch uniqueid="${ids.batch}"><group caseno="${esc(WANT)}">${doc}</group></uploadbatch>`;
  };
  const xmlOf = (action, body) => `<?xml version="1.0" encoding="utf-8"?><data>${headX(action)}<body>${body}</body></data>`;
  const origin = new URL(https(ax.ServerUri)).origin;
  async function post(step, url, xml, withFile) {
    const res = await page.evaluate(async ({ u, xml, b64, fname }) => {
      const B = "-----------------------" + Math.random().toString(16).slice(2, 14);
      const enc = new TextEncoder();
      const parts = [enc.encode(`--${B}\r\nContent-Disposition: form-data; name="IndexXML";\r\n\r\n${xml}\r\n`)];
      if (b64) {
        parts.push(enc.encode(`--${B}\r\nContent-Disposition: form-data; name="Page";filename="${fname}"\r\nContent-Type: application/octet-stream\r\n\r\n`));
        parts.push(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        parts.push(enc.encode("\r\n"));
      }
      parts.push(enc.encode(`--${B}--\r\n`));
      const r = await fetch(u, { method: "POST", body: new Blob(parts), headers: { "Content-Type": "multipart/form-data; boundary=" + B }, credentials: "include" });
      const buf = await r.arrayBuffer();
      let text = new TextDecoder("utf-8").decode(buf);
      if (/�/.test(text)) { try { text = new TextDecoder("gbk").decode(buf); } catch { /* 不认 gbk 就算了 */ } }
      return { status: r.status, text };
    }, { u: https(url), xml, b64: withFile ? bytes.toString("base64") : "", fname: pageFile });
    await save(step + "-请求", xml);
    await save(step + "-返回", `HTTP ${res.status}\n${res.text}`);
    const code = (String(res.text).match(/<result[^>]*\bcode="(-?\d+)"/) || [])[1];
    const msg = (String(res.text).match(/<message>([\s\S]*?)<\/message>/) || [])[1] || "";
    return { ok: code != null && Number(code) >= 0, code, msg, text: String(res.text), status: res.status };
  }
  const attr = (text, k) => { const mm = text.match(new RegExp("\\b" + k + "=\"([^\"]*)\"", "i")); return mm ? mm[1] : ""; };
  const where = `（原文在 私有\\传情况说明\\${stamp}-*）`;

  let p1 = await post("1-1009", ax.ServerUri, xmlOf("1009", batch()), false);
  if (!p1.ok && !fresh) {   // 224：缓存的配置不认了 → 真点一次换新的再试
    const got = await clickAx();
    if (typeof got === "string") return got + "（缓存配置 1009 失败：" + p1.msg.slice(0, 40) + "）";
    ({ ax, page } = got); fresh = true;
    await writeFile(CACHE, JSON.stringify(ax), "utf8");
    p1 = await post("1-1009", ax.ServerUri, xmlOf("1009", batch()), false);
  }
  if (!p1.ok) return `UP_FAIL 1009 HTTP ${p1.status} code=${p1.code ?? "?"} message=${p1.msg.slice(0, 80)}${where}`;
  // 文件目录：第一步回的 filepath 优先；没回就照抓到的样子 /年/Easyscan/机构/年/月/日/
  const dir = attr(p1.text, "filepath") || `/${ymd.slice(0, 4)}/Easyscan/${ax.ManageCom}/${ymd.replace(/-/g, "/")}/`;
  if (MODE === "prepare") return `UP_PREPARED code=${p1.code} 回了filepath=${!!attr(p1.text, "filepath")} 回了pageurl=${!!attr(p1.text, "pageurl")}${where}`;

  const p2 = await post("2-1008", origin + "/easyscan/uploads", xmlOf("1008", `<files filepath="${esc(dir)}"><file filename="${pageFile}" /></files>`), true);
  if (!p2.ok) return `UP_FAIL 1008 HTTP ${p2.status} code=${p2.code ?? "?"} message=${p2.msg.slice(0, 80)}${where}`;

  // 1010：结构同 1009，页上带上传后的地址（回包给了就用回包的）
  const pg = { filepath: attr(p2.text, "filepath") || dir, pageurl: attr(p2.text, "pageurl") || attr(p1.text, "pageurl") || "", filekey: attr(p2.text, "filekey") || "" };
  const p3 = await post("3-1010", ax.ServerUri, xmlOf("1010", batch(pg)), false);
  if (!p3.ok) return `UP_FAIL 1010 HTTP ${p3.status} code=${p3.code ?? "?"} message=${p3.msg.slice(0, 80)}${where}`;
  return `UP_OK 1009/1008/1010 都成功，去内网影像查询核对${where}`;
}

let out = "";
try { out = await main(); } catch (e) { out = "UP_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
