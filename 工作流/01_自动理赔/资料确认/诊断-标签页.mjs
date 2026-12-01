// 诊断：列出所有 agent 空间的标签页 URL，看是否跳到登录页
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  let tx = null;
  try { tx = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await tx.tabs(); } catch { continue; }
  console.log(JSON.stringify({ space: s.id, name: s.name, tabs: tabs.map((t) => ({ label: t.label, url: String(t.url).slice(0, 150) })) }));
}
