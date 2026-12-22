/**
 * 07初审-回列表.mjs
 * 收尾：把 agent 空间里的页签导航回 07 初审列表，保证下一案还能从列表按立案号找。
 * 不新开页；不操作空间 0（用户自己的上下文）。
 */
import { waitIdle } from "./等加载.mjs";   // 364
const LIST_URL = "https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove";
let fixed = 0, checked = 0;
for (const s of await listTaskSpaces()) {
  if (s.id === 0) continue;
  if (s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
  let t = null;
  try { t = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await t.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  checked++;
  const listTab = tabs.find((x) => String(x.url).includes("firstApprove") && !String(x.url).includes("Detail"));
  if (listTab) continue;
  try {
    const pg = tabs[0].label ? t.page(tabs[0].label) : await t.adopt(tabs[0].page);
    await pg.goto(LIST_URL, { timeout: 60000 }).catch(() => {});
    await waitIdle(pg);
    fixed++;
  } catch { /* 跳过不可用页 */ }
}
console.log("BACK_TO_LIST fixed=" + fixed + " spaces=" + checked);
