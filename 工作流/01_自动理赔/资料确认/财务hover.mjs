// R1 财务摸底：hover 财务平台展开菜单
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
  console.log('空间 ' + s.id + ' ' + (s.name || ''));
  break;
}
if (!page) { console.log('NO_TAB'); process.exit(3); }
await page.goto('https://core.minshenglife.com/home', { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(3000);
// hover 财务平台
const box = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const el = [...document.querySelectorAll('.menu-wrapper,div,li,a')].find((e) => e.offsetWidth && t(e) === '财务平台');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
});
console.log('财务平台位置: ' + JSON.stringify(box));
if (box) {
  await page.mouse.move(box.x, box.y);
  await page.waitForTimeout(1500);
  await page.mouse.move(box.x + 5, box.y + 2);
  await page.waitForTimeout(2500);
}
const r = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  // 所有可见的、像菜单项的小文本
  const items = [...document.querySelectorAll('li,a,div,span')].filter((e) => vis(e) && t(e) && t(e).length <= 20 && e.children.length === 0);
  const texts = [...new Set(items.map((e) => t(e)))];
  return { url: location.pathname, texts: texts.slice(0, 120) };
});
console.log(JSON.stringify(r, null, 1));
