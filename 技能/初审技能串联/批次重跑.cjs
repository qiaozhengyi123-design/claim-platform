'use strict';
const {reviewBatch}=require('./批次试跑.cjs');
const node=require('./试跑结果节点.cjs');

function createReviewSession(run=reviewBatch) {
  let revision=0, rows=null;
  return {
    async refresh(entries,sheet) {
      const current=++revision;
      rows=null;
      const result=await run(entries,sheet);
      if(current!==revision) return false;
      if(!Array.isArray(result)) throw Error('批次结果未返回');
      rows=structuredClone(result);
      return true;
    },
    read(caseNo) {
      const ctx={case:{caseNo,reviewRows:rows},vars:{}};
      const step=node.run(ctx);
      return structuredClone({revision,issues:step.issues||[],review:ctx.vars.claimReview||null});
    }
  };
}
module.exports={createReviewSession};
