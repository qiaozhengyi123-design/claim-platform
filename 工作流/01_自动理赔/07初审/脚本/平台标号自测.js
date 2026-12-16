// 315：server.js labelImages（平台给图片标「发票1」「费用清单1-2」）的自测——从 server.js 里抠出函数直接跑，不起服务。
// 用法：node 平台标号自测.js   （在仓库任意位置都行）
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'server.js'), 'utf8');
const st = src.indexOf('function labelImages(images)');
let d = 0, i = src.indexOf('{', st);
for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}') { d--; if (!d) break; } }
const labelImages = new Function(src.slice(st, i + 1) + ';return labelImages;')();
const run = (arr) => { const x = arr.map((o) => ({ type: o.t, _rec: o })); labelImages(x); return x.map((y) => y.label).join(' '); };
const cases = [
  ['0706 没拍进页码的末页（带总金额）传在最前', [{ t: '发票', 金额合计: 22985.18 }, { t: '费用清单', 有合计行: true, 清单合计: [22985.18] }, { t: '费用清单', 页码: '第1页/共3页' }, { t: '费用清单', 页码: '第2页/共3页' }],
    '发票1 费用清单1-3 费用清单1-1 费用清单1-2'],
  ['0751 第1页、末页(没页码带合计)、第2页', [{ t: '发票', 金额合计: 18911.84 }, { t: '费用清单', 页码: '第1页/共3页' }, { t: '费用清单', 续页: true, 有合计行: true, 清单合计: [18911.84] }, { t: '费用清单', 页码: '第2页/共3页' }],
    '发票1 费用清单1-1 费用清单1-3 费用清单1-2'],
  ['0751 第1页单独、末页(没页码、自成一份)+第2页', [{ t: '发票', 金额合计: 18911.84 }, { t: '费用清单', 页码: '第1页/共3页' }, { t: '费用清单', 有合计行: true, 清单合计: [18911.84] }, { t: '费用清单', 页码: '第2页/共3页' }],
    '发票1 费用清单1-1 费用清单1-3 费用清单1-2'],
  ['0738 五张门诊清单各对各的票', [{ t: '发票', 金额合计: 101.02 }, { t: '发票', 金额合计: 41.12 }, { t: '费用清单', 有合计行: true, 清单合计: [41.12] }, { t: '费用清单', 有合计行: true, 清单合计: [101.02] }],
    '发票1 发票2 费用清单2-1 费用清单1-1'],
  ['0688 缺第2页', [{ t: '发票', 金额合计: 100 }, { t: '费用清单', 页码: '第1页/共3页' }, { t: '费用清单', 页码: '第3页/共3页', 有合计行: true, 清单合计: [100] }], '发票1 费用清单1-1 费用清单1-3'],
  ['0740 没页码、合计页传在前', [{ t: '发票', 金额合计: 7842.77 }, { t: '费用清单', 有合计行: true, 清单合计: [7842.77] }, { t: '费用清单', 续页: true }], '发票1 费用清单1-2 费用清单1-1'],
];
let ok = 0;
for (const [name, arr, want] of cases) {
  const got = run(arr);
  console.log((got === want ? '  ✓ ' : '  ✗ ') + name + (got === want ? '' : '  得到：' + got + '  应为：' + want));
  if (got === want) ok++;
}
console.log('\n自测：' + ok + '/' + cases.length + ' 通过');
process.exit(ok === cases.length ? 0 : 1);
