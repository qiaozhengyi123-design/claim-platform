/**
 * 07 初审 · 接口适配层（只读）
 *
 * 作用：把内网接口返回的 JSON 映射成「规则引擎.compare(payload)」需要的 payload 结构。
 * 定位：最小的胶水层，不重构任何规则，只做字段搬家 + 缺字段标记。
 *
 * 数据来源（见 内网地图/理赔核心接口与字典.md 第八节）：
 *   registerinit        → 立案详情（出险人姓名/证件/职业/地址/关系）
 *   queryScanDetail     → 扫描概况（案件状态 rgtstate、案件类型 casetypes、出险原因 reasoncodes）
 *   policylist          → 保单列表（contno / appntno / insuredno / cvalidate / appflag）
 *   queryAppntAndInsured→ 投保人与被保人关系
 *   queryImage          → 影像清单（subTypeName 即影像类别名）
 *
 * 用法：
 *   import { adapt } from "./接口适配_只读.mjs";
 *   const payload = adapt({ registerDetail, scanDetail, policies, relation, images });
 *
 * 自测：node 接口适配_只读.mjs --selftest
 *   —— 用完全虚构的模拟 JSON 跑一遍，不读取任何真实数据。
 */

const P = "（待核）";

/** 取第一个非空值 */
function pick(obj, keys, fallback = P) {
  for (const k of keys) {
    const v = obj && obj[k];
    if (v !== undefined && v !== null && v !== "") return v;
  }
  return fallback;
}

/**
 * 把 5 类接口响应映射成规则引擎的 payload。
 * @param {object} api  形如 { registerDetail, scanDetail, policies, relation, images }
 * @returns {object} 规则引擎 payload
 */
export function adapt(api = {}) {
  const reg = (api.registerDetail && api.registerDetail.data && api.registerDetail.data.registerInfoDTO) || {};
  const scan = (api.scanDetail && api.scanDetail.data) || {};
  const policies = (api.policies && api.policies.data) || [];
  const relation = (api.relation && api.relation.data) || [];
  const images = (api.images && api.images.data && api.images.data.subInfo) || [];

  const missing = [];

  // ---- 案件信息 ----
  const caseInfo = {
    立案号: pick(reg, ["rgtno"], pick(scan, ["rgtno"])),
    出险人: pick(reg, ["rgtantname"], pick(scan, ["customername"])),
    证件类型: pick(reg, ["rgtidtype"], pick(scan, ["customeridtype"])),
    证件号码: pick(reg, ["rgtidno"], pick(scan, ["customeridno"])),
    出生日期: pick(reg, ["rgtbirthday"], pick(scan, ["custbirthday"])),
    性别: pick(reg, ["rgtantsex"], pick(scan, ["customersex"])),
    职业: pick(reg, ["rgtoccupation"], pick(scan, ["occupation"])),
    联系电话: pick(reg, ["rgtantphone", "rgtantmobile"], pick(scan, ["phone"])),
    地址: [pick(reg, ["rgtprovince"], ""), pick(reg, ["rgtcity"], ""), pick(reg, ["rgtcounty"], ""), pick(reg, ["rgtstreet"], "")].filter(Boolean).join("") || P,
    事故日期: pick(reg, ["rgtdate"], pick(scan, ["applicationdate"])),
    管理机构: pick(reg, ["mngcom"], pick(scan, ["mngcom"])),
  };

  // ---- 保单层 ----
  const 保单层 = policies.map((p) => ({
    保单号: p.contno || P,
    投保人: p.appntno || P,
    被保人: p.insuredno || P,
    生效日: p.cvalidate || P,
    保单状态: p.appflag || P,
    管理机构: p.managecom || P,
    销售渠道: p.salechnl || P,
  }));

  // ---- 客户信息补充（关系）----
  const rel0 = relation[0] || {};
  const 客户信息补充 = {
    投保人是否被保险人: rel0.appntno && rel0.insuredno && rel0.appntno === rel0.insuredno ? "是" : rel0.appntno ? "否" : P,
    投保人与被保人关系: pick(rel0, ["relationtoappnt1", "relationtoappnt2"]),
    保单号: pick(rel0, ["contno"]),
  };

  // ---- 影像清单 ----
  const 影像类别 = [...new Set(images.map((i) => i.subTypeName).filter(Boolean))];

  // ---- 规则输入（接口给不了的，明确记待核）----
  const 规则输入 = {
    自付金额: api.selfPayAmount != null ? api.selfPayAmount : P,
    工作单位: api.workUnit != null ? api.workUnit : P,
    户口本首页: 影像类别.some((x) => /户口/.test(x)) ? "有" : P,
    孩子本人页: 影像类别.some((x) => /户口/.test(x)) ? "有" : P,
    出生证明: 影像类别.some((x) => /出生/.test(x)) ? "有" : P,
    情况说明: 影像类别.some((x) => /说明/.test(x)) ? "有" : P,
  };
  for (const [k, v] of Object.entries(规则输入)) if (v === P) missing.push(k);

  // ---- 理赔层（事件表）：详情页未经本次采集，留空并由结构规则记缺项 ----
  const 理赔层 = [];

  return {
    元信息: {
      适配版本: "008-1",
      适配时间: new Date().toISOString(),
      说明: "由接口 JSON 映射生成；待核字段表示接口未提供，需补采或人工确认",
    },
    案件信息: caseInfo,
    保单层,
    理赔层,
    客户信息补充,
    影像: { 类别: 影像类别, 条数: images.length },
    规则输入,
    待核字段: missing,
    数据缺口: [
      ...(理赔层.length === 0 ? ["理赔层事件表：本次未采集，需从详情页『事件』表或 EDI 事件接口补"] : []),
      ...(规则输入.自付金额 === P ? ["自付金额：07 初审页不含该字段"] : []),
      ...(规则输入.工作单位 === P ? ["工作单位：接口无该字段"] : []),
    ],
  };
}

