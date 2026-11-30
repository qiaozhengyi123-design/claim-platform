'use strict';
const assert=require('node:assert/strict');
const {adaptCapture}=require('./采集结果适配.cjs');
const {compareIdentity}=require('../跨层身份只读对照/身份对照.cjs');
const {reviewCase}=require('./初审串联.cjs');
const id='TEST-A';
const claim={caseNo:id,ok:true,insured:'甲',idNumber:'A',idType:'测试证',phone:'测试甲号',
 applicant:'乙',applicantIdNumber:'B',applicantIdType:'测试证',applicantPhone:'测试乙号'};
const policy={保单号:'P',被保人:'甲',状态:'有效'};
const capture={caseNo:id,ok:true,insured:'甲',policy,policies:[policy],needs:['住院医疗'],
 active_riders:[{保单号:'P',被保人姓名:'甲',险种状态:'有效',险种名称:'费用补偿医疗',责任:'住院医疗'}],
 customers:{被保人:{姓名:'甲',证件类型:'测试证',证件号码:'A',手机:'旧号'},投保人:{姓名:'乙',证件类型:'测试证',证件号码:'B',手机:'其他'}}};
const adapt=(a,b)=>adaptCapture(id,{...claim,...a},{...capture,...b});
const parent=adapt();
assert.equal(parent.claim.applicantIsPolicyholder,true);
assert.equal(compareIdentity(parent.claim,parent.policy).status,'已核对');
const self=adapt({applicant:'甲',applicantIdNumber:'A'});
assert.equal(self.claim.applicantIsInsured,true);
assert.equal(compareIdentity(self.claim,self.policy).status,'已核对');
const unknown=adapt({applicantIdNumber:''});
assert.equal(unknown.claim.people.申请人.证件号,'');
assert.equal(compareIdentity(unknown.claim,unknown.policy).status,'需关注');
assert.equal(adapt({}, {caseNo:'OTHER'}).coverage,null);
assert.equal(adapt({}, {policy:{...policy,保单号:'其他'}}).policy,null);
const r=reviewCase({...parent,required:['材料甲'],inventory:{caseId:id,complete:true,items:[]}});
assert.deepEqual(r.issues,['缺少材料甲','登记行与本案的对应关系或业务员待核']);
assert.equal(r.materialDraft.text,null);
console.log('PASS 原始采集字段映射、代未成年人申请、自行申请、同名待核、跨案拒绝与缺件继续');
