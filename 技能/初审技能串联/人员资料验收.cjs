'use strict';
const assert=require('node:assert/strict');
const {addressCheck,preschoolCheck}=require('./人员资料核对.cjs');
const a=['测试省','测试市','测试县','涧河村','涧河村3组7号'];
const b=['测试省','测试市','测试县','涧河村','3组7号'];
assert.deepEqual(addressCheck(a,b),{issues:[],suggestion:b});
assert.equal(a[4],'涧河村3组7号');
const town=[...a.slice(0,3),'涧河镇','涧河村3组7号'];
assert.deepEqual(addressCheck(town,town),{issues:[],suggestion:null});
assert.deepEqual(addressCheck([...a.slice(0,4),'涧河村'],b).suggestion,b);
assert.deepEqual(addressCheck(a,[...a.slice(0,3),'洛河村','3组7号']).suggestion,null);
assert.equal(addressCheck(a,[...b.slice(0,4),'3组8号']).issues.length,1);
assert.equal(addressCheck([],[]).issues.length,1);
for(const [review,type,count] of [['2026-11-21','普通案件',0],['2027-02-21','普通案件',1],['2027-02-21','简易案件',0],['2028-01-01','简易案件',1]]){
 assert.equal(preschoolCheck('2019-11-18',review,'学龄前儿童',type).length,count);
}
assert.deepEqual(preschoolCheck('2004-01-01','2026-11-21','经理人员','普通案件'),[]);
const {reviewCase}=require('./初审串联.cjs');
const fixture={caseId:'T',claim:{caseId:'T',people:{出险人:{姓名:'甲'}}},profile:{caseId:'T',claimAddress:a,policyAddress:b,birth:'2019-11-18',reviewDate:'2027-02-21',occupation:'学龄前儿童',caseType:'普通案件'},required:['材料甲'],inventory:{caseId:'T',complete:true,items:[]}};
const r=reviewCase(fixture);
assert.deepEqual(r.addressSuggestion,b);
assert.ok(r.issues.some(s=>s.includes('年龄')));
assert.deepEqual(r.missing,['材料甲']);
assert.equal(reviewCase({...fixture,profile:{...fixture.profile,caseId:'其他'}}).addressSuggestion,null);
console.log('PASS 五段地址去重、同字异名、保单补全、冲突待核、初审日期与简易边界、材料核对继续');

