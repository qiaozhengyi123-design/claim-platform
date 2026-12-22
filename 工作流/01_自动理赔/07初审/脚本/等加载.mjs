/**
 * 等加载.mjs（364）：所有内网脚本共用的「等页面加载完」。
 * 用户 12-22：「不要再出现连点的情况，点了一个按钮还在加载中又点另一个按钮」——原来各脚本按死时间等（800 毫秒~3 秒），网慢就连点、读空。
 * 规矩：①点之前 await ready(pg)（页面不转圈了才点）；②点完、打开新页面、跳转之后 await waitIdle(pg)；③要读表格用 waitTable(pg, 表头)。
 * 07初审-自检.py 会查：点了内网按钮却没引这个文件的脚本报问题。
 */
const WAIT_BUDGET = 200000;   // 一个脚本里等转圈加起来的上限（一键 480 秒强停一个脚本，得给干活留时间）
const IDLE_MS = 20000;        // 圈停了、表还没行，再多等这么久才算真没有
let waited = 0;

// 在页面里跑：转不转圈 + 表里几行（needHeader 空 = 第一张看得见的表）
const LOAD_FN = (needHeader) => {
  const vis = (e) => { const cs = getComputedStyle(e); return cs.display !== "none" && cs.visibility !== "hidden" && !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length); };
  const t = (e) => ((e.innerText || e.textContent || "") + "").replace(/\s+/g, " ").trim();
  const tb = [...document.querySelectorAll(".el-table")].filter(vis).find((x) => !needHeader || [...x.querySelectorAll(".el-table__header th")].map(t).some((h) => h.includes(needHeader)));
  return {
    busy: document.readyState === "loading" || [...document.querySelectorAll(".el-loading-mask,.el-loading-spinner,.el-button.is-loading,.el-icon-loading,#nprogress .bar")].some(vis),
    rows: tb ? tb.querySelectorAll(".el-table__body tbody tr").length : 0,
  };
};
// 页面正在跳转时 evaluate 会抛错，当作还在加载
const look = (pg, h = "") => pg.evaluate(LOAD_FN, h).catch(() => ({ busy: true, rows: 0 }));

/** 点完/跳转后用：先等圈出现（最多 appear 毫秒，有的操作快到不转），再等它停（连续两次没圈）。停了 true；等到头还在转 false */
export async function waitIdle(pg, { appear = 2000, max = 90000 } = {}) {
  const t0 = Date.now();
  let idle = 0, saw = false, ok = false;
  const lim = waited < WAIT_BUDGET ? max : Math.min(max, 10000);   // 总时间花光了也不是不等，只是每次最多等 10 秒
  while (Date.now() - t0 < lim) {
    if ((await look(pg)).busy) { saw = true; idle = 0; }
    else if (++idle >= 2 && (saw || Date.now() - t0 >= appear)) { ok = true; break; }
    await pg.waitForTimeout(250);
  }
  if (saw) waited += Date.now() - t0;
  if (!ok) console.log("[等加载] 转了 " + Math.round((Date.now() - t0) / 1000) + " 秒还没停");
  return ok;
}

/** 点之前用：页面没在转圈就马上放行 */
export const ready = (pg, max) => waitIdle(pg, { appear: 0, ...(max ? { max } : {}) });

/** 等表格出行：圈停了、有行、行数两次一样才算好；圈停了 20 秒还没行 = 真没有。返回 {行, 还在加载, 见过转圈, 毫秒} */
export async function waitTable(pg, needHeader = "", max = 90000) {
  const t0 = Date.now();
  let last = -1, idle = t0, same = t0, saw = false, s = { busy: false, rows: 0 };
  while (Date.now() - t0 < max && waited + (Date.now() - t0) < WAIT_BUDGET) {
    s = await look(pg, needHeader);
    if (s.busy) { saw = true; idle = Date.now(); }
    if (s.rows !== last) { last = s.rows; same = Date.now(); }
    else if (s.rows > 0 && (!s.busy || Date.now() - same > 8000)) break;   // 表早就有行、8 秒没变：转的是页面别处的圈，不陪它等
    if (!s.busy && !s.rows && Date.now() - idle > IDLE_MS) break;
    await pg.waitForTimeout(500);
  }
  const ms = Date.now() - t0;
  waited += ms;
  return { 行: s.rows, 还在加载: s.busy, 见过转圈: saw, 毫秒: ms };
}
export const budgetLeft = () => waited < WAIT_BUDGET;

/** 列表翻到下一页并等它加载完；没有下一页返回 false */
export async function nextPage(pg) {
  await ready(pg);
  const moved = await pg.evaluate(() => {
    const b = document.querySelector(".el-pagination .btn-next");
    if (!b || b.disabled || (b.className || "").includes("is-disabled")) return false;
    b.click(); return true;
  });
  if (moved) await waitIdle(pg);
  return moved;
}

/** 列表回第 1 页：直接点页码「1」，只点一下（原来一口气连点「上一页」最多 40 下，每一下都触发一次查询） */
export async function firstPage(pg) {
  await ready(pg);
  const moved = await pg.evaluate(() => {
    const li = [...document.querySelectorAll(".el-pagination .el-pager li.number")].find((x) => (x.innerText || "").trim() === "1");
    if (!li || /(^|\s)(is-)?active(\s|$)/.test(li.className)) return false;
    li.click(); return true;
  });
  if (moved) await waitIdle(pg);
  return moved;
}
