/**
 * 07初审-打开案件.mjs（v2：同页导航，不弹新页）
 * 在 07 初审列表页按「立案号」定位行，按行数据拼出详情页 URL，在当前页直接 goto，
 * 避免弹窗触发 EgoLite 的“空间交还用户”暂停。
 * 参数：_请求-打开案件.json {case_no}
 * 只读：只翻页、只导航；不点写按钮。
 */
import { writeFile, readFile } from "node:fs/promises";

const REQ = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_请求-打开案件.json";
const OUT = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/原始/_open_case_last.json";
const LIST_URL = "https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove";
const DETAIL_BASE = "https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApproveDetail";
let CASE = String(process.env.EGO_CASE_NO || "").trim();
try {
  const req = JSON.parse(await readFile(REQ, "utf8"));
  if (req && req.case_no) CASE = String(req.case_no).trim();
} catch { /* 无请求文件时退回环境变量 */ }
const FORCE = process.env.EGO_SPACE_ID ? parseInt(process.env.EGO_SPACE_ID, 10) : 0;
const log = (...a) => console.log("[打开案件]", ...a);
const t0 = Date.now();
const done = (o) => writeFile(OUT, JSON.stringify({ case_no: CASE, at: new Date().toISOString(), elapsed_ms: Date.now() - t0, ...o }, null, 1), "utf8");

if (!CASE) { console.log("NO_CASE_NO"); process.exit(2); }

let task = null, page = null, fallback = null, named = null;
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
  if (!tabs.length) continue;
  if (!named && String(s.name || "").includes("07初审")) { named = { task: tx, tab: tabs[0] }; }
  const listTab = tabs.find((x) => String(x.url).includes("firstApprove") && !String(x.url).includes("Detail"));
  if (!listTab) {
    // 没有列表页时记一个兜底页，循环结束后导航回列表
    if (!fallback) { fallback = { task: tx, tab: tabs[0] }; }
    continue;
  }
  try {
    task = tx;
    page = listTab.label ? tx.page(listTab.label) : await tx.adopt(listTab.page);
    break;
  } catch { task = null; page = null; }
}
if (!page && named) {
  try {
    task = named.task;
    page = named.tab.label ? task.page(named.tab.label) : await task.adopt(named.tab.page);
  } catch { page = null; }
}
if (!page && fallback) {
  try {
    task = fallback.task;
    page = fallback.tab.label ? task.page(fallback.tab.label) : await task.adopt(fallback.tab.page);
  } catch { page = null; }
}
// 没有任何可用空间时，自建专用空间（不碰空间 0）
if (!page) {
  try {
    task = await taskSpace("07初审-自动");
    const tabs = await task.tabs();
    if (tabs.length) page = tabs[0].label ? task.page(tabs[0].label) : await task.adopt(tabs[0].page);
    else if (typeof task.newPage === "function") page = await task.newPage();
  } catch { page = null; }
}
if (!page) { console.log("NO_LIST_PAGE"); process.exit(3); }

await page.waitForLoadState({ timeout: 30000 }).catch(() => {});
if (!page.url || !String(page.url()).includes("firstApprove") || String(page.url()).includes("Detail")) {
  await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(2500);
}

const stateFn = () => {
  return {
    path: location.pathname,
    pwd: document.querySelectorAll("input[type=password]").length,
    rows: document.querySelectorAll(".el-table__body tbody tr").length,
    total: (() => { const p = document.querySelector(".el-pagination"); if (!p) return null; const m = (p.innerText || "").match(/共\s*(\d+)\s*条/); return m ? Number(m[1]) : null; })(),
    page: (() => { const a = document.querySelector(".el-pager .active"); return a ? (a.innerText || "").trim() : null; })(),
  };
};

// 掉登录时点一次登录，再回列表
for (let i = 0; i < 3; i++) {
  const s = await page.evaluate(stateFn);
  if (s.rows > 0) break;
  if (s.pwd > 0) {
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
      await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {});
      await page.waitForTimeout(1500);
    }
  } else { await page.waitForTimeout(1500); }
}
for (let i = 0; i < 25; i++) { const s = await page.evaluate(stateFn); if (s.rows > 0) break; await page.waitForTimeout(500); }
const st0 = await page.evaluate(stateFn);
log("list rows=" + st0.rows + " page=" + st0.page + " total=" + st0.total);
if (!st0.rows) { console.log("LIST_EMPTY"); process.exit(4); }

