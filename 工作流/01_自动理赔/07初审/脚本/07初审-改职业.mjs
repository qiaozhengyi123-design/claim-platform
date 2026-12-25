/**
 * 07初审-改职业.mjs（228）
 * 用户 2026-12-13 授权：理赔层职业和保单层对不上时，把理赔层的职业改成保单层的（0680：经理人员→出租车、救护车司机），
 * 依次点「修改」「保存」，保存后有确认框就点确认；绝不点「提交」。
 * 页面（DSH 227 摸的）：初审详细页理赔层有职业下拉 el-select（申请人信息、客户信息各一个，必填；案件信息附近还有一个空的非必填，不动），
 * 没有搜索框，选项文字「代码--名称」，全部渲染在 .el-select-dropdown__item 里。
 *
 * 读请求：保单层与理赔层信息对比\_请求-改职业.json  {"case_no": "...", "code": "6240103", "mode": "probe" | "apply"}
 *   probe：只读，列出找到的职业框和现在的值，不点
 *   apply：每个职业框点开 → 点「code--」开头那一项 → 点「修改」→「保存」（弹框点确定，带提交/删除的点取消）
 * 380：同一个脚本也改「出险原因」——请求里带 "label": "出险原因"、"code": "1"（疾病）/ "2"（意外）。
 *   用户 2026-12-23 授权：出险原因选成「自杀/自伤」就是客户选错了，平台改过来。要先点事件表那一行，这一栏才有值；
 *   只改现在选着自杀/自伤的，别的值一律不动；有两个以上事件的不改，留给人。
 * 433：同一个脚本也改「联系地址」的第四、第五段（省市区下拉不动）——请求里带 "label": "联系地址"、"boxes": {"申请人信息": [四, 五], "客户信息": …, "受托人信息": …}、
 *   "from": 改之前的样子。用户 2026-12-24 授权。页面上现在的字和 from 不一样（有人动过）就不改；受托人那块对不上只跳过它自己。
 * 输出最后一行：OCC_PROBE <json> / OCC_OK / OCC_SKIP <原因> / OCC_FAIL <原因>
 */
import { readFile } from "node:fs/promises";
import { confirmDialogs } from "./内网弹框.mjs";
import { ready, waitIdle as idle } from "./等加载.mjs";   // 364

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-改职业.json", "utf8")); } catch { /* 没请求文件 */ }
const WANT = String(req.case_no || "").trim();
const CODE = String(req.code || "").trim();
// 395：职业两个框各改各的：{"boxes": {"客户信息": "代码", "申请人信息": "代码"}}，没给的那个框不动（以前两个框都改成被保人的，家长的职业会被改成孩子的）
const BOXES = req.boxes || null;
const LABEL = String(req.label || "职业").trim();
const MODE = req.mode === "apply" ? "apply" : "probe";
const NEVER = /提交|删除/;

const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    return m ? Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8") : "";
  } catch { return ""; }
};

let page = null;
async function findPage() {
  for (const s of await listTaskSpaces()) {
    if (s.id === 0 || s.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
    let t = null, tabs = [];
    try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
    const hit = tabs.find((x) => String(x.url).includes("firstApproveDetail") && homeText(x.url).includes(WANT));
    if (hit) { page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  }
}
const waitIdle = () => idle(page, { max: 180000 });   // 364：同一份「等加载完」
const click = (text) => page.evaluate(({ text, neverSrc }) => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
  const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
  const b = [...document.querySelectorAll("button, .el-button")].find((x) => vis(x) && t(x) === text && !new RegExp(neverSrc).test(t(x)));
  if (!b) return "没找到「" + text + "」按钮";
  if (b.disabled || b.classList.contains("is-disabled")) return "「" + text + "」按钮是灰的";
  b.click();
  return "";
}, { text, neverSrc: NEVER.source });
// 弹窗统一走 内网弹框.mjs（260：老写法按 offsetParent 判可见，fixed 弹框永远找不到，保存后的确认框没人点）
const seen = [];
const step = async (text) => {
  if (!(await ready(page, 180000))) return "页面转了 3 分钟还没停，没点「" + text + "」";
  const r = await click(text);
  if (r) return r;
  if (!(await waitIdle())) return "点「" + text + "」后页面转了 3 分钟还没停";
  const d = await confirmDialogs(page, NEVER);
  seen.push(...d.seen);
  if (d.stop) return "点「" + text + "」后弹窗带提交/删除，已点取消：" + d.stop;
  if (d.stuck) return "点「" + text + "」后弹窗没有确定按钮：" + d.stuck;
  if (d.seen.length && !(await waitIdle())) return "点「" + text + "」确认后页面转了 3 分钟还没停";
  return "";
};
const message = () => page.evaluate(() => [...document.querySelectorAll(".el-message")].map((e) => (e.innerText || "").trim()).filter(Boolean).join(" | "));

/** 433：联系地址第四、第五段。set 空 = 只读；给了就填。返回 {块名: [四, 五]}，输出里绝不带地址原文 */
const addrBoxes = (set = null) => page.evaluate((set) => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
  const out = {};
  for (const f of document.querySelectorAll(".el-form-item")) {
    if (!f.getClientRects().length || t(f.querySelector(".el-form-item__label")).replace(/[:：*\s]/g, "") !== "联系地址") continue;
    const ins = [...f.querySelectorAll("input")].filter((i) => !i.closest(".el-select"));
    let sec = "";
    for (let p = f; p && p !== document.body && !sec; p = p.parentElement) {
      const head = [...p.children].find((c) => /信息$/.test(t(c)) && t(c).length <= 12);
      if (head) sec = t(head);
    }
    if (ins.length !== 2 || !sec) continue;
    if (sec in out) { out[sec] = null; continue; }   // 同名的块有两个，分不清就当没有
    if (set && set[sec]) ins.forEach((el, k) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, set[sec][k]);
      for (const ev of ["input", "change", "blur"]) el.dispatchEvent(new Event(ev, { bubbles: ev !== "blur" }));
    });
    out[sec] = ins.map((i) => i.value);
  }
  return out;
}, set);

