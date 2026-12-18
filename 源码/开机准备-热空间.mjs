// 开机准备：把各模块要用到的 ego lite 任务空间先建好（没建就建），省得模块第一轮才等空间。
// 结果写到 数据\开机准备-热空间.txt，供 开机准备.ps1 记日志。
import { writeFile } from "node:fs/promises";
const OUT = "C:/Users/qzy/Desktop/智能体平台总工作区/工作区/理赔助手/自动理赔平台/数据/开机准备-热空间.txt";
const names = ["07初审-自动", "autopay-zlqr", "fin-bot", "内网查采集", "全自动-案件读取"];
const lines = [];
for (const n of names) {
  try {
    const t = await taskSpace(n);
    let tabs = 0;
    try { tabs = (await t.tabs()).length; } catch {}
    lines.push("WARM OK " + n + " id=" + (t && t.id) + " tabs=" + tabs);
  } catch (e) {
    lines.push("WARM ERR " + n + " " + String(e).slice(0, 120));
  }
}
await writeFile(OUT, lines.join("\n"), "utf8");
console.log(lines.join(" ; "));
process.exit(0);
