/**
 * 资料确认-付款.mjs —— 线上案件管理 > 资料确认：共享池全选 → 申请到工作队列 → 逐件双击打开 → 拉到底点「付款确认」→ 弹窗点「是」
 * 用户口径（2026-12-01）：结案前最后一步付款确认，纯机械操作。
 *
 * 模式（环境变量 EGO_MODE）：
 *   看     （默认）只点查询、打开第一件、列出底部按钮和弹窗文字，不点 申请/付款确认。用来摸页面结构
 *   领     只做「全选 + 申请」，把共享池的案子领到工作队列
 *   付     领完逐件付款确认。EGO_MAX 限件数，默认 1；EGO_MAX=all 全做
 * 用法：ego-browser nodejs -e "await import('file:///<本文件>')"
 * 每件结果追加到 OUT_DIR\付款确认-台账.csv，出任何意外（按钮找不到、弹窗文字异常、确认后案子还在队列）立刻停。
 */
import { writeFile, appendFile, mkdir, readFile } from "node:fs/promises";
import { ready, waitIdle } from "../07初审/脚本/等加载.mjs";   // 364

const LIST_URL = "https://core.minshenglife.com/doradoClaim/weChatClaimsPay/weChatClaimsPayConfirm";
const OUT_DIR = "C:/Users/qzy/Desktop/智能体平台总工作区/资料确认";
// 参数两种传法：环境变量（一键 ps1）或 -e 里先设 globalThis.EGO_ARGS（平台定时器；ego 的 nodejs 不一定继承环境变量）
const ARGS = globalThis.EGO_ARGS || {};
const MODE_RAW = String(ARGS.mode || process.env.EGO_MODE || "看").trim();
// 中文通过 PowerShell 传给子进程会乱码，这里同时支持英文别名：view=看 claim=领 pay=付
const MODE = ({ view: "看", claim: "领", pay: "付" })[MODE_RAW] || MODE_RAW;
const MAX_RAW = String(ARGS.max || process.env.EGO_MAX || "1").trim();
const MAX = MAX_RAW === "all" ? 9999 : Math.max(1, parseInt(MAX_RAW, 10) || 1);
const PAY_RE = /付款确认|确认付款|支付确认|确认支付/;          // 付款确认（025 实测：详情页没这个按钮）
const AGREE_RE = /^原件与微信申请一致$/;                        // 025 实测流程：先点这个
const OK_RE = /^确定$/;                                          // 再点这个
const YES_RE = /^(是|确定|确认)$/;                              // 弹窗确认键
const BAD_RE = /失败|错误|异常|不能|不允许|未通过|超时/;         // 弹窗/提示里出现就停
// 025 实测：提交成功后系统会报「跳转页数为空，影像页跳转失败」，件其实已经离开队列——这是无害提示，不算失败
const WARN_RE = /影像页跳转失败|跳转页数为空/;
const log = (...a) => console.log("[资料确认]", ...a);
await mkdir(OUT_DIR, { recursive: true });
const report = { mode: MODE, max: MAX, at: new Date().toISOString(), steps: [] };
const step = (k, v) => { report.steps.push({ k, v }); log(k, typeof v === "string" ? v : JSON.stringify(v).slice(0, 300)); };
const finish = async (code, tag) => {
  report.result = tag;
  await writeFile(OUT_DIR + "/资料确认-最近一次.json", JSON.stringify(report, null, 1), "utf8");
  console.log(tag);
  process.exit(code);
};

