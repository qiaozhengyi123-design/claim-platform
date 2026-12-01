// 登录：读登录页输入框是否已预填（只判断有无、不打印内容），有值就点登录
const spaces = await listTaskSpaces();
let page = null;
for (const s of spaces) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  page = tabs[0].label ? tx.page(tabs[0].label) : await tx.adopt(tabs[0].page);
  break;
}
if (!page) { console.log("NO_TAB"); process.exit(3); }
const info = await page.evaluate(() => {
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const ins = [...document.querySelectorAll("input")].filter(vis);
  return ins.map((i) => ({ type: i.type, len: String(i.value || "").length, placeholder: i.placeholder || "" }));
});
console.log("INPUTS " + JSON.stringify(info));
const clicked = await page.evaluate(() => {
  const t = (e) => ((e.innerText || e.textContent) || "").replace(/\s+/g, "").trim();
  const btn = [...document.querySelectorAll("button,.el-button")].find((b) => b.offsetWidth && /^登录$/.test(t(b)));
  if (!btn) return false;
  btn.click();
  return true;
});
console.log("CLICKED " + clicked);
await page.waitForTimeout(6000);
const after = await page.evaluate(() => ({ url: location.pathname, title: document.title, bodyHead: ((document.body.innerText || "") + "").replace(/\s+/g, " ").slice(0, 80) }));
console.log("AFTER " + JSON.stringify(after));
