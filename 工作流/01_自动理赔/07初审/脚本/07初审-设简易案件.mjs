/**
 * 07初审-设简易案件.mjs（071）
 * 初审判成「简易案件」、初审页还是「普通案件」时，在初审详细页上：
 *   ① 点「案件类型」里「简易案件」的圆点 → ② 点「修改」→ ③ 点「保存」。绝不点「提交」。
 * 用户 2026-12-04 授权：只改案件类型，修改+保存不提交不生效，用户之后还能改。
 *
 * 读请求：保单层与理赔层信息对比\_请求-简易.json  {"case_no": "...", "mode": "probe" | "apply"}
 *   probe：只读，列出页面上「案件类型」圆点和所有 修改/保存/提交 按钮，不点任何东西
 *   apply：按上面三步点；每点一下都等页面转圈停了再点下一下（不设固定等待，只有 3 分钟保底防卡死）
 * 输出最后一行：SIMPLE_PROBE <json> / SIMPLE_OK / SIMPLE_SKIP <原因> / SIMPLE_FAIL <原因>
 */
import { readFile } from "node:fs/promises";

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
let req = {};
try { req = JSON.parse(await readFile(BASE + "/_请求-简易.json", "utf8")); } catch { /* 没请求文件 */ }
const WANT = String(req.case_no || process.env.EGO_CASE_NO || "").trim();
const MODE = req.mode === "apply" ? "apply" : "probe";
const NEVER = /提交|删除/;   // 用户：不点提交就没事；删除也不碰

const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    return m ? Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8") : "";
  } catch { return ""; }
};

