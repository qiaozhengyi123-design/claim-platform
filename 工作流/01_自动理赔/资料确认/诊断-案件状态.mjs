// 诊断：查询资料确认列表，看 270467 还在不在工作队列/共享池
const LIST = "https://core.minshenglife.com/doradoClaim/weChatClaimsPay/weChatClaimsPayConfirm";
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  const page = tabs[0].label ? tx.page(tabs[0].label) : await tx.adopt(tabs[0].page);
  await page.goto(LIST, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(4000);
  await page.evaluate(() => { for (const b of document.querySelectorAll("button,.el-button")) if ((b.innerText || "").trim() === "查询" && b.offsetWidth) b.click(); });
  await page.waitForTimeout(4000);
  const r = await page.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
    const out = [];
    for (const tb of [...document.querySelectorAll(".el-table")].filter(vis)) {
      const c = tb.closest(".el-card") || tb.parentElement;
      let title = "";
      let p = tb;
      for (let i = 0; i < 4 && p; i++) { p = p.parentElement; if (p) { const h = p.querySelector(".el-card__header"); if (h) { title = t(h); break; } } }
      const heads = [...tb.querySelectorAll(".el-table__header th")].map(t);
      const rows = [...tb.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t));
      out.push({ title, rowCount: rows.length, rows: rows.map((r) => r.slice(0, 5)) });
    }
    return out;
  });
  console.log(JSON.stringify({ space: s.id, tables: r }, null, 1));
  break;
}
