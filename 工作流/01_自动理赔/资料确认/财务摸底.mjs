// Q4 财务摸底：打开内网首页，dump 菜单和财务相关入口
const espaces = await listTaskSpaces();
let page = null;
for (const s of espaces) {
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
await page.goto('https://core.minshenglife.com/home', { timeout: 60000 }).catch((e) => console.log('goto', String(e).slice(0, 60)));
await page.waitForTimeout(3500);
const r = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  // 找所有可点的菜单项/链接
  const items = [...document.querySelectorAll('a,li,div[class*=menu],span,button')].filter((e) => vis(e) && /财务|付款|结算|退票|赔款|资金/.test(t(e)) && t(e).length < 40);
  const uniq = [];
  const seen = new Set();
  for (const e of items) {
    const s = t(e);
    if (!seen.has(s)) { seen.add(s); uniq.push({ text: s, tag: e.tagName, cls: String(e.className).slice(0, 50) }); }
  }
  return { url: location.pathname, body: t(document.body).slice(0, 200), hits: uniq.slice(0, 30) };
});
console.log(JSON.stringify(r, null, 1));
