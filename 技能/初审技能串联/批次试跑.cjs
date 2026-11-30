'use strict';
const {readImageInventory}=require('./影像目录.cjs');
const {prepareLedgerDraft}=require('./登记备注.cjs');

async function reviewBatch(entries, sheet) {
  const counts=new Map();
  for (const entry of entries) {
    const id=entry?.input?.caseId;
    counts.set(id,(counts.get(id)||0)+1);
  }
  const results=[];
  for (const entry of entries) {
    const caseId=entry?.input?.caseId;
    try {
      if (typeof caseId!=='string' || !caseId.trim() || caseId!==caseId.trim())
        throw Error('立案号缺失或格式待核');
      if (counts.get(caseId)>1) throw Error('批次中立案号重复，待确认对应记录');
      const input=entry.capture ? {...entry.input,...require('./采集结果适配.cjs').adaptCapture(caseId,entry.capture.claim,entry.capture.policy)} : entry.input;
      const inventory=await readImageInventory(caseId,entry.directory,entry.manifest);
      const {review,proposal,reason}=prepareLedgerDraft(sheet,{...input,inventory});
      results.push({caseId,issues:review.issues,occupationEvidence:review.occupationEvidence||null,addressSuggestion:review.addressSuggestion||null,proposal,remarkStatus:reason||'',draft:review.materialDraft});
    } catch (error) {
      results.push({caseId:caseId||'',issues:[error.message],proposal:null,remarkStatus:'',draft:null});
    }
  }
  return results;
}
module.exports={reviewBatch};

