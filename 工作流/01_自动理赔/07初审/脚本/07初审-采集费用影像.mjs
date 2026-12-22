/**
 * 07初审-采集费用影像.mjs
 * 从当前案件的「影像查询及修改」里选「事件1-费用类」，把每页影像导出 PNG，
 * 供本地 OCR 取发票金额（R1 自付金额）。
 * 参数：_请求-费用.json {case_no, category?}
 * 输出：原始\案件-<立案号>\_费用\<NN>.png + manifest.json
 * 只读：只点影像类别行与翻页箭头；不点扫描件下载/确定/返回/删除。
 */
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { ready, waitIdle, waitTable } from "./等加载.mjs";   // 364

const ROOT = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/原始";
const REQ = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_请求-费用.json";
const log = (...a) => console.log("[费用影像]", ...a);
let CASE = String(process.env.EGO_CASE_NO || "").trim();
let CATEGORY = "费用";
try {
  const req = JSON.parse(await readFile(REQ, "utf8"));
  if (req && req.case_no) CASE = String(req.case_no).trim();
  if (req && req.category) CATEGORY = String(req.category).trim();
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
for (const s of await listTaskSpaces()) {
  if (s.id === 0) continue;
  if (s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
  let t = null;
  try { t = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await t.tabs(); } catch { continue; }
  const hit = tabs.filter((x) => String(x.url).includes("firstApproveDetail")).find((x) => homeText(x.url).includes(CASE));
  if (hit) { task = t; detail = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
}
if (!detail) { console.log("NO_DETAIL_FOR_CASE"); process.exit(3); }
await detail.waitForLoadState({ timeout: 30000 }).catch(() => {});
await ready(detail);

// 打开影像页
async function openImages(page) {
  let pos = null;
  for (let i = 0; i < 8; i++) {
    pos = await page.evaluate(() => {
      const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
      const b = [...document.querySelectorAll("button,.el-button,[role=button]")].find((x) => t(x) === "影像查询及修改");
      if (!b) return null;
      b.scrollIntoView({ block: "center", inline: "center" });
      const r = b.getBoundingClientRect();
      const cx = Math.round(r.left + r.width / 2), cy = Math.round(r.top + r.height / 2);
      const at = document.elementFromPoint(cx, cy);
      return { x: cx, y: cy, ok: !!(at && (at === b || b.contains(at))) };
    });
    if (pos && pos.ok) break;
    await page.waitForTimeout(800);
  }
  if (!pos || !pos.ok) return null;
  await ready(page);
  const before = await task.tabs().catch(() => []);
  const pp = page.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
  await page.mouse.click(pos.x, pos.y, { label: "影像查询及修改" });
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

const imgPage = await openImages(detail);
if (!imgPage) { console.log("NO_IMAGE_PAGE"); process.exit(4); }

// 选费用类行
const picked = await imgPage.evaluate((want) => {
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => [...x.querySelectorAll(".el-table__header th")].map(t).some((h) => h.includes("影像名称")));
  if (!tb) return { ok: false, why: "no_table" };
  const hs = [...tb.querySelectorAll(".el-table__header th")].map(t);
  const trs = [...tb.querySelectorAll(".el-table__body tbody tr")];
  const tr = trs.find((r) => t(r).includes(want));
  if (!tr) return { ok: false, why: "no_row" };
  const cells = [...tr.querySelectorAll("td")].map(t);
  const iPages = hs.findIndex((h) => h.includes("页数"));
  const td = tr.querySelector("td");
  td.scrollIntoView({ block: "center" });
  const r = td.getBoundingClientRect();
  return { ok: true, x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2), pages: iPages >= 0 ? parseInt(cells[iPages], 10) || 0 : 0, row: cells };
}, CATEGORY);
if (!picked.ok) { console.log("CATEGORY_ROW_NOT_FOUND=" + picked.why); process.exit(5); }
log("picked row pages=" + picked.pages + " row=" + picked.row.slice(0, 5).join(" | "));
await ready(imgPage);
await imgPage.mouse.click(picked.x, picked.y, { label: "选择影像类别" });
await waitIdle(imgPage);

const imgState = () => imgPage.evaluate(() => {
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const im = [...document.querySelectorAll("img")].filter((x) => x.offsetWidth > 50)[0];
  let h = 0, w = 0, ht = 0;
  if (im && im.complete && im.naturalWidth) {
    w = im.naturalWidth; ht = im.naturalHeight;
    const c = document.createElement("canvas"); c.width = 24; c.height = 24;
    const g = c.getContext("2d"); g.drawImage(im, 0, 0, 24, 24);
    const px = g.getImageData(0, 0, 24, 24).data;
    for (let i = 0; i < px.length; i += 16) h = (h * 31 + px[i]) % 1000000007;
  }
  const m = ((document.body && document.body.innerText) || "").match(/当前第\s*(\d+)\s*页/);
  return { page: m ? parseInt(m[1], 10) : null, h, w, ht, body: ((document.body && document.body.innerText) || "").replace(/\s+/g, " ").slice(0, 300) };
});
for (let i = 0; i < 20; i++) { const s = await imgState(); if (s.w) break; await imgPage.waitForTimeout(500); }

async function exportPng(path) {
  const data = await imgPage.evaluate(() => {
    const im = [...document.querySelectorAll("img")].filter((x) => x.offsetWidth > 50)[0];
    if (!im || !im.complete || !im.naturalWidth) return { ok: false };
    const c = document.createElement("canvas");
    c.width = im.naturalWidth; c.height = im.naturalHeight;
    c.getContext("2d").drawImage(im, 0, 0);
    return { ok: true, url: c.toDataURL("image/png"), w: c.width, h: c.height };
  });
  if (!data.ok) return null;
  const buf = Buffer.from(String(data.url).split(",")[1] || "", "base64");
  await writeFile(path, buf);
  return { w: data.w, h: data.h, bytes: buf.length };
}

async function nextImage(prevH) {
  for (let attempt = 0; attempt < 6; attempt++) {
    await imgPage.evaluate(() => {
      const box = document.querySelector(".tools-btn");
      const right = box && box.querySelector(".el-icon-arrow-right");
      if (!right) return false;
      const r = right.getBoundingClientRect();
      for (const type of ["mousedown", "mouseup", "click"]) right.dispatchEvent(new MouseEvent(type, { bubbles: true, view: window, clientX: r.left + 2, clientY: r.top + 2 }));
      return true;
    });
    const end = Date.now() + 5000;
    while (Date.now() < end) {
      const s = await imgState();
      if (s.h && s.h !== prevH) return s;
      await imgPage.waitForTimeout(300);
    }
  }
  return await imgState();
}

const SUB = CATEGORY === "费用" ? "_费用" : ("_" + CATEGORY.replace(/[^\u4e00-\u9fa5A-Za-z0-9]/g, ""));
const DIR = ROOT + "/案件-" + CASE + "/" + SUB;
await mkdir(DIR, { recursive: true });
const pages = Math.max(1, Math.min(picked.pages || 1, 30));
let s = await imgState();
const files = [];
for (let p = 1; p <= pages; p++) {
  const file = DIR + "/" + String(p).padStart(2, "0") + ".png";
  const res = await exportPng(file);
  log("export " + p + "/" + pages + " " + (res ? res.w + "x" + res.h + " " + res.bytes : "FAIL"));
  if (res) files.push({ page: p, file, w: res.w, h: res.h, bytes: res.bytes });
  if (p < pages) { s = await nextImage(s.h); await imgPage.waitForTimeout(500); }
}
const manifest = { case_no: CASE, category: CATEGORY, at: new Date().toISOString(), declared_pages: picked.pages, exported: files.length, files, row: picked.row };
await writeFile(DIR + "/manifest.json", JSON.stringify(manifest, null, 1), "utf8");
await imgPage.close().catch(() => {});
console.log("FEE_IMG_OK=" + CASE + " pages=" + files.length + " dir=" + DIR);
