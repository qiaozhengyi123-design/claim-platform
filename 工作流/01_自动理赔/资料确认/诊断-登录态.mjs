// 诊断：导航到资料确认列表页，判断是否已登录
const LIST = "https://core.minshenglife.com/doradoClaim/weChatClaimsPay/weChatClaimsPayConfirm";
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  const page = tabs[0].label ? tx.page(tabs[0].label) : await tx.adopt(tabs[0].page);
  await page.goto(LIST, { timeout: 60000 }).catch((e) => console.log("goto err", String(e).slice(0, 80)));
  await page.waitForTimeout(4000);
  const r = await page.evaluate(() => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
    const hasLogin = !!document.querySelector("input[type=password]") || /登录|登陆/.test(t(document.body).slice(0, 300));
    const hasTable = !!document.querySelector(".el-table");
    const hasQuery = [...document.querySelectorAll("button,.el-button")].some((b) => t(b) === "查询");
    return { url: location.pathname, hasLogin, hasTable, hasQuery, bodyHead: t(document.body).slice(0, 120) };
  });
  console.log(JSON.stringify({ space: s.id, name: s.name, ...r }));
  break;
}
