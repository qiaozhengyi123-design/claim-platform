/**
 * 07初审-采集影像.mjs
 * 从当前案件的「初审详细页面」点开「影像查询及修改」，只读盘点影像清单，
 * 落盘 原始\案件-<立案号>\Ego-07-影像-<立案号>.json（materials: 名称/页数/影像类别/分类代码）。
 * 参数：_请求-影像.json {case_no}
 * 只读：不点扫描件下载/确定/返回/删除。
 */
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { ready, waitIdle, waitTable } from "./等加载.mjs";   // 364

const ROOT = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/原始";
const REQ = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_请求-影像.json";
const log = (...a) => console.log("[影像]", ...a);
let CASE = String(process.env.EGO_CASE_NO || "").trim();
try {
  const req = JSON.parse(await readFile(REQ, "utf8"));
  if (req && req.case_no) CASE = String(req.case_no).trim();
} catch { /* 无请求文件 */ }
if (!CASE) { console.log("NO_CASE_NO"); process.exit(2); }

const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    if (!m) return "";
    return Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8");
  } catch { return ""; }
};

let task = null, detail = null;
const spaces = await listTaskSpaces();
for (const s of spaces) {
  if (s.id === 0) continue; // 空间 0 是用户自己的浏览器上下文，绝不操作
  if (s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
  let t = null;
  try { t = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await t.tabs(); } catch { continue; }
  const cands = tabs.filter((x) => String(x.url).includes("firstApproveDetail"));
  const hit = cands.find((x) => homeText(x.url).includes(CASE));
  if (hit) { task = t; detail = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
}
if (!detail) { console.log("NO_DETAIL_FOR_CASE"); process.exit(3); }
await detail.waitForLoadState({ timeout: 30000 }).catch(() => {});
await ready(detail);
log("attach " + (await detail.evaluate(() => location.pathname)));

// 点「影像查询及修改」→ 新标签
async function openEntry(page, name) {
  let pos = null;
  for (let i = 0; i < 8; i++) {
    pos = await page.evaluate((n) => {
      const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
      const b = [...document.querySelectorAll("button,.el-button,[role=button]")].find((x) => t(x) === n);
      if (!b) return null;
      b.scrollIntoView({ block: "center", inline: "center" });
      const r = b.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
      const at = document.elementFromPoint(cx, cy);
      return { x: cx, y: cy, ok: !!(at && (at === b || b.contains(at))) };
    }, name);
    if (pos && pos.ok) break;
    await page.waitForTimeout(800);
  }
  if (!pos || !pos.ok) return null;
  await ready(page);
  const before = await task.tabs().catch(() => []);
  const pp = page.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
  await page.mouse.click(pos.x, pos.y, { label: name });
  const pop = await pp;
  if (!pop) await new Promise((r) => setTimeout(r, 2500));
  let target = pop;
  if (!target) {
    const after = await task.tabs().catch(() => []);
    const fresh = after.find((t) => !before.some((b) => b.targetId === t.targetId));
    if (fresh) target = fresh.label ? task.page(fresh.label) : await task.adopt(fresh.page);
  }
  if (!target) return null;
  await target.waitForLoadState({ timeout: 30000 }).catch(() => {});
  await waitIdle(target);
  await waitTable(target, "影像名称");   // 364：表出行了才读（原来 1.5 秒就读，慢了读成空）
  return target;
}

const imgPage = await openEntry(detail, "影像查询及修改");
if (!imgPage) { console.log("NO_IMAGE_PAGE"); process.exit(4); }
log("image page " + (await imgPage.evaluate(() => location.pathname)));

const snap = await imgPage.evaluate(() => {
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => [...x.querySelectorAll(".el-table__header th")].map(t).some((h) => h.includes("影像名称")));
  if (!tb) return null;
  const headers = [...tb.querySelectorAll(".el-table__header th")].map(t).filter(Boolean);
  const rows = [...tb.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t));
  const pager = [...document.querySelectorAll(".el-pagination")].filter(vis).map((p) => t(p)).filter(Boolean);
  const body = ((document.body && document.body.innerText) || "").replace(/\s+/g, " ").slice(0, 800);
  return { headers, rows, pager, body };
});
if (!snap) { console.log("NO_IMAGE_TABLE"); process.exit(5); }

const idx = (n) => snap.headers.findIndex((h) => h.includes(n));
const iName = idx("名称"), iCat = idx("影像类别"), iPages = idx("页数"), iCode = idx("分类代码"), iCase = idx("报案号") >= 0 ? idx("报案号") : idx("立案号");
const materials = snap.rows.map((r) => ({
  序号: iCase >= 0 ? r[iCase] || "" : "",
  名称: iName >= 0 ? r[iName] : "",
  影像类别: iCat >= 0 ? r[iCat] : "",
  页数: iPages >= 0 ? r[iPages] : "",
  分类代码: iCode >= 0 ? r[iCode] : "",
})).filter((x) => x.名称);

const result = {
  tool: "EgoLite native browser CLI",
  source: "07 详情 → 影像查询及修改",
  case_no: CASE,
  capturedAt: new Date().toISOString(),
  route: await imgPage.evaluate(() => location.pathname),
  headers: snap.headers,
  rows: snap.rows,
  materials,
  total_pages: materials.reduce((s, x) => s + (parseInt(x.页数, 10) || 0), 0),
  notes: "只读影像清单（名称/页数/类别）；未点扫描件下载、确定、返回、删除。",
};
const DIR = ROOT + "/案件-" + CASE;
await mkdir(DIR, { recursive: true });
const file = DIR + "/Ego-07-影像-" + CASE + ".json";
await writeFile(file, JSON.stringify(result, null, 2), "utf8");
await imgPage.close().catch(() => {});
log("saved " + file + " materials=" + materials.length + " pages=" + result.total_pages + " pager=" + JSON.stringify(snap.pager));
console.log("IMG_OK=" + CASE + " categories=" + materials.length + " pages=" + result.total_pages);
