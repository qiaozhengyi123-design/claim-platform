/**
 * 07初审-删重复影像.mjs（194）
 * 用户 2026-12-12 授权：影像里完全一样的图、同号发票，在内网自动删掉重复的，每组留第一张。
 * 重复页清单由 影像识别.py 写在 原始\案件-<立案号>\重复影像.json（每条带 图片/类别/url/同于/同于url/依据）。
 *
 * 路径（DSH 12-11 实测）：初审详细页 →「影像查询及修改」→ 表格里点影像类别（影像名称那格）→ 下方「影像信息修改」页列表
 *   → 勾要删的页 →「删除选中页」→ 弹「您确定想删除选中页吗？」点「是」。
 *
 * 读请求：保单层与理赔层信息对比\_请求-删重复.json  {"case_no": "...", "mode": "probe" | "apply"}
 *   probe：只看——点开类别、按下载地址找到要删的行和要留的行，列出来，不勾不删
 *   apply：勾上要删的行 → 删除选中页 → 是；删完再读一遍列表核对
 * 保险：要留的那张在列表里找不到、或要勾的行 = 这一类全部行，就整类不删
 * 输出最后一行：DEL_PROBE <json> / DEL_OK <json> / DEL_SKIP <原因> / DEL_FAIL <原因>
 */
import { readFile, writeFile } from "node:fs/promises";

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-删重复.json", "utf8")); } catch { /* 没请求文件 */ }
const WANT = String(req.case_no || process.env.EGO_CASE_NO || "").trim();
const MODE = req.mode === "apply" ? "apply" : "probe";

const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    return m ? Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8") : "";
  } catch { return ""; }
};
// 下载地址里认得出这张图的那段：objectKey=… 优先，没有就用路径最后一段
const dec = (x) => { try { return decodeURIComponent(x); } catch { return String(x).replace(/%3D/gi, "="); } };
// 195 补：列表里的地址是 URL 编码的（结尾 %3D%3D），清单里也是编码的；两边都解码了再比
const hasKey = (text, u) => { const k = keyOf(u); return !!k && (text.includes(k) || dec(text).includes(k) || text.includes(encodeURIComponent(k))); };
const keyOf = (u) => {
  const s = String(u || "");
  const m = s.match(/objectKey=([^&]+)/);
  if (m) { try { return decodeURIComponent(m[1]); } catch { return m[1]; } }
  return s.split("?")[0].split("/").filter(Boolean).pop() || "";
};

