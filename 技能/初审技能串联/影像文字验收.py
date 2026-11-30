import json
import os
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont
from 影像文字证据 import inspect_page

here = Path(__file__).resolve().parent
font = ImageFont.truetype(str(Path(os.environ["WINDIR"]) / "Fonts/msyh.ttc"), 46)
with tempfile.TemporaryDirectory(dir=here) as directory:
    root = Path(directory)
    image = Image.new("RGB", (800, 250), "white")
    draw = ImageDraw.Draw(image)
    required = ["虚构材料甲", "测试页内容完整"]
    for i, text in enumerate(required):
        draw.text((40, 35 + 80*i), text, font=font, fill="black")
    image.save(root / "01.png")
    image.filter(ImageFilter.GaussianBlur(32)).save(root / "02.png")
    good = inspect_page(root, "01.png", "材料甲", required)
    blurred = inspect_page(root, "02.png", "材料乙", required)
    assert good["readable"] and not blurred["readable"], (good, blurred)
    manifest = {"caseId":"OCR-TEST", "complete":True, "pages":[good, blurred]}
    script = """
const fs=require('node:fs');
const {readImageInventory}=require('./影像目录.cjs');
const {auditMaterials}=require('./材料核对.cjs');
const assert=require('node:assert/strict');
(async()=>{
 const manifest=JSON.parse(fs.readFileSync(0,'utf8'));
 const inv=await readImageInventory(manifest.caseId,process.argv[1],manifest);
 assert.equal(inv.complete,true);
 const result=auditMaterials(manifest.caseId,['材料甲','材料乙','材料丙'],inv);
 assert.deepEqual(result,{missing:['材料丙'],pending:['材料乙影像待辨认']});
 const multi={...inv,items:inv.items.map(item=>({...item,type:'同类多页'}))};
 assert.deepEqual(auditMaterials(manifest.caseId,['同类多页'],multi),{missing:[],pending:['同类多页影像待辨认']});
 const id=manifest.caseId, person={姓名:'虚构甲',证件类型:'测试证',证件号:'TEST',手机号:'TEST'};
 const input={caseId:id,claim:{caseId:id,source:'初审页',people:{出险人:person}},
   policy:{caseId:id,policyId:'P',source:'保单页',relevant:true,people:{被保险人:person}},
   coverage:{caseNo:id,ok:true,insured:'虚构甲',needs:['住院医疗','重大疾病'],
     policies:[{保单号:'P',状态:'有效',被保人:'虚构甲'}],
     active_riders:[{保单号:'P',被保人姓名:'虚构甲',险种状态:'有效',险种名称:'虚构费用补偿医疗',责任:'住院医疗'}]},
   required:['材料甲','材料乙','材料丙']};
 const sheet={'!ref':'A1:M3'};
 for(const [k,v] of Object.entries({E2:'被保人',L2:'业务员',M2:'备注',A3:id,C3:'虚构机构',E3:'虚构甲',L3:'虚构乙',M3:'原有备注'}))
   sheet[k]={t:'s',v};
 const session=require('./批次重跑.cjs').createReviewSession();
 await session.refresh([{input,directory:process.argv[1],manifest}],sheet);
 const {review,issues}=session.read(id);
 assert.deepEqual(new Set(issues),new Set(['本次申请的重大疾病尚未匹配，请核对。','材料乙影像待辨认','缺少材料丙']));
 assert.equal(review.proposal.cell,'M3');
 assert.equal(review.proposal.after,'原有备注'+String.fromCharCode(10)+'缺少材料丙');
 assert.equal(sheet.M3.v,'原有备注');
 assert.equal(review.draft.text,'虚构乙客户虚构甲，缺少材料丙');
})().catch(e=>{console.error(e);process.exitCode=1;});
"""
    subprocess.run([str(here.parents[1] / "程序/node.exe"), "-e", script, directory],
                   input=json.dumps(manifest).encode("utf-8"), cwd=here, check=True)
print("PASS 本地 OCR 清晰页、重度模糊页、影像清单及缺件分类")