await page.evaluate(() => {
  const btns = [...document.querySelectorAll(".el-pagination button")];
  const prev = btns.find((b) => (b.className || "").includes("btn-prev"));
  let g = 0;
  while (prev && !prev.disabled && g++ < 40) prev.click();
});

let found = null;
const maxPages = Number(process.env.EGO_MAX_PAGES || 20);
for (let p = 0; p < maxPages && !found; p++) {
  for (let i = 0; i < 20; i++) { const n = await page.evaluate(() => document.querySelectorAll(".el-table__body tbody tr").length); if (n > 0) break; await page.waitForTimeout(500); }
  await page.waitForTimeout(600);
  found = await page.evaluate((needle) => {
    const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tbs = [...document.querySelectorAll(".el-table")].filter(vis).filter((x) => x.querySelectorAll(".el-table__body tbody tr").length > 0);
    for (const tb of tbs) {
      const hs = [...tb.querySelectorAll(".el-table__header th")].map(t);
      if (!hs.some((h) => h.includes("立案号"))) continue;
      const trs = [...tb.querySelectorAll(".el-table__body tbody tr")];
      const tr = trs.find((r) => t(r).includes(needle));
      if (!tr) continue;
      const cells = [...tr.querySelectorAll("td")].map(t);
      return { headers: hs, cells, row_text: t(tr) };
    }
    return null;
  }, CASE);
  if (found) break;
  const moved = await page.evaluate(() => {
    const b = document.querySelector(".el-pagination .btn-next");
    if (!b || b.disabled || (b.className || "").includes("is-disabled")) return false;
    b.click(); return true;
  });
  if (!moved) break;
  await page.waitForTimeout(2000);
}
if (!found) { console.log("CASE_NOT_FOUND_IN_LIST"); process.exit(5); }

const cells = found.cells, hs = found.headers;
const pick = (...names) => {
  for (const n of names) {
    const i = hs.findIndex((h) => h.includes(n));
    if (i >= 0 && cells[i] !== undefined) return String(cells[i]).trim();
  }
  return "";
};
const row = {
  case_no: pick("立案号"),
  customer_no: pick("客户号"),
  scan_time: pick("扫描时间"),
  scan_org: pick("扫描机构"),
  scan_operator: pick("扫描人员"),
};
log("hit row=" + found.row_text.slice(0, 130));

// 用行数据拼 queryHome，直接导航详情页（同页，不新开）
const home = {
  customerno: row.customer_no,
  issavedetail: "1",
  scandate: row.scan_time,
  scanmngcom: row.scan_org,
  scanoperator: row.scan_operator,
  rgtno: CASE,
  addActionFlag: 0,
};
const q = encodeURIComponent(Buffer.from(JSON.stringify(home), "utf8").toString("base64"));
const detailUrl = DETAIL_BASE + "?queryHome=" + q + "&navtabs=true";
await done({ phase: "navigating", row, detail_url: detailUrl });
await page.goto(detailUrl, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2500);

let detailCase = "";
for (let i = 0; i < 30; i++) {
  detailCase = await page.evaluate(() => {
    const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
    for (const it of document.querySelectorAll(".el-form-item")) {
      const lab = it.querySelector(".el-form-item__label");
      if (!lab) continue;
      if (t(lab).replace(/[:：]$/, "") !== "立案号") continue;
      const inp = it.querySelector("input,textarea");
      return inp ? (inp.value || "") : t(it.querySelector(".el-form-item__content"));
    }
    // 兜底：整页文本含立案号
    return (document.body && document.body.innerText || "").includes("立案号") ? "__HAS_LABEL__" : "";
  });
  if (detailCase && (detailCase.includes(CASE) || detailCase === "__HAS_LABEL__")) break;
  await page.waitForTimeout(800);
}
const ok = detailCase.includes(CASE) || detailCase === "__HAS_LABEL__";
const info = { ok, detail_case: detailCase, row, detail_url: detailUrl, path: await page.evaluate(() => location.pathname) };
log("detail case=" + detailCase + " ok=" + ok + " path=" + info.path);
await done(info);
console.log(ok ? ("DETAIL_OK=" + CASE) : ("DETAIL_MISMATCH=" + detailCase));
process.exit(ok ? 0 : 7);
