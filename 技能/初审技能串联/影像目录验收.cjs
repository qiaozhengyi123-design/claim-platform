'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {readImageInventory}=require('./影像目录.cjs');
const {auditMaterials}=require('./材料核对.cjs');
async function test() {
  const temp = await fs.mkdtemp(path.join(__dirname,'虚构影像-'));
  const sub=path.join(temp,'分册'),file=path.join(sub,'第001页.jpg');
  try {
    await fs.mkdir(sub);
    await fs.writeFile(file,'synthetic fixture, classification supplied by test');
    const sha256=createHash('sha256').update(await fs.readFile(file)).digest('hex');
    const manifest={caseId:'TEST-A',complete:true,pages:[{file:'分册/第001页.jpg',sha256,type:'材料甲',readable:true}]};
    async function review(m) {
      return auditMaterials('TEST-A',['材料甲','材料乙'],await readImageInventory('TEST-A',temp,m));
    }
    assert.deepEqual((await review(manifest)).missing,['材料乙']);
    const {reviewCaseDirectory}=require('./初审串联.cjs');
    const input={caseId:'TEST-A',claim:{caseId:'TEST-A',people:{出险人:{姓名:'甲'}}},
      required:['材料甲','材料乙'],ledgerRow:{caseId:'TEST-A',insured:'甲',agent:'乙',institution:'测试机构'}};
    const output=await reviewCaseDirectory(input,temp,manifest);
    assert.equal(output.materialDraft.text,'乙客户甲，缺少材料乙');
    assert.ok(output.issues.includes('本案申请责任及险种采集待核'));
    for (const m of [{...manifest,complete:false},{...manifest,caseId:'TEST-B'},
      {...manifest,pages:[...manifest.pages,...manifest.pages]},
      {...manifest,pages:[{...manifest.pages[0],sha256:'wrong'}]}]) {
      assert.deepEqual((await review(m)).missing,[]);
    }
    await fs.writeFile(path.join(temp,'unknown.bin'),'unreviewed');
    assert.deepEqual((await review(manifest)).missing,[]);
    await fs.unlink(path.join(temp,'unknown.bin'));
    await fs.writeFile(file,'changed');
    assert.deepEqual((await review(manifest)).missing,[]);
    await fs.unlink(file);
    assert.deepEqual((await review(manifest)).missing,[]);
    console.log('PASS 目录完整、跨案、清单重复、文件替换、未知文件、缺页、来源未确认');
  } finally {
    for (const f of [file,path.join(temp,'unknown.bin')]) await fs.rm(f,{force:true});
    await fs.rmdir(sub); await fs.rmdir(temp);
  }
}
test().catch(e=>{console.error(e);process.exitCode=1;});

