'use strict';
const {verifiedRows}=require('./险种证据.cjs');
const project=(source, mapping)=>Object.fromEntries(Object.entries(mapping).map(([key,field])=>
  [key,typeof source?.[field]==='string'?source[field].trim():'']));
const claimKeys={姓名:'insured',证件号:'idNumber',证件类型:'idType',手机号:'phone'};
const policyKeys={姓名:'姓名',证件号:'证件号码',证件类型:'证件类型',手机号:'手机'};
function adaptCapture(caseId, raw, captured) {
  const out={caseId,claim:null,policy:null,coverage:null};
  if(!caseId || raw?.caseNo!==caseId || raw.ok!==true) return out;
  const insured=project(raw,claimKeys);
  const applicant=project(raw,{姓名:'applicant',证件号:'applicantIdNumber',证件类型:'applicantIdType',手机号:'applicantPhone'});
  for (const person of [insured,applicant]) person.证件类型=person.证件类型.replace(/^\d+\s*--\s*/,'');
  const people={出险人:insured};
  if (applicant.姓名) people.申请人=applicant;
  out.claim={caseId,source:'初审页',people};
  if (captured?.caseNo!==caseId || captured.ok!==true || captured.insured!==insured.姓名 || !insured.姓名) return out;
  out.coverage=captured;
  const policyId=captured.policy?.保单号;
  if (!policyId || !Array.isArray(captured.active_riders) || !Array.isArray(captured.needs) ||
      !verifiedRows(captured,insured.姓名).some(row=>row.保单号===policyId)) return out;
  const child=project(captured.customers?.被保人,policyKeys);
  const holder=project(captured.customers?.投保人,policyKeys);
  if (child.姓名!==insured.姓名) return out;
  out.policy={caseId,policyId,relevant:true,source:'保单页',people:{被保险人:child,投保人:holder}};
  const same=(a,b)=>Boolean(a.姓名 && a.姓名===b.姓名 && a.证件号 && a.证件号===b.证件号);
  if(same(applicant,holder)) out.claim.applicantIsPolicyholder=true;
  else if(same(applicant,insured)) out.claim.applicantIsInsured=true;
  return out;
}
module.exports={adaptCapture};
