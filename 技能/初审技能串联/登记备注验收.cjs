'use strict';
const assert=require('node:assert/strict');
const XLSX=require('xlsx');
const {prepareLedgerDraft}=require('./登记备注.cjs');
const id='TEST-001234', input={caseId:id, claim:{caseId:id,people:{出险人:{姓名:'测试人'}}},
 required:['材料乙'],inventory:{caseId:id,complete:true,items:[]}};
const sheet={'!ref':'A1:M5'};
for(const [key,v] of Object.entries({E2:'被保人',L2:'业务员',M2:'备注',A3:'TEST-991234',A4:id,
 E4:'测试人',L4:'测试员',C4:'测试机构',M4:'已有人工备注：缺少材料乙待核'})) sheet[key]={t:'s',v};
const workbook={SheetNames:['虚构登记'],Sheets:{虚构登记:sheet}};
const bytes=XLSX.write(workbook,{type:'buffer',bookType:'xlsx'});
const read=XLSX.read(bytes,{type:'buffer'}).Sheets['虚构登记'];
const baseline=JSON.stringify(read);
const run=(patch={})=>prepareLedgerDraft({...read,...patch},input);
const r=run();
assert.equal(r.proposal.cell,'M4');
assert.equal(r.proposal.after,sheet.M4.v+'\n缺少材料乙');
assert.equal(r.review.materialDraft.text,'测试员客户测试人，缺少材料乙');
assert.equal(run({M4:{t:'s',v:r.proposal.after}}).proposal,null);
assert.equal(run({M4:{t:'s',v:'历史\r\n备注'}}).proposal.after,'历史\r\n备注\r\n缺少材料乙');
for(const patch of [{A3:sheet.A4},{A4:null},{E4:{t:'s',v:'另案人'}},{L4:null},
 {M4:{t:'s',v:'原公式',f:'A4'}},{M4:{t:'e',v:7}},{E2:{t:'s',v:'姓名'}}])
  assert.equal(run(patch).proposal,null);
assert.equal(JSON.stringify(read),baseline);
console.log('PASS 虚构 XLSX 往返、整案号防撞、同名号多行、字段错位、保留人工备注、重复运行、公式与错误保护、工作表只读');

