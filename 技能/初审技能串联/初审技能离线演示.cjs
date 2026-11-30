'use strict';
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const ocrPython=path.join(require('node:os').homedir(),'Tools','rapidocr','Scripts','python.exe');
const checks = [
  ['初审页角色字段隔离','角色表单验收.cjs'],
  ['采集结果与人员角色','采集结果适配验收.cjs'],
  ['虚构影像到登记和通知草稿','影像文字验收.py',ocrPython],
  ['有效保单与险种证据','险种证据验收.cjs'],
  ['补件后重新审核', '重跑验收.cjs'],
  ['医疗跨保险期间', '跨期验收.cjs'],
  ['职业与单位复核', '职业资料验收.cjs'],
  ['年龄与地址核对', '人员资料验收.cjs'],
  ['身份核对', '../跨层身份只读对照/虚构验收.cjs'],
  ['异常累计和缺件判断', '虚构验收.cjs'],
  ['影像目录', '影像目录验收.cjs'],
  ['登记备注', '登记备注验收.cjs'],
  ['工作流结果节点', '原生节点验收.cjs'],
  ['批次核对与通知草稿', '批次验收.cjs']
];
let passed = 0;
console.log('初审技能离线演示 · 使用虚构案件');
for (const [title,file,interpreter=process.execPath] of checks) {
  console.log('\n'+title);
  const result=spawnSync(interpreter,[path.resolve(__dirname,file)],{stdio:'inherit',env:{...process.env,PYTHONUTF8:'1',PYTHONIOENCODING:'utf-8'}});
  if (!result.error && result.status === 0) passed++;
  else { console.error(title+'验收失败'); process.exitCode=1; }
}
console.log('\n已通过 '+passed+' / '+checks.length+' 组验收。');
