'use strict';
function person(value) {
  return typeof value==='string'?value.trim().replace(/^\d+\s*[-－]\s*|\s*[-－]\s*\d+$/g,''):'';
}
const words = new Map([
  ['重大疾病',['重大疾病']],['意外伤害医疗',['意外伤害医疗']],
  ['住院医疗',['住院医疗','费用补偿医疗','费用补偿型医疗']]
]);
function verifiedRows(coverage, claimName) {
  const subject=person(claimName);
  if (!subject || person(coverage.insured)!==subject) return [];
  const parents=coverage.policies ?? (coverage.policy?[coverage.policy]:[]);
  if (!Array.isArray(parents)) return [];
  return coverage.active_riders.filter(row=>{
    if(!row || typeof row.保单号!=='string' || !row.保单号.trim() ||
       row.险种状态!=='有效' || person(row.被保人姓名||row.被保人)!==subject ||
       !coverage.needs.includes(row.责任) ||
       !words.get(row.责任)?.some(w=>typeof row.险种名称==='string' && row.险种名称.includes(w))) return false;
    const hits=parents.filter(p=>p?.保单号===row.保单号);
    return hits.length===1 && hits[0].状态==='有效' && person(hits[0].被保人)===subject;
  });
}
module.exports={verifiedRows};
