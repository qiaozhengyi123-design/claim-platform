/**
 * 07初审-采集列表.mjs
 * 只读：翻完 07 初审列表所有页，落盘 案件清单-07-<时间戳>.json（含分页总数、每行 11 列）。
 * 环境变量：EGO_SPACE_ID（可选）
 */
import { writeFile, mkdir } from "node:fs/promises";

const ROOT = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/原始";
const FORCE = process.env.EGO_SPACE_ID ? parseInt(process.env.EGO_SPACE_ID, 10) : 0;
const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);

const readFn = () => {
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => {
    const hs = [...x.querySelectorAll(".el-table__header th")].map(t);
    return hs.some((h) => h.includes("立案号"));
  });
  if (!tb) return null;
  const pager = [...document.querySelectorAll(".el-pagination")].filter(vis)[0] || document.querySelector(".el-pagination");
  const ptext = pager ? ((pager.innerText || "") + "").replace(/\s+/g, " ") : "";
  const totalM = ptext.match(/共\s*(\d+)\s*条/);
  const active = document.querySelector(".el-pager .active");
  return {
    headers: [...tb.querySelectorAll(".el-table__header th")].map(t).filter(Boolean),
    rows: [...tb.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)),
    total: totalM ? Number(totalM[1]) : null,
    page: active ? (active.innerText || "").trim() : null,
  };
};

let task = null, page = null;
const spaces = await listTaskSpaces();
for (const s of spaces) {
  if (FORCE && s.id !== FORCE) continue;
  if (!FORCE && s.id === 0) continue; // 空间 0 是用户自己的浏览器上下文，绝不操作
  if (s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  const hit = tabs.find((x) => String(x.url).includes("firstApprove") && !String(x.url).includes("Detail"));
  if (hit) { task = tx; page = hit.label ? tx.page(hit.label) : await tx.adopt(hit.page); break; }
}
if (!page) {
  // 没有任何列表页签时，自建/复用专用空间并导航到列表
  try {
    task = await taskSpace("07初审-自动");
    const tabs = await task.tabs();
    page = tabs.length ? (tabs[0].label ? task.page(tabs[0].label) : await task.adopt(tabs[0].page)) : await task.newPage();
    await page.goto("https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove", { timeout: 90000 }).catch(() => {});
    await page.waitForTimeout(2500);
  } catch { page = null; }
}
if (!page) { console.log("NO_LIST_PAGE"); process.exit(3); }
await page.waitForLoadState({ timeout: 30000 }).catch(() => {});
await page.waitForTimeout(1200);

// 掉登录时点一次登录再回列表（登录态由浏览器保留，不输入任何凭据）
for (let i = 0; i < 4; i++) {
  const st = await page.evaluate(() => ({ pwd: document.querySelectorAll("input[type=password]").length, rows: document.querySelectorAll(".el-table__body tbody tr").length, path: location.pathname }));
  if (st.rows > 0) break;
  if (st.pwd > 0) {
    const tag = await page.evaluate(() => {
      for (const b of document.querySelectorAll("button,.el-button")) {
        if (((b.innerText || "") + "").trim() === "登录") { b.setAttribute("data-ab-login", "1"); return "ok"; }
      }
      return "notfound";
    });
    if (tag === "ok") {
      await page.click("[data-ab-login='1']", { label: "登录" });
      const end = Date.now() + 30000;
      while (Date.now() < end) { const p = await page.evaluate(() => location.pathname); if (p !== "/") break; await page.waitForTimeout(400); }
      await page.waitForTimeout(1500);
      await page.goto("https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove", { timeout: 90000 }).catch(() => {});
      await page.waitForTimeout(2000);
    }
  } else { await page.waitForTimeout(1500); }
}

// 132：用户口径（12-07）——「立即跑一轮」先在列表页点「查询」拿最新案池，再从第一件往下审、审过的跳过。
// 列表页签一直开着、没人点查询时表格是老数据（没新案可审就不会回详情再回列表，永远不刷新）。只点「查询」，只读。
let q = "notfound";
try {
  q = await page.evaluate(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    document.querySelectorAll("[data-ab-query]").forEach((e) => e.removeAttribute("data-ab-query"));
    for (const b of document.querySelectorAll("button,.el-button")) {
      if (vis(b) && ((b.innerText || "") + "").replace(/\s+/g, "") === "查询") { b.setAttribute("data-ab-query", "1"); return "ok"; }
    }
    return "notfound";
  });
  if (q === "ok") {
    await page.click("[data-ab-query='1']", { label: "查询" });
    await page.waitForTimeout(800);
    const shown = () => [...document.querySelectorAll(".el-loading-mask")].some((e) => getComputedStyle(e).display !== "none" && (e.offsetWidth || e.offsetHeight));
    for (let i = 0; i < 30; i++) { if (!(await page.evaluate(shown))) break; await page.waitForTimeout(500); }
    await page.waitForTimeout(800);
  }
} catch (e) { q = "fail " + String(e && e.message || e).slice(0, 80); }
console.log("LIST_QUERY=" + q);   // 点不到也照读现在的表格，不中断

const first = await page.evaluate(readFn);
if (!first) { console.log("LIST_TABLE_NOT_FOUND"); process.exit(4); }
const all = [];
const seen = new Set();
const pushRows = (rows) => { for (const r of rows) { const k = r.join("|"); if (!seen.has(k)) { seen.add(k); all.push(r); } } };
pushRows(first.rows);
let total = first.total;
let pages = 0;
for (let i = 0; i < 40; i++) {
  pages++;
  const moved = await page.evaluate(() => {
    const b = document.querySelector(".el-pagination .btn-next");
    if (!b || b.disabled || (b.className || "").includes("is-disabled")) return false;
    b.click(); return true;
  });
  if (!moved) break;
  await page.waitForTimeout(1800);
  const snap = await page.evaluate(readFn);
  if (!snap) break;
  pushRows(snap.rows);
  if (snap.total) total = snap.total;
  if (total && all.length >= total) break;
}

// 回到第 1 页，方便后续换案从第一页找
await page.evaluate(() => {
  const btns = [...document.querySelectorAll(".el-pagination button")];
  const prev = btns.find((b) => (b.className || "").includes("btn-prev"));
  let g = 0;
  while (prev && !prev.disabled && g++ < 40) prev.click();
});
await page.waitForTimeout(800);

const cols = first.headers;
const ci = (n) => cols.findIndex((h) => h.includes(n));
const cases = all.map((r) => ({
  row_no: r[ci("序号")] || "",
  case_no: r[ci("立案号")] || "",
  customer_no: r[ci("客户号")] || "",
  claimant: r[ci("出险人")] || "",
  scan_time: r[ci("扫描时间")] || "",
  first_audit_status: r[ci("初审状态")] || "",
  raw: r,
}));
const out = { at: new Date().toISOString(), route: await page.evaluate(() => location.pathname), headers: cols, total, rows_read: all.length, pages_read: pages, cases };
await mkdir(ROOT, { recursive: true });
const file = ROOT + "/案件清单-07-" + ts + ".json";
await writeFile(file, JSON.stringify(out, null, 1), "utf8");
console.log("LIST_OK total=" + total + " rows=" + all.length + " pages=" + pages);
console.log("LIST_FILE=" + file);
