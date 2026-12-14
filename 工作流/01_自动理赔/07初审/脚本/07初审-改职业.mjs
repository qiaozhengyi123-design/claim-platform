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
 * 输出最后一行：OCC_PROBE <json> / OCC_OK / OCC_SKIP <原因> / OCC_FAIL <原因>
 */
import { readFile } from "node:fs/promises";

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-改职业.json", "utf8")); } catch { /* 没请求文件 */ }
const WANT = String(req.case_no || "").trim();
const CODE = String(req.code || "").trim();
const MODE = req.mode === "apply" ? "apply" : "probe";
const NEVER = /提交|删除/;

const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    return m ? Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8") : "";
  } catch { return ""; }
};

async function main() {
  if (!WANT || !/^\d{5,8}$/.test(CODE)) return "OCC_FAIL 没给立案号或职业代码";
  let page = null;
  for (const s of await listTaskSpaces()) {
    if (s.id === 0 || s.ownership !== "agent" || ["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
    let t = null, tabs = [];
    try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
    const hit = tabs.find((x) => String(x.url).includes("firstApproveDetail") && homeText(x.url).includes(WANT));
    if (hit) { page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  }
  if (!page) return "OCC_FAIL 找不到这件的初审详细页（" + WANT + "）";

  // 职业框：label 是「职业」、必填的 el-form-item 里的 el-select；给它们打上 data-occ 序号
  const scan = () => page.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const items = [...document.querySelectorAll(".el-form-item")].filter((f) => vis(f) && t(f.querySelector(".el-form-item__label")).replace(/[:：*\s]/g, "") === "职业");
    return items.map((f, i) => {
      const sel = f.querySelector(".el-select");
      if (sel) sel.setAttribute("data-occ", String(i));
      const input = f.querySelector("input");
      let sec = "";
      for (let p = f; p && p !== document.body && !sec; p = p.parentElement) {
        const head = [...p.children].find((c) => /信息$/.test(t(c)) && t(c).length <= 12);
        if (head) sec = t(head);
      }
      return { i, section: sec, required: f.classList.contains("is-required"), value: input ? input.value : "", hasSelect: !!sel };
    });
  });
  const boxes = (await scan()).filter((b) => b.hasSelect && b.required);
  if (MODE === "probe") return "OCC_PROBE " + JSON.stringify({ code: CODE, boxes });
  if (!boxes.length) return "OCC_FAIL 没找到必填的职业框";
  const todo = boxes.filter((b) => !String(b.value).startsWith(CODE + "--"));
  if (!todo.length) return "OCC_SKIP 理赔层职业已经是 " + CODE;

  const busy = () => page.evaluate(() => {
    const shown = (e) => e.style.display !== "none" && !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    return [...document.querySelectorAll(".el-loading-mask")].some(shown) || [...document.querySelectorAll(".el-button.is-loading")].some(shown);
  });
  const waitIdle = async () => {
    for (let i = 0; i < 10 && !(await busy()); i++) await page.waitForTimeout(200);
    const t0 = Date.now();
    let idle = 0;
    while (Date.now() - t0 < 180000) {
      if (await busy()) idle = 0; else if (++idle >= 2) return true;
      await page.waitForTimeout(300);
    }
    return false;
  };

  // ① 每个职业框：点开 → 在显示着的下拉里点「CODE--」那项
  for (const b of todo) {
    await page.evaluate((i) => { const s = document.querySelector(`.el-select[data-occ="${i}"]`); (s.querySelector(".el-input__inner") || s).click(); }, b.i);
    await page.waitForTimeout(400);
    const r = await page.evaluate((code) => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
      const dd = [...document.querySelectorAll(".el-select-dropdown")].find((d) => d.style.display !== "none" && d.offsetParent !== null);
      if (!dd) return "下拉没打开";
      const it = [...dd.querySelectorAll(".el-select-dropdown__item")].find((x) => t(x).startsWith(code + "--"));
      if (!it) { document.body.click(); return "下拉里没有 " + code; }
      it.scrollIntoView({ block: "center" });
      it.click();
      return "";
    }, CODE);
    if (r) return "OCC_FAIL " + b.section + "：" + r;
    await page.waitForTimeout(300);
  }
  const mid = (await scan()).filter((b) => b.hasSelect && b.required);
  if (mid.some((b) => !String(b.value).startsWith(CODE + "--"))) return "OCC_FAIL 选完职业框的值不对：" + mid.map((b) => b.section + "=" + b.value).join("；");

  const click = (text) => page.evaluate(({ text, neverSrc }) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const b = [...document.querySelectorAll("button, .el-button")].find((x) => vis(x) && t(x) === text && !new RegExp(neverSrc).test(t(x)));
    if (!b) return "没找到「" + text + "」按钮";
    if (b.disabled || b.classList.contains("is-disabled")) return "「" + text + "」按钮是灰的";
    b.click();
    return "";
  }, { text, neverSrc: NEVER.source });
  // 弹窗：带「提交/删除」的点取消，其余点确定（用户：保存后有时弹确认）
  const handleDialog = () => page.evaluate((neverSrc) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const box = [...document.querySelectorAll(".el-message-box__wrapper, .el-dialog__wrapper")].find((w) => w.style.display !== "none" && w.offsetParent !== null);
    if (!box) return "";
    const btns = [...box.querySelectorAll("button")];
    const pick = (re) => btns.find((x) => re.test(t(x)));
    if (new RegExp(neverSrc).test(t(box))) { const c = pick(/取消|关闭|否/); if (c) c.click(); return "STOP:" + t(box).slice(0, 60); }
    const ok = pick(/^(确定|确认|是)$/);
    if (ok) ok.click();
    return ok ? "OK:" + t(box).slice(0, 40) : "";
  }, NEVER.source);
  const seen = [];
  const step = async (text) => {
    const r = await click(text);
    if (r) return r;
    if (!(await waitIdle())) return "点「" + text + "」后页面转了 3 分钟还没停";
    for (let k = 0; k < 3; k++) {   // 弹框可能晚一点出来
      const d = await handleDialog();
      if (d.startsWith("STOP:")) return "点「" + text + "」后弹窗带提交/删除，已点取消：" + d.slice(5);
      if (d.startsWith("OK:")) { seen.push(d.slice(3)); if (!(await waitIdle())) return "点「" + text + "」确认后页面转了 3 分钟还没停"; continue; }
      await page.waitForTimeout(400);
    }
    return "";
  };
  // ② 修改 ③ 保存
  const e2 = await step("修改");
  if (e2) return "OCC_FAIL " + e2;
  const e3 = await step("保存");
  if (e3) return "OCC_FAIL 已点修改，" + e3;
  const msg = await page.evaluate(() => [...document.querySelectorAll(".el-message")].map((e) => (e.innerText || "").trim()).filter(Boolean).join(" | "));
  // 259：下拉框是自己选的，保存没成功它也显示新值——刷新页面重新读，服务器真存了才算
  await page.reload({ timeout: 90000 }).catch(() => {});
  await waitIdle();
  let after = [];
  for (let i = 0; i < 20 && !after.length; i++) {
    after = (await scan()).filter((b) => b.hasSelect && b.required);
    if (!after.length) await page.waitForTimeout(1000);
  }
  const ok = after.length && after.every((b) => String(b.value).startsWith(CODE + "--"));
  const saved = /保存成功/.test(msg) || !/失败|错误|请选择/.test(msg);
  return (ok && saved ? "OCC_OK" : "OCC_FAIL 保存后职业不对或报错") + (msg ? " 提示：" + msg.slice(0, 80) : "") + (seen.length ? " 弹框：" + seen.join(" / ") : "");
}

let out = "";
try { out = await main(); } catch (e) { out = "OCC_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
