'use strict';
const assert=require('node:assert/strict');
const {assessOccupation}=require('./职业资料.cjs');
const {reviewCase}=require('./初审串联.cjs');
const data={caseId:'TEST-A',code:'4030110',workUnit:'虚构海产品批发商行'};
const first=assessOccupation(data.caseId,data);
assert.equal(first.evidence.role,'经理人员');
assert.equal(first.evidence.listedGrade,'1');
assert.equal(first.assessment,'pending');
const answer={key:first.key,assessment:'plausible',reason:'商行设经理岗位说得通。'};
assert.equal(assessOccupation(data.caseId,data,answer).issue,null);
for(const other of [{...data,workUnit:'另一虚构公司'},{...data,caseId:'TEST-B'},{...data,code:'无效'}]){
  assert.ok(assessOccupation(other.caseId,other,answer).issue);
}
assert.ok(assessOccupation(data.caseId,data,{...answer,assessment:'uncertain'}).issue);
assert.ok(assessOccupation(data.caseId,data,{...answer,reason:''}).issue);
const input={caseId:data.caseId,claim:{caseId:data.caseId},occupationData:data,required:['材料甲'],
 inventory:{caseId:data.caseId,complete:true,items:[]}};
const r=reviewCase(input);
assert.equal(r.occupationEvidence.key,first.key);
assert.deepEqual(r.missing,['材料甲']);
assert.ok(r.issues.includes(first.issue));
assert.ok(!reviewCase({...input,occupationDecision:answer}).issues.includes(first.issue));
console.log('PASS 职业目录取证、相邻行业、复核待定、跨案与过期判断隔离、缺件继续核对');

