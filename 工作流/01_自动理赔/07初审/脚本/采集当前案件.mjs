/**
 * 采集当前案件.mjs
 * 附着到 EgoLite 当前已打开的「初审详细页面」，只读采集本页案件，
 * 落盘 4 个 JSON 到 原始\案件-<立案号>\。
 * 用法：ego-browser nodejs -e "await import('file:///<本文件>)"
 */
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { ready, waitIdle, waitTable, budgetLeft } from "./等加载.mjs";   // 364

const ROOT = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/原始";
const T0 = Date.now();
const log = (...a) => console.log("[采集]", ...a);
console.log("[采集] boot pid=" + process.pid);

const txt = null;
const TABLE_FN = () => {
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  return [...document.querySelectorAll(".el-table")].filter(vis).map((x, i) => ({
    k: "el-table:" + i,
    headers: [...x.querySelectorAll(".el-table__header th")].map(t).filter(Boolean),
    rows: [...x.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)),
  }));
};
// 读险种表：翻完所有分页，返回 {headers, rows}
// 384：need 空 = 上面的「保单险种信息」；need="状态原因" = 下面的「保单下险种状态信息」（可选责任列在这张表里）
async function readRiderPages(pg, need = "") {
  // 298：翻页按钮要用险种表自己的那条分页（DSH 296：原来取页面上第一个分页条，0743 那张保单险种正好 20 条、像只读了第 1 页，
  // 用户说要的险种在第四页）。分页条 = 险种表后面、离它最近的那条；翻完等第一行变了才读；分页条上「共 N 条」记下来，读少了报出来
  const pickFn = (need) => {
    const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => { const hs = [...x.querySelectorAll(".el-table__header th")].map(t); return hs.includes("险种名称") && hs.includes("状态原因") === (need === "状态原因"); });
    if (!tb) return null;
    let pager = null;
    for (let el = tb.parentElement; el && !pager; el = el.parentElement) {
      pager = [...el.querySelectorAll(".el-pagination")].filter(vis).find((p) => tb.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
    }
    const m = pager && /共\s*(\d+)\s*条/.exec(t(pager));
    return {
      headers: [...tb.querySelectorAll(".el-table__header th")].map(t).filter(Boolean),
      rows: [...tb.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)),
      total: m ? Number(m[1]) : null,
      page: pager ? Number(t(pager.querySelector(".el-pager li.active,.el-pager li.is-active") || {})) || null : null,
    };
  };
  const nextFn = (need) => {
    const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => { const hs = [...x.querySelectorAll(".el-table__header th")].map(t); return hs.includes("险种名称") && hs.includes("状态原因") === (need === "状态原因"); });
    let pager = null;
    for (let el = tb && tb.parentElement; el && !pager; el = el.parentElement) {
      pager = [...el.querySelectorAll(".el-pagination")].filter(vis).find((p) => tb.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING) || null;
    }
    const b = pager && pager.querySelector(".btn-next");
    if (!b || b.disabled || (b.className || "").includes("is-disabled")) return false;
    b.click();
    return true;
  };
  let headers = null, total = null, stuck = "";
  const pages = [];   // 377：每页读到几行，记进诊断
  const all = [];
  const seen = new Set();
  for (let p = 0; p < 20; p++) {
    const d = await pg.evaluate(pickFn, need);
    if (!d) break;
    headers = d.headers;
    if (d.total != null) total = d.total;
    pages.push((d.page || p + 1) + "页" + d.rows.length + "行");
    for (const row of d.rows) {
      const key = row.join("|");
      if (!seen.has(key)) { seen.add(key); all.push(row); }
    }
    const first = (d.rows[0] || []).join("|");
    await ready(pg);
    if (!(await pg.evaluate(nextFn, need))) break;
    await waitIdle(pg);
    // 等表换页（第一行变了、页码也变了）。377：原来 3 秒没换就照读旧页、再点一次下一页 → 中间整页丢了
    //（0849：22 条 3 页，有效的那条在第 3 页）。现在最多等 30 秒，还没换就停手、不再点，交给外面重开
    let moved = false;
    for (let w = 0; w < 60 && !moved; w++) {
      const d2 = await pg.evaluate(pickFn, need).catch(() => null);
      moved = !!(d2 && d2.rows.length && d2.rows[0].join("|") !== first && (d2.page == null || d2.page !== d.page));
      if (!moved) await pg.waitForTimeout(500);
    }
    if (!moved) { stuck = "点了下一页 30 秒没换页（停在第 " + (d.page || p + 1) + " 页）"; break; }
  }
  return { headers: headers || [], rows: all, total, 各页: pages.join(" "), 翻页卡住: stuck };
}
const FORM_FN = () => {  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  const out = [];
  for (const it of document.querySelectorAll(".el-form-item")) {
    if (!vis(it)) continue;
    const lab = it.querySelector(".el-form-item__label");
    const con = it.querySelector(".el-form-item__content");
    if (!lab || !con) continue;
    const vals = [...con.querySelectorAll("input,textarea")].filter((x) => x.type !== "hidden").map((x) => x.value || "").filter((v) => v !== "");
    if (!vals.length) { const tx = t(con); if (tx) vals.push(tx); }
    out.push({ label: t(lab).replace(/[:：]$/, ""), values: vals });
  }
  return out;
};

