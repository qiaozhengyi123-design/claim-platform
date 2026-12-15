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
import { readFile } from "node:fs/promises";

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
  dupList = dupList.filter((d) => keyOf(d.url) && keyOf(d.同于url));
  if (!dupList.length) return "DEL_SKIP 没有带下载地址的重复页";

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

  for (const [cat, list] of Object.entries(groups)) {
    // ② 点表格里这一类（影像名称那格）
    if (!(await clickCat(img, cat))) { report.push({ 类别: cat, 结果: "表格里没找到这一类" }); continue; }
    await waitIdle(img);
    const got = await readAll(img);
    if (!got) { report.push({ 类别: cat, 结果: "点了没出「影像信息修改」页列表（或翻页没翻过去）" }); continue; }
    if (got.total && got.total !== got.rows.length) { report.push({ 类别: cat, 结果: "翻页读到 " + got.rows.length + " 行，分页条写共 " + got.total + " 条，对不上，不删" }); continue; }
    // 194 补：同一张图传两次时两行的下载地址（objectKey）一模一样——同一地址的行按列表顺序第一行留、后面的删
    const rowsOf = (u) => got.rows.filter((r) => hasKey(r.text, u));
    const used = new Set();
    const del = [];
    const keepMissing = [];
    for (const d of list) {
      const keepRows = rowsOf(d.同于url);
      if (!keepRows.length) { keepMissing.push(d.同于); continue; }
      const keepRow = keepRows[0];
      used.add(keepRow.g);
      const cand = rowsOf(d.url).filter((r) => r.g !== keepRow.g && !used.has(r.g));
      if (cand.length) { used.add(cand[0].g); del.push({ d, row: cand[0] }); }
    }
    const where = (r) => (got.pages > 1 ? "第" + r.p + "页第" + (r.i + 1) + "行" : "行" + (r.i + 1));
    const item = { 类别: cat, 共几行: got.rows.length, 共几页: got.pages, 表头: got.headers, 要删: del.map((x) => x.d.图片 + "（" + where(x.row) + "，" + x.d.依据 + "）"), 列表里找不到的: list.filter((d) => !del.some((x) => x.d === d)).map((d) => d.图片) };
    if (keepMissing.length) { report.push(Object.assign(item, { 结果: "要留的那张在列表里找不到：" + keepMissing.join("、") + "，这类不删" })); continue; }
    if (!del.length) { report.push(Object.assign(item, { 结果: "要删的都不在列表里" })); continue; }
    if (del.length >= got.rows.length) { report.push(Object.assign(item, { 结果: "要删的行 = 全部行，不删" })); continue; }
    if (MODE === "probe") { report.push(Object.assign(item, { 结果: "只看，没勾没删" })); continue; }

    // ③ 从最后一页往前：翻到那页 → 核对行地址 → 勾上 → 删除选中页 → 是
    const pagesToDo = [...new Set(del.map((x) => x.row.p))].sort((x, y) => y - x);
    let fail = "";
    let msg = "";
    const skipped = [];
    for (const P of pagesToDo) {
      // 284：读完全部页时表格已经停在最后一页——要删的就是这页就别再点类别（点了会刷回第 1 页，0714 第 2 页 4 张又全跳过）
      const already = got.pages > 1 && (await pager(img)).cur === P;
      if ((P > 1 || got.pages > 1) && !already) {
        if (!(await clickCat(img, cat))) { fail = "删前重点类别没点到"; break; }
        await waitIdle(img);
        await img.waitForTimeout(1500);   // 272：等点类别后的那次刷新走完再翻页
        await waitIdle(img);
        if (!(await gotoPage(img, P))) { fail = "翻不到第 " + P + " 页"; break; }
      }
      // 259：按图片地址在这一页重新找行，不靠第一次读到的行号（0721：第 2 页第 1 行对不上，整类都没删）；
      // 表格刷新慢就多读几次；找不到的那一张跳过，别的照删
      const mine = del.filter((x) => x.row.p === P);
      let here = null, idx = [], lost = [];
      for (let k = 0; k < 8; k++) {
        // 272：点完类别列表会异步刷新回第 1 页——翻到第 P 页后又被刷回去，读到的是第 1 页的行，第 2 页的全「行没找准」
        //（DSH 267：0729 第 2 页 4 张全跳过、0724 第 2 页对不上）→ 每次读之前看分页条，不在第 P 页就再翻过去
        if ((P > 1 || got.pages > 1) && (await pager(img)).cur !== P) { await gotoPage(img, P); await waitIdle(img); }
        here = await readRows(img);
        // 284：分页条说是第 P 页，表格内容可能还是上一页的——读到的行得跟第一次读全部时第 P 页的行对得上才算到了
        // 299：DSH 297——0747 先删了第 2 页那张，回第 1 页时整行文字变了（行里带序号/总数这类会跟着删变的字），按整行文字比永远对不上，
        // 第 1 页 5 张全「翻不到第1页」。改成：整行文字对得上，或者这页里能找到要删的那几张的图片地址，都算到了第 P 页
        if (got.pages > 1 && here && !here.rows.some((r) => got.rows.some((g) => g.p === P && g.text === r.text) || mine.some((x) => hasKey(r.text, x.d.url)))) { here = null; await img.waitForTimeout(800); continue; }
        idx = []; lost = [];
        for (const x of mine) {
          const rows = here ? here.rows.filter((r) => hasKey(r.text, x.d.url)).map((r) => r.i) : [];
          const sameKey = keyOf(x.d.url) === keyOf(x.d.同于url);
          const at = rows.includes(x.row.i) ? x.row.i : (rows.length === 1 && !sameKey ? rows[0] : -1);
          if (at >= 0 && !idx.includes(at)) idx.push(at); else lost.push(x.d.图片);
        }
        if (!lost.length) break;
        await img.waitForTimeout(800);
      }
      if (!here) { idx = []; lost = mine.map((x) => x.d.图片 + "（翻不到第" + P + "页）"); }   // 一直没读到第 P 页的内容：这页的都算跳过，照实报
      if (lost.length) skipped.push(...lost);
      if (!idx.length) continue;
      await img.evaluate((idx) => {
        const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
        const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
        const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => /文件HTTP路径|影像ID|下载/.test([...x.querySelectorAll(".el-table__header th")].map(t).join(" ")));
        const rows = [...tb.querySelectorAll(".el-table__body tbody tr")];
        for (const i of idx) { const cb = rows[i] && rows[i].querySelector(".el-checkbox__inner, .el-checkbox__original, input[type=checkbox]"); if (cb) cb.click(); }
      }, idx);
      await img.waitForTimeout(300);
      const now = await readRows(img);
      const checked = now.rows.filter((r) => r.checked).map((r) => r.i).sort();
      // 272：只比行号不够——列表要是刷回了第 1 页，同样的行号勾的是别的图。勾上的每一行地址都得是要删的那几张、还在第 P 页，才删
      const rightRows = now.rows.filter((r) => r.checked).every((r) => mine.some((x) => hasKey(r.text, x.d.url)));
      const onPage = !(P > 1 || got.pages > 1) || (await pager(img)).cur === P;
      if (JSON.stringify(checked) !== JSON.stringify([...idx].sort()) || !rightRows || !onPage) {
        // 勾错了就把勾去掉，这一页不删，接着处理别的页
        await img.evaluate((idx) => {
          const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
          const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
          const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => /文件HTTP路径|影像ID|下载/.test([...x.querySelectorAll(".el-table__header th")].map(t).join(" ")));
          for (const tr of [...tb.querySelectorAll(".el-table__body tbody tr")]) { const c = tr.querySelector(".el-checkbox.is-checked .el-checkbox__inner"); if (c) c.click(); }
        }, idx);
        skipped.push(...mine.map((x) => x.d.图片));
        continue;
      }
      const e4 = await clickButton(img, "删除选中页");
      if (e4) { fail = e4; break; }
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
      if (dlg) { fail = dlg; break; }
      await waitIdle(img);
      msg += await img.evaluate(() => [...document.querySelectorAll(".el-message")].map((e) => (e.innerText || "").trim()).filter(Boolean).join(" | "));
      await img.waitForTimeout(1000);
    }
    // 196 补：删完列表会刷新/收起，重新点一下这一类再翻遍读一次核对
    let after = null;
    for (let i = 0; i < 5 && !after; i++) {
      await img.waitForTimeout(1000);
      await clickCat(img, cat);
      await waitIdle(img);
      after = await readAll(img);
    }
    const n = del.length - new Set(skipped).size;
    const gone = after && after.rows.length === got.rows.length - n;
    const kept = after ? list.every((d) => after.rows.some((r) => hasKey(r.text, d.同于url))) : false;
    const res = fail ? fail + (after ? "（现在共 " + after.rows.length + " 行，删前 " + got.rows.length + "）" : "")
      : gone && kept ? (skipped.length ? "删了 " + n + " 张，跳过 " + skipped.join("、") + "（行没找准）" : "已删") : (after ? "删完行数 " + after.rows.length + "（删前 " + got.rows.length + "，应删 " + n + "）、留的都在=" + kept : "读不到列表");
    report.push(Object.assign(item, { 结果: res, 提示: msg.slice(0, 80), 删后几行: after ? after.rows.length : null }));
  }
  const tag = MODE === "probe" ? "DEL_PROBE" : (report.every((r) => r.结果 === "已删") ? "DEL_OK" : report.some((r) => /^已删|^删了/.test(r.结果)) ? "DEL_PART" : "DEL_FAIL");
  return tag + " " + JSON.stringify(report);
}

let out = "";
try { out = await main(); } catch (e) { out = "DEL_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
