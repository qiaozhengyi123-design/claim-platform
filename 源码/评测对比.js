const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const LOCAL_FILE = path.join(ROOT, '数据', 'Agent评测结果.json');
const DSH_FILE = path.join(ROOT, '数据', 'Agent评测结果-DSH.json');
const OUT = path.join(ROOT, '数据', 'Agent评测对比.md');

function read(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { return null; }
}

const local = read(LOCAL_FILE);
const dsh = read(DSH_FILE);
if (!local || !dsh) {
  console.error('缺少评测结果；先跑 --brain=local 和 --brain=dsh。');
  process.exit(1);
}

const localMap = new Map((local.rows || []).map((row) => [row.id, row]));
const dshMap = new Map((dsh.rows || []).map((row) => [row.id, row]));
const ids = [...new Set([...localMap.keys(), ...dshMap.keys()])];
const rows = ids.map((id) => ({
  id,
  local: localMap.get(id) || null,
  dsh: dshMap.get(id) || null,
}));

const lines = [
  '# Agent 评测对比',
  '',
  `- 本地模型：${local.passed}/${local.total}，${local.seconds} 秒`,
  `- DSH 大脑：${dsh.passed}/${dsh.total}，${dsh.seconds} 秒`,
  '',
  '| 任务 | 本地 | 秒 | DSH | 秒 |',
  '| --- | --- | --- | --- | --- |',
  ...rows.map((row) => {
    const localText = row.local ? (row.local.passed ? '通过' : '失败') : '-';
    const dshText = row.dsh ? (row.dsh.passed ? '通过' : '失败') : '-';
    return `| ${row.id} | ${localText} | ${row.local ? row.local.seconds : '-'} | ${dshText} | ${row.dsh ? row.dsh.seconds : '-'} |`;
  }),
  '',
  '> 同一套自建题；本地模型和 DSH 都跑一遍。不是行业基准，只用于自己对比。',
];
fs.writeFileSync(OUT, lines.join('\n'), 'utf8');
console.log(lines.join('\n'));
console.log(`\n报告：${OUT}`);
