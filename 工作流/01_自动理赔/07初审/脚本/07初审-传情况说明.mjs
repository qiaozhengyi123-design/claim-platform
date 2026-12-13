/**
 * 07初审-传情况说明.mjs（211/212）
 * 用户 2026-12-12 授权：缺关系证明时生成的情况说明，自动传进该案影像（不用打开 EasyScan）。
 * 协议（DSH 204~211 反编译 EasyScan 得到）：
 *   ① 列表页左侧菜单「理赔处理 → 单证扫描」→ 页面 window.open(runner://…$<openEasyScanContainer?key=easyScan/uuid>!;)（一次性 key，不分案件）
 *   ② GET openEasyScanContainer?key= → JSON：activex.ServerUri（…/easyscan/init?token=JWT）、ManageCom、UserCode、Channel、Language…
 *   ③ POST ServerUri，multipart/form-data：字段 IndexXML = <data><head name=…>…</head><body>…</body></data>，文件字段 Page
 *      三步：UploadPrepared（拿 fileurl）→ UploadFiles（传图到 fileurl.pageurl）→ UploadIndex（登记）；返回 <result code="≥0 成功">
 *   WebDoc.pages 是 [XmlArray]：<pages><WebPage …/></pages>（212，DSH 211 对出来的）
 * 每步的请求和服务器原文都存 私有\传情况说明\（不进仓库）。
 *
 * 读请求：保单层与理赔层信息对比\_请求-传情况说明.json
 *   {"case_no": "完整立案号", "file": "情况说明 jpg 的完整路径", "mode": "probe" | "prepare" | "full"}
 *   probe：只拿 key、换配置，不往服务器发任何上传消息
 *   prepare：再发 UploadPrepared（只预约，不传图不登记）
 *   full：UploadPrepared → UploadFiles → UploadIndex，哪步 code<0 就停
 * 输出最后一行：UP_PROBE / UP_PREPARED / UP_OK / UP_FAIL <原因>（不打印 token、工号）
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
const PRIV = BASE + "/私有/传情况说明";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-传情况说明.json", "utf8")); } catch { /* 没请求 */ }
const WANT = String(req.case_no || "").trim();
const MODE = ["prepare", "full", "matrix"].includes(req.mode) ? req.mode : "probe";
// 216：报文外形还没定（服务器回「报文格式有误或头部信息不完整」）。外形做成可选，matrix 模式挨个试 UploadPrepared（只预约、不传图）
const SHAPE = Object.assign({ root: "data", name: "UploadPrepared", action: "UploadPrepared", decl: true }, req.shape || {});
const STEP = { UploadPrepared: "1009", UploadFiles: "1008", UploadIndex: "1010" };   // 214：WXConsts 里的 action 码
const DOC = { busstype: "LP2", subtype: "CA00206" };   // LP2-理赔业务-补充资料；CA00206-补充资料-能证明事故性质的其他材料（用户 12-11 教的）

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const now = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19).replace("T", " ");

function head(step, ax, shape = SHAPE) {
  const pick = (v) => (v === "code" ? STEP[step] : v === "step" ? step : v === "lower" ? step.toLowerCase() : v === "UploadPrepared" ? step : v);
  return `<head name="${esc(pick(shape.name))}" version="1.0"><action>${esc(pick(shape.action))}</action><param></param><systemid>${esc(ax.SystemId)}</systemid><sessionid></sessionid>` +
    `<managecom>${esc(ax.ManageCom)}</managecom><usercode>${esc(ax.UserCode)}</usercode><channel>${esc(ax.Channel)}</channel>` +
    `<netaccess>${esc(ax.NetAccess)}</netaccess><language>${esc(ax.Language)}</language></head>`;
}
function batchXml(ax, ids, pageName, suffix, up = {}) {
  const t = now();
  const extra = ["pageurl", "filepath", "filekey"].filter((k) => up[k]).map((k) => ` ${k}="${esc(up[k])}"`).join("");
  const page = `<pages><WebPage uniqueid="${ids.page}" pagecode="1" pagename="${esc(pageName)}" pagesuffix="${esc(suffix)}"${extra} scanuser="${esc(ax.UserCode)}" scancom="${esc(ax.ManageCom)}" scandate="${t}" createdate="${t}" updatedate="${t}" /></pages>`;
  const doc = `<doc uniqueid="${ids.doc}" doccode="${esc(WANT)}" busstype="${DOC.busstype}" subtype="${DOC.subtype}" pagecount="1" scanuser="${esc(ax.UserCode)}" managecom="${esc(ax.ManageCom)}" scancom="${esc(ax.ManageCom)}" caseno="${esc(WANT)}" scandate="${t}" createdate="${t}" updatedate="${t}">${page}</doc>`;
  return `<uploadbatch uniqueid="${ids.batch}"><group caseno="${esc(WANT)}">${doc}</group></uploadbatch>`;
}