// ---- 1. 找到当前已打开的详情页（不新开窗口） ----
let task = null;
let detail = null;
let FORCE = process.env.EGO_SPACE_ID ? parseInt(process.env.EGO_SPACE_ID, 10) : 0;
if (!FORCE) {
  try { FORCE = parseInt((await readFile("C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_ego_space.txt", "utf8")).trim(), 10) || 0; } catch (e) { FORCE = 0; }
}
// 329：记下的空间号可能过期（ego 重启后编号会变，DSH 325：文件里是 25、实际 07初审-自动 是 4）——不存在或是别人的专用空间就不认
if (FORCE) {
  const sp = (await listTaskSpaces()).find((s) => s.id === FORCE);
  if (!sp || sp.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(sp.name || ""))) { log("记下的空间 " + FORCE + " 不可用，改按页签找"); FORCE = 0; }
}
const WANT_ENV = String(process.env.EGO_CASE_NO || "").trim();
let WANT = WANT_ENV;
let DETAIL_URL = "";
try {
  const req = JSON.parse(await readFile("C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_请求-采集.json", "utf8"));
  if (req && req.case_no) WANT = String(req.case_no).trim();
  if (req && req.detail_url) DETAIL_URL = String(req.detail_url).trim();
} catch { /* 无请求文件时退回环境变量 */ }
// 详情页 URL 的 queryHome 是 base64(JSON)，里面有 rgtno/立案号；按它选中指定案件，避免抓到旧详情页
const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    if (!m) return "";
    return Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8");
  } catch (e) { return ""; }
};
const spaces = await listTaskSpaces();
for (const s of spaces) {
  if (FORCE && s.id !== FORCE) continue;
  if (!FORCE && s.id === 0) continue; // 空间 0 是用户自己的浏览器上下文，绝不操作
  if (s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
  let t = null;
  try { t = await taskSpace(s.id); } catch (e) { t = null; }
  if (!t) continue;
  let tabs = [];
  try { tabs = await t.tabs(); } catch (e) { tabs = []; }
  try {
    const cands = tabs.filter((x) => String(x.url).includes("firstApproveDetail"));
    if (!cands.length) continue;
    log("space=" + s.id + " details=" + cands.length + " want=" + WANT);
    // 指定案件时必须精确命中；宁可失败也不抓错案
    const hit = WANT ? cands.find((x) => homeText(x.url).includes(WANT)) : cands[0];
    if (hit) { task = t; detail = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  } catch (e) { /* 跳过不可用空间 */ }
}

// 兜底：页签列表里没看到详情页时，用打开步骤给出的 detail_url 在同空间/专用空间里直接导航
if (!detail && DETAIL_URL) {
  // 329：兜底只用初审自己的「07初审-自动」空间（原来挑「第一个有页签的空间」，_ego_space.txt 过期时会挑到
  // 自动付款的 autopay-zlqr / 内网查采集，把别人的页面导航走——DSH 325 碰到）
  let fallbackPage = null;
  {
    try {
      task = await taskSpace("07初审-自动");
      const tabs = await task.tabs();
      fallbackPage = tabs.length ? (tabs[0].label ? task.page(tabs[0].label) : await task.adopt(tabs[0].page)) : await task.newPage();
    } catch { fallbackPage = null; }
  }
  if (fallbackPage) {
    await fallbackPage.goto(DETAIL_URL, { timeout: 90000 }).catch(() => {});
    await waitIdle(fallbackPage);
    detail = fallbackPage;
    log("fallback goto detail_url");
  }
}
if (!detail) { console.log("NO_CURRENT_DETAIL_PAGE"); process.exit(2); }
await detail.waitForLoadState({ timeout: 30000 }).catch(() => {});
await ready(detail);
log("attach " + (await detail.evaluate(() => document.title + " " + location.pathname)));

// ---- 1.5 详情页保单表：先记下「本案保单号」，后面选保单时优先用它 ----
let TARGET_POLICIES = [];
try {
  const ptables = await detail.evaluate(TABLE_FN);
  for (const tb of ptables) {
    const hs = tb.headers || [];
    if (hs.some((h) => h.includes("保单号")) && hs.some((h) => h.includes("投保人"))) {
      const ni = hs.findIndex((h) => h.includes("保单号"));
      (tb.rows || []).forEach((r) => { const v = String(r[ni] || "").trim(); if (v) TARGET_POLICIES.push(v); });
      break;
    }
  }
} catch (e) { /* 取不到就退回原逻辑 */ }
log("target_policies=" + TARGET_POLICIES.length + (TARGET_POLICIES.length ? ":" + TARGET_POLICIES.map((x) => String(x).slice(-4)).join(",") : ""));

// ---- 2. 详情页：案件信息 / 两表 / 客户 13 项 ----
const items = await detail.evaluate(FORM_FN);
const getv = (label, nth = 0) => {
  const hits = items.filter((x) => x.label === label);
  return hits[nth] ? (hits[nth].values[0] || "") : "";
};
const caseNo = getv("立案号");
// 331：页上的立案号必须就是要采的这件（DSH 328：采集跑到了自动付款空间的页上，立案号空、7 项全缺，一键只报「采集失败 got=」）——
// 不是就明说退出，不往下采、不落盘
if (!caseNo || (WANT && caseNo.trim() !== WANT)) {
  console.log("CASE_MISMATCH want=" + (WANT ? WANT.slice(-4) : "?") + " page=" + (caseNo ? caseNo.trim().slice(-4) : "空") + " url=" + String(detail.url()).slice(0, 120));
  process.exit(8);
}
const tables = await detail.evaluate(TABLE_FN);
const buttons = await detail.evaluate(() => {
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  return [...document.querySelectorAll("button,.el-button,[role=button]")].filter(vis).map((b) => t(b)).filter(Boolean);
});
const polTable = tables.find((t) => t.headers.some((h) => h.includes("保单号")) && t.headers.some((h) => h.includes("投保人")));
const evtTable = tables.find((t) => t.headers.some((h) => h.includes("事件号")) && t.headers.some((h) => h.includes("事件")));
const custIdx = items.findIndex((x) => x.label === "客户姓名");
const cust = {};
if (custIdx >= 0) for (const it of items.slice(custIdx, custIdx + 13)) if (!(it.label in cust)) cust[it.label] = it.values[0] || "";
const claimant = cust["客户姓名"] || "";
// 业务员姓名：值可能是「张三」「8641001-张三」「张三(8641001)」，统一取出中文名（051）
const nameOf = (v) => { v = String(v || "").trim(); const m = v.match(/[-－—]\s*([\u4e00-\u9fa5]{2,4})/) || v.match(/^([\u4e00-\u9fa5]{2,4})(?:[\s(（]|$)/) || v.match(/([\u4e00-\u9fa5]{2,4})/); return m ? m[1] : ""; };
const AGENT_LABEL = /协办人|协同人|业务员|营销员|代理人|服务人员|销售人员/;
const NOT_AGENT = /投保|被保|客户|受益|联系人|申请|领款|出险|经办|操作|审核|录入/;
const agentFrom = (list) => { for (const x of list) if (AGENT_LABEL.test(x.label) && !NOT_AGENT.test(x.label)) for (const v of x.values || []) { const n = nameOf(v); if (n) return n; } return ""; };
// 用户口径（2026-12-02）：初审页「协办人」有就用协办人；协办人空就用「合同及续期缴费信息」页「业务员编码」里的中文名
const caseAgent = nameOf(((items.find((x) => /^(协办人|协同人)$/.test(x.label)) || { values: [] }).values[0] || "").trim());
const birth = String(cust["出生日期"] || "").trim();
let age = "";
if (birth) { const d = new Date(birth); const now = new Date(); let a = now.getFullYear() - d.getFullYear(); const m = now.getMonth() - d.getMonth(); if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a--; age = String(a); }
const addrParts = (items.find((x) => x.label === "联系地址" && x.values.length >= 3) || { values: [] }).values;
const strip = (s) => String(s || "").replace(/^\d+--/, "");
const addressFull = addrParts.map(strip).filter(Boolean).join("");

// 列表行：从案件号反查（当前页能读到的最近一次列表快照如果没有，则用本页案件号造 1 行）
const listRow = ["1", caseNo, "", "", "", cust["客户号"] || "", claimant, "", "", "", ""];

// ---- 3. 打开保单信息及保全信息 ----
async function openEntry(page, name) {
  let pos = null;
  for (let i = 0; i < 14; i++) {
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
    await page.waitForTimeout(1500);
  }
  if (!pos || !pos.ok) return null;
  await ready(page);
  const before = await task.tabs();
  const pp = page.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
  await page.mouse.click(pos.x, pos.y, { label: name });
  const pop = await pp;
  if (!pop) await new Promise((r) => setTimeout(r, 3000));
  let target = pop;
  if (!target) {
    const after = await task.tabs();
    const fresh = after.find((t) => !before.some((b) => b.targetId === t.targetId));
    if (fresh) target = fresh.label ? task.page(fresh.label) : await task.adopt(fresh.page);
  }
  if (!target) return null;
  await target.waitForLoadState({ timeout: 30000 }).catch(() => {});
  await waitIdle(target);
  return target;
}

const missing = [];
let holder = {}, insured = {}, policyNo = "", riders = [], io = [], claims = [], agent = { code: "", name: "", channel: "" }, agentLabels = null;

const polPage = await openEntry(detail, "保单信息及保全信息");
const diagPol = { 保单信息页打开: !!polPage, 有效保单数: 0, 选中保单页打开: false, 续期页签找到: false };   // 052 诊断用
if (polPage) {
  // 336：这张保单表要 ~8 秒才出行（表头 2 秒就出来了），原来只等 ~5 秒就读 → 0 行 → 有效保单 0 → 不开保单详情 → 业务员取不到（0800）。
  // 等到表里有行、且行数两次一样（最多 20 秒）；真没有保单的空案等满 20 秒照样往下走
  // 363：改成看转圈——还在加载就接着等
  const wp = await waitTable(polPage, "");
  diagPol.保单表等待 = wp;
  diagPol.保单表行数 = wp.行;
  const pt = await polPage.evaluate(TABLE_FN);
  const table = pt[0];
  const hi = table.headers.findIndex((h) => h.includes("投保人"));
  const bi = table.headers.findIndex((h) => h.includes("被保人"));
  const si = table.headers.findIndex((h) => h.includes("保单状态"));
  const ni = table.headers.findIndex((h) => h.includes("保单号"));
  const valid = [];
  // 346：现在「失效/中止/满期」的保单也打开收险种（用户批 0827：保单现在失效了，但出险那时是有效的；原来只开「有效」的，
  // 4 张保单只收了 1 张，住院医疗那张没收到 → R5 待核）。退保/终止的不收。有效的排前面（业务员从第一张取）
  // 389：这张表里也有出险人「给别人投保」的保单——只认被保人是出险人本人的（用户 12-23：0831 把别人的「中药剂师」当成被保人职业，险种也混进了别人保单上的）。
  // 按客户号认，客户号不一样但姓名一样的也算（同一个人有两个客户号，0851/0853）
  const custId = String(cust["客户号"] || "").trim();
  const self = (cell) => { const [nm, id] = String(cell || "").split(/[-－]/).map((x) => x.trim()); return !nm && !id ? null : (!!custId && id === custId) || (!!claimant && nm === claimant); };
  table.rows.forEach((r, i) => { const st = String(r[si] || ""); if (/有效|失效|中止|满期/.test(st)) valid.push({ i, no: r[ni], live: st.includes("有效"), mine: self(r[bi]) }); });
  const others = valid.filter((v) => v.mine === false);
  const noneMine = valid.length > 0 && others.length === valid.length;   // 全是给别人投的：只拿来取业务员，不收险种和职业
  if (others.length && !noneMine) valid.splice(0, valid.length, ...valid.filter((v) => v.mine !== false));
  if (others.length) log("被保人不是出险人的保单 " + others.map((v) => String(v.no).slice(-4)).join("、") + (noneMine ? "（没有一张被保人是出险人）" : "，不收"));
  if (noneMine) missing.push("出险人名下的有效保单，被保人都不是他本人");
  log("有效保单=" + valid.filter((v) => v.live).length + " 失效/中止/满期保单=" + valid.filter((v) => !v.live).length);
  diagPol.有效保单数 = valid.filter((v) => v.live).length;

  async function openPolicy(no) {
    await ready(polPage);
    const rc = await polPage.evaluate((targetNo) => {
      const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
      const tb = [...document.querySelectorAll(".el-table")].filter(vis)[0];
      const tr = [...tb.querySelectorAll(".el-table__body tbody tr")].find((r) => t(r).includes(targetNo));
      if (!tr) return null;
      tr.scrollIntoView({ block: "center" });
      const td = tr.querySelector("td");
      const r = td.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    }, no);
    if (!rc) return null;
    const before = await task.tabs();
    const pp = polPage.waitForEvent("popup", { timeout: 15000 }).catch(() => null);
    await polPage.mouse.click(rc.x, rc.y, { label: "打开保单" });
    const pop = await pp;
    if (!pop) await new Promise((r) => setTimeout(r, 3000));
    let pd = pop;
    if (!pd) {
      const after = await task.tabs();
      const fresh = after.find((t) => !before.some((b) => b.targetId === t.targetId));
      if (fresh) pd = fresh.label ? task.page(fresh.label) : await task.adopt(fresh.page);
    }
    if (pd) {
      await pd.waitForLoadState({ timeout: 30000 }).catch(() => {});
      await waitIdle(pd);
      // 先切回「保单详情」标签，确保险种表在页面上
      await pd.evaluate(() => {
        const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
        const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
        const els = [...document.querySelectorAll(".el-tabs__item")].filter(vis);
        const el = els.find((x) => t(x) === "保单详情") || els[0];
        if (el) el.click();
      });
    }
    return pd;
  }

  let chosen = null, chosenPage = null, chosenRiders = null, chosenMed = false;
  const allRiders = [];
  // 本案保单优先：命中详情页保单号的排前面，避免先打开历史/旧保单导致取错被保人
  const orderedValid = valid.slice().sort((a, b) => {
    const ra = TARGET_POLICIES.includes(String(a.no || "").trim()) ? 1 : 0;
    const rb = TARGET_POLICIES.includes(String(b.no || "").trim()) ? 1 : 0;
    return rb - ra || (b.live ? 1 : 0) - (a.live ? 1 : 0);
  });
  for (const v of orderedValid.slice(0, 6)) {
    // 363：等加载完再读；读到空的、或「共 N 条」没读全的，关掉重开一次
    let pd = null, riderTable = null, w = null, tries = 0;
    for (; tries < 2; tries++) {
      if (pd) await pd.close().catch(() => {});
      pd = await openPolicy(v.no);
      if (!pd) continue;
      w = await waitTable(pd, "险种名称");
      riderTable = await readRiderPages(pd);
      if (riderTable.rows.length && !(riderTable.total != null && riderTable.rows.length < riderTable.total)) break;
      if (!budgetLeft()) break;
    }
    if (!pd) { missing.push("保单 " + v.no.slice(-4) + " 打不开"); continue; }
    (diagPol.险种表等待 = diagPol.险种表等待 || []).push({ 保单: v.no.slice(-4), 重开: Math.min(tries, 1), 读到: riderTable.rows.length, 共: riderTable.total, 各页: riderTable.各页, 翻页卡住: riderTable.翻页卡住, ...w });
    log("险种表 " + v.no.slice(-4) + " " + JSON.stringify(diagPol.险种表等待.at(-1)));
    if (!riderTable.rows.length) {
      missing.push("保单 " + v.no.slice(-4) + (w.还在加载 ? " 险种表一直在加载（最后一次等了 " : " 险种明细表为空（页面没在加载，等了 ") + Math.round(w.毫秒 / 1000) + " 秒，重开过 " + Math.min(tries, 1) + " 次）");
      await pd.close().catch(() => {});
      continue;
    }
    if (riderTable.total != null && riderTable.rows.length < riderTable.total) {
      missing.push("保单 " + v.no.slice(-4) + " 险种表共 " + riderTable.total + " 条、只读到 " + riderTable.rows.length + " 条" + (riderTable.翻页卡住 ? "，" + riderTable.翻页卡住 : ""));   // 298
    }
    const gi = (n) => riderTable.headers.findIndex((x) => x.includes(n));
    const iN = gi("险种名称"), iS = gi("险种状态"), iA = gi("生效日期"), iE = gi("保险止期"), iC = gi("险种编码"), iAm = gi("保额");
    const rs = riderTable.rows.map((r) => ({ policy_no: v.no, rider_code: iC >= 0 ? r[iC] || "" : "", rider_name: r[iN] || "", status: r[iS] || "", amount: iAm >= 0 ? r[iAm] || "" : "", start: String(r[iA] || "").slice(0, 10), end: String(r[iE] || "").slice(0, 10) }));
    rs.forEach((r) => { r.period = r.start + " 至 " + r.end; });
    // 384：「民生活力腾腾意外伤害保险」这种主险，意外医疗不单列，写在下面那张表的【可选】里（用户 12-23：有「意外伤害医疗」就是有这个险种）
    if (rs.some((r) => r.rider_name.includes("意外") && !r.rider_name.includes("医疗"))) {
      await waitTable(pd, "状态原因", 30000);
      const st = await readRiderPages(pd, "状态原因");
      const sN = st.headers.findIndex((x) => x.includes("险种名称")), sC = st.headers.findIndex((x) => x.includes("险种代码"));
      const opts = {};
      let code = "";
      for (const r of st.rows) {
        if (/可选/.test(r[sN] || "")) { if (code) opts[code].push(r[sN].replace(/^.*?可选[】\]）)]?\s*/, "")); }
        else if (r[sC]) { code = r[sC]; opts[code] = opts[code] || []; }
      }
      rs.forEach((r) => { if (opts[r.rider_code]) r.options = opts[r.rider_code]; });
      log("可选责任 " + v.no.slice(-4) + " " + JSON.stringify(opts));
      if (!st.rows.length) missing.push("保单 " + v.no.slice(-4) + " 可选责任没读到（保单下险种状态信息是空的）");
    }
    if (!noneMine) rs.forEach((r) => allRiders.push(r));
    log("riders " + v.no.slice(-4) + "=" + rs.length);
    const hasMedical = rs.some((r) => r.status.includes("有效") && /医疗|住院|费用补偿/.test(r.rider_name));
    // 272：原来找到第一张有医疗险的保单就停，别的有效保单的险种没收进来（DSH 267：0727 只收了一张、用户点名的那张不在 → R5 漏看）
    // → 有效保单都收（最多 6 张）；选中页（后面取业务员/续期用）还是第一张有医疗险的，没有就第一张
    if (!chosen || (hasMedical && !chosenMed)) {
      if (chosenPage && chosenPage !== pd) await chosenPage.close().catch(() => {});
      chosen = v; chosenPage = pd; chosenRiders = rs; chosenMed = hasMedical;
    }
    if (chosenPage !== pd) await pd.close().catch(() => {});
  }
  if (!chosenPage && orderedValid.length) {
    const pd = await openPolicy(orderedValid[0].no);
    if (pd) {
      await waitTable(pd, "险种名称", 30000);
      const rtb = await readRiderPages(pd);
      let rs = [];
      if (rtb && rtb.rows.length) {
        const gi = (n) => rtb.headers.findIndex((x) => x.includes(n));
        const iN = gi("险种名称"), iS = gi("险种状态"), iA = gi("生效日期"), iE = gi("保险止期"), iC = gi("险种编码"), iAm = gi("保额");
        rs = rtb.rows.map((r) => ({ policy_no: orderedValid[0].no, rider_code: iC >= 0 ? r[iC] || "" : "", rider_name: r[iN] || "", status: r[iS] || "", amount: iAm >= 0 ? r[iAm] || "" : "", start: String(r[iA] || "").slice(0, 10), end: String(r[iE] || "").slice(0, 10) }));
        rs.forEach((r) => { r.period = r.start + " 至 " + r.end; });
      }
      chosen = orderedValid[0]; chosenPage = pd; chosenRiders = rs.length ? rs : (chosenRiders || []);
      if (rs.length && !noneMine) rs.forEach((r) => allRiders.push(r));
    }
  }
  diagPol.选中保单页打开 = !!chosenPage;
  if (chosenPage) {
    policyNo = chosen.no;
    riders = noneMine ? [] : allRiders.length ? allRiders : (chosenRiders || []);
    // 合同及续期交费信息 -> 业务员/渠道
    await ready(chosenPage);
    diagPol.续期页签找到 = await chosenPage.evaluate(() => {
      const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
      const tabs = [...document.querySelectorAll(".el-tabs__item")].filter(vis);
      const el = tabs.find((x) => /合同及续期[交缴]费/.test(t(x)));
      if (!el) return "没找到，页签有：" + tabs.map(t).join("、");   // 051：页面上是「缴费」，原来只认「交费」所以从没点开过
      el.click();
      return "找到并点了：" + t(el);
    });
    await waitIdle(chosenPage);
    for (let i = 0; i < 20; i++) {   // 等到「业务员编码」这类字段出来（原来只数表单项个数，别的页签的表单也算，等于没等）
      const ok = await chosenPage.evaluate(() => [...document.querySelectorAll(".el-form-item__label")].some((l) => /业务员/.test(l.textContent || "")));
      if (ok) break;
      await chosenPage.waitForTimeout(500);
    }
    await chosenPage.waitForTimeout(800);
    const citems = await chosenPage.evaluate(FORM_FN);
    const gv = (re, exact) => {
      const hits = citems.filter((x) => (exact ? x.label === re : re.test(x.label)));
      for (const h of hits) { const v = String(h.values[0] || "").trim(); if (v) return v; }
      return "";
    };
    agent = {
      code: gv(/业务员.*(代码|编码|工号)/, false) || gv("业务员代码", true),
      name: gv("业务员", true) || gv(/业务员姓名/, false),
      channel: gv(/(销售)?渠道/, false),
    };
    if (agent.code && agent.code.includes("-")) {
      const m = agent.code.match(/^([0-9A-Za-z]+)-(.+)$/);
      if (m) { agent.code = m[1]; if (!agent.name) agent.name = m[2].trim(); }
    }
    const codeName = nameOf(gv(/业务员.*(代码|编码|工号)/, false));
    if (codeName) agent.name = codeName;               // 业务员编码里的中文名优先（用户口径）
    if (!agent.name || !/^[\u4e00-\u9fa5]{2,4}$/.test(agent.name)) agent.name = nameOf(agent.name) || agentFrom(citems);
    agentLabels = citems.map((x) => x.label);
    log("agent=" + JSON.stringify(agent));
    await ready(chosenPage);
    const tab = await chosenPage.evaluate(() => {
      const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
      const els = [...document.querySelectorAll(".el-tabs__item")].filter(vis);
      const byText = els.find((x) => t(x) === "客户信息详情");
      const el = byText || els[1];
      if (!el) return "notfound:" + els.length;
      const r = el.getBoundingClientRect();
      const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
      for (const type of ["mousedown", "mouseup", "click"]) el.dispatchEvent(new MouseEvent(type, o));
      return "ok:idx=" + els.indexOf(el) + ":" + t(el);
    });
    log("tab=" + tab);
    await waitIdle(chosenPage);
    for (let i = 0; i < 40; i++) {
      const n = await chosenPage.evaluate(() => document.querySelectorAll(".el-form-item").length);
      if (n > 5) break;
      await chosenPage.waitForTimeout(500);
    }
    await chosenPage.waitForTimeout(1000);
    const fitems = await chosenPage.evaluate(FORM_FN);
    log("custItems=" + fitems.length + " url=" + (await chosenPage.evaluate(() => location.pathname)));
    const starts = [];
    fitems.forEach((it, i) => { if (it.label === "系投保人") starts.push(i); });
    if (starts.length >= 2) {
      const pick = (block) => {
        const g = (names) => { for (const n of names) { const h = block.find((x) => x.label === n); if (h && String(h.values[0] || "").trim() !== "") return String(h.values[0]).trim(); } return ""; };
        return { 姓名: g(["姓名"]), 性别: g(["性别"]), 出生日期: g(["出生日期"]), 年龄: g(["年龄", "被保人年龄"]), 证件类型: g(["证件类型"]), 证件号码: g(["证件号码"]), 证件有效起期: g(["证件有效起期"]), 证件有效止期: g(["证件有效止期"]), 国籍: g(["国籍"]), 职业: g(["职业"]), 工作单位: g(["工作单位"]), 手机: g(["手机", "手机号"]), 联系地址: g(["联系地址"]), 常住地址: g(["常住地址"]), 婚姻状况: g(["婚姻状况"]), 客户号码: g(["客户号码", "客户号"]) };
      };
      let end2 = fitems.findIndex((it, i) => i > starts[1] && it.label === "受益人类别");
      if (end2 < 0) end2 = fitems.length;
      holder = pick(fitems.slice(starts[0], starts[1]));
      insured = pick(fitems.slice(starts[1], end2));
      const cn = fitems.find((x) => x.label === "客户号码" && x.values[0]);
      if (!holder.客户号码 && cn) holder.客户号码 = cn.values[0];
      if (table && !holder.客户号码) holder.客户号码 = (String(table.rows[chosen.i]?.[hi] || "").match(/-(\d{10})$/) || [])[1] || "";
      const insNo = table ? (String(table.rows[chosen.i]?.[bi] || "").match(/-(\d{10})$/) || [])[1] || "" : "";
      if (insNo) insured.客户号码 = insNo;
    }
    // 保全信息 tab -> IO 记录
    await ready(chosenPage);
    await chosenPage.evaluate(() => {
      const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
      const el = [...document.querySelectorAll(".el-tabs__item")].filter(vis).find((x) => t(x) === "保全信息");
      if (el) el.click();
    });
    await waitIdle(chosenPage);
    const at = await chosenPage.evaluate(TABLE_FN);
    for (const t of at) {
      if (!t.headers.some((h) => h.includes("批改类型"))) continue;
      const hi2 = t.headers.findIndex((h) => h.includes("批改类型"));
      const ti = t.headers.findIndex((h) => h.includes("申请时间") || h.includes("保全生效"));
      for (const r of t.rows) if (String(r[hi2] || "").includes("IO")) io.push({ 类型: r[hi2], 时间: ti >= 0 ? r[ti] : "" });
    }
    await chosenPage.close().catch(() => {});
  }
  await polPage.close().catch(() => {});
} else missing.push("保单信息及保全信息打不开");

// ---- 4. 综合信息查询 -> 既往赔案 ----
const q = await openEntry(detail, "综合信息查询");
if (q) {
  const qt = await q.evaluate(TABLE_FN);
  const c = qt.find((t) => t.headers.some((h) => h.includes("案件状态")) && t.headers.some((h) => h.includes("立案号")));
  if (c) {
    const idx = (n) => c.headers.findIndex((x) => x.includes(n));
    const iCase = idx("立案号"), iSt = idx("案件状态"), iDate = idx("出险日期"), iFile = idx("立案日期"), iAmt = idx("最终赔付");
    claims = c.rows.map((r) => ({ date: iDate >= 0 ? r[iDate] : (iFile >= 0 ? r[iFile] : ""), date_type: iDate >= 0 ? "出险日期" : "立案日期", rider: "", amount: iAmt >= 0 ? r[iAmt] : "", status: iSt >= 0 ? r[iSt] : "", case_no: iCase >= 0 ? r[iCase] : "" }));
  } else missing.push("既往赔案（未找到案件表）");
  await q.close().catch(() => {});
} else missing.push("综合信息查询打不开");

// ---- 5. 落盘 ----
const DIR = ROOT + "/案件-" + caseNo;
await mkdir(DIR, { recursive: true });

const real = {
  tool: "EgoLite native browser CLI", route: "/doradoClaim/claimCase/caseAccepting/firstApproveDetail",
  capturedAt: new Date().toISOString(),
  listSnapshot: { title: "初审", path: "/doradoClaim/claimCase/caseAccepting/firstApprove", tables: [{ k: "el-table:0", headers: ["序号", "立案号", "扫描时间", "扫描机构", "扫描人员", "客户号", "出险人姓名", "客户层级", "MSP权益等级", "问题件状态", "初审状态"], rows: [listRow] }], buttons: [] },
  detailSnapshot: { title: "初审详细页面", path: "/doradoClaim/claimCase/caseAccepting/firstApproveDetail", tables: [polTable, evtTable].filter(Boolean).map((t, i) => ({ k: "el-table:" + i, headers: t.headers, rows: t.rows })), buttons: buttons.map((t) => ({ text: t })) },
  counts: { listTables: 1, listCols: 11, listRows: 1, detailTables: [polTable, evtTable].filter(Boolean).length, detailButtons: buttons.length },
  sourceNote: "从当前打开的初审详细页面实时读取",
};
await writeFile(DIR + "/Ego-07-真实-" + caseNo + ".json", JSON.stringify(real, null, 2), "utf8");

// 申请责任：与 采集保单资料.py 同一口径——理赔类型勾了「医疗」时，出险原因含「意外」为意外伤害医疗，否则住院医疗
await ready(detail);
const evtClicked = await detail.evaluate(() => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  // 025 反馈（用户口述）：出险原因在理赔层、医院名字下面，且要「点一下事件表序号 1 那行、选中事件」才带值。
  // 先点选事件表第一行，再读出险原因。
  const tables = [...document.querySelectorAll(".el-table")].filter(vis);
  const evt = tables.find((tb) => {
    const heads = [...tb.querySelectorAll(".el-table__header th")].map(t).join(",");
    return heads.includes("事件号") || heads.includes("事件,") || heads.includes(",事件");
  });
  const evtRow = evt && evt.querySelectorAll(".el-table__body tbody tr")[0];
  if (evtRow) {
    const td = evtRow.querySelector("td");
    if (td) td.click();
    evtRow.click();
  }
  return !!evtRow;
}).catch(() => false);
await waitIdle(detail);   // 364：点完事件行等加载完再读（原来死等 1.2 秒）
const kindInfo = await detail.evaluate((evtClicked) => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "").trim();
  return new Promise((resolve) => setTimeout(() => {
    const items = [...document.querySelectorAll(".el-form-item")];
    const byLabel = (name) => items.find((i) => t(i.querySelector(".el-form-item__label")).replace(/[:：*]/g, "") === name);
    const req = byLabel("理赔类型");
    const checked = req ? [...req.querySelectorAll("input:checked")].map((e) => t(e.closest("label"))) : [];
    // 017 反馈：5 件 cause 全空——字段多半不是输入框。依次试：勾选项、下拉已选文字、输入框值、整格文字
    const causeItem = byLabel("出险原因");
    const box = causeItem && causeItem.querySelector(".el-form-item__content");
    const picked = box ? [...box.querySelectorAll("input:checked")].map((e) => t(e.closest("label"))).filter(Boolean) : [];
    const tags = box ? [...box.querySelectorAll(".el-select__tags-text,.el-tag")].map(t).filter(Boolean) : [];
    // 019 反馈：读整格文字会把原生下拉框的全部选项读进来（「1--疾病2--意外9--非意外…」），5 件全误判意外。
    // 原生下拉只取选中那一项；不再用整格文字兜底
    const sel = box && box.querySelector("select");
    const selText = sel && sel.selectedIndex >= 0 && sel.options[sel.selectedIndex] ? (sel.options[sel.selectedIndex].text || "") : "";
    const inp = box && box.querySelector("input:not([type=checkbox]):not([type=radio]),textarea");
    // 020 反馈：实际是 element-ui 的 el-select，只读输入框里没字。从 Vue 组件实例拿选中项：selectedLabel，没有就拿 value 去选项里对
    const vm = box && box.querySelector(".el-select") && box.querySelector(".el-select").__vue__;
    let vueText = "";
    if (vm) {
      const vals = [].concat(vm.value == null ? [] : vm.value);
      const opts = vm.options || vm.cachedOptions || [];
      vueText = (typeof vm.selectedLabel === "string" && vm.selectedLabel) ||
        vals.map((v) => { const o = opts.find((x) => x.value === v); return o ? String(o.currentLabel || o.label || "") : ""; }).filter(Boolean).join("、");
    }
    let cause = picked.join("、") || tags.join("、") || vueText || t({ innerText: selText }) || (inp && inp.value) || "";
    if ((cause.match(/\d+\s*--/g) || []).length > 1) cause = "";   // 读到的是选项列表不是选中值，宁可当没读到
    const causeShape = box ? box.innerHTML.replace(/>[^<]*</g, "><").replace(/\s+/g, " ").slice(0, 300) : "";
    const causeVue = vm ? { value: vm.value, options: (vm.options || []).length } : null;   // 排查用：选中值是代码不是客户信息
    // 073：「医院名称」「事故描述」也要点了事件行才有值（070 在点之前读，全是空的）
    const textOf = (name) => {
      const it = byLabel(name);
      const el = it && it.querySelector("input:not([type=checkbox]):not([type=radio]),textarea");
      return el ? String(el.value || "").trim() : "";
    };
    resolve({ checked, cause, causeShape, causeVue, eventClicked: evtClicked, hospitalName: textOf("医院名称"), accidentDesc: textOf("事故描述") });
  }, 300));
}, evtClicked).catch(() => ({ checked: [], cause: "", causeShape: "", causeVue: null, eventClicked: false, hospitalName: "", accidentDesc: "" }));
// ---- 登记台账 7 项：直接复用网页插件（工具/外部工具/网页自动识别）的取值函数，和手动办件口径一致（041） ----
let ledger = {};
try {
  await ready(detail);
  const PR = (process.env.CLAIM_PLATFORM_ROOT || "C:/Users/qzy/Desktop/智能体平台总工作区/工作区/理赔助手/自动理赔平台").replace(/\\/g, "/");
  const dirX = PR + "/工具/外部工具/网页自动识别/";
  const kw = await readFile(dirX + "hospital-keywords.js", "utf8");
  // 去掉插件的自启动部分（面板、监听、自动填备注），只留取值函数
  const body = (await readFile(dirX + "content.js", "utf8"))
    .replace(/^initAutoCollector\(\);[\s\S]*?^chrome\.runtime\.onMessage\.addListener[\s\S]*?^\}\);\s*$/m, "")
    .replace(/^setInterval\(\(\) => \{[\s\S]*?^observer\.observe\([^\n]*$/m, "");
  const code = `(async () => { const chrome = { storage: { local: { get: async () => ({}), set: async () => {}, remove: async () => {} }, sync: { get: async () => ({}) } }, runtime: {} };
${kw}
${body}
let d = collectClaimFields();
if (!d["出险地点"]) { await maybeOpenAccidentInformation(d); await delay(1500); d = { ...d, ...Object.fromEntries(Object.entries(collectClaimFields()).filter(([, v]) => v)) }; }
return d; })()`;
  ledger = await detail.evaluate(code);
} catch (e) { log("登记字段取值失败：" + String(e.message || e).slice(0, 120)); }
// 插件函数没取到的项，用本脚本自己采到的同一页面数据兜底（取不到说明采集漏了，要修采集，不是正常情况）
const pick = (...xs) => xs.map((x) => String(x || "").trim()).find(Boolean) || "";
const polHolder = (() => {
  if (!polTable) return "";
  const hi = polTable.headers.findIndex((h) => h.includes("投保人")), ni = polTable.headers.findIndex((h) => h.includes("保单号"));
  const row = polTable.rows.find((r) => policyNo && String(r[ni] || "").trim() === policyNo) || polTable.rows[0] || [];
  return hi >= 0 ? String(row[hi] || "").replace(/^\d+[-－—]/, "") : "";
})();
const checked = kindInfo.checked || [];
// 320：插件读到的立案号和本页的不一样 = 插件读的是别的案子（用户 12-16 15:43：0764 出了结论、台账没登，整包里的立案号是 0760，写进了 0760 那行）。
// 插件这一包都不信（出险人/地点/类型都可能是那个案子的），立案号用本页的，并记进缺项——不登记，下轮缺项重采
const ledgerAlien = ledger["立案号"] && caseNo && String(ledger["立案号"]).trim() !== String(caseNo).trim()
  ? "立案号对不上（插件读到尾号" + String(ledger["立案号"]).trim().slice(-4) + "）" : "";
if (ledgerAlien) { log("登记字段：" + ledgerAlien + "，插件这包不用"); ledger = {}; }
const ledgerFields = {
  立案号: pick(caseNo, ledger["立案号"]),
  出险人: pick(ledger["出险人"], claimant),
  出险地点: pick(ledger["出险地点"], getv("治疗医院"), getv("医院名称"), getv("出险地点")).replace(/[。．.，,；;、]+$/, ""),
  理赔类型: pick(ledger["理赔类型"], checked.length ? (checked.length === 1 && checked[0].includes("医疗") ? "医疗" : "非医疗") : ""),
  案件类型: pick(ledger["案件类型"], (getv("案件类型").match(/普通|简易/) || [])[0]),
  投保人: pick(holder && holder.姓名, polHolder),          // 插件在投保人页取；这里用本案保单的投保人（同一页面来源）
  业务员: pick(caseAgent, agent.name, ledger["业务员"]),   // 协办人 → 合同续期页业务员编码中文名 → 插件在初审页取的
};
const ledgerMissing = Object.keys(ledgerFields).filter((k) => !String(ledgerFields[k] || "").trim()).concat(ledgerAlien ? [ledgerAlien] : []);
// 051：业务员还是空，记下两个页面上有哪些字段（只记字段名，值打码），给 Claude 看业务员到底在哪个字段
if (ledgerMissing.includes("业务员")) {
  const mask = (v) => String(v || "").replace(/[\u4e00-\u9fa5]/g, "某").replace(/\d/g, "9").slice(0, 30);
  const pick2 = (list) => (list || []).filter((x) => /员|人|代理|渠道|机构|编码|代码/.test(x.label)).map((x) => ({ 字段: x.label, 值样子: (x.values || []).map(mask) }));
  await writeFile(DIR + "/Ego-07-业务员诊断-" + caseNo + ".json", JSON.stringify({
    说明: "业务员没取到时自动生成，只有字段名和打码后的值样子",
    初审页插件取值: ledger["业务员"] || "", 协办人字段: caseAgent ? "有" : "无", 保单页情况: diagPol, 采集缺项: missing,
    初审页字段: pick2(items), 合同续期页打开了: agentLabels !== null, 合同续期页字段: pick2((agentLabels || []).map((l) => ({ label: l, values: [] }))),
  }, null, 2), "utf8");
}

// 出险原因读不到时不下结论（之前读空就一律判住院医疗，门诊意外案也被要住院病历），交给规则引擎按病历推断
const causeText = String(kindInfo.cause || "");
// 「非意外」里也有「意外」两个字，要排除
const isAccident = /(^|[^非])意外/.test(causeText);
const medicalKind = !kindInfo.checked.some((x) => x.includes("医疗")) || !causeText ? ""
  : (isAccident ? "意外伤害医疗" : "住院医疗");

const extra = {
  tool: "EgoLite native browser CLI", capturedAt: new Date().toISOString(), source: "读取当前案件（详情页客户信息区）",
  customer: { name: claimant, customer_no: cust["客户号"] || "", id_type: cust["证件类型"] || "", id_no: cust["证件号码"] || "", birth_date: birth, age, gender: String(cust["性别"] || "").includes("男") ? "男" : String(cust["性别"] || "").includes("女") ? "女" : "", gender_raw: cust["性别"] || "", id_valid_from: cust["证件有效起期"] || "", id_valid_to: cust["证件有效止期"] || "", nationality: cust["国籍"] || "", occupation_code: (String(cust["职业"] || "").match(/^(\d+)/) || [])[1] || "", occupation_raw: cust["职业"] || "", phone: cust["联系电话"] || "", risk_level: cust["客户风险等级"] || "", address: addrParts[0] || "", address_parts: addrParts, address_full: addressFull, work_unit: "" },
  policies: riders, claims, self_pay: { value: "", source: "" }, missing: [...missing],
  agent,
  case_agent: caseAgent,
  policy_used: policyNo,
  claim_type: "医疗",
  medical_kind: medicalKind,
  claim_checked: kindInfo.checked,
  hospital_name: kindInfo.hospitalName || getv("医院名称"),   // 070/073：治疗医院选「本代码表中不存在的其他医院」时，真名填在这个框里（点了事件行才有值）
  accident_desc: kindInfo.accidentDesc || getv("事故描述"),  // 070/073：如「猫爪了」，理赔层写明受伤就按意外
  accident_cause: kindInfo.cause,
  accident_cause_shape: kindInfo.causeShape,   // 只有标签结构、不含文字，供排查字段长什么样
  accident_cause_vue: kindInfo.causeVue,
};
if (!medicalKind) extra.missing.push("申请责任（理赔类型/出险原因）未取到");
if (!addressFull) extra.missing.push("地址全链路未取到");
if (!riders.length) extra.missing.push("有效险种明细未取到");
if (!agent.name) extra.missing.push("业务员（合同及续期交费信息未取到）");
if (!policyNo) extra.missing.push("policy_used（未选到本次理赔保单）");
await writeFile(DIR + "/Ego-07-补采2-" + caseNo + ".json", JSON.stringify(extra, null, 2), "utf8");

// 193：当前职业——保单详情里的职业是承保时的快照（用户批 0672 食品商 vs 实际家庭主妇、0690 检察官 vs 农民）。
// 客户综合信息查询的接口 /cetus/IntegratedQuery/select 按客户号查，customerDetailedInfo.occupation 是当前职业（DSH 192 抓的）。
// 请求头 head 是页面那套固定值，存本机 私有\客户查询head.json（不进仓库）；取不到就照旧用快照
let currentOcc = "";
try {
  const head = JSON.parse(await readFile("C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/私有/客户查询head.json", "utf8"));
  const custNo = extra.customer.customer_no;
  if (custNo) {
    currentOcc = await detail.evaluate(async ({ head, custNo }) => {
      const r = await fetch("/cetus/IntegratedQuery/select", { method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ head, body: { pageSize: 10, currentPage: 1, name: "", customerNo: custNo, sexCode: "", idNo: "", customerLevel: "", levelPoint: "", activityPoint: "", organization: "", agentCode: "" } }) });
      if (!r.ok) return "";
      const j = await r.json();
      const c = ((((j || {}).body || {}).data || {}).customers || []).find((x) => String(x.customerNo || "") === custNo) || ((((j || {}).body || {}).data || {}).customers || [])[0];
      return String((c && c.customerDetailedInfo && c.customerDetailedInfo.occupation) || "");
    }, { head, custNo });
  }
  log("当前职业 " + (currentOcc ? "取到" : "没取到"));
} catch (e) { log("当前职业取不到：" + (e.message || e)); }
if (currentOcc && insured) insured.职业快照 = insured.职业, insured.职业 = currentOcc;
const pci = { source: "保单信息及保全信息/保单详情/客户信息详情", policy: policyNo, capturedAt: new Date().toISOString(), 投保人: holder, 被保人: insured, missing: [] };
for (const f of Object.keys(holder || {})) { if (!holder[f]) pci.missing.push("投保人." + f); if (insured && !insured[f]) pci.missing.push("被保人." + f); }
await writeFile(DIR + "/Ego-07-保单客户信息-" + caseNo + ".json", JSON.stringify(pci, null, 2), "utf8");

