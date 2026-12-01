// Q2 工作台验收：截图卡片 → 点卡片看结果 → 点一个案件看详情
import { mkdirSync, existsSync } from 'node:fs';

const BASE = 'http://127.0.0.1:8772';
const OUT = 'C:/Users/qzy/Desktop/智能体平台总工作区/工作区/理赔助手/自动理赔平台/工作流/01_自动理赔/资料确认/工作台';
if (!existsSync(OUT)) mkdirSync(OUT, { recursive: true });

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
  console.log('用空间 ' + s.id + ' ' + (s.name || ''));
  break;
}
if (!page) { console.log('NO_TAB'); process.exit(3); }

await page.goto(BASE + '/', { timeout: 60000 }).catch((e) => console.log('goto', String(e).slice(0, 60)));
await page.waitForTimeout(3500);

const snap = async (name) => {
  try {
    await page.screenshot({ path: OUT + '/' + name + '.png' });
    console.log('截图: ' + name);
  } catch (e) {
    console.log('截图失败 ' + name + ': ' + String(e).slice(0, 90));
  }
};

await snap('1-工作台卡片');

// 点 07 初审 卡片
const clicked = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const all = [...document.querySelectorAll('div,li,section')].filter((e) => e.offsetWidth && /07 初审|自动付款/.test(t(e)) && t(e).length < 120);
  const first = all[all.length - 1] || all[0];
  if (!first) return 'NOT_FOUND';
  first.click();
  return t(first).slice(0, 50);
});
console.log('点卡片: ' + clicked);
await page.waitForTimeout(2500);
await snap('2-结果列表');

// 点第一行案件
const detail = await page.evaluate(() => {
  const t = (e) => ((e.innerText || '') + '').replace(/\s+/g, ' ').trim();
  const rows = [...document.querySelectorAll('tr,div')].filter((e) => e.offsetWidth && /LA\d{10,}/.test(t(e)) && t(e).length < 200);
  if (!rows.length) return 'NO_ROWS';
  rows[0].click();
  return t(rows[0]).slice(0, 50);
});
console.log('点案件: ' + detail);
await page.waitForTimeout(3000);
await snap('3-案件详情');

const body = await page.evaluate(() => ((document.body.innerText || '') + '').replace(/\s+/g, ' ').slice(0, 400));
console.log('页面: ' + body);
