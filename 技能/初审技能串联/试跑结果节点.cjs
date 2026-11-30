'use strict';

module.exports = {
  name:'读取本案技能核对结果',group:'核对',icon:'file',color:'#175b50',
  desc:'按完整立案号关联批次试跑结果，向下游传递本案问题和草稿。',fields:[],
  run(ctx) {
    const {caseNo,reviewRows}=ctx.case;
    const matches=Array.isArray(reviewRows) && typeof caseNo==='string' && caseNo.trim()
      ? reviewRows.filter(row=>row?.caseId===caseNo) : [];
    delete ctx.vars.claimReview;
    if(matches.length!==1) return {issues:['本案技能结果缺失或重复，请核对立案号。']};
    const row=matches[0];
    if(!Array.isArray(row.issues) || row.issues.some(issue=>typeof issue!=='string') ||
       (row.proposal && row.proposal.caseId!==caseNo) || (row.draft && row.draft.caseId!==caseNo))
      return {issues:['本案核对结果或草稿归属待核。']};
    ctx.vars.claimReview={caseId:caseNo,occupationEvidence:row.occupationEvidence||null,addressSuggestion:row.addressSuggestion||null,proposal:row.proposal||null,draft:row.draft||null,
      remarkStatus:row.remarkStatus||''};
    const issues=[...row.issues];
    if(row.remarkStatus && row.remarkStatus!=='本条备注已存在' && !issues.includes(row.remarkStatus))
      issues.push(row.remarkStatus);
    return {summary:'已读取本案技能结果',issues,fields:[{label:'立案号',value:caseNo}]};
  }
};

