'use strict';
function fiveParts(value) {
  if (!Array.isArray(value) || value.length!==5 || value.some(p=>typeof p!=='string')) return null;
  const parts=value.map(p=>p.trim());
  if (parts[3] && parts[4].startsWith(parts[3])) parts[4]=parts[4].slice(parts[3].length).trim();
  return parts;
}
function addressCheck(claim,policy) {
  const a=fiveParts(claim), b=fiveParts(policy);
  const ready=p=>p && p.every(Boolean);
  const issues=[];
  // 只提取明确写出的村名或末尾门牌号。换种写法交由人工判断。
  const village=p=>p?.[3]?.match(/^(.+村)$/)?.[1] || p?.[4]?.match(/^(.+?)村/)?.[1];
  const door=p=>p?.[4]?.match(/(\d+)号$/)?.[1];
  for (const token of [village,door]) {
    if(token(a) && token(b) && token(a)!==token(b)) {
      return {issues:['联系地址存在差异，请核对。'],suggestion:null};
    }
  }
  if (!ready(a) && !ready(b)) issues.push('联系地址不完整，需整改。');
  const source=ready(a)?a:ready(b)?b:null;
  const suggestion=source && (!Array.isArray(claim)||source.some((s,i)=>s!==claim[i]))?source:null;
  return {issues,suggestion};
}
function dateParts(s) {
  if(typeof s!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d=new Date(s+'T00:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===s?s.split('-').map(Number):null;
}
function preschoolCheck(birth,review,occupation,caseType) {
  if(!occupation?.includes('学龄前')) return [];
  const a=dateParts(birth), b=dateParts(review);
  if(!a||!b||review<birth) return ['初审日期或出生日期待核。'];
  const months=(b[0]-a[0])*12+b[1]-a[1]-(b[2]<a[2]?1:0);
  if(months>=96 || (months>84 && caseType==='普通案件'))
    return ['初审时年龄与学龄前儿童职业是否相符，需核对。'];
  return [];
}
module.exports={addressCheck,preschoolCheck};

