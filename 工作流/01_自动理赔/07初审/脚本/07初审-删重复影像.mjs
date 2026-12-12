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
  const e1 = await clickButton(page, "影像查询及修改");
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
    await page.goto(base + "/doradoClaim/claimCase/caseAccepting/imageQueryAndModification?queryHome=" + encodeURIComponent(qh));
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
  for (const [cat, list] of Object.entries(groups)) {
    // ② 点表格里这一类（影像名称那格）
    const hit = await img.evaluate((cat) => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
      const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
      // 194 补：本地类别是「身份证明」，内网表格叫「身份证明类」
      const cells = [...document.querySelectorAll(".el-table__body td .cell, .el-table__body td")].filter(vis);
      const cell = cells.find((e) => t(e) === cat) || cells.find((e) => t(e) === cat + "类") || cells.find((e) => t(e).startsWith(cat) && t(e).length <= cat.length + 2);
      if (!cell) return false;
      cell.click();
      return true;
    }, cat);
    if (!hit) { report.push({ 类别: cat, 结果: "表格里没找到这一类" }); continue; }
    await waitIdle(img);
    let got = null;
    for (let i = 0; i < 10 && !got; i++) { got = await readRows(img); if (!got) await img.waitForTimeout(500); }
    if (!got) { report.push({ 类别: cat, 结果: "点了没出「影像信息修改」页列表" }); continue; }
    // 194 补：同一张图传两次时两行的下载地址（objectKey）一模一样（DSH 194 实测），按地址分不出删/留——
    // 同一地址的行按列表顺序：第一行留，后面的行删；地址不一样的（同号发票等）按地址各找各的行
    const rowsOf = (u) => got.rows.filter((r) => hasKey(r.text, u));
    const used = new Set();
    const del = [];
    const keepMissing = [];
    for (const d of list) {
      const keepRows = rowsOf(d.同于url);
      if (!keepRows.length) { keepMissing.push(d.同于); continue; }
      const keepRow = keepRows[0];
      const cand = rowsOf(d.url).filter((r) => r.i !== keepRow.i && !used.has(r.i));
      if (cand.length) { used.add(cand[0].i); del.push({ d, row: cand[0] }); }
    }
    const item = { 类别: cat, 共几行: got.rows.length, 表头: got.headers, 要删: del.map((x) => x.d.图片 + "（行" + (x.row.i + 1) + "，" + x.d.依据 + "）"), 列表里找不到的: list.filter((d) => !del.some((x) => x.d === d)).map((d) => d.图片) };
    if (keepMissing.length) { report.push(Object.assign(item, { 结果: "要留的那张在列表里找不到：" + keepMissing.join("、") + "，这类不删" })); continue; }
    if (!del.length) { report.push(Object.assign(item, { 结果: "要删的都不在列表里" })); continue; }
    if (del.length >= got.rows.length) { report.push(Object.assign(item, { 结果: "要删的行 = 全部行，不删" })); continue; }
    if (MODE === "probe") { report.push(Object.assign(item, { 结果: "只看，没勾没删" })); continue; }

    // ③ 勾上要删的行
    const idx = del.map((x) => x.row.i);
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
    if (JSON.stringify(checked) !== JSON.stringify([...idx].sort())) { report.push(Object.assign(item, { 结果: "勾上的行跟要删的对不上（勾了 " + checked.map((i) => i + 1).join(",") + "），没删" })); continue; }
    // ④ 删除选中页 → 是
    const e4 = await clickButton(img, "删除选中页");
    if (e4) { report.push(Object.assign(item, { 结果: e4 })); continue; }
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
    if (dlg) { report.push(Object.assign(item, { 结果: dlg })); continue; }
    await waitIdle(img);
    const msg = await img.evaluate(() => [...document.querySelectorAll(".el-message")].map((e) => (e.innerText || "").trim()).filter(Boolean).join(" | "));
    // 196 补：删完列表会刷新/收起，重新点一下这一类再读（最多等 10 秒）
    let after = null;
    for (let i = 0; i < 10 && !after; i++) {
      await img.waitForTimeout(1000);
      await img.evaluate((cat) => {
        const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
        const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
        const cells = [...document.querySelectorAll(".el-table__body td .cell, .el-table__body td")].filter(vis);
        const cell = cells.find((e) => t(e) === cat) || cells.find((e) => t(e) === cat + "类") || cells.find((e) => t(e).startsWith(cat) && t(e).length <= cat.length + 2);
        if (cell) cell.click();
      }, cat);
      await waitIdle(img);
      const r = await readRows(img);
      if (r && r.rows.length !== got.rows.length) after = r;
      else if (r && i >= 4) after = r;
    }
    // 删完核对：总行数少了要删的那几行，要留的地址每个都还在
    const gone = after && after.rows.length === got.rows.length - del.length;
    const kept = after ? list.every((d) => after.rows.some((r) => hasKey(r.text, d.同于url))) : false;
    report.push(Object.assign(item, { 结果: gone && kept ? "已删" : (after ? "删完行数 " + after.rows.length + "（删前 " + got.rows.length + "）、留的都在=" + kept : "读不到列表"), 提示: msg.slice(0, 80), 删后几行: after ? after.rows.length : null }));
  }
  const tag = MODE === "probe" ? "DEL_PROBE" : (report.every((r) => r.结果 === "已删") ? "DEL_OK" : "DEL_FAIL");
  return tag + " " + JSON.stringify(report);
}

let out = "";
try { out = await main(); } catch (e) { out = "DEL_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
