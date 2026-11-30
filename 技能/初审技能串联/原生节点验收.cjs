'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const node=require('./试跑结果节点.cjs');
const source=fs.readFileSync(path.join(__dirname,'../../server.js'),'utf8');
// 只执行平台的节点执行和图校验函数；不启动服务、调度或持久化。
function declaration(name){
  const start=source.search(new RegExp('^(?:async )?function '+name+'\\(', 'm'));
  assert.notEqual(start,-1,name);
  return source.slice(start,source.indexOf('\n}',start)+2);
}
const types={claim_review_result:node,start:{name:'开始',run:()=>({})},end:{name:'结束',run:()=>({})}};
const env=vm.createContext({NODE_TYPES:types,loadCases:()=>[]});
vm.runInContext(['orderNodes','validateDraftGraph','pushIssues','executeNode'].map(declaration).join('\n'),env);
const graph={nodes:[{id:'a',type:'start'},{id:'b',type:'claim_review_result',config:{haltOnIssue:false}},{id:'c',type:'end'}],
 edges:[{from:'a',to:'b'},{from:'b',to:'c'}]};
env.validateDraftGraph(graph);
async function check(rows){
  const run={context:{case:{caseNo:'T01',reviewRows:rows},vars:{}},steps:[],issues:[],status:'running'};
  for(const step of env.orderNodes(graph)) assert.equal(await env.executeNode(run,step,{}),true);
  assert.equal(run.steps.at(-1).type,'end');
  return run;
}
(async()=>{
  const row={caseId:'T01',issues:['缺少材料乙'],proposal:{caseId:'T01',cell:'M4'},draft:{caseId:'T01'}};
  const valid=await check([{caseId:'OTHER'},row]);
  assert.equal(valid.context.vars.claimReview.proposal.cell,'M4');
  assert.equal(valid.steps[1].status,'warning');
  const clean=await check([{caseId:'T01',issues:[],remarkStatus:'本条备注已存在'}]);
  assert.equal(clean.steps[1].status,'done');
  for(const rows of [[],[row,row],[{...row,draft:{caseId:'OTHER'}}],[{...row,proposal:{caseId:'OTHER'}}]]){
    const invalid=await check(rows);
    assert.equal(invalid.context.vars.claimReview,undefined);
    assert.equal(invalid.issues.length,1);
  }
  console.log('PASS 原生图校验、节点执行、按案关联、跨案拒绝、问题继续至终点');
})().catch(e=>{console.error(e);process.exitCode=1});

