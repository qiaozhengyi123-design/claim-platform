'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {reviewBatch}=require('./批次试跑.cjs');

async function main(){
  const directory=await fs.mkdtemp(path.join(__dirname,'虚构批次-'));
  const file=path.join(directory,'第001页.jpg');
  try{
    const bytes=Buffer.from('synthetic bytes for manifest matching only');
    await fs.writeFile(file,bytes);
    const sha256=createHash('sha256').update(bytes).digest('hex');
    const sheet={'!ref':'A1:M5'};
    for(const [key,v] of Object.entries({E2:'被保人',L2:'业务员',M2:'备注',A3:'T-01',A4:'T-02',E3:'甲',E4:'乙',L3:'测试员',C3:'测试机构',M3:'人工备注'}))
      sheet[key]={t:'s',v};
    function entry(id,name,needs){
      const person={姓名:name,证件类型:'测试证',证件号:id,手机号:'测试号码'};
      return {directory,manifest:{caseId:id,complete:true,pages:[{file:path.basename(file),type:'材料甲',readable:true,sha256}]},
        input:{caseId:id,claim:{caseId:id,source:'初审页',people:{出险人:person}},
          policy:{caseId:id,source:'保单页',policyId:id+'-P',relevant:true,people:{被保险人:person}},
          coverage:{caseNo:id,ok:true,needs:['住院医疗','重大疾病'],insured:name,policies:[{保单号:'T-P',状态:'有效',被保人:name}],active_riders:[{责任:'住院医疗',险种名称:'虚构费用补偿医疗',险种状态:'有效',被保人姓名:name,保单号:'T-P'}]},required:needs}};
    }
    const a=entry('T-01','甲',['材料甲','材料乙']),b=entry('T-02','乙',['材料甲']);
    a.input.profile={caseId:'T-01',claimAddress:['省','市','区','甲村','甲村3组7号']};
    const duplicate=entry('T-03','丙',[]);
    const inputs=[a,duplicate,null,duplicate,b];
    const rows=await reviewBatch(inputs,sheet);
    assert.deepEqual(rows.map(r=>r.caseId),['T-01','T-03','','T-03','T-02']);
    assert.equal(rows[0].proposal.after,'人工备注\n缺少材料乙');
    assert.equal(rows[0].draft.text,'测试员客户甲，缺少材料乙');
    assert.ok(rows[0].issues.includes('本次申请的重大疾病尚未匹配，请核对。'));
    for(const row of rows.slice(1,4)){assert.equal(row.draft,null);assert.equal(row.issues.length,1);}
    assert.equal(rows[4].draft,null);
    assert.deepEqual(rows,await reviewBatch(inputs,sheet));
    assert.equal(sheet.M3.v,'人工备注');
    const ctx={case:{caseNo:'T-01',reviewRows:rows},vars:{}};
    const consumed=require('./试跑结果节点.cjs').run(ctx);
    assert.deepEqual(consumed.issues,rows[0].issues);
    assert.deepEqual(ctx.vars.claimReview.proposal,rows[0].proposal);
    assert.deepEqual(ctx.vars.claimReview.draft,rows[0].draft);
    assert.deepEqual(ctx.vars.claimReview.addressSuggestion,['省','市','区','甲村','3组7号']);

    return ['# 虚构批次试跑结果','',...rows.flatMap((r,i)=>[
      '## '+(r.caseId||'无立案号')+'（第 '+(i+1)+' 项）','',
      ...r.issues.map(s=>'- '+s),
      ...(r.proposal?['- 登记建议 '+r.proposal.cell+' 追加「'+r.draft.remark+'」']:[]),
      ...(r.draft?.text?['- 通知草稿「'+r.draft.text+'」']:[]),''])].join('\n');
  }finally{await fs.rm(file,{force:true});await fs.rmdir(directory);}
}
main().then(report=>console.log(report)).catch(e=>{console.error(e);process.exitCode=1;});

