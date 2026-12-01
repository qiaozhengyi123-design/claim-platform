// 诊断：资料确认详细页面里找"付款"相关文字/按钮
const spaces = await listTaskSpaces();
let page = null;
for (const s of spaces) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  const tab = tabs.find((x) => String(x.url).includes("weChatClaimsPayConfirmDetail"));
  if (tab) { page = tab.label ? tx.page(tab.label) : await tx.adopt(tab.page); break; }
}
if (!page) { console.log("NO_DETAIL_TAB"); process.exit(3); }
const r = await page.evaluate(() => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const all = [...document.querySelectorAll("button,.el-button,a,span,div,li")].filter(vis);
  const payHits = all.filter((e) => /付款|确认付|支付确认/.test(t(e)) && t(e).length < 40).map((e) => ({ tag: e.tagName, cls: String(e.className).slice(0, 60), text: t(e).slice(0, 40) }));
  // 页面标题区/顶部信息
  const head = t(document.querySelector(".el-card__header") || document.querySelector("h1,h2,.el-page-header")) || "";
  return { url: location.pathname, head: head.slice(0, 100), payHits: payHits.slice(0, 20), payCount: payHits.length, title: document.title };
});
console.log(JSON.stringify(r, null, 1));
