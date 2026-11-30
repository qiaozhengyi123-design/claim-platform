'use strict';
const {compareIdentity} = require('../跨层身份只读对照/身份对照.cjs');
const {addressCheck,preschoolCheck}=require('./人员资料核对.cjs');
const {auditMaterials} = require('./材料核对.cjs');

function reviewCase(input) {
  const {caseId, claim, policy, required, inventory} = input;
  const issues = [];
  if (!caseId || claim?.caseId !== caseId) {
    return {caseId, issues:['案件标识待核'], missing:[], materialDraft:null};
  }
  const identity = compareIdentity(claim, policy);
  if (identity.reason) issues.push(identity.reason);
  for (const row of identity.rows) {
    if (row.result === '差异' || row.result === '待核') {
      issues.push(row.leftRole + '的' + row.field + row.result);
    }
  }
  let addressSuggestion=null;
  const profile=input.profile;
  if (profile && profile.caseId!==caseId) issues.push('人员资料所属案件待核。');
  else if (profile) {
    if ('claimAddress' in profile || 'policyAddress' in profile) {
      const address=addressCheck(profile.claimAddress,profile.policyAddress);
      issues.push(...address.issues);
      addressSuggestion=address.suggestion;
    }
    issues.push(...preschoolCheck(profile.birth,profile.reviewDate,profile.occupation,profile.caseType));
  }
  let occupationEvidence=null;
  if (input.occupationData) {
    const {assessOccupation}=require('./职业资料.cjs');
    occupationEvidence=assessOccupation(caseId,input.occupationData,input.occupationDecision);
    if (occupationEvidence.issue) issues.push(occupationEvidence.issue);
  }
  const coverage = input.coverage;
  if (!coverage || coverage.caseNo !== caseId || coverage.ok !== true ||
      !Array.isArray(coverage.needs) || !coverage.needs.length || !Array.isArray(coverage.active_riders)) {
    issues.push('本案申请责任及险种采集待核');
  } else {
    const warnings = Array.isArray(coverage.warnings) ? coverage.warnings : [];
    issues.push(...warnings);
    const rows=require('./险种证据.cjs').verifiedRows(coverage,claim.people?.出险人?.姓名);
    if (input.eventInterval) issues.push(...require('./跨期提醒.cjs').periodIssues(caseId,{...coverage,active_riders:rows},input.eventInterval));
    for (const kind of new Set(coverage.needs)) {
      if (!rows.some(row => row.责任 === kind) &&
          !warnings.includes('本次申请的'+kind+'尚未匹配，请核对。')) {
        issues.push('本次申请的'+kind+'尚未匹配，请核对。');
      }
    }
  }
  const materials = auditMaterials(caseId, required, inventory);
  issues.push(...materials.pending, ...materials.missing.map(name => '缺少' + name));
  let materialDraft = null;
  if (materials.missing.length) {
    const remark = '缺少' + materials.missing.join('、');
    materialDraft = {caseId, missing:[...materials.missing], remark, text:null, institution:null};
    const row = input.ledgerRow;
    const insured = claim.people?.出险人?.姓名;
    if (!row || row.caseId !== caseId || !insured || row.insured !== insured ||
        typeof row.agent !== 'string' || !row.agent.trim() || row.agent.startsWith('#')) {
      issues.push('登记行与本案的对应关系或业务员待核');
    } else {
      materialDraft.text = row.agent.trim() + '客户' + insured + '，' + remark;
      materialDraft.institution = row.institution || null;
      if (!materialDraft.institution) issues.push('登记行机构缺失，通知对象待核');
    }
  }
  return {caseId, issues, missing:materials.missing, materialDraft, addressSuggestion, occupationEvidence};
}
async function reviewCaseDirectory(input, directory, manifest) {
  const {readImageInventory} = require('./影像目录.cjs');
  const inventory = await readImageInventory(input.caseId, directory, manifest);
  return reviewCase({...input, inventory});
}
module.exports = {reviewCase, reviewCaseDirectory};