async function address() {
  const want = { ...(BOXES || {}) }, from = req.from || {};
  const good = (v) => Array.isArray(v) && v.length === 2 && v.every((x) => typeof x === "string") && v.join("").length >= 3;
  if (!WANT || !Object.keys(want).length || !Object.values(want).every(good)) return "OCC_FAIL 没给立案号或地址";
  await findPage();
  if (!page) return "OCC_FAIL 找不到这件的初审详细页";
  await ready(page, 180000);
  const same = (a, b) => !!a && !!b && a.every((x, i) => x.trim() === String(b[i]).trim());
  const cur = await addrBoxes();
  if (MODE === "probe") return "OCC_PROBE " + JSON.stringify({ label: LABEL, boxes: Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, v && v.map((x) => x.length + " 字")])) });
  const notes = [];
  for (const k of Object.keys(want)) {
    if (same(cur[k], want[k])) { delete want[k]; continue; }
    if (same(cur[k], from[k])) continue;
    if (k !== "受托人信息") return "OCC_FAIL " + k + (cur[k] ? "现在的地址和采集时不一样，有人改过，不动" : "没找到联系地址框");
    notes.push("受托人那块和申请人原来就不一样，没动"); delete want[k];
  }
  if (!Object.keys(want).length) return "OCC_SKIP 地址已经是改好的样子" + (notes.length ? "；" + notes.join("；") : "");
  const all = (now) => Object.keys(want).every((k) => same(now[k], want[k]));
  await addrBoxes(want);
  await page.waitForTimeout(300);
  if (!all(await addrBoxes())) return "OCC_FAIL 填完地址框的字不对，没点保存";
  const e2 = await step("修改");
  if (e2) return "OCC_FAIL " + e2;
  if (!all(await addrBoxes())) {   // 点「修改」可能把框刷回原样，再填一次
    await addrBoxes(want);
    if (!all(await addrBoxes())) return "OCC_FAIL 点修改后地址框的字不对，没点保存";
  }
  const e3 = await step("保存");
  if (e3) return "OCC_FAIL 已点修改，" + e3;
  const msg = await message();
  await page.reload({ timeout: 90000 }).catch(() => {});   // 259：刷新重读，服务器真存了才算
  await waitIdle();
  let ok = false;
  for (let i = 0; i < 20 && !ok; i++) { ok = all(await addrBoxes()); if (!ok) await page.waitForTimeout(1000); }
  return (ok ? "OCC_OK 改了 " + Object.keys(want).join("、") : "OCC_FAIL 保存后重新打开，地址不是改好的样子") + (notes.length ? "；" + notes.join("；") : "") + (ok ? "" : " 提示：" + msg.slice(0, 80));
}

