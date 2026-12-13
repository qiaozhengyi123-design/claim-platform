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
const MODE = ["prepare", "full"].includes(req.mode) ? req.mode : "probe";
const DOC = { busstype: "LP2", subtype: "CA00206" };   // LP2-理赔业务-补充资料；CA00206-补充资料-能证明事故性质的其他材料（用户 12-11 教的）

const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const now = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 19).replace("T", " ");

function head(name, ax) {
  return `<head name="${name}" version="1.0"><action>${name}</action><param></param><systemid>${esc(ax.SystemId)}</systemid><sessionid></sessionid>` +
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

  // 找一个带左侧菜单的内网页（初审列表/首页，不要详情页）；只在 agent 空间；空间 0 是用户的；付款/财务空间不碰
  let page = null;
  for (const s of await listTaskSpaces()) {
    if (s.id === 0 || s.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
    let t, tabs = [];
    try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
    const hit = tabs.find((x) => /minshenglife/.test(String(x.url)) && !/Detail|imageQuery/i.test(String(x.url)));
    if (hit) { page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  }
  if (!page) return "UP_FAIL 找不到带左侧菜单的内网页（初审列表页开着吗）";

  // ① 截住页面要打开的 runner:// 链接（不真打开 EasyScan）
  await page.evaluate(() => {
    window.__runner = "";
    if (window.__openHooked) return;
    const keep = (u) => { if (String(u || "").startsWith("runner:")) { window.__runner = String(u); return true; } return false; };
    const o = window.open.bind(window);
    window.open = (u, ...a) => (keep(u) ? null : o(u, ...a));
    document.addEventListener("click", (e) => { const a = e.target && e.target.closest && e.target.closest("a[href^='runner:']"); if (a && keep(a.href)) e.preventDefault(); }, true);
    window.__openHooked = true;
  });
  const clickText = (txt) => page.evaluate((txt) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const b = [...document.querySelectorAll(".el-menu-item, .el-submenu__title, li, a, span, div")].filter(vis).find((x) => t(x) === txt && x.children.length <= 3);
    if (!b) return false;
    b.click();
    return true;
  }, txt);
  if (!(await clickText("单证扫描"))) {
    await clickText("理赔处理");   // 左侧菜单要先展开「理赔处理」
    await page.waitForTimeout(800);
    if (!(await clickText("单证扫描"))) return "UP_FAIL 左侧菜单里没找到「理赔处理 → 单证扫描」";
  }
  let runner = "";
  for (let i = 0; i < 30 && !runner; i++) { await page.waitForTimeout(500); runner = await page.evaluate(() => window.__runner || ""); }
  if (!runner) return "UP_FAIL 点了「单证扫描」没截到 runner 链接";
  const m = runner.match(/\$(https?:\/\/[^!]+openEasyScanContainer\?key=[^!]+)!?/);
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
  const pageName = name.replace(/\.[^.]+$/, "");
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
      return { status: r.status, text: await r.text() };
    }, { u: https(url), xml, b64: withFile ? bytes.toString("base64") : "", fname: name });
    await save(step + "-请求", xml);
    await save(step + "-返回", `HTTP ${res.status}\n${res.text}`);
    const code = (String(res.text).match(/<result[^>]*\bcode="(-?\d+)"/) || [])[1];
    const msg = (String(res.text).match(/<message>([\s\S]*?)<\/message>/) || [])[1] || "";
    return { ok: code != null && Number(code) >= 0, code, msg, text: String(res.text), status: res.status };
  }
  const attr = (text, k) => { const mm = text.match(new RegExp("\\b" + k + "=\"([^\"]*)\"", "i")); return mm ? mm[1] : ""; };
  const where = `（原文在 私有\\传情况说明\\${stamp}-*）`;

  const prepXml = `<?xml version="1.0" encoding="utf-8"?><data>${head("UploadPrepared", ax)}<body>${batchXml(ax, ids, pageName, suffix)}</body></data>`;
  const p1 = await post("1-UploadPrepared", ax.ServerUri, prepXml, false);
  if (!p1.ok) return `UP_FAIL UploadPrepared HTTP ${p1.status} code=${p1.code ?? "?"} message=${p1.msg.slice(0, 80)}${where}`;
  const fileurl = { pageurl: attr(p1.text, "pageurl"), filepath: attr(p1.text, "filepath") };
  if (MODE === "prepare") return `UP_PREPARED code=${p1.code} 有pageurl=${!!fileurl.pageurl} 有filepath=${!!fileurl.filepath}${where}`;
  if (!fileurl.pageurl) return "UP_FAIL UploadPrepared 成功但没给 fileurl.pageurl" + where;

  // UploadFiles：IndexXML 里 <files filepath=…><file fieldname="Page" …/></files>，图片作为 Page 文件字段
  const filesXml = `<?xml version="1.0" encoding="utf-8"?><data>${head("UploadFiles", ax)}<body><files filepath="${esc(fileurl.filepath)}"><file fieldname="Page" sourcepath="${esc(name)}" filename="${esc(name)}" /></files></body></data>`;
  const pageUrl = /^https?:/.test(fileurl.pageurl) ? fileurl.pageurl : new URL(fileurl.pageurl, ax.ServerUri).toString();
  const p2 = await post("2-UploadFiles", pageUrl, filesXml, true);
  if (!p2.ok) return `UP_FAIL UploadFiles HTTP ${p2.status} code=${p2.code ?? "?"} message=${p2.msg.slice(0, 80)}${where}`;

  // UploadIndex：结构同 UploadPrepared，页上带上传后服务器回的 pageurl/filepath/filekey（回了就带）
  const up = { pageurl: attr(p2.text, "pageurl") || fileurl.pageurl, filepath: attr(p2.text, "filepath") || fileurl.filepath, filekey: attr(p2.text, "filekey") };
  const idxXml = `<?xml version="1.0" encoding="utf-8"?><data>${head("UploadIndex", ax)}<body>${batchXml(ax, ids, pageName, suffix, up)}</body></data>`;
  const p3 = await post("3-UploadIndex", ax.ServerUri, idxXml, false);
  if (!p3.ok) return `UP_FAIL UploadIndex HTTP ${p3.status} code=${p3.code ?? "?"} message=${p3.msg.slice(0, 80)}${where}`;
  return `UP_OK 三步都成功，去内网影像查询核对${where}`;
}

let out = "";
try { out = await main(); } catch (e) { out = "UP_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