const parseOcc = (s) => { const m = String(s || "").match(/^(\d+)-(.+?)\((.*?)\)$/); return m ? { code: m[1], name: m[2], level: m[3] } : { code: (String(s || "").match(/^(\d+)/) || [])[1] || "", name: String(s || "").replace(/^\d+-?/, ""), level: "" }; };
const ho = parseOcc(holder.职业), io2 = parseOcc(insured.职业);
const ry = { code: extra.customer.occupation_code, name: String(extra.customer.occupation_raw || "").replace(/^\d+-*/, ""), unit: "" };
const same = io2.code && ry.code && io2.code === ry.code;
const occ = { source: "保单信息及保全信息/保单详情/客户信息详情", policy: policyNo, capturedAt: new Date().toISOString(), 投保人: { 姓名: holder.姓名 || "", 职业代码: ho.code, 职业名称: ho.name, 职业等级: ho.level, 工作单位: holder.工作单位 || "" }, 被保人: { 姓名: insured.姓名 || "", 职业代码: io2.code, 职业名称: io2.name, 职业等级: io2.level, 工作单位: insured.工作单位 || "", 职业快照: insured.职业快照 || "", 职业来源: currentOcc ? "客户档案当前职业" : "保单详情承保快照" }, 理赔层职业: { 代码: ry.code, 名称: ry.name, 工作单位: "" }, 批改记录: io, 是否一致: same ? "是" : (io2.code && ry.code ? "否" : "待核"), 不一致说明: same ? "被保人职业与理赔层一致" : "被保人职业 " + (io2.code || "-") + "-" + (io2.name || "-") + " vs 理赔层 " + (ry.code || "-") + "-" + (ry.name || "-") };
await writeFile(DIR + "/Ego-07-保单职业-" + caseNo + ".json", JSON.stringify(occ, null, 2), "utf8");

if (caseNo) await writeFile(DIR + "/Ego-07-登记字段-" + caseNo + ".json", JSON.stringify({ capturedAt: new Date().toISOString(), fields: ledgerFields, missing: ledgerMissing, placeSource: ledger.__placeSource || "" }, null, 2), "utf8");
log("登记字段 " + (7 - ledgerMissing.length) + "/7" + (ledgerMissing.length ? " 缺 " + ledgerMissing.join("、") : ""));
log("耗时 " + (Date.now() - T0) + "ms");
console.log("CASE=" + caseNo);
console.log("DIR=" + DIR);
