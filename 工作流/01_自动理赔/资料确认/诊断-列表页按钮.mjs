// 诊断：返回资料确认列表页，dump 表格操作列/工具栏按钮，找"付款确认"
const spaces = await listTaskSpaces();
let page = null;
for (const s of spaces) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  const tab = tabs.find((x) => String(x.url).includes("weChatClaimsPay"));
  if (tab) { page = tab.label ? tx.page(tab.label) : await tx.adopt(tab.page); break; }
}
if (!page) { console.log("NO_TAB"); process.exit(3); }
const LIST = "https://core.minshenglife.com/doradoClaim/weChatClaimsPay/weChatClaimsPayConfirm";
await page.goto(LIST, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(4000);
const r = await page.evaluate(() => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
  const tables = [...document.querySelectorAll(".el-table")].filter(vis);
  const rows = tables.map((tb) => {
    const heads = [...tb.querySelectorAll(".el-table__header th")].map(t);
    const trs = [...tb.querySelectorAll(".el-table__body tbody tr")];
    return { heads: heads.slice(0, 6), rowCount: trs.length, firstRow: trs[0] ? [...trs[0].querySelectorAll("td")].map(t) : [] };
  });
  const btns = [...document.querySelectorAll("button,.el-button")].filter(vis).map((b) => t(b)).filter(Boolean);
  const payHits = [...document.querySelectorAll("button,.el-button,a,span")].filter(vis).filter((e) => /付款/.test(t(e))).map((e) => ({ tag: e.tagName, text: t(e).slice(0, 30), cls: String(e.className).slice(0, 50) }));
  return { url: location.pathname, tables: rows, buttons: btns.slice(0, 40), payHits: payHits.slice(0, 10) };
});
console.log(JSON.stringify(r, null, 1));
