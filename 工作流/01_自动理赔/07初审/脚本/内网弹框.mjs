/**
 * 内网弹框.mjs（260）：设简易、改职业共用的「点完按钮处理弹框」。
 * 为什么单独一个文件：196 在删重复里修过「弹框外层是 fixed 定位，offsetParent 永远是 null，按它判可见就永远找不到弹框」，
 * 但设简易、改职业各抄了一份老写法没跟着改，用户 12-14 看到保存后的确认框（电话与其他客户相同，请确认）没人点、保存没生效。
 * 以后内网写操作的弹框都走这里，改一处全生效；07初审-自检.py 会查有没有脚本又按 offsetParent 判弹框。
 *
 * confirmDialogs(page, never)：
 *   等弹框（没弹过最多等 firstWaitMs），一个接一个处理，直到连续 quietMs 没新弹框：
 *   框里文字带 never（提交/删除）→ 点取消，返回 stop；否则点「确定/确认/是」。
 *   返回 { seen: [每个点过确定的框的前 40 字], stop?: 文字, stuck?: 文字 }
 */
import { waitIdle } from "./等加载.mjs";   // 364
export async function confirmDialogs(page, never, { firstWaitMs = 3000, quietMs = 1500, max = 6 } = {}) {
  const seen = [];
  const t0 = Date.now();
  let last = 0;
  while (seen.length < max) {
    const d = await page.evaluate((neverSrc) => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
      const shown = (w) => { const cs = getComputedStyle(w); return cs.display !== "none" && cs.visibility !== "hidden" && w.getClientRects().length > 0; };
      const hasBtn = (w) => [...w.querySelectorAll("button")].some((x) => /^(确定|确认|是|取消|否)$/.test(t(x)));
      const boxes = [...document.querySelectorAll(".el-message-box__wrapper, .el-dialog__wrapper")].filter((w) => shown(w) && hasBtn(w));
      if (!boxes.length) return "";
      const z = (w) => Number(getComputedStyle(w).zIndex) || 0;
      const box = boxes.sort((a, b) => z(b) - z(a))[0];   // 叠了几层就先点最上面的
      const btns = [...box.querySelectorAll("button")];
      const pick = (re) => btns.find((x) => re.test(t(x)));
      if (new RegExp(neverSrc).test(t(box))) { const c = pick(/^(取消|关闭|否)$/); if (c) c.click(); return "STOP:" + t(box).slice(0, 60); }
      const ok = pick(/^(确定|确认|是)$/);
      if (!ok) return "STUCK:" + t(box).slice(0, 60);
      ok.click();
      return "OK:" + t(box).slice(0, 40);
    }, never.source);
    if (d.startsWith("STOP:")) return { seen, stop: d.slice(5) };
    if (d.startsWith("STUCK:")) return { seen, stuck: d.slice(6) };
    if (d.startsWith("OK:")) { seen.push(d.slice(3)); await waitIdle(page, { appear: 800 }); last = Date.now(); continue; }  // 等关框动画、转圈都停了再看下一个框，别连点（364）
    if (last ? Date.now() - last > quietMs : Date.now() - t0 > firstWaitMs) break;
    await page.waitForTimeout(300);
  }
  return { seen };
}