async function main() {
  // 找到这件的初审详细页（只在 agent 空间里找；空间 0 是用户自己的，不碰；付款/财务专用空间不碰）
  let page = null;
  for (const s of await listTaskSpaces()) {
    if (s.id === 0 || s.ownership !== "agent") continue;
    if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue;
    let t = null, tabs = [];
    try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
    const hit = tabs.find((x) => String(x.url).includes("firstApproveDetail") && (!WANT || homeText(x.url).includes(WANT)));
    if (hit) { page = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
  }
  if (!page) return "SIMPLE_FAIL 找不到这件的初审详细页（" + WANT + "）";

  // 页面上的情况：案件类型圆点、修改/保存/提交按钮（带周围的区块标题，方便核对是不是同一块）
  const scan = () => page.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const sectionOf = (el) => {
      // 往上找，第一个带「xx信息」标题的块
      for (let p = el; p && p !== document.body; p = p.parentElement) {
        const head = [...p.children].find((c) => /信息$/.test(t(c)) && t(c).length <= 12);
        if (head) return t(head);
      }
      return "";
    };
    const radios = [...document.querySelectorAll(".el-radio, label")].filter((e) => vis(e) && /^(普通案件|简易案件)$/.test(t(e)))
      .map((e) => ({ text: t(e), checked: !!(e.classList.contains("is-checked") || e.querySelector(".is-checked") || (e.querySelector("input") || {}).checked), disabled: !!(e.classList.contains("is-disabled") || (e.querySelector("input") || {}).disabled), section: sectionOf(e) }));
    const buttons = [...document.querySelectorAll("button, .el-button")].filter(vis)
      .map((b, i) => ({ i, text: t(b), disabled: !!(b.disabled || b.classList.contains("is-disabled")), section: sectionOf(b) }))
      .filter((b) => /修改|保存|提交/.test(b.text));
    return { radios, buttons };
  });

  const before = await scan();
  if (MODE === "probe") return "SIMPLE_PROBE " + JSON.stringify(before);

  // ---- apply：圆点 → 修改 → 保存（用户：理赔层页面固定只有一组修改/保存；不点提交就没事）----
  const simple = before.radios.filter((r) => r.text === "简易案件");
  if (!simple.length) return "SIMPLE_FAIL 页面上没找到「简易案件」圆点";
  if (simple.some((r) => r.checked)) return "SIMPLE_SKIP 页面上已经是简易案件";

  // 页面在不在转圈：Element 的加载遮罩、按钮上的「加载中」
  const busy = () => page.evaluate(() => {
    const shown = (e) => e.style.display !== "none" && !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    return [...document.querySelectorAll(".el-loading-mask")].some(shown) || [...document.querySelectorAll(".el-button.is-loading")].some(shown);
  });
  // 点完一个按钮：先等转圈出现（最多 2 秒，有的操作快到不转），再等它停；不设固定等待，只有 3 分钟的保底防卡死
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

  const click = (text) => page.evaluate(({ text, neverSrc }) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const never = new RegExp(neverSrc);
    const b = [...document.querySelectorAll("button, .el-button")].find((x) => vis(x) && t(x) === text && !never.test(t(x)));
    if (!b) return "没找到「" + text + "」按钮";
    if (b.disabled || b.classList.contains("is-disabled")) return "「" + text + "」按钮是灰的";
    b.click();
    return "";
  }, { text, neverSrc: NEVER.source });

  // 弹窗：带「提交/删除」的点取消，其余点确定
  const handleDialog = () => page.evaluate((neverSrc) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const never = new RegExp(neverSrc);
    const box = [...document.querySelectorAll(".el-message-box__wrapper, .el-dialog__wrapper")].find((w) => w.style.display !== "none" && w.offsetParent !== null);
    if (!box) return "";
    const btns = [...box.querySelectorAll("button")];
    const pick = (re) => btns.find((x) => re.test(t(x)));
    if (never.test(t(box))) { const c = pick(/取消|关闭|否/); if (c) c.click(); return "STOP:" + t(box).slice(0, 60); }
    const ok = pick(/^(确定|确认|是)$/);
    if (ok) ok.click();
    return ok ? "OK" : "";
  }, NEVER.source);
  const step = async (text) => {
    const r = await click(text);
    if (r) return r;
    if (!(await waitIdle())) return "点「" + text + "」后页面转了 3 分钟还没停";
    const d = await handleDialog();
    if (d.startsWith("STOP:")) return "点「" + text + "」后弹窗带提交/删除，已点取消：" + d.slice(5);
    if (d === "OK" && !(await waitIdle())) return "点「" + text + "」确认后页面转了 3 分钟还没停";
    return "";
  };

  // ① 点「简易案件」圆点
  await page.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return !!(e.offsetWidth || e.offsetHeight || r.width || r.height); };
    const el = [...document.querySelectorAll(".el-radio, label")].find((e) => vis(e) && t(e) === "简易案件");
    if (el) (el.querySelector(".el-radio__inner, input") || el).click();
  });
  await waitIdle();
  // ② 点「修改」 ③ 点「保存」——都等转圈停了再走下一步
  const e2 = await step("修改");
  if (e2) return "SIMPLE_FAIL " + e2;
  const e3 = await step("保存");
  if (e3) return "SIMPLE_FAIL 已点修改，" + e3;
  const msg = await page.evaluate(() => [...document.querySelectorAll(".el-message")].map((e) => (e.innerText || "").trim()).filter(Boolean).join(" | "));
  // 259：圆点是自己点上的，保存没成功它也是勾着的（用户批 0721：报了 SIMPLE_OK 其实没改）——刷新页面重新读一遍，服务器那边真存了才算
  await page.reload({ timeout: 90000 }).catch(() => {});
  await waitIdle();
  let after = null;
  for (let i = 0; i < 20; i++) {
    after = await scan();
    if (after.radios.length) break;
    await page.waitForTimeout(1000);
  }
  const ok = after && after.radios.some((r) => r.text === "简易案件" && r.checked);
  return (ok ? "SIMPLE_OK 刷新后核对过" : "SIMPLE_FAIL 刷新后页面不是简易案件（保存没生效）") + (msg ? " 提示：" + msg.slice(0, 80) : "");
}

let out = "";
try { out = await main(); } catch (e) { out = "SIMPLE_FAIL 出错：" + String((e && e.message) || e).slice(0, 160); }
console.log(out);
