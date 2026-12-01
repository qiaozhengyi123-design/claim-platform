// 观察器：轮询资料确认页面，记录 URL/弹窗/提示/对话框变化（用户手动操作时用）
const spaces = await listTaskSpaces();
let page = null;
for (const s of spaces) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  page = tabs[0].label ? tx.page(tabs[0].label) : await tx.adopt(tabs[0].page);
  break;
}
if (!page) { console.log("NO_TAB"); process.exit(3); }
console.log("WATCH_START " + new Date().toISOString());
let last = "";
const t0 = Date.now();
while (Date.now() - t0 < 600000) {
  let s = null;
  try {
    s = await page.evaluate(() => {
      const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
      const vis = (e) => !!(e.offsetWidth || e.offsetHeight);
      const box = [...document.querySelectorAll(".el-message-box")].filter(vis).pop();
      const dlg = [...document.querySelectorAll(".el-dialog__wrapper")].filter(vis).pop();
      const msg = [...document.querySelectorAll(".el-message,.el-notification")].map((e) => t(e)).join(" | ");
      return {
        url: location.pathname + (location.search ? location.search.slice(0, 50) : ""),
        title: document.title.slice(0, 30),
        box: box ? t(box).slice(0, 120) : "",
        dialog: dlg ? t(dlg.querySelector(".el-dialog__title") || dlg).slice(0, 60) : "",
        msg: msg.slice(0, 120),
      };
    });
  } catch (e) { s = { err: String(e).slice(0, 60) }; }
  const key = JSON.stringify(s);
  if (key !== last) {
    console.log(new Date().toISOString().slice(11, 19) + " " + key);
    last = key;
  }
  await new Promise((r) => setTimeout(r, 800));
}
console.log("WATCH_END");