async function main() {
  if (!WANT) return "DEL_FAIL 没给立案号";
  let dupList = [];
  try { dupList = JSON.parse(await readFile(BASE + "/原始/案件-" + WANT + "/重复影像.json", "utf8")).重复 || []; } catch { return "DEL_SKIP 没有重复影像.json"; }
  let gone = [];
  try { gone = JSON.parse(await readFile(BASE + "/原始/案件-" + WANT + "/已删重复影像.json", "utf8")).图片 || []; } catch { /* 还没删过 */ }
  dupList = dupList.filter((d) => keyOf(d.url) && keyOf(d.同于url) && !gone.includes(d.图片));   // 344：删过的不再删
  // 347：老的 重复影像.json 没写 同于类别（344 之前认的）——从 影像清单.json 补上，要留的那张在别的类别里就不用在本类找
  //（DSH 344：0798/0817/0804 都是「要留的找不到」、只跳过不删）
  try {
    const man = JSON.parse(await readFile(BASE + "/原始/案件-" + WANT + "/影像清单.json", "utf8")).图片 || [];
    const catOf = Object.fromEntries(man.map((m) => [m.图片, m.类别 || ""]));
    for (const d of dupList) {
      if (!d.同于类别 && catOf[d.同于]) d.同于类别 = catOf[d.同于];
      if (!d.类别 && catOf[d.图片]) d.类别 = catOf[d.图片];
    }
  } catch { /* 没清单就照旧 */ }
  // 要留的在杂项类别（事故证明/其他材料）、要删的在正经类别：不删（别把发票类里那张删了、留事故证明里那张）
  const junk = (c) => /事故|其他材料/.test(String(c || ""));
  const wrongWay = dupList.filter((d) => d.同于类别 && d.同于类别 !== d.类别 && junk(d.同于类别) && !junk(d.类别));
  dupList = dupList.filter((d) => !wrongWay.includes(d));
  if (!dupList.length) return wrongWay.length ? "DEL_SKIP 要留的都在事故证明/其他材料里，正经类别那张不删：" + wrongWay.map((d) => d.图片).join("、") : "DEL_SKIP 没有带下载地址的重复页（或都已删过）";

  // 找这件的初审详细页（只在 agent 空间里找；空间 0 是用户自己的；付款/财务空间不碰）
  let page = null, task = null;
  for (const s of await listTaskSpaces()) {
    if (s.id === 0 || s.ownership !== "agent") continue;
    if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
    let t = null, tabs = [];
    try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
    const hit = tabs.find((x) => String(x.url).includes("firstApproveDetail") && homeText(x.url).includes(WANT));
    if (hit) { task = t; page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  }
  // 246：probe 之后页面会停在影像页（DSH 245）——没有详细页但有这件的影像页，就直接用影像页
  let onImage = false;
  if (!page) {
    for (const s of await listTaskSpaces()) {
      if (s.id === 0 || s.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
      let t = null, tabs = [];
      try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
      const hit = tabs.find((x) => String(x.url).includes("imageQueryAndModification") && homeText(x.url).includes(WANT));
      if (hit) { task = t; page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); onImage = true; break; }
    }
  }
  if (!page) return "DEL_FAIL 找不到这件的初审详细页（" + WANT + "）";

  const busy = (pg) => pg.evaluate(() => {
    const shown = (e) => e.style.display !== "none" && !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    return [...document.querySelectorAll(".el-loading-mask")].some(shown) || [...document.querySelectorAll(".el-button.is-loading")].some(shown);
  });
  const waitIdle = async (pg) => {
    for (let i = 0; i < 10 && !(await busy(pg)); i++) await pg.waitForTimeout(200);
    const t0 = Date.now();
    let idle = 0;
    while (Date.now() - t0 < 180000) {
      if (await busy(pg)) idle = 0; else if (++idle >= 2) return true;
      await pg.waitForTimeout(300);
    }
    return false;
  };
  const clickButton = (pg, text) => pg.evaluate((text) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const b = [...document.querySelectorAll("button, .el-button")].find((x) => vis(x) && t(x) === text);
    if (!b) return "没找到「" + text + "」按钮";
    if (b.disabled || b.classList.contains("is-disabled")) return "「" + text + "」按钮是灰的";
    b.click();
    return "";
  }, text);

  // ① 打开「影像查询及修改」（可能在本页跳转，也可能开新标签）
  let img = page;
  const before = (await task.tabs()).map((x) => x.page || x.label);
  const e1 = onImage ? "" : await clickButton(page, "影像查询及修改");
  if (e1) return "DEL_FAIL " + e1;
  await waitIdle(page);
  for (let i = 0; i < 20; i++) {
    const tabs = await task.tabs();
    const nt = tabs.find((x) => String(x.url).includes("imageQueryAndModification") && !before.includes(x.page || x.label));
    if (nt) { img = nt.label ? task.page(nt.label) : await task.adopt(nt.page); break; }
    if (String(await page.evaluate(() => location.href)).includes("imageQueryAndModification")) break;
    await page.waitForTimeout(500);
  }
  // 195 补：609 上点了按钮没反应（不开新标签也不跳转）→ 直接打开影像页（DSH 实测 queryHome = base64({clmno})）
  if (img === page && !String(await page.evaluate(() => location.href)).includes("imageQueryAndModification")) {
    const href = String(await page.evaluate(() => location.href));
    const base = href.includes("/doradoClaim/") ? href.split("/doradoClaim/")[0] : new URL(href).origin;
    const qh = Buffer.from(JSON.stringify({ clmno: WANT })).toString("base64");
    // 298：DSH 296——0746 这里默认 15 秒等页面「全部加载完」超时（导航已发出），整件删重复失败。跟别的脚本一样放宽到 90 秒、
    // 只等页面骨架出来，超时也往下走（下面 waitIdle 等转圈停、读表格读不到会照常报 DEL_FAIL）
    await page.goto(base + "/doradoClaim/claimCase/caseAccepting/imageQueryAndModification?queryHome=" + encodeURIComponent(qh), { timeout: 90000, waitUntil: "domcontentloaded" }).catch(() => {});
    await waitIdle(page);
  }
  await waitIdle(img);

  // 读「影像信息修改」页列表：每行的文字 + 行号
  const readRows = (pg) => pg.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => /文件HTTP路径|影像ID|下载/.test([...x.querySelectorAll(".el-table__header th")].map(t).join(" ")));
    if (!tb) return null;
    const rows = [...tb.querySelectorAll(".el-table__body tbody tr")];
    return {
      headers: [...tb.querySelectorAll(".el-table__header th")].map(t).filter(Boolean),
      rows: rows.map((tr, i) => ({ i, text: [...tr.querySelectorAll("td")].map((td) => (td.innerText || "") + " " + [...td.querySelectorAll("a,[title]")].map((a) => (a.href || "") + " " + (a.title || "")).join(" ")).join(" | "), checked: !!tr.querySelector(".el-checkbox.is-checked, .is-checked") })),
    };
  });

  const groups = {};
  for (const d of dupList) (groups[d.类别 || "?"] ||= []).push(d);
  const report = [];
  // 245：影像列表一页只显示 10 行，超过 10 张要翻页（用户 12-14：发票第 14 张在第二页第四个，行上不会标 14）——
  // 每类先翻遍所有页读出全部行（全局行号 =（页-1）×每页行数 + 页内行号），删的时候从最后一页往前删，前面页的行号就不会变。
  const clickCat = (pg, cat) => pg.evaluate((cat) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    // 194 补：本地类别是「身份证明」，内网表格叫「身份证明类」
    const cells = [...document.querySelectorAll(".el-table__body td .cell, .el-table__body td")].filter(vis);
    const cell = cells.find((e) => t(e) === cat) || cells.find((e) => t(e) === cat + "类") || cells.find((e) => t(e).startsWith(cat) && t(e).length <= cat.length + 2);
    if (!cell) return false;
    cell.click();
    return true;
  }, cat);
  // 列表那张表的分页条：当前第几页、一共几页
  const pager = (pg) => pg.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => /文件HTTP路径|影像ID|下载/.test([...x.querySelectorAll(".el-table__header th")].map(t).join(" ")));
    if (!tb) return { cur: 1, max: 1 };
    let box = tb.parentElement, pgn = null;
    for (let k = 0; k < 6 && box && !pgn; k++, box = box.parentElement) pgn = [...box.querySelectorAll(".el-pagination")].find(vis);
    if (!pgn) return { cur: 1, max: 1 };
    const nums = [...pgn.querySelectorAll(".el-pager li.number")].map((li) => Number(t(li))).filter((n) => n > 0);
    const act = pgn.querySelector(".el-pager li.active, .el-pager li.is-active");
    const total = (t(pgn).match(/共\s*(\d+)\s*条/) || [])[1];
    return { cur: act ? Number(t(act)) : 1, max: Math.max(1, ...nums), total: total ? Number(total) : null };
  });
  const gotoPage = async (pg, n) => {
    for (let k = 0; k < 30; k++) {
      const pi = await pager(pg);
      if (pi.cur === n) return true;
      await pg.evaluate(({ n, dir }) => {
        const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
        const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
        const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => /文件HTTP路径|影像ID|下载/.test([...x.querySelectorAll(".el-table__header th")].map(t).join(" ")));
        let box = tb && tb.parentElement, pgn = null;
        for (let k = 0; k < 6 && box && !pgn; k++, box = box.parentElement) pgn = [...box.querySelectorAll(".el-pagination")].find(vis);
        if (!pgn) return;
        const li = [...pgn.querySelectorAll(".el-pager li.number")].find((x) => Number(t(x)) === n);
        if (li) { li.click(); return; }
        const btn = pgn.querySelector(dir > 0 ? ".btn-next" : ".btn-prev");
        if (btn && !btn.disabled) btn.click();
      }, { n, dir: n > pi.cur ? 1 : -1 });
      await waitIdle(pg);
      await pg.waitForTimeout(300);
    }
    return (await pager(pg)).cur === n;
  };
  const readAll = async (pg) => {
    let first = null;
    for (let i = 0; i < 10 && !first; i++) { first = await readRows(pg); if (!first) await pg.waitForTimeout(500); }
    if (!first) return null;
    const pi = await pager(pg);
    if (pi.max <= 1) return { headers: first.headers, size: first.rows.length, pages: 1, rows: first.rows.map((r) => ({ ...r, p: 1, g: r.i })) };
    if (!(await gotoPage(pg, 1))) return null;
    const all = [];
    let size = 0;
    for (let n = 1; n <= pi.max; n++) {
      if (n > 1 && !(await gotoPage(pg, n))) return null;
      const r = await readRows(pg);
      if (!r) return null;
      if (n === 1) size = r.rows.length;
      for (const row of r.rows) all.push({ ...row, p: n, g: (n - 1) * size + row.i });
    }
    return { headers: first.headers, size, pages: pi.max, total: pi.total, rows: all };
  };

  // 344：开着这一类的列表。已经开着就别再点——点第二下会把下面的列表收起来（DSH 341：跨页删时删完第 2 页回第 1 页
  // 「翻不到第1页/行没找准」，12 件身份证明 ≥11 张的漏删都是这个）；点了没开就再点一下
  const openCat = async (cat, force) => {
    if (!force && (await readRows(img))) return true;
    for (let k = 0; k < 3; k++) {
      if (!(await clickCat(img, cat))) return false;
      await waitIdle(img);
      await img.waitForTimeout(800);
      await waitIdle(img);
      if (await readRows(img)) return true;
    }
    return false;
  };
  // 按图片地址排要删的行：要留的那张（同一类里）取全局第一行；要留的在别的类别里（344：同一张发票在事故证明里又传一遍）就不用在这类里找
  const plan = (rows, pending) => {
    const used = new Set(), out = [], keepMissing = [];
    for (const d of pending) {
      const cross = !!d.同于类别 && d.同于类别 !== d.类别;
      let keepG = -1;
      if (!cross) {
        const kr = rows.filter((r) => hasKey(r.text, d.同于url));
        if (!kr.length) { keepMissing.push(d.同于); continue; }
        keepG = kr[0].g;
        used.add(keepG);
      }
      const c = rows.find((r) => hasKey(r.text, d.url) && r.g !== keepG && !used.has(r.g));
      if (c) { used.add(c.g); out.push({ d, row: c, keepG }); }
    }
    return { out, keepMissing };
  };
  const confirmDelete = async () => {
    const e4 = await clickButton(img, "删除选中页");
    if (e4) return e4;
    let dlg = "没弹确认框";
    for (let i = 0; i < 6 && dlg === "没弹确认框"; i++) {
      await img.waitForTimeout(500);
      dlg = await img.evaluate(() => {
        const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
        // 196 补：弹窗是 fixed 定位，offsetParent 永远是 null，按计算样式判可见
        const shown = (w) => { const cs = getComputedStyle(w); return cs.display !== "none" && cs.visibility !== "hidden"; };
        const box = [...document.querySelectorAll(".el-message-box__wrapper, .el-dialog__wrapper")].find(shown);
        if (!box) return "没弹确认框";
        if (!/删除选中页/.test(t(box))) { const c = [...box.querySelectorAll("button")].find((x) => /否|取消/.test(t(x))); if (c) c.click(); return "确认框不是删选中页：" + t(box).slice(0, 40); }
        const yes = [...box.querySelectorAll("button")].find((x) => /^是$|^确定$/.test(t(x)));
        if (!yes) return "确认框里没有「是」";
        yes.click();
        return "";
      });
    }
    return dlg;
  };
  const setChecks = (idx) => img.evaluate((idx) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => /文件HTTP路径|影像ID|下载/.test([...x.querySelectorAll(".el-table__header th")].map(t).join(" ")));
    if (!tb) return;
    const rows = [...tb.querySelectorAll(".el-table__body tbody tr")];
    rows.forEach((tr, i) => {
      const on = !!tr.querySelector(".el-checkbox.is-checked");
      if (on !== idx.includes(i)) { const cb = tr.querySelector(".el-checkbox__inner, .el-checkbox__original, input[type=checkbox]"); if (cb) cb.click(); }
    });
  }, idx);

  const deletedNames = [];
  for (const [cat, list] of Object.entries(groups)) {
    // ② 点表格里这一类（影像名称那格）
    if (!(await openCat(cat, true))) { report.push({ 类别: cat, 结果: "表格里没找到这一类" }); continue; }
    const got = await readAll(img);
    if (!got) { report.push({ 类别: cat, 结果: "点了没出「影像信息修改」页列表（或翻页没翻过去）" }); continue; }
    if (got.total && got.total !== got.rows.length) { report.push({ 类别: cat, 结果: "翻页读到 " + got.rows.length + " 行，分页条写共 " + got.total + " 条，对不上，不删" }); continue; }
    const first = plan(got.rows, list);
    const where = (r) => (got.pages > 1 ? "第" + r.p + "页第" + (r.i + 1) + "行" : "行" + (r.i + 1));
    const item = { 类别: cat, 共几行: got.rows.length, 共几页: got.pages, 表头: got.headers, 要删: first.out.map((x) => x.d.图片 + "（" + where(x.row) + "，" + x.d.依据 + "）"), 列表里找不到的: list.filter((d) => !first.out.some((x) => x.d === d)).map((d) => d.图片) };
    // 344：要留的那张找不到，只跳过那一张（原来整类不删，14 组因此一张没删）
    if (first.keepMissing.length) item.要留的找不到 = first.keepMissing;
    if (!first.out.length) { report.push(Object.assign(item, { 结果: first.keepMissing.length ? "要留的那张在列表里找不到：" + first.keepMissing.join("、") + "，这几张不删" : "要删的都不在列表里" })); continue; }
    if (first.out.length >= got.rows.length) { report.push(Object.assign(item, { 结果: "要删的行 = 全部行，不删" })); continue; }
    if (MODE === "probe") { report.push(Object.assign(item, { 结果: "只看，没勾没删" })); continue; }

    // ③ 344：一轮删一页——每轮重新读全这一类、按图片地址重排要删的，删最后一页上的那几张（前面页的行就不会动），直到删完。
    // 不再靠第一次读到的行号/行文字回页核对（跨页时对不上就整页跳过）
    let pending = first.out.map((x) => x.d);
    const done = [];
    let fail = "", msg = "", now = got;
    for (let round = 0; round < 10 && pending.length && !fail; round++) {
      if (round > 0) {
        if (!(await openCat(cat, false))) { fail = "删完一页后列表重开不了"; break; }
        now = await readAll(img);
        if (!now) { fail = "删的过程中读不全列表"; break; }
      }
      const p = plan(now.rows, pending).out;
      if (!p.length) break;
      const P = Math.max(...p.map((x) => x.row.p));
      if (now.pages > 1 && (await pager(img)).cur !== P && !(await gotoPage(img, P))) { fail = "翻不到第 " + P + " 页"; break; }
      const here = await readRows(img);
      if (!here) { fail = "第 " + P + " 页读不到"; break; }
      // 在这页按地址找行；同一地址的几行里，留的那行（全局第一行）要是在这页，不能勾
      const idx = [], picked = [];
      for (const x of p.filter((y) => y.row.p === P)) {
        const keepI = x.keepG >= 0 && Math.floor(x.keepG / (now.size || 10)) + 1 === P ? x.keepG - (P - 1) * (now.size || 10) : -1;
        const cand = here.rows.filter((r) => hasKey(r.text, x.d.url) && r.i !== keepI && !idx.includes(r.i));
        const r = cand.find((c) => c.i === x.row.i) || cand[0];
        if (r) { idx.push(r.i); picked.push(x.d); }
      }
      if (!idx.length) { fail = "第 " + P + " 页按地址找不到要删的行"; break; }
      await setChecks(idx);
      await img.waitForTimeout(300);
      const chk = await readRows(img);
      const checked = chk ? chk.rows.filter((r) => r.checked) : [];
      const okRows = checked.length === idx.length && checked.every((r) => picked.some((d) => hasKey(r.text, d.url)));
      if (!okRows) { await setChecks([]); fail = "第 " + P + " 页勾选核对不上，没删"; break; }
      const e = await confirmDelete();
      if (e) { fail = e; break; }
      await waitIdle(img);
      msg += await img.evaluate(() => [...document.querySelectorAll(".el-message")].map((e) => (e.innerText || "").trim()).filter(Boolean).join(" | "));
      await img.waitForTimeout(1000);
      done.push(...picked);
      pending = pending.filter((d) => !picked.includes(d));
    }
    // 删完重新读一次核对：行数少了删掉的张数、留的都还在
    let after = null;
    for (let i = 0; i < 5 && !after; i++) {
      await img.waitForTimeout(1000);
      if (await openCat(cat, false)) after = await readAll(img);
    }
    const gone = after && after.rows.length === got.rows.length - done.length;
    const kept = after ? list.filter((d) => !(d.同于类别 && d.同于类别 !== d.类别)).every((d) => !done.includes(d) || after.rows.some((r) => hasKey(r.text, d.同于url))) : false;
    if (gone && kept) deletedNames.push(...done.map((d) => d.图片));
    const res = !gone || !kept ? (after ? "删完行数 " + after.rows.length + "（删前 " + got.rows.length + "，应删 " + done.length + "）、留的都在=" + kept : "读不到列表") + (fail ? "；" + fail : "")
      : !pending.length ? "已删"
      : "删了 " + done.length + " 张，没删 " + pending.map((d) => d.图片).join("、") + (fail ? "（" + fail + "）" : "");
    report.push(Object.assign(item, { 结果: res, 已删图片: done.map((d) => d.图片), 提示: msg.slice(0, 80), 删后几行: after ? after.rows.length : null }));
  }
  // 344：删掉的记下来（平台把这几张标「内网已删」、下一轮不再当重复去删）
  if (deletedNames.length) {
    try {
      const f = BASE + "/原始/案件-" + WANT + "/已删重复影像.json";
      let old = [];
      try { old = JSON.parse(await readFile(f, "utf8")).图片 || []; } catch { /* 第一次 */ }
      await writeFile(f, JSON.stringify({ 更新时间: new Date().toISOString(), 图片: [...new Set([...old, ...deletedNames])] }, null, 2), "utf8");
    } catch { /* 记不上不影响删 */ }
  }
  const tag = MODE === "probe" ? "DEL_PROBE" : (report.every((r) => r.结果 === "已删") ? "DEL_OK" : report.some((r) => /^已删|^删了/.test(r.结果)) ? "DEL_PART" : "DEL_FAIL");
  return tag + " " + JSON.stringify(report);
}

let out = "";
try { out = await main(); } catch (e) { out = "DEL_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
