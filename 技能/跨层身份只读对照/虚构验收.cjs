'use strict';
const assert = require('node:assert/strict');
const {compareIdentity} = require('./身份对照.cjs');
const person = (姓名, 证件号, 手机号) => ({姓名,证件类型:'测试证',证件号,手机号});
const claim = {source:'初审页',caseId:'demo',applicantIsPolicyholder:true,people:{出险人:person('甲','K1','P1'),申请人:person('乙','G1','P2')}};
const policy = {source:'保单页',caseId:'demo',policyId:'policy-demo',relevant:true,people:{投保人:person('乙','G2','P3'),被保险人:person('甲','','P4')}};
const actual = compareIdentity(claim,policy);
assert.equal(actual.rows.length,8);
assert.deepEqual(actual.rows.filter(row=>row.result==='差异').map(row=>[row.leftRole,row.field]),[['申请人','证件号']]);
assert.deepEqual(actual.rows.filter(row=>row.result==='待核').map(row=>[row.leftRole,row.field]),[['出险人','证件号']]);
assert.equal(actual.rows.filter(row=>row.result==='以初审页为准').length,2);
for (const result of [compareIdentity(null,null),compareIdentity(claim,{...policy,relevant:false}),compareIdentity(claim,{...policy,caseId:'other'})]) {
  assert.equal(result.status,'待核');assert.equal(result.rows.length,0);
}
assert.equal(compareIdentity({...claim,applicantIsPolicyholder:false},policy).rows.at(-1).result,'待核');
console.log('PASS synthetic role pairing, differences, missing identity, telephone exception, scope and missing evidence');