async function main() {
  if (!WANT) return "UP_FAIL 没给立案号";
  const file = String(req.file || "");
  let bytes;
  try { bytes = await readFile(file); } catch { return "UP_FAIL 读不到情况说明文件：" + file.split(/[\\/]/).pop(); }
  await mkdir(PRIV, { recursive: true });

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
  if (!page) return "UP_FAIL 找不到初审列表页（开一个「内网查采集」空间的初审列表页）";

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
  if (!(await visibleText("单证扫描"))) {   // 菜单收着才点「理赔处理」，展开了就别再点（再点会收起）
    await clickText("理赔处理");
    await page.waitForTimeout(1000);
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
  const https = (u) => String(u).replace(/^http:/, "https:");   // 页面是 https，http 会被当混合内容拦掉（DSH 208 用 https 取到了）

  // ② 一次性 key 换配置
  const cfgText = await page.evaluate(async (u) => { const r = await fetch(u, { credentials: "include" }); return r.ok ? await r.text() : "HTTP " + r.status; }, https(m[1]));
  let cfg;
  try { cfg = JSON.parse(cfgText); } catch { return "UP_FAIL 换配置没拿到 JSON（" + String(cfgText).slice(0, 40) + "）"; }
  const ax = cfg.activex || {};
  if (!ax.ServerUri) return "UP_FAIL 配置里没有 ServerUri";
  if (MODE === "probe") return "UP_PROBE 拿到配置（字段：" + Object.keys(ax).join(",") + "）";

  // ③ 三步上传
  const ids = { batch: randomUUID(), doc: randomUUID(), page: randomUUID() };
  const name = file.split(/[\\/]/).pop();
  const suffix = (name.match(/\.[^.]+$/) || [".jpg"])[0];
  const pageName = SHAPE.ascii ? "qingkuangshuoming" : name.replace(/\.[^.]+$/, "");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const save = (tag, text) => writeFile(`${PRIV}/${stamp}-${tag}.txt`, String(text).split(String(ax.UserCode || "\u0000")).join("XXX"), "utf8");
  async function post(step, url, xml, withFile) {
    const res = await page.evaluate(async ({ u, xml, b64, fname }) => {
      const fd = new FormData();
      fd.append("IndexXML", xml);
      if (b64) {
        const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
        fd.append("Page", new Blob([bin], { type: "image/jpeg" }), fname);
      }
      const r = await fetch(u, { method: "POST", body: fd, credentials: "include" });
      const buf = await r.arrayBuffer();
      let text = new TextDecoder("utf-8").decode(buf);
      if (/\uFFFD/.test(text)) { try { text = new TextDecoder("gbk").decode(buf); } catch { /* 浏览器不认 gbk 就算了 */ } }   // 217：中文报错乱码时按 GBK 再解一次
      return { status: r.status, text };
    }, { u: https(url), xml, b64: withFile ? bytes.toString("base64") : "", fname: name });
    await save(step + "-请求", xml);
    await save(step + "-返回", `HTTP ${res.status}\n${res.text}`);
    const code = (String(res.text).match(/<result[^>]*\bcode="(-?\d+)"/) || [])[1];
    const msg = (String(res.text).match(/<message>([\s\S]*?)<\/message>/) || [])[1] || "";
    return { ok: code != null && Number(code) >= 0, code, msg, text: String(res.text), status: res.status };
  }
  const attr = (text, k) => { const mm = text.match(new RegExp("\\b" + k + "=\"([^\"]*)\"", "i")); return mm ? mm[1] : ""; };
  const where = `（原文在 私有\\传情况说明\\${stamp}-*）`;

  // 外形：root = data（<data>…</data>）| IndexXML（<IndexXML><head/><body/></IndexXML>）| IndexXML+data（<IndexXML><data>…</data></IndexXML>）
  const wrap = (step, body, shape = SHAPE) => {
    const decl = shape.decl ? '<?xml version="1.0" encoding="UTF-8"?>' : "";
    const inner = head(step, ax, shape) + "<body>" + body + "</body>";
    if (shape.root === "IndexXML") return `${decl}<IndexXML>${inner}</IndexXML>`;
    if (shape.root === "IndexXML+data") return `<IndexXML>${decl}<data>${inner}</data></IndexXML>`;
    return `${decl}<data>${inner}</data>`;
  };
  if (MODE === "matrix") {
    const tries = [];
    // 217：DSH 216 实测——服务器自己回的就是 <IndexXML><?xml …?><data>…</data></IndexXML>（声明夹在里面，不是标准 XML），
    // 照这个外形发的 5 条（11-15）过了「报文格式有误」那关，换成另一个错（中文被服务器打成 ??????）——多半是中文页名/编码。
    // 默认就试这个外形 × 页名英文/中文 × name/action；也可以在请求里给 "tries":[{…}] 自己列
    if (Array.isArray(req.tries) && req.tries.length) tries.push(...req.tries);
    else for (const ascii of [true, false]) for (const nm of [["code", "code"], ["step", "step"], ["step", "code"], ["", "code"]])
      tries.push({ root: "IndexXML+data", name: nm[0], action: nm[1], decl: true, ascii });
    const lines = [];
    for (let i = 0; i < tries.length; i++) {
      const sh = tries[i];
      const sh2 = Object.assign({}, SHAPE, sh);
      const pn = sh2.ascii ? "qingkuangshuoming" : pageName;
      const r = await post(`m${String(i + 1).padStart(2, "0")}-${sh2.root}-${sh2.name || "空"}-${sh2.action}${sh2.ascii ? "-英文名" : ""}`, ax.ServerUri, wrap("UploadPrepared", batchXml(ax, ids, pn, suffix), sh2), false);
      lines.push(`${i + 1}. root=${sh2.root} name=${sh2.name || "空"} action=${sh2.action} 页名=${sh2.ascii ? "英文" : "中文"} → HTTP ${r.status} code=${r.code ?? "?"} ${r.msg.replace(/\s+/g, " ").slice(0, 50)}`);
      if (r.ok) { lines.push("↑ 这个外形服务器收了"); break; }
    }
    await save("matrix-汇总", lines.join("\n"));
    return "UP_MATRIX\n" + lines.join("\n");
  }
  const prepXml = wrap("UploadPrepared", batchXml(ax, ids, pageName, suffix));
  const p1 = await post("1-UploadPrepared", ax.ServerUri, prepXml, false);
  if (!p1.ok) return `UP_FAIL UploadPrepared HTTP ${p1.status} code=${p1.code ?? "?"} message=${p1.msg.slice(0, 80)}${where}`;
  const fileurl = { pageurl: attr(p1.text, "pageurl"), filepath: attr(p1.text, "filepath") };
  if (MODE === "prepare") return `UP_PREPARED code=${p1.code} 有pageurl=${!!fileurl.pageurl} 有filepath=${!!fileurl.filepath}${where}`;
  if (!fileurl.pageurl) return "UP_FAIL UploadPrepared 成功但没给 fileurl.pageurl" + where;

  // UploadFiles：IndexXML 里 <files filepath=…><file fieldname="Page" …/></files>，图片作为 Page 文件字段
  const filesXml = wrap("UploadFiles", `<files filepath="${esc(fileurl.filepath)}"><file fieldname="Page" sourcepath="${esc(name)}" filename="${esc(name)}" /></files>`);
  const pageUrl = /^https?:/.test(fileurl.pageurl) ? fileurl.pageurl : new URL(fileurl.pageurl, ax.ServerUri).toString();
  const p2 = await post("2-UploadFiles", pageUrl, filesXml, true);
  if (!p2.ok) return `UP_FAIL UploadFiles HTTP ${p2.status} code=${p2.code ?? "?"} message=${p2.msg.slice(0, 80)}${where}`;

  // UploadIndex：结构同 UploadPrepared，页上带上传后服务器回的 pageurl/filepath/filekey（回了就带）
  const up = { pageurl: attr(p2.text, "pageurl") || fileurl.pageurl, filepath: attr(p2.text, "filepath") || fileurl.filepath, filekey: attr(p2.text, "filekey") };
  const idxXml = wrap("UploadIndex", batchXml(ax, ids, pageName, suffix, up));
  const p3 = await post("3-UploadIndex", ax.ServerUri, idxXml, false);
  if (!p3.ok) return `UP_FAIL UploadIndex HTTP ${p3.status} code=${p3.code ?? "?"} message=${p3.msg.slice(0, 80)}${where}`;
  return `UP_OK 三步都成功，去内网影像查询核对${where}`;
}

let out = "";
try { out = await main(); } catch (e) { out = "UP_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