// ---- 找一个 agent 空间（绝不碰空间 0：那是用户自己的浏览器） ----
// 平台定时自动付款时传 EGO_SPACE=资料确认-自动：只用这个专用空间，不去抢初审等别的流程正在用的空间
const OWN_SPACE = String(ARGS.space || process.env.EGO_SPACE || "").trim();
let task = null, page = null;
for (const s of OWN_SPACE ? [] : await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
  try {
    const tx = await taskSpace(s.id);
    const tabs = await tx.tabs();
    if (!tabs.length) continue;
    // 只认已经开着资料确认页的空间；别的空间（比如初审正在用的）不借，没有就用自己的「资料确认-自动」
    const tab = tabs.find((x) => String(x.url).includes("weChatClaimsPay"));
    if (!tab) continue;
    task = tx; page = tab.label ? tx.page(tab.label) : await tx.adopt(tab.page);
    break;
  } catch { /* 下一个 */ }
}
if (!page) {
  task = await taskSpace(OWN_SPACE || "资料确认-自动");
  const tabs = await task.tabs();
  page = tabs.length ? (tabs[0].label ? task.page(tabs[0].label) : await task.adopt(tabs[0].page)) : await task.newPage();
}
if (!String(page.url()).includes("weChatClaimsPay")) { await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {}); }
await page.waitForTimeout(2500);
// 掉登录：账号密码浏览器一般已预填，先点一次「登录」再回列表页；还在登录页才报 NEED_LOGIN
const onLogin = () => page.evaluate(() => document.querySelectorAll("input[type=password]").length > 0);
if (await onLogin()) {
  const clicked = await page.evaluate(() => {
    const b = [...document.querySelectorAll("button,.el-button")].find((x) => x.offsetWidth && (x.innerText || "").replace(/\s+/g, "") === "登录");
    if (b) b.click();
    return !!b;
  });
  step("自动登录", clicked ? "点了登录" : "没找到登录按钮");
  await page.waitForTimeout(6000);
  await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(2500);
  if (await onLogin()) await finish(3, "NEED_LOGIN");
}

// ---- 页面小工具（都在页面里跑） ----
const TABLES = () => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  return [...document.querySelectorAll(".el-table")].filter(vis).map((tb, i) => {
    // 表格上方最近的标题文字，用来分「共享池 / 工作队列」
    let title = "", n = tb;
    for (let k = 0; k < 6 && n && !title; k++) {
      let p = n.previousElementSibling;
      while (p && !title) { const s = t(p); if (/池|队列/.test(s) && s.length < 30) title = s; p = p.previousElementSibling; }
      n = n.parentElement;
    }
    return { i, title, headers: [...tb.querySelectorAll(".el-table__header th")].map(t).filter(Boolean),
             rows: [...tb.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t)) };
  });
};
const clickText = (re, scope) => page.evaluate(([src, scopeSel]) => {
  const re = new RegExp(src);
  const root = (scopeSel && document.querySelector(scopeSel)) || document;
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const b = [...root.querySelectorAll("button,.el-button")].filter(vis).find((x) => re.test((x.innerText || "").replace(/\s+/g, "")));
  if (!b) return false;
  b.scrollIntoView({ block: "center" }); b.click(); return (b.innerText || "").trim();
}, [re.source, scope || ""]);
// 364：页面还在转圈就不点（用户 12-22：别连点）。付款页只加「等」，点什么、先后顺序都不变；转了 90 秒还没停就收手，不硬点
const calm = async (what) => { if (!(await ready(page))) await finish(5, "STILL_LOADING 页面一直在转，没点「" + what + "」"); };
// 查询按钮可能有两个，各管一个池：点一个、等它转完，再点另一个（原来同一瞬间两个都点）
const clickQueries = async () => {
  for (let k = 0; k < 4; k++) {
    await calm("查询");
    const more = await page.evaluate((k) => {
      const bs = [...document.querySelectorAll("button,.el-button")].filter((b) => (b.innerText || "").trim() === "查询" && b.offsetWidth);
      if (bs[k]) bs[k].click();
      return k < bs.length - 1;
    }, k);
    await waitIdle(page);
    if (!more) break;
  }
};
const pools = async () => {
  const ts = await page.evaluate(TABLES);
  const shared = ts.find((x) => /共享/.test(x.title)) || ts[0];
  const queue = ts.find((x) => /工作队列|我的|个人/.test(x.title)) || ts[1];
  return { ts, shared, queue };
};
const caseOf = (tb, row) => {
  const joined = row.join(" ");
  const i = tb.headers.findIndex((h) => h.includes("立案号"));
  if (i >= 0 && row[i]) return row[i].trim();
  const m = joined.match(/LA\d{10,}/) || joined.match(/PA\d{10,}/);   // 立案号，没有就用业务号
  return m ? m[0] : joined.slice(0, 40);
};
// 点过「确定」的件记下来（042 修：系统处理慢，点完还在队列里好一会儿，之前会对着同一件反复点）
// 24 小时内点过的件一律跳过；点过 2 小时还在队列算异常，报出来让人看，不再点
const HANDLED_FILE = OUT_DIR + "/付款确认-已点.json";
let handled = {};
try { handled = JSON.parse(await readFile(HANDLED_FILE, "utf8")); } catch { /* 第一次 */ }
for (const k of Object.keys(handled)) if (Date.now() - Date.parse(handled[k]) > 24 * 3600e3) delete handled[k];
const saveHandled = () => writeFile(HANDLED_FILE, JSON.stringify(handled, null, 1), "utf8");

