'use strict';
const assert = require('node:assert/strict');
const {reviewCase} = require('./初审串联.cjs');
const person = {姓名:'测试甲',证件类型:'测试证',证件号:'TEST-A',手机号:'TEST-P'};
function sample(id) {
  return {caseId:id,claim:{caseId:id,source:'初审页',people:{出险人:person}},
    policy:{caseId:id,source:'保单页',policyId:'TEST-POLICY',relevant:true,people:{被保险人:person}},
    coverage:{ok:true,caseNo:id,needs:['住院医疗'],insured:'测试甲',policies:[{保单号:'T-P',状态:'有效',被保人:'测试甲'}],active_riders:[{责任:'住院医疗',险种名称:'虚构费用补偿医疗',险种状态:'有效',被保人姓名:'测试甲',保单号:'T-P'}],warnings:[]},
    required:['材料甲','材料乙','材料甲'],ledgerRow:{caseId:id,insured:'测试甲',agent:'测试员',institution:'测试机构'},
    inventory:{caseId:id,complete:true,items:[{type:'材料甲',readable:true}]}};
}
const a=sample('TEST-1'), b=sample('TEST-2');
a.policy.people.被保险人={...person,证件号:'TEST-B'};
b.inventory.items.push({type:'材料乙',readable:true});
const [first,second]=[a,b].map(reviewCase);
assert.deepEqual(first.issues,['出险人的证件号差异','缺少材料乙']);
assert.deepEqual(first.materialDraft,{caseId:'TEST-1',missing:['材料乙'],remark:'缺少材料乙',text:'测试员客户测试甲，缺少材料乙',institution:'测试机构'});
assert.deepEqual(second.issues,[]);
assert.equal(second.materialDraft,null);
assert.deepEqual(reviewCase(a),first);
for(const inventory of [{...a.inventory,complete:false},{...a.inventory,items:[{}]},
 {...a.inventory,items:[{type:'材料乙',readable:false}],complete:false},
 {...b.inventory,caseId:'another'}]){
  const out=reviewCase({...a,inventory});
  assert.equal(out.materialDraft,null);
  assert.ok(out.issues.length>1);
}
assert.equal(reviewCase({...a,policy:null}).materialDraft.missing[0],'材料乙');
console.log('PASS 身份异常继续核对影像、缺件去重、资料齐全、未读全、影像模糊、跨案隔离、重复运行');

const warning='本次申请的重大疾病尚未匹配，请核对。';
const partial={...a.coverage,needs:['重大疾病','住院医疗'],warnings:[warning]};
const multi=reviewCase({...a,coverage:partial});
assert.equal(multi.issues.filter(i=>i===warning).length,1);
assert.deepEqual(multi.missing,['材料乙']);
const wrong=reviewCase({...a,coverage:{...partial,caseNo:'TEST-2'}});
assert.ok(wrong.issues.includes('本案申请责任及险种采集待核'));
assert.deepEqual(wrong.missing,['材料乙']);
console.log('PASS 多责任缺项继续审核、保单结果串案拦截');


const unknownOrg=reviewCase({...a,ledgerRow:{...a.ledgerRow,institution:''}});
assert.ok(unknownOrg.materialDraft.text);
assert.equal(unknownOrg.materialDraft.institution,null);
assert.equal(reviewCase({...a,ledgerRow:b.ledgerRow}).materialDraft.text,null);
console.log('PASS 小狗通知格式、机构缺失、登记行串案拦截');