async function main() {
  const isOcc = LABEL === "职业";
  if (LABEL === "联系地址") return address();
  const codes = isOcc && BOXES ? Object.values(BOXES).map(String) : [CODE];
  const want = (b) => (isOcc && BOXES ? String(BOXES[b.section] || "") : CODE);
  if (!WANT || !codes.length || !codes.every((c) => (isOcc ? /^\d{5,8}$/ : /^[12]$/).test(c)) || !(isOcc || LABEL === "出险原因")) return "OCC_FAIL 没给立案号或代码";
  await findPage();
  if (!page) return "OCC_FAIL 找不到这件的初审详细页（" + WANT + "）";

  // 出险原因在事件里：点一下事件表第一行，这一栏才带出值（025）。返回有几个事件
  const pickEvent = async () => {
    await ready(page);
    const n = await page.evaluate(() => {
      const vis = (e) => e.getClientRects().length > 0;
      const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => [...x.querySelectorAll(".el-table__header th")].some((h) => (h.innerText || "").includes("事件号")));
      const rows = tb ? [...tb.querySelectorAll(".el-table__body tbody tr")] : [];
      if (rows[0]) (rows[0].querySelector("td") || rows[0]).click();
      return rows.length;
    });
    await idle(page);
    return n;
  };
  const events = isOcc ? 1 : await pickEvent();

  // 职业框：label 是「职业」、必填的 el-form-item 里的 el-select；给它们打上 data-occ 序号
  const scan = () => page.evaluate((label) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const items = [...document.querySelectorAll(".el-form-item")].filter((f) => vis(f) && t(f.querySelector(".el-form-item__label")).replace(/[:：*\s]/g, "") === label);
    return items.map((f, i) => {
      const sel = f.querySelector(".el-select");
      if (sel) sel.setAttribute("data-occ", String(i));
      const input = f.querySelector("input");
      let sec = "";
      for (let p = f; p && p !== document.body && !sec; p = p.parentElement) {
        const head = [...p.children].find((c) => /信息$/.test(t(c)) && t(c).length <= 12);
        if (head) sec = t(head);
      }
      return { i, section: sec, required: f.classList.contains("is-required"), value: (input && input.value) || (sel && sel.__vue__ && String(sel.__vue__.selectedLabel || "")) || "", hasSelect: !!sel };
    });
  }, LABEL);
  const mine = (b) => b.hasSelect && (b.required || !isOcc) && (MODE === "probe" || !!want(b));
  const boxes = (await scan()).filter(mine);
  if (MODE === "probe") {
    const buttons = await page.evaluate(() => [...document.querySelectorAll("button, .el-button")].filter((b) => b.getClientRects().length).map((b) => (b.innerText || "").trim() + (b.disabled ? "(灰)" : "")).filter((x) => /修改|保存|提交|新增|确定/.test(x)));
    return "OCC_PROBE " + JSON.stringify({ label: LABEL, code: CODE, events, boxes, buttons });
  }
  if (!boxes.length || (isOcc && BOXES && boxes.length !== codes.length)) return "OCC_FAIL 「" + LABEL + "」框对不上，要改 " + codes.length + " 个、找到 " + boxes.length + " 个";
  if (!isOcc && events !== 1) return "OCC_SKIP 有 " + events + " 个事件，不自动改，人工看";
  if (!isOcc && !boxes.every((b) => /自杀|自伤/.test(b.value))) return "OCC_SKIP 出险原因现在是「" + boxes.map((b) => b.value).join("、") + "」，不是自杀/自伤，不改";
  const todo = boxes.filter((b) => !String(b.value).startsWith(want(b) + "--"));
  if (!todo.length) return "OCC_SKIP 理赔层" + LABEL + "已经是 " + codes.join("、");

  // ① 每个职业框：点开 → 在显示着的下拉里点「CODE--」那项
  for (const b of todo) {
    await page.evaluate((i) => { const s = document.querySelector(`.el-select[data-occ="${i}"]`); (s.querySelector(".el-input__inner") || s).click(); }, b.i);
    await page.waitForTimeout(400);
    const r = await page.evaluate((code) => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
      const dd = [...document.querySelectorAll(".el-select-dropdown")].find((d) => { const cs = getComputedStyle(d); return cs.display !== "none" && cs.visibility !== "hidden" && d.getClientRects().length > 0; });
      if (!dd) return "下拉没打开";
      const it = [...dd.querySelectorAll(".el-select-dropdown__item")].find((x) => t(x).startsWith(code + "--"));
      if (!it) { document.body.click(); return "下拉里没有 " + code; }
      it.scrollIntoView({ block: "center" });
      it.click();
      return "";
    }, want(b));
    if (r) return "OCC_FAIL " + b.section + "：" + r;
    await page.waitForTimeout(300);
  }
  const mid = (await scan()).filter(mine);
  if (mid.some((b) => !String(b.value).startsWith(want(b) + "--"))) return "OCC_FAIL 选完" + LABEL + "框的值不对：" + mid.map((b) => b.section + "=" + b.value).join("；");

  // ② 修改 ③ 保存
  const e2 = await step("修改");
  if (e2) return "OCC_FAIL " + e2;
  const e3 = await step("保存");
  if (e3) return "OCC_FAIL 已点修改，" + e3;
  const msg = await message();
  // 259：下拉框是自己选的，保存没成功它也显示新值——刷新页面重新读，服务器真存了才算
  await page.reload({ timeout: 90000 }).catch(() => {});
  await waitIdle();
  if (!isOcc) await pickEvent();
  let after = [];
  for (let i = 0; i < 20 && !after.length; i++) {
    after = (await scan()).filter(mine);
    if (!after.length) await page.waitForTimeout(1000);
  }
  const ok = after.length && after.length === boxes.length && after.every((b) => String(b.value).startsWith(want(b) + "--"));
  const saved = /保存成功/.test(msg) || !/失败|错误|请选择/.test(msg);
  return (ok && saved ? "OCC_OK" : "OCC_FAIL 保存后" + LABEL + "不对或报错") + (msg ? " 提示：" + msg.slice(0, 80) : "") + (seen.length ? " 弹框：" + seen.join(" / ") : "");
}

let out = "";
try { out = await main(); } catch (e) { out = "OCC_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
