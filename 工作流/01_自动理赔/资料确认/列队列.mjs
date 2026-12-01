// 列出资料确认工作队列里的案件号
const LIST = 'https://core.minshenglife.com/doradoClaim/weChatClaimsPay/weChatClaimsPayConfirm';
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== 'agent') continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  const page = tabs[0].label ? tx.page(tabs[0].label) : await tx.adopt(tabs[0].page);
  await page.goto(LIST, { timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(3000);
  await page.evaluate(() => { for (const b of document.querySelectorAll('button,.el-button')) if ((b.innerText || '').trim() === '查询' && b.offsetWidth) b.click(); });
  await page.waitForTimeout(3000);
  const r = await page.evaluate(() => {
    const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
    const out = [];
    for (const tb of [...document.querySelectorAll('.el-table')].filter(vis)) {
      const rows = [...tb.querySelectorAll('.el-table__body tbody tr')];
      if (rows.length) out.push(rows.map((tr) => t(tr).slice(0, 60)));
    }
    return out;
  });
  console.log(JSON.stringify(r, null, 1));
  break;
}
