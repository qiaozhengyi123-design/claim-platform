'use strict';
const assert=require('node:assert/strict');
const {verifiedRows}=require('./险种证据.cjs');
const p={保单号:'虚构01',状态:'有效',被保人:'甲-001'};
const r={保单号:'虚构01',责任:'住院医疗',险种名称:'虚构费用补偿医疗保险',险种状态:'有效',被保人姓名:'甲'};
const c={insured:'甲',needs:['住院医疗'],policies:[p],active_riders:[r]};
assert.deepEqual(verifiedRows(c,'甲'),[r]);
assert.deepEqual(verifiedRows({...c,policies:undefined,policy:p},'甲'),[r]);
for(const bad of [{insured:'乙'},{needs:[]},{policies:[]},{policies:[p,p]},
 {policies:[{...p,状态:'终止'}]},{policies:[{...p,被保人:'乙'}]},
 ...[{险种状态:'终止'},{被保人姓名:'乙'},{险种名称:'意外伤害医疗'},{保单号:'其他'}].map(v=>({active_riders:[{...r,...v}]}))])
 assert.deepEqual(verifiedRows({...c,...bad},'甲'),[]);
assert.deepEqual(verifiedRows(c,''),[]);
const {reviewCase}=require('./初审串联.cjs');
const result=reviewCase({caseId:'T',claim:{caseId:'T',people:{出险人:{姓名:'甲'}}},
 coverage:{...c,ok:true,caseNo:'T',policies:[{...p,状态:'撤单'}]},required:['虚构材料'],
 inventory:{caseId:'T',complete:true,items:[]}});
assert.ok(result.issues.includes('本次申请的住院医疗尚未匹配，请核对。'));
assert.deepEqual(result.missing,['虚构材料']);
console.log('PASS 有效父保单、同人险种、费用补偿医疗、重复号及错人隔离、缺项继续审核');
