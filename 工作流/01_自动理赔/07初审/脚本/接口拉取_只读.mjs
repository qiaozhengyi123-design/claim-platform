/**
 * 07初审 · 接口拉取（只读，被动监听）
 *
 * 做法：找到已打开的初审详情页，开 CDP 网络监听后原地刷新一次，
 * 把页面自己发出的 5 个接口响应原样存成「接口包」，交给 接口对比.py 打分。
 * 不自己拼请求、不伪造签名，只记录页面本来就会收到的数据。
 *
 * 说明（2026-11-30 DSH 改）：ego 的 page 对象没有 on("response")，
 * 只有 cdp() + events()。所以这里改成：
 *   page.cdp("Network.enable") → 刷新 → 循环 page.events() 取 Network.responseReceived
 *   → 用 page.cdp("Network.getResponseBody") 拿响应体。
 *
 * 前提：先用 07初审-打开案件.mjs 打开目标案件。
 * 参数：环境变量 EGO_CASE_NO 或 _请求-打开案件.json {case_no}
 * 输出：原始\案件-<立案号>\接口包-<立案号>.json
 * 退出码：0 成功；2 无案件号；3 找不到详情页；4 浏览器不支持 CDP 网络监听；5 一个接口都没抓到
 */
import { writeFile, readFile, mkdir, copyFile, constants } from "node:fs/promises";

const BASE = "C:/Users/qzy/Desktop/智能体平台总工作区/保单层与理赔层信息对比";
const REQ = BASE + "/_请求-打开案件.json";
const WAIT_MS = Number(process.env.EGO_API_WAIT_MS || 12000);
const log = (...a) => console.log("[接口拉取]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 接口路径片段 → 接口包里的键名（见 内网地图/理赔核心接口与字典.md 第八节）
const WANT = {
  "/register/registerinit": "registerDetail",
  "/scan/queryScanDetail": "scanDetail",
  "/llrelation/queryAppntAndInsured": "relation",
  "/comprehensivequerybutton/policylist": "policies", // 可选：详情页一般不发，不等它
  "/Image/queryImage": "images",
};

let CASE = String(process.env.EGO_CASE_NO || "").trim();
try {
  const req = JSON.parse(await readFile(REQ, "utf8"));
  if (req && req.case_no) CASE = String(req.case_no).trim();
} catch { /* 无请求文件 */ }
if (!CASE) { console.log("NO_CASE_NO"); process.exit(2); }

const homeText = (u) => {
  try {
    const m = String(u).match(/queryHome=([^&]+)/);
    return m ? Buffer.from(decodeURIComponent(m[1]), "base64").toString("utf8") : "";
  } catch { return ""; }
};

let detail = null;
for (const s of await listTaskSpaces()) {
  if (s.id === 0 || s.ownership !== "agent") continue;
  if (["autopay-zlqr", "fin-bot"].includes(String(s.name || ""))) continue; // 自动付款、财务机器人的专用空间，初审不碰 // 空间 0 是用户自己的浏览器，绝不操作
  let t = null, tabs = [];
  try { t = await taskSpace(s.id); tabs = await t.tabs(); } catch { continue; }
  const hit = tabs.find((x) => String(x.url).includes("firstApproveDetail") && homeText(x.url).includes(CASE));
  if (hit) { detail = hit.label ? t.page(hit.label) : await t.adopt(hit.page); break; }
}
if (!detail) { console.log("NO_DETAIL_FOR_CASE"); process.exit(3); }

// ego 页面对象必须是 cdp + events 这一套
if (typeof detail.cdp !== "function" || typeof detail.events !== "function") {
  console.log("NO_CDP_OR_EVENTS");
  process.exit(4);
}

// 必需接口：缺了就判失败重刷；policies 详情页通常不请求，抓到算赚到（011 反馈 5/5 件都没有）
const NEED = Object.values(WANT).filter((k) => k !== "policies");
const bundle = { 采集时间: new Date().toISOString(), 来源: "详情页被动监听(CDP)" };

const seenPaths = new Set();
async function drain() {
  let evs = [];
  try { evs = await detail.events(); } catch { return; }
  if (!Array.isArray(evs)) return;
  for (const e of evs) {
    if (!e || e.method !== "Network.responseReceived") continue;
    const url = String(e.params?.response?.url || "");
    const m = url.match(/\/(aclaim|contract)\/[^?]*/);
    if (m) seenPaths.add(m[0]);   // 只记路径，失败时打印出来排查
    const key = Object.entries(WANT).find(([path]) => url.includes(path))?.[1];
    if (!key || bundle[key]) continue;
    try {
      const body = await detail.cdp("Network.getResponseBody", { requestId: e.params.requestId }, { timeout: 8000 });
      const text = body?.body || "";
      if (!text) continue;
      bundle[key] = JSON.parse(text);
    } catch { /* 单个接口拿不到不影响其他 */ }
  }
}

try {
  await detail.cdp("Network.enable");
} catch (e) {
  console.log("NO_CDP_OR_EVENTS " + String(e).slice(0, 120));
  process.exit(4);
}
await detail.events(); // 清空旧缓冲

// 刷新一次没抓到任何必需接口（011 反馈 3/10 件），再刷一次
for (let attempt = 1; attempt <= 2; attempt++) {
  await detail.reload({ timeout: 30000 }).catch(() => {});
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline && NEED.some((k) => !bundle[k])) {
    await drain();
    await sleep(500);
  }
  await drain(); // 最后一次补齐
  // 立案详情/关系/影像三个核心接口齐了才算成（013 反馈：有一件只抓到 scanDetail 却没重试）
  if (["registerDetail", "relation", "images"].every((k) => bundle[k])) break;
  log("第 " + attempt + " 次刷新没抓到接口，重试");
}

const got = Object.values(WANT).filter((k) => bundle[k]);
const lost = Object.values(WANT).filter((k) => !bundle[k]);
if (!got.length) {
  console.log("NO_API_CAPTURED url=" + String(await detail.url().catch(() => "")).split("?")[0] + " seen=" + [...seenPaths].slice(0, 15).join(","));
  process.exit(5);
}

const dir = BASE + "/原始/案件-" + CASE;
await mkdir(dir, { recursive: true });
const file = dir + "/接口包-" + CASE + ".json";
const first = dir + "/首次接口包-" + CASE + ".json";   // 437：第一次拉到的留一份不覆盖（人改之前的样子），结案后和 改前改后.py 比
await copyFile(file, first, constants.COPYFILE_EXCL).catch(() => {});   // 已经有老接口包、还没留过的，留老的那份
await writeFile(file, JSON.stringify(bundle, null, 1), "utf8");
if (!lost.length) await copyFile(file, first, constants.COPYFILE_EXCL).catch(() => {});
log("saved " + file);
console.log("API_OK=" + CASE + " got=" + got.join(",") + (lost.length ? " missing=" + lost.join(",") : ""));