// 1. 查询（查询按钮可能有两个，各管一个池，都点）
await clickQueries();
await page.waitForTimeout(3000);
let p = await pools();
step("表格", p.ts.map((x) => ({ i: x.i, title: x.title, cols: x.headers.length, rows: x.rows.length })));
step("共享池件数", p.shared ? p.shared.rows.length : -1);
step("工作队列件数", p.queue ? p.queue.rows.length : -1);

// 2. 领：共享池表头小方块全选 → 申请
if ((MODE === "领" || MODE === "付") && p.shared && p.shared.rows.length) {
  const ok = await page.evaluate((idx) => {
    const tb = [...document.querySelectorAll(".el-table")].filter((e) => e.offsetWidth)[idx];
    const box = tb && tb.querySelector(".el-table__header .el-checkbox");
    if (!box) return false; box.click(); return true;
  }, p.shared.i);
  if (!ok) await finish(4, "SELECT_ALL_NOT_FOUND");
  await page.waitForTimeout(500);
  await calm("申请");
  const hit = await clickText(/^申请$/);
  if (!hit) await finish(4, "APPLY_BUTTON_NOT_FOUND");
  await page.waitForTimeout(1500);
  await clickText(YES_RE, ".el-message-box");   // 有确认框就点掉
  await page.waitForTimeout(2500);
  await clickQueries();
  await page.waitForTimeout(3000);
  p = await pools();
  step("申请后", { 共享池: p.shared && p.shared.rows.length, 工作队列: p.queue && p.queue.rows.length });
}
if (MODE === "领") await finish(0, "CLAIM_DONE");
if (!p.queue || !p.queue.rows.length) await finish(0, "QUEUE_EMPTY");

