/**
 * 财务查询.mjs —— 财务平台 > 收付费管理 > 资金交易清单：按保单号/业务号 + 交易起止日期查询，原样读出全部记录、全部列
 * 只点「查询」和翻页，绝不点「导出Excel」。
 * 调用：ego-browser nodejs -e "globalThis.FIN_ARGS={no:'保单号',from:'2026-12-01',to:'2026-12-01'};await import('file:///<本文件>')"
 * 输出最后一行：FIN_RESULT={"ok":true,"field":"保单号/投保单号","headers":[...],"rows":[[...]],"total":N}
 */
const A = globalThis.FIN_ARGS || {};
const LIST_URL = "https://core.minshenglife.com/lyraPay/payManage/transactionList";
const SPACE = String(A.space || "fin-bot");          // 专用空间，不和初审/付款抢
const MAX_PAGES = 10;
const no = String(A.no || "").trim();
const from = String(A.from || "").trim();
const to = String(A.to || from).trim();
const out = (obj) => { console.log("FIN_RESULT=" + JSON.stringify(obj)); process.exit(obj.ok ? 0 : 2); };
if (!no) out({ ok: false, error: "没有保单号/业务号" });

const task = await taskSpace(SPACE);
const tabs = await task.tabs();
const page = tabs.length ? (tabs[0].label ? task.page(tabs[0].label) : await task.adopt(tabs[0].page)) : await task.newPage();
await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {});
await page.waitForTimeout(2500);

// 掉登录：账号密码浏览器一般已预填，点一次「登录」再回查询页
const onLogin = () => page.evaluate(() => document.querySelectorAll("input[type=password]").length > 0);
if (await onLogin()) {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("button,.el-button")].find((x) => x.offsetWidth && (x.innerText || "").replace(/\s+/g, "") === "登录");
    if (b) b.click();
  });
  await page.waitForTimeout(6000);
  await page.goto(LIST_URL, { timeout: 90000 }).catch(() => {});
  await page.waitForTimeout(2500);
  if (await onLogin()) out({ ok: false, error: "内网没登录上" });
}

// 填条件：按表单项标签找输入框（element-ui）；日期框写文字后触发 change，组件会自己解析
async function fill(field, value) {
  return page.evaluate(([field, value, from, to]) => {
    const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, "");
    const items = [...document.querySelectorAll(".el-form-item")].filter((i) => i.offsetWidth);
    const find = (re) => items.find((i) => re.test(t(i.querySelector(".el-form-item__label"))));
    const set = (inp, v) => {
      if (!inp) return false;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      inp.focus();
      setter.call(inp, v);
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      inp.dispatchEvent(new Event("change", { bubbles: true }));
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      inp.blur();
      return true;
    };
    // 先清掉另一个号码框，免得上一轮的值带进来
    for (const re of [/保单号/, /业务号/]) { const it = find(re); if (it) set(it.querySelector("input"), ""); }
    const target = find(field === "业务号" ? /^业务号/ : /保单号/);
    if (!target) return "找不到「" + field + "」输入框";
    set(target.querySelector("input"), value);
    const fromItem = find(/交易起期/);
    const toItem = find(/交易止期/);
    if (fromItem) set(fromItem.querySelector("input"), from);
    if (toItem) set(toItem.querySelector("input"), to);
    // 起止日期如果是一个区间组件（两个输入框在同一项里）
    const range = find(/交易起期|交易日期/);
    const ins = range ? range.querySelectorAll("input") : [];
    if (ins.length === 2) { set(ins[0], from); set(ins[1], to); }
    return "";
  }, [field, value, from, to]);
}

async function search() {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("button,.el-button")].find((x) => x.offsetWidth && (x.innerText || "").replace(/\s+/g, "") === "查询");
    if (b) b.click();
  });
  // 等加载遮罩消失，最多 40 秒
  for (let i = 0; i < 80; i++) {
    await page.waitForTimeout(500);
    const busy = await page.evaluate(() => [...document.querySelectorAll(".el-loading-mask")].some((m) => m.offsetWidth && getComputedStyle(m).display !== "none"));
    if (!busy && i > 2) break;
  }
}

const readTable = () => page.evaluate(() => {
  const t = (e) => ((e && (e.innerText || e.textContent)) || "").replace(/\s+/g, " ").trim();
  const tb = [...document.querySelectorAll(".el-table")].find((e) => e.offsetWidth);
  if (!tb) return { headers: [], rows: [], total: 0, empty: "" };
  // 固定列会多出一份表，只读主表的表头和主体
  const head = tb.querySelector(".el-table__header-wrapper .el-table__header") || tb.querySelector(".el-table__header");
  const body = tb.querySelector(".el-table__body-wrapper .el-table__body") || tb.querySelector(".el-table__body");
  const headers = [...head.querySelectorAll("th")].map(t).filter((h, i, arr) => !(h === "" && i === arr.length - 1));
  const rows = [...body.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map(t).slice(0, headers.length));
  const totalText = t(document.querySelector(".el-pagination__total"));
  const total = parseInt((totalText.match(/\d+/) || ["0"])[0], 10) || rows.length;
  const empty = t(tb.querySelector(".el-table__empty-text"));
  return { headers, rows: rows.filter((r) => r.some((c) => c)), total, empty };
});

async function queryBy(field) {
  const err = await fill(field, no);
  if (err) return { error: err };
  await search();
  let first = await readTable();
  const all = [...first.rows];
  // 翻页（只点下一页）
  for (let p = 1; p < MAX_PAGES && all.length < first.total; p++) {
    const moved = await page.evaluate(() => {
      const nx = [...document.querySelectorAll(".el-pagination .btn-next")].find((b) => b.offsetWidth);
      if (!nx || nx.disabled) return false;
      nx.click();
      return true;
    });
    if (!moved) break;
    await page.waitForTimeout(1500);
    const more = await readTable();
    if (!more.rows.length) break;
    all.push(...more.rows);
  }
  return { headers: first.headers, rows: all, total: first.total, field };
}

// 先按保单号查，查不到再按业务号查（同事发来的号可能是业务号）
let r = await queryBy("保单号");
if (!r.error && r.rows.length === 0) {
  const r2 = await queryBy("业务号");
  if (!r2.error && r2.rows.length) r = r2;
}
if (r.error) out({ ok: false, error: r.error });
out({ ok: true, field: r.field === "业务号" ? "业务号" : "保单号/投保单号", headers: r.headers, rows: r.rows, total: r.total, from, to });
