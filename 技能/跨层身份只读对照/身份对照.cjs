'use strict';

// A pair of page snapshots belongs to a single case and one selected policy.
function compareIdentity(claim, policy) {
  const rows = [];
  if (!claim || !policy || claim.source !== '初审页' || policy.source !== '保单页' ||
      !claim.caseId || claim.caseId !== policy.caseId ||
      !policy.policyId || policy.relevant !== true) {
    return {status: '待核', rows, reason: '缺少同案两页资料或相关保单标识'};
  }
  const pairs = [['出险人', '被保险人']];
  if (claim.applicantIsPolicyholder === true) pairs.push(['申请人', '投保人']);
  else if (claim.applicantIsInsured === true) pairs.push(['申请人', '被保险人']);
  for (const [leftRole, rightRole] of pairs) {
    const left = claim.people?.[leftRole];
    const right = policy.people?.[rightRole];
    for (const field of ['姓名', '证件类型', '证件号', '手机号']) {
      const a = typeof left?.[field] === 'string' ? left[field].trim() : '';
      const b = typeof right?.[field] === 'string' ? right[field].trim() : '';
      let result = '待核';
      if (field === '手机号' && a) result = '以初审页为准';
      else if (a && b) result = a === b ? '一致' : '差异';
      rows.push({leftRole, rightRole, field, claimValue:a, policyValue:b, result});
    }
  }
  if (claim.people?.['申请人'] && claim.applicantIsPolicyholder !== true && claim.applicantIsInsured !== true) {
    rows.push({leftRole:'申请人', field:'角色对应', result:'待核'});
  }
  return {status:rows.some(row => row.result === '差异' || row.result === '待核') ? '需关注' : '已核对', rows};
}
module.exports = {compareIdentity};

