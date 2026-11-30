'use strict';
const XLSX = require('xlsx');
const {reviewCase} = require('./初审串联.cjs');

function prepareLedgerDraft(sheet, input) {
  const stop = reason => {
    const review = reviewCase({...input,ledgerRow:null});
    return {review, proposal:null, reason};
  };
  if (!sheet?.['!ref'] || !input.caseId) return stop('登记表或立案号缺失');
  const plain = key => {
    const cell = sheet[key];
    if (!cell) return '';
    return !cell.f && typeof cell.v === 'string' && cell.t !== 'e' && !cell.v.trim().startsWith('#')
      ? cell.v : null;
  };
  for (const [col,title] of Object.entries({E:'被保人',L:'业务员',M:'备注'})) {
    if (plain(col+'2')?.trim() !== title) return stop('登记表表头待核');
  }
  const end = XLSX.utils.decode_range(sheet['!ref']).e.r + 1;
  let row = 0;
  for (let i=3;i<=end;i++) {
    if (plain('A'+i)?.trim() !== input.caseId) continue;
    if (row) return stop('完整立案号匹配到多行');
    row = i;
  }
  if (!row) return stop('登记表尚无本案完整立案号');
  const ledgerRow = {caseId:input.caseId,insured:plain('E'+row)?.trim(),
    agent:plain('L'+row)?.trim(),institution:plain('C'+row)?.trim()};
  const review = reviewCase({...input,ledgerRow});
  const draft = review.materialDraft;
  if (!draft?.text) return {review,proposal:null};
  const before = plain('M'+row);
  if (before === null) return {review,proposal:null,reason:'原备注不是可合并的纯文本'};
  const remark = draft.remark;
  if (before.split(/\r\n|\r|\n/).includes(remark)) return {review,proposal:null,reason:'本条备注已存在'};
  const separator = !before || /[\r\n]$/.test(before) ? '' : before.includes('\r\n') ? '\r\n' : '\n';
  return {review,proposal:{caseId:input.caseId,cell:'M'+row,before,after:before+separator+remark}};
}
module.exports = {prepareLedgerDraft};

