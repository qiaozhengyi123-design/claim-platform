'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
let catalog;

function assessOccupation(caseId, data, decision) {
  const pending=issue=>({issue,evidence:null});
  if (!caseId || data?.caseId!==caseId || typeof data.code!=='string' ||
      typeof data.workUnit!=='string' || !data.workUnit.trim())
    return pending('职业或保单层工作单位待核。');
  if (!catalog) {
    try {
      const file=path.join(__dirname,'../../../总助手/规则/职业代码表.json');
      catalog=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
      if (!Array.isArray(catalog)) throw Error();
    } catch { catalog=null; return pending('职业代码清单暂不可用。'); }
  }
  const matches=catalog.filter(row=>String(row.代码)===data.code.trim());
  if(matches.length!==1) return pending('职业代码未唯一匹配清单，请核对。');
  const row=matches[0],workUnit=data.workUnit.trim();
  const evidence={code:String(row.代码),role:row.工作内容,industry:row.类别,
    subgroup:row.细类,listedGrade:row.职业等级,workUnit};
  const key=createHash('sha256').update(JSON.stringify([caseId,evidence])).digest('hex');
  const valid=decision?.key===key && ['plausible','uncertain'].includes(decision.assessment) &&
    typeof decision.reason==='string' && decision.reason.trim();
  return {key,evidence,assessment:valid?decision.assessment:'pending',
    reason:valid?decision.reason.trim():'',
    issue:valid && decision.assessment==='plausible'?null:'职业与工作单位的对应关系待核。'};
}
module.exports={assessOccupation};