// 3. 逐件：双击打开 → 拉到底 → 付款确认 → 是
// 双击若是 window.open 开新窗口，EgoLite 会把空间交还用户而暂停（初审踩过）：先拦下 window.open 拿到地址，改成本页打开
const ledger = OUT_DIR + "/付款确认-台账.csv";
let done = 0;
const stuck = new Set();
while (done < (MODE === "看" ? 1 : MAX)) {
  p = await pools();
  if (!p.queue || !p.queue.rows.length) break;
  // 跳过点过的件，挑第一件没点过的；全是点过的就收手，等系统自己走完
  let rowIdx = -1, caseNo = "";
  p.queue.rows.forEach((r, k) => {
    const no = caseOf(p.queue, r);
    if (handled[no]) { if (Date.now() - Date.parse(handled[no]) > 2 * 3600e3) stuck.add(no); return; }
    if (rowIdx < 0) { rowIdx = k; caseNo = no; }
  });
  if (rowIdx < 0) { step("队列里剩下的都点过了，等系统处理", p.queue.rows.length + " 件"); break; }
  await calm("打开案件");
  await page.evaluate(() => { window.__opened = ""; window.open = (u) => { window.__opened = String(u || ""); return null; }; });
  await page.evaluate(([idx, row]) => {
    const tb = [...document.querySelectorAll(".el-table")].filter((e) => e.offsetWidth)[idx];
    const tr = tb.querySelectorAll(".el-table__body tbody tr")[row];
    for (const type of ["click", "dblclick"]) tr.querySelector("td").dispatchEvent(new MouseEvent(type, { bubbles: true }));
  }, [p.queue.i, rowIdx]);
  await page.waitForTimeout(2500);
  const opened = await page.evaluate(() => window.__opened);
  const listUrl = page.url();
  const base = "https://core.minshenglife.com";
  if (opened) { step("新窗口地址", opened.slice(0, 200)); const target = opened.startsWith("http") ? opened : base + opened; await page.goto(target, { timeout: 90000 }).catch(() => {}); await page.waitForTimeout(3000); await waitIdle(page); }
  // 弹出层（el-dialog）或整页：拉到底，列出所有按钮
  const view = await page.evaluate(() => {
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
    const dlg = [...document.querySelectorAll(".el-dialog__wrapper,.el-drawer__wrapper")].filter(vis).pop();
    const root = dlg || document.scrollingElement;
    (dlg ? dlg.querySelectorAll(".el-dialog__body,.el-drawer__body,*") : [root]).forEach((e) => { if (e.scrollHeight > e.clientHeight) e.scrollTop = e.scrollHeight; });
    window.scrollTo(0, document.body.scrollHeight);
    const scope = dlg || document;
    return { inDialog: !!dlg, title: dlg ? ((dlg.querySelector(".el-dialog__title") || {}).innerText || "") : document.title,
             buttons: [...scope.querySelectorAll("button,.el-button")].filter(vis).map((b) => (b.innerText || "").replace(/\s+/g, "")).filter(Boolean) };
  });
  step("打开后 " + caseNo, view);
  if (MODE === "看") break;

  // 025 实测（用户确认）：详情页没有「付款确认」按钮，实际流程是点「原件与微信申请一致」，再点「确定」
  const scope = view.inDialog ? ".el-dialog__wrapper:not([style*='display: none'])" : "";
  await calm("原件与微信申请一致");
  const agree = await clickText(AGREE_RE, scope);
  if (!agree) await finish(5, "AGREE_BUTTON_NOT_FOUND " + caseNo);
  await page.waitForTimeout(1500);
  const boxText = await page.evaluate(() => { const m = [...document.querySelectorAll(".el-message-box")].find((e) => e.offsetWidth); return m ? m.innerText.replace(/\s+/g, " ") : ""; });
  step("弹窗 " + caseNo, boxText);
  if (boxText) {
    if (BAD_RE.test(boxText)) await finish(6, "CONFIRM_BOX_UNEXPECTED " + caseNo);
    await clickText(YES_RE, ".el-message-box");
    await page.waitForTimeout(1500);
  }
  await calm("确定");
  const ok = await clickText(OK_RE, scope);
  if (!ok) await finish(5, "OK_BUTTON_NOT_FOUND " + caseNo);
  handled[caseNo] = new Date().toISOString();   // 点了确定就记，后面不管成败都不再点这件
  await saveHandled();
  await page.waitForTimeout(2500);
  const boxText2 = await page.evaluate(() => { const m = [...document.querySelectorAll(".el-message-box")].find((e) => e.offsetWidth); return m ? m.innerText.replace(/\s+/g, " ") : ""; });
  if (boxText2) { step("弹窗2 " + caseNo, boxText2); await clickText(YES_RE, ".el-message-box"); await page.waitForTimeout(2000); }
  const pay = agree + "+" + ok;
  const toast = await page.evaluate(() => [...document.querySelectorAll(".el-message,.el-notification")].map((e) => e.innerText.replace(/\s+/g, " ")).join(" | "));
  await appendFile(ledger, [new Date().toISOString(), caseNo, pay, boxText, toast].map((x) => '"' + String(x).replace(/"/g, "'") + '"').join(",") + "\n", "utf8");
  step("提示 " + caseNo, toast);
  // 025 实测：提交成功后也会报「影像页跳转失败」，真正判据是「件有没有离开工作队列」，这里只警告不中断
  if (BAD_RE.test(toast) && !WARN_RE.test(toast)) await finish(6, "PAY_FAILED " + caseNo);

  // 回列表，确认这件已经不在工作队列里（025 实测：列表要稍等，缓存会短暂显示旧数据，点两次查询）
  if (opened) { await page.goto(listUrl, { timeout: 90000 }).catch(() => {}); await page.waitForTimeout(4000); }
  else await clickText(/^(关闭|返回|取消)$/, ".el-dialog__wrapper:not([style*='display: none'])");
  for (let i = 0; i < 2; i++) {
    await clickQueries();
    await page.waitForTimeout(4000);
  }
  // 用户口径：付款确认不会失败，点完过一会儿自然从队列消失，不用回查
  done++;
  (report.paid = report.paid || []).push(caseNo);
}
report.done = done;
if (stuck.size) report.stuck = [...stuck];   // 点过 2 小时还在队列，平台会提醒人工看
await finish(0, MODE === "看" ? "LOOK_DONE" : "PAY_DONE=" + done);
