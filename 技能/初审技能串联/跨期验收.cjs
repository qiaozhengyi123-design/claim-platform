'use strict';
const assert=require('node:assert/strict');
const {reviewCase}=require('./初审串联.cjs');
function check(start,end,cut,kind='住院医疗',overrides={}) {
  const row={责任:kind,险种名称:kind,险种状态:"有效",被保人姓名:"甲",生效日期:'2023-01-01',保险止期:cut,保单号:'TEST-P0001'};
  const input={caseId:'T',claim:{caseId:'T',people:{出险人:{姓名:'甲'}}},eventInterval:{caseId:'T',start,end},
    coverage:{ok:true,caseNo:'T',needs:[kind],insured:"甲",policies:[{保单号:row.保单号,被保人:"甲",状态:"有效"}],active_riders:[row,row]},required:['材料甲'],
    inventory:{caseId:'T',complete:true,items:[]},...overrides};
  const result=reviewCase(input);
  assert.deepEqual(result.missing,['材料甲']);
  return result.issues;
}
for (const [a,b,cut,next] of [
 ['2026-10-30','2026-11-03','2026-10-31','2026-11-01'],
 ['2026-12-31','2027-01-02','2026-12-31','2027-01-01'],
 ['2024-02-28','2024-03-01','2024-02-28','2024-02-29'],
 ['2024-02-28','2024-03-01','2024-02-29','2024-03-01']
]) {
  for(const kind of ['意外伤害医疗','住院医疗']) {
    const split=check(a,b,cut,kind).filter(x=>x.includes('跨保险止期'));
    assert.equal(split.length,1);
    assert.ok(split[0].includes(a+' 至 '+cut+'、'+next+' 至 '+b));
  }
}
for(const cut of ['2026-10-29','2026-11-03','2026-11-05'])
  assert.ok(!check('2026-10-30','2026-11-03',cut).some(x=>x.includes('跨保险止期')));
assert.ok(!check('2026-10-30','2026-11-03','2026-10-31','重大疾病').some(x=>x.includes('跨保险止期')));
assert.ok(check('2026-02-29','2026-03-03','2026-03-01').includes('本次出险区间待核。'));
assert.ok(check('2026-10-30','2026-11-03','2026-10-31','住院医疗',{eventInterval:{caseId:'other',start:'2026-10-30',end:'2026-11-03'}}).includes('本次出险区间待核。'));
console.log('PASS 医疗跨期、含止期、年末与闰日、单段、重复险种、非医疗隔离、缺件继续核对');

