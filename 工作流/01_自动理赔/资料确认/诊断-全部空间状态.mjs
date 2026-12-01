// 检查所有 agent 空间的资料确认列表，看 270467 还在不在
const LIST = "https://core.minshenglife.com/doradoClaim/weChatClaimsPay/weChatClaimsPayConfirm";
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  const page = tabs[0].label ? tx.page(tabs[0].label) : await tx.adopt(tabs[0].page);
  try {
    await page.goto(LIST, { timeout: 60000 });
    await page.waitForTimeout(3500);
    await page.evaluate(() => { for (const b of document.querySelectorAll("button,.el-button")) if ((b.innerText || "").trim() === "查询" && b.offsetWidth) b.click(); });
    await page.waitForTimeout(3500);
    const r = await page.evaluate(() => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
      const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
      return [...document.querySelectorAll(".el-table")].filter(vis).map((tb) => ({
        rows: [...tb.querySelectorAll(".el-table__body tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t).slice(0, 3)),
      }));
    });
    console.log(JSON.stringify({ space: s.id, name: s.name, tables: r }));
  } catch (e) {
    console.log(JSON.stringify({ space: s.id, name: s.name, err: String(e).slice(0, 60) }));
  }
}
