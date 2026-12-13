/**
 * 07初审-传情况说明.mjs（211）
 * 用户 2026-12-12 授权：缺关系证明时生成的情况说明，自动传进该案影像（不用打开 EasyScan）。
 * 协议（DSH 204~210 反编译 EasyScan 得到）：
 *   ① 初审详细页点「单证扫描」→ 页面打开 runner://…$<openEasyScanContainer?key=easyScan/uuid>!;（一次性 key）
 *   ② GET openEasyScanContainer?key= → JSON：activex.ServerUri（…/easyscan/init?token=JWT）、ManageCom、UserCode、Channel、Language…
 *   ③ POST ServerUri，multipart/form-data：字段 IndexXML = <data><head name=…>…</head><body>…</body></data>，文件字段 Page
 *      三步：UploadPrepared（拿 fileurl）→ UploadFiles（传图）→ UploadIndex（登记）；返回 <result code="≥0 成功">
 * 本版（211）只做第 ① ② 步和 UploadPrepared，把服务器回的原文存到 私有\传情况说明\，看清返回再接后两步。
 *
 * 读请求：保单层与理赔层信息对比\_请求-传情况说明.json
 *   {"case_no": "完整立案号", "file": "情况说明 jpg 的完整路径", "mode": "probe" | "prepare"}
 *   probe：只拿 key、换配置，不往服务器发任何上传消息
 *   prepare：再发 UploadPrepared
 * 输出最后一行：UP_PROBE / UP_PREPARED / UP_FAIL <原因>（不打印 token、工号）
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
const PRIV = BASE + "/私有/传情况说明";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-传情况说明.json", "utf8")); } catch { /* 没请求 */ }
const WANT = String(req.case_no || "").trim();
const MODE = req.mode === "prepare" ? "prepare" : "probe";
const DOC = { busstype: "LP2", subtype: "CA00206" };   // 业务类型 LP2-理赔业务-补充资料；单证细类 CA00206-补充资料-能证明事故性质的其他材料（用户 12-11 教的）

