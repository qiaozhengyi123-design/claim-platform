// 内网登录：打开首页，点登录（账号密码通常已预填）
const LOGIN_URL = 'https://core.minshenglife.com/';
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
  console.log('用空间 ' + s.id + '（' + s.name + '）的 ' + (t.label || 'tab'));
  break;
}
if (!page) { console.log('NO_TAB'); process.exit(3); }
await page.goto(LOGIN_URL, { timeout: 60000 }).catch((e) => console.log('goto err', String(e).slice(0, 60)));
await page.waitForTimeout(3000);
const before = await page.evaluate(() => {
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const ins = [...document.querySelectorAll('input')].filter(vis).map((i) => ({ type: i.type, len: String(i.value || '').length, ph: i.placeholder || '' }));
  const btn = [...document.querySelectorAll('button,.el-button')].filter(vis).map((b) => (b.innerText || '').replace(/\s+/g, '')).filter(Boolean);
  return { url: location.pathname, ins, btn, body: ((document.body.innerText || '') + '').replace(/\s+/g, ' ').slice(0, 80) };
});
console.log('页面: ' + JSON.stringify(before));
if (before.body.includes('用户登录') || before.btn.includes('登录')) {
  const clicked = await page.evaluate(() => {
    const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, '').trim();
    const b = [...document.querySelectorAll('button,.el-button')].find((x) => x.offsetWidth && t(x) === '登录');
    if (!b) return false;
    b.click();
    return true;
  });
  console.log('点登录: ' + clicked);
  await page.waitForTimeout(6000);
  const after = await page.evaluate(() => ({ url: location.pathname, body: ((document.body.innerText || '') + '').replace(/\s+/g, ' ').slice(0, 60) }));
  console.log('登录后: ' + JSON.stringify(after));
} else {
  console.log('已经是登录态');
}
