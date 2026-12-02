/**
 * 打开案件.mjs —— 按立案号自动打开 07 初审详情页。
 * 用法：设置环境变量 CASE_NO 后执行：
 *   ego-browser nodejs -e "await import('file:///<本文件>)"
 * 输出：SPACE=<空间id> / OPENED=<立案号> 或 NOT_FOUND=<立案号>
 */
import { readFile } from "node:fs/promises";
const CASE_FILE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_case_no.txt";
let CASE_NO = (process.env.CASE_NO || "").trim();
if (!CASE_NO) {
  try { CASE_NO = (await readFile(CASE_FILE, "utf8")).trim(); } catch (e) { CASE_NO = ""; }
}
const LIST_URL = "https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove";
const MAX_PAGES = 5;
if (!CASE_NO) { console.log("NO_CASE_NO"); process.exit(2); }

// ---- 1. 找一个可用空间（优先复用自己的，其次新建） ----
let task = null;
const spaces = await listTaskSpaces();
const mine = spaces.find((s) => (s.name || "").includes("全自动-案件读取"));
if (mine && mine.ownership === "agent") {
  try { task = await taskSpace(mine.id); } catch (e) { task = null; }
}
if (!task) {
  for (const s of spaces) {
    if (s.ownership !== "agent") continue;
    if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
    try { const t = await taskSpace(s.id); const tabs = await t.tabs(); if (tabs.length) { task = t; break; } } catch (e) { /* skip */ }
  }
}
if (!task) { task = await taskSpace("全自动-案件读取"); }
console.log("SPACE=" + task.spaceId);

// 清理多余标签，只留一个列表页
try {
  const tabs0 = await task.tabs();
  for (let i = tabs0.length - 1; i >= 1; i--) {
    try { await task.page(tabs0[i].label).close(); } catch (e) { /* ignore */ }
  }
} catch (e) { /* ignore */ }

// ---- 2. 打开列表 ----
let pages = await task.pages();
if (!pages.length) {
  try { await task.finish({ keep: [] }); } catch (e) { /* ignore */ }
  task = await taskSpace("全自动-案件读取");
  pages = await task.pages();
}
if (!pages.length) { console.log("NO_PAGE_AVAILABLE"); process.exit(6); }
const page = pages[0];
await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2500);
const ready = async () => {
  for (let i = 0; i < 30; i++) {
    const s = await page.evaluate(() => ({ path: location.pathname, rows: document.querySelectorAll(".el-table__body tbody tr").length, pwd: document.querySelectorAll("input[type=password]").length }));
    if (s.pwd > 0) {
      const tag = await page.evaluate(() => { for (const b of document.querySelectorAll("button,.el-button")) { if (((b.innerText || "") + "").trim() === "登录") { b.setAttribute("data-ab-login", "1"); return "ok"; } } return "notfound"; });
      if (tag === "ok") { await page.click("[data-ab-login='1']", { label: "登录" }); await page.waitForTimeout(5000); await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {}); await page.waitForTimeout(2000); }
    }
    if (s.path.includes("firstApprove") && s.rows > 0) return true;
    await page.waitForTimeout(500);
  }
  return false;
};
if (!(await ready())) { console.log("LIST_NOT_READY"); process.exit(3); }

// ---- 3. 逐页找立案号 ----
let hit = null;
for (let p = 0; p < MAX_PAGES && !hit; p++) {
  hit = await page.evaluate((target) => {
    const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => x.querySelectorAll(".el-table__body tbody tr").length > 0);
    if (!tb) return null;
    const tr = [...tb.querySelectorAll(".el-table__body tbody tr")].find((r) => {
      const cells = [...r.querySelectorAll("td")].map(t);
      return cells.some((c) => c === target);
    });
    if (!tr) return null;
    tr.scrollIntoView({ block: "center" });
    const tds = [...tr.querySelectorAll("td")];
    const cell = tds.find((td) => t(td) === target) || tds[1];
    const r = cell.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  }, CASE_NO);
  if (hit) break;
  const next = await page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const pager = [...document.querySelectorAll(".el-pagination")].filter(vis)[0];
    const b = pager && pager.querySelector(".btn-next");
    if (!b || b.disabled || (b.className || "").includes("is-disabled")) return false;
    b.click();
    return true;
  });
  if (!next) break;
  await page.waitForTimeout(2000);
}
if (!hit) { console.log("NOT_FOUND=" + CASE_NO); process.exit(0); }

// ---- 4. 双击进详情 ----
const before = await task.tabs();
const pp = page.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
await page.mouse.click(hit.x, hit.y, { clickCount: 2, label: "打开案件" });
const pop = await pp;
await new Promise((r) => setTimeout(r, 3000));
let detail = pop;
if (!detail) {
  const after = await task.tabs();
  const fresh = after.find((t) => !before.some((b) => b.targetId === t.targetId));
  if (fresh) detail = fresh.label ? task.page(fresh.label) : await task.adopt(fresh.page);
}
if (!detail) { console.log("DETAIL_NOT_OPENED=" + CASE_NO); process.exit(4); }
await detail.waitForLoadState({ timeout: 30000 }).catch(() => {});
for (let i = 0; i < 20; i++) {
  const ok = await detail.evaluate(() => location.pathname.includes("firstApproveDetail") && document.querySelectorAll(".el-form-item").length > 3);
  if (ok) break;
  await detail.waitForTimeout(500);
}
console.log("OPENED=" + CASE_NO);
