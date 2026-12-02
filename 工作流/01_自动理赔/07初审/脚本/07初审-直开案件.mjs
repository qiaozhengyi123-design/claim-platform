/**
 * 07初审-直开案件.mjs
 * 列表里找不到案件时，用已知行数据（客户号/扫描日期/机构/人员）直接导航详情页。
 * 参数：_请求-直开.json {case_no, customer_no, scan_time, scan_org, scan_operator}
 * 只读：只导航 + 校验立案号。
 */
import { readFile } from "node:fs/promises";

const REQ = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比/_请求-直开.json";
const DETAIL_BASE = "https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApproveDetail";
const LIST_URL = "https://core.minshenglife.com/doradoClaim/claimCase/caseAccepting/firstApprove";
const req = JSON.parse(await readFile(REQ, "utf8"));
const CASE = String(req.case_no || "").trim();
if (!CASE) { console.log("NO_CASE_NO"); process.exit(2); }

let page = null;
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰
  let t = null;
  try { t = await taskSpace(s.id); } catch { continue; }
  let tabs = [];
  try { tabs = await t.tabs(); } catch { continue; }
  if (!tabs.length) continue;
  const pg = tabs[0].label ? t.page(tabs[0].label) : await t.adopt(tabs[0].page);
  if (pg) { page = pg; break; }
}
if (!page) {
  const t = await taskSpace("07初审-自动");
  const tabs = await t.tabs();
  page = tabs.length ? (tabs[0].label ? t.page(tabs[0].label) : await t.adopt(tabs[0].page)) : await t.newPage();
}
const home = {
  customerno: String(req.customer_no || "").trim(),
  issavedetail: "1",
  scandate: String(req.scan_time || "").trim(),
  scanmngcom: String(req.scan_org || "").trim(),
  scanoperator: String(req.scan_operator || "").trim(),
  rgtno: CASE,
  addActionFlag: 0,
};
const url = DETAIL_BASE + "?queryHome=" + encodeURIComponent(Buffer.from(JSON.stringify(home), "utf8").toString("base64")) + "&navtabs=true";
await page.goto(url, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2500);
let got = "";
for (let i = 0; i < 25; i++) {
  got = await page.evaluate(() => {
    const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
    for (const it of document.querySelectorAll(".el-form-item")) {
      const lab = it.querySelector(".el-form-item__label");
      if (!lab || t(lab).replace(/[:：]$/, "") !== "立案号") continue;
      const inp = it.querySelector("input,textarea");
      return inp ? (inp.value || "") : "";
    }
    return "";
  });
  if (got.includes(CASE)) break;
  await page.waitForTimeout(600);
}
console.log(got.includes(CASE) ? ("DETAIL_OK=" + CASE) : ("DETAIL_MISMATCH=" + got));
process.exit(got.includes(CASE) ? 0 : 7);