/** 自测用的虚构样例（全部是假数据） */
const MOCK = {
  registerDetail: { code: "0", message: "成功", data: { registerInfoDTO: {
    rgtno: "LA0000000000000001", rgtantname: "张三", rgtantsex: "男", rgtbirthday: "1990-01-01",
    rgtoccupation: "一般学生", rgtidtype: "居民身份证", rgtidno: "110101199001010000",
    rgtantphone: "13800000000", rgtprovince: "河南省", rgtcity: "洛阳市", rgtcounty: "偃师区", rgtstreet: "某村1号",
    rgtdate: "2026-11-01", mngcom: "864103",
  } } },
  scanDetail: { code: "0", data: { rgtno: "LA0000000000000001", customername: "张三", rgtstate: "初审中", casetypes: [], reasoncodes: [] } },
  policies: { code: "0", data: [ { contno: "0000000000000001", appntno: "C0001", insuredno: "C0001", cvalidate: "2020-01-01", appflag: "1", managecom: "864103", salechnl: "个险" } ] },
  relation: { code: "0", data: [ { contno: "0000000000000001", appntno: "C0001", insuredno: "C0001", relationtoappnt1: "本人" } ] },
  images: { code: "0", data: { bussNo: "LA0000000000000001", subInfo: [ { subTypeName: "户口本" }, { subTypeName: "身份证" } ] } },
};

function selftest() {
  const p = adapt(MOCK);
  const checks = [
    ["案件信息.立案号", p.案件信息.立案号 === "LA0000000000000001"],
    ["保单层条数", p.保单层.length === 1],
    ["保单号映射", p.保单层[0].保单号 === "0000000000000001"],
    ["客户信息补充.投保人是否被保险人", p.客户信息补充.投保人是否被保险人 === "是"],
    ["影像类别去重", p.影像.类别.length === 2],
    ["待核字段包含自付金额", p.待核字段.includes("自付金额")],
    ["数据缺口非空", p.数据缺口.length > 0],
    ["出险人姓名映射", p.案件信息.出险人 === "张三"],
  ];
  let pass = 0;
  for (const [name, ok] of checks) {
    console.log((ok ? "  ✓ " : "  ✗ ") + name);
    if (ok) pass++;
  }
  console.log(`\n自测结果：${pass}/${checks.length} 通过`);
  process.exit(pass === checks.length ? 0 : 1);
}

if (process.argv[1] && process.argv[1].endsWith("接口适配_只读.mjs")) {
  if (process.argv.includes("--selftest")) selftest();
  else console.log("用法：node 接口适配_只读.mjs --selftest");
}
