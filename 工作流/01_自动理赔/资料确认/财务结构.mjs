// R1：资金交易清单页结构（不抓 XHR，只 dump 页面）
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
  break;
}
if (!page) { console.log('NO_TAB'); process.exit(3); }
await page.goto(URL0, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(4000);
const info = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const labels = [...document.querySelectorAll('.el-form-item__label')].filter(vis).map(t).filter(Boolean);
  const btns = [...document.querySelectorAll('button,.el-button')].filter(vis).map(t).filter(Boolean);
  const heads = [...document.querySelectorAll('.el-table__header th')].filter(vis).map(t).filter(Boolean);
  // radio/checkbox 选项文字
  const opts = [...document.querySelectorAll('.el-radio,.el-checkbox')].filter(vis).map(t).filter((x) => x && x.length < 20);
  return { url: location.pathname, labels, btns, heads, opts: [...new Set(opts)].slice(0, 40) };
});
console.log(JSON.stringify(info, null, 1));