const homeText = (u) => { try { const m = String(u).match(/queryHome=([^&]+)/); return m ? Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8") : ""; } catch { return ""; } };
const esc = (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const now = () => { const d = new Date(Date.now() + 8 * 3600e3); return d.toISOString().slice(0, 19).replace("T", " "); };

function head(name, ax) {
  return `<head name="${name}" version="1.0"><action>${name}</action><param></param><systemid>${esc(ax.SystemId)}</systemid><sessionid></sessionid>` +
    `<managecom>${esc(ax.ManageCom)}</managecom><usercode>${esc(ax.UserCode)}</usercode><channel>${esc(ax.Channel)}</channel>` +
    `<netaccess>${esc(ax.NetAccess)}</netaccess><language>${esc(ax.Language)}</language></head>`;
}
// List<T> 打 [XmlElement] 时每一项直接是一个同名元素（没有外层包装）：<doc …/><doc …/>、<pages …/>
function batchXml(ax, ids, pageName, suffix) {
  const t = now();
  const page = `<pages uniqueid="${ids.page}" pagecode="1" pagename="${esc(pageName)}" pagesuffix="${esc(suffix)}" scanuser="${esc(ax.UserCode)}" scancom="${esc(ax.ManageCom)}" scandate="${t}" createdate="${t}" updatedate="${t}" />`;
  const doc = `<doc uniqueid="${ids.doc}" doccode="${esc(WANT)}" busstype="${DOC.busstype}" subtype="${DOC.subtype}" pagecount="1" scanuser="${esc(ax.UserCode)}" managecom="${esc(ax.ManageCom)}" scancom="${esc(ax.ManageCom)}" caseno="${esc(WANT)}" scandate="${t}" createdate="${t}" updatedate="${t}">${page}</doc>`;
  return `<uploadbatch uniqueid="${ids.batch}"><group caseno="${esc(WANT)}">${doc}</group></uploadbatch>`;
}

async function main() {
  if (!WANT) return "UP_FAIL 没给立案号";
  const file = String(req.file || "");
  let bytes;
  try { bytes = await readFile(file); } catch { return "UP_FAIL 读不到情况说明文件：" + file.split(/[\\/]/).pop(); }
  await mkdir(PRIV, { recursive: true });

  // 找这件的初审详细页（只在 agent 空间；空间 0 是用户的；付款/财务空间不碰）
  let page = null;
  for (const s of await listTaskSpaces()) {
    if (s.id === 0 || s.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
    let t, tabs = [];
    try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
    const hit = tabs.find((x) => String(x.url).includes("firstApproveDetail") && homeText(x.url).includes(WANT));
    if (hit) { page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  }
  if (!page) return "UP_FAIL 找不到这件的初审详细页";

  // ① 截住页面要打开的 runner:// 链接（不真打开），再点「单证扫描」
  const clicked = await page.evaluate(() => {
    window.__runner = "";
    const keep = (u) => { if (String(u || "").startsWith("runner:")) { window.__runner = String(u); return true; } return false; };
    if (!window.__openHooked) {
      const o = window.open.bind(window);
      window.open = (u, ...a) => (keep(u) ? null : o(u, ...a));
      document.addEventListener("click", (e) => { const a = e.target && e.target.closest && e.target.closest("a[href^='runner:']"); if (a && keep(a.href)) e.preventDefault(); }, true);
      window.__openHooked = true;
    }
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const b = [...document.querySelectorAll("button, .el-button, a, li, span, div")].filter(vis).find((x) => t(x) === "单证扫描" && x.children.length <= 2);
    if (!b) return false;
    b.click();
    return true;
  });
  if (!clicked) return "UP_FAIL 页面上没找到「单证扫描」";
  let runner = "";
  for (let i = 0; i < 30 && !runner; i++) { await page.waitForTimeout(500); runner = await page.evaluate(() => window.__runner || ""); }
  if (!runner) return "UP_FAIL 点了「单证扫描」没截到 runner 链接";
  const m = runner.match(/\$(https?:\/\/[^!]+openEasyScanContainer\?key=[^!]+)!?/);
  if (!m) return "UP_FAIL runner 链接里没有 openEasyScanContainer";
  const containerUrl = m[1].replace(/^http:/, "https:");   // 页面是 https，http 会被浏览器当混合内容拦掉（DSH 208 用 https 取到了）

  // ② 一次性 key 换配置
  const cfgText = await page.evaluate(async (u) => { const r = await fetch(u, { credentials: "include" }); return r.ok ? await r.text() : "HTTP " + r.status; }, containerUrl);
  let cfg;
  try { cfg = JSON.parse(cfgText); } catch { return "UP_FAIL 换配置没拿到 JSON（" + String(cfgText).slice(0, 40) + "）"; }
  const ax = cfg.activex || {};
  if (!ax.ServerUri) return "UP_FAIL 配置里没有 ServerUri";
  const keys = Object.keys(ax).join(",");
  if (MODE === "probe") return "UP_PROBE 拿到配置（字段：" + keys + "）";

  // ③ UploadPrepared
  const ids = { batch: randomUUID(), doc: randomUUID(), page: randomUUID() };
  const name = file.split(/[\\/]/).pop();
  const suffix = (name.match(/\.[^.]+$/) || [".jpg"])[0];
  const xml = `<?xml version="1.0" encoding="utf-8"?><data>${head("UploadPrepared", ax)}<body>${batchXml(ax, ids, name.replace(/\.[^.]+$/, ""), suffix)}</body></data>`;
  const serverUri = String(ax.ServerUri).replace(/^http:/, "https:");
  const res = await page.evaluate(async ({ u, xml }) => {
    const fd = new FormData();
    fd.append("IndexXML", xml);
    const r = await fetch(u, { method: "POST", body: fd, credentials: "include" });
    return { status: r.status, text: await r.text() };
  }, { u: serverUri, xml });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await writeFile(`${PRIV}/${stamp}-UploadPrepared-请求.xml`, xml.replace(esc(ax.UserCode), "XXX"), "utf8");
  await writeFile(`${PRIV}/${stamp}-UploadPrepared-返回.txt`, `HTTP ${res.status}\n${res.text}`, "utf8");
  const code = (String(res.text).match(/<result[^>]*code="(-?\d+)"/) || [])[1];
  const msg = (String(res.text).match(/<message>([\s\S]*?)<\/message>/) || [])[1] || "";
  const hasUrl = /pageurl=|<fileurl/.test(String(res.text));
  return (code != null && Number(code) >= 0 ? "UP_PREPARED" : "UP_FAIL") +
    ` HTTP ${res.status} code=${code == null ? "?" : code} 有fileurl=${hasUrl} message=${msg.slice(0, 60)}（原文在 私有\\传情况说明\\${stamp}-*）`;
}

let out = "";
try { out = await main(); } catch (e) { out = "UP_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
