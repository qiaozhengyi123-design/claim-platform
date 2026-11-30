'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises'), path=require('node:path');
const {createHash}=require('node:crypto');
const {createReviewSession}=require('./批次重跑.cjs');
async function main() {
  const caseId='TEST-R';
  const directory=await fs.mkdtemp(path.join(__dirname,'虚构重跑-'));
  const file=path.join(directory,'材料乙.txt');
  try{
    const input={caseId,claim:{caseId,people:{出险人:{姓名:'甲'}}},required:['材料乙']};
    const manifest={caseId,complete:true,pages:[]};
    const entries=[{input,directory,manifest}];
    const sheet={'!ref':'A1:M3'};
    for(const [k,v] of Object.entries({E2:'被保人',L2:'业务员',M2:'备注',A3:caseId,E3:'甲',L3:'乙',C3:'测试机构'}))
      sheet[k]={t:'s',v};
    const session=createReviewSession();
    await session.refresh(entries,sheet);
    assert.equal(session.read(caseId).review.draft.text,'乙客户甲，缺少材料乙');
    const content='synthetic verified attachment';
    await fs.writeFile(file,content);
    manifest.pages.push({file:path.basename(file),type:'材料乙',readable:true,sha256:createHash('sha256').update(content).digest('hex')});
    const next=session.refresh(entries,sheet);
    assert.equal(session.read(caseId).review,null);
    assert.ok(await next);
    const complete=session.read(caseId);
    assert.equal(complete.review.draft,null);
    assert.equal(complete.review.proposal,null);
    assert.equal(complete.revision,2);
    assert.equal(session.read('OTHER').review,null);
  } finally { await fs.rm(file,{force:true});await fs.rmdir(directory); }
  let finish;
  const deferred=new Promise(resolve=>{finish=resolve});
  const session=createReviewSession(input=>input);
  const old=session.refresh(deferred);
  const row={caseId,issues:[],draft:null,proposal:null};
  await session.refresh([row]);
  finish([{...row,draft:{caseId,text:'旧草稿'}}]);
  assert.equal(await old,false);
  assert.equal(session.read(caseId).review.draft,null);
  await assert.rejects(session.refresh(Promise.reject(Error('测试失败'))));
  assert.equal(session.read(caseId).review,null);
  console.log('PASS 补件后撤去旧备注和通知草稿，重跑中、失败后及跨案读取隔离，旧批次迟到不覆盖');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
