'use strict';

function dateOnly(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const stamp=Date.parse(value+'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10)===value;
}

function periodIssues(caseId, coverage, interval) {
  if (!interval) return [];
  const {start,end}=interval;
  if (interval.caseId!==caseId || !dateOnly(start) || !dateOnly(end) || start>end)
    return ['本次出险区间待核。'];
  const notes=new Set();
  for(const row of coverage.active_riders) {
    const kind=row?.责任;
    if (!['意外伤害医疗','住院医疗'].includes(kind) || !coverage.needs.includes(kind)) continue;
    const from=row.生效日期, cut=row.保险止期;
    if (!dateOnly(from) || !dateOnly(cut) || from>cut) {
      notes.add(kind+'保险期间待核。');
      continue;
    }
    if (from>start || cut<start || cut>=end) continue;
    const next=new Date(Date.parse(cut+'T00:00:00Z')+86400000).toISOString().slice(0,10);
    const policy=row.保单号 ? '（保单尾号'+String(row.保单号).slice(-4)+'）' : '';
    notes.add(kind+policy+'跨保险止期，请分案核对：'+start+' 至 '+cut+'、'+next+' 至 '+end+'。');
  }
  return [...notes];
}
module.exports={periodIssues};

