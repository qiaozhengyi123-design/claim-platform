// R1：资金交易清单页摸底 —— 看查询条件、结果列、抓 XHR
const URL0 = 'https://core.minshenglife.com/lyraPay/payManage/transactionList';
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

// 抓 XHR
try {
  await page.cdp('Network.enable');
} catch (e) { console.log('cdp fail ' + String(e).slice(0, 60)); }

await page.goto(URL0, { timeout: 60000 }).catch((e) => console.log('goto ' + String(e).slice(0, 60)));
await page.waitForTimeout(4000);

const info = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const labels = [...document.querySelectorAll('.el-form-item__label,label')].filter(vis).map(t).filter(Boolean);
  const inputs = [...document.querySelectorAll('input,textarea,select')].filter(vis).map((i) => ({ ph: i.placeholder || '', type: i.type, val: String(i.value || '').slice(0, 12) }));
  const btns = [...document.querySelectorAll('button,.el-button')].filter(vis).map(t).filter(Boolean);
  const heads = [...document.querySelectorAll('.el-table__header th')].filter(vis).map(t).filter(Boolean);
  return { url: location.pathname, title: document.title.slice(0, 30), labels: labels.slice(0, 30), inputs: inputs.slice(0, 20), buttons: btns.slice(0, 20), heads: heads.slice(0, 30) };
});
console.log(JSON.stringify(info, null, 1));

// 点一次查询，抓请求
const clicked = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, '').trim();
  const b = [...document.querySelectorAll('button,.el-button')].find((x) => x.offsetWidth && /查询|搜索/.test(t(x)));
  if (!b) return false;
  b.click();
  return true;
});
console.log('点查询: ' + clicked);
await page.waitForTimeout(4000);

// 收集请求
const evs = page.events ? page.events() : [];
const urls = [];
for (const e of evs) {
  if (e.method === 'Network.requestWillBeSent' && e.params && e.params.request) {
    const u = e.params.request.url || '';
    if (u.includes('/api/') || u.includes('lyra') || u.includes('pay')) {
      urls.push({ url: u.slice(0, 200), method: e.params.request.method, postData: String((e.params.request.postData || '')).slice(0, 300) });
    }
  }
}
console.log('请求数: ' + urls.length);
for (const u of urls.slice(-12)) console.log(JSON.stringify(u));
