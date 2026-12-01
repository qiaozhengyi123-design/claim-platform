// Q4：点开「财务平台」菜单，dump 子菜单
let page = null;
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== 'agent') continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  const t = tabs[0];
  page = t.label ? tx.page(t.label) : await tx.adopt(t.page);
  break;
}
if (!page) { console.log('NO_TAB'); process.exit(3); }
const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
// 点财务平台
const clicked = await page.evaluate(() => {
  const tx = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const m = [...document.querySelectorAll('.menu-wrapper, div, li')].find((e) => e.offsetWidth && tx(e) === '财务平台');
  if (!m) return false;
  m.click();
  return true;
});
console.log('点财务平台: ' + clicked);
await page.waitForTimeout(3000);
const r = await page.evaluate(() => {
  const tx = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const menus = [...document.querySelectorAll('*')].filter((e) => vis(e) && e.children.length === 0 && tx(e) && tx(e).length < 30);
  const texts = [...new Set(menus.map((e) => tx(e)))];
  return { url: location.pathname, texts: texts.slice(0, 80) };
});
console.log(JSON.stringify(r, null, 1));
