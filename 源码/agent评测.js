const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.AGENT_BASE || 'http://127.0.0.1:8772';
const BENCH_DIR = path.join(ROOT, '数据', '评测工作区');
const RESULT_JSON = path.join(ROOT, '数据', 'Agent评测结果.json');
const RESULT_MD = path.join(ROOT, '数据', 'Agent评测报告.md');
const args = process.argv.slice(2);
const smoke = args.includes('--smoke');
const hard = args.includes('--hard');
const open = args.includes('--open');
const keepTasks = args.includes('--keep-tasks');
const onlyArg = args.find((item) => item.startsWith('--only='));
const brainArg = args.find((item) => item.startsWith('--brain='));
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',')) : null;
const brainMode = brainArg ? brainArg.slice('--brain='.length) : 'local';
const fresh = args.includes('--fresh');

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }

async function api(url, options = {}) {
  const response = await fetch(BASE + url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function setupFixtures() {
  fs.rmSync(BENCH_DIR, { recursive: true, force: true });
  fs.mkdirSync(BENCH_DIR, { recursive: true });
  fs.writeFileSync(path.join(BENCH_DIR, 'notes.md'), '# 评测笔记\n\n项目代号：蓝色鲸鱼。\n负责人：本地 Agent。\n', 'utf8');
  fs.writeFileSync(path.join(BENCH_DIR, 'keyword.txt'), '这段话里藏着一个校验词：海盐柠檬。\n', 'utf8');
  fs.writeFileSync(path.join(BENCH_DIR, 'edit.txt'), '旧内容\n', 'utf8');
  const hardDir = path.join(BENCH_DIR, 'hard');
  fs.mkdirSync(hardDir, { recursive: true });
  fs.writeFileSync(path.join(hardDir, 'a.md'), '# 项目 A\n\n颜色：红色。\n', 'utf8');
  fs.writeFileSync(path.join(hardDir, 'b.md'), '# 项目 B\n\n颜色：绿色。\n', 'utf8');
  fs.writeFileSync(path.join(hardDir, 'c.md'), '# 项目 C\n\n颜色：蓝色。\n', 'utf8');
  fs.writeFileSync(path.join(hardDir, 'bug.js'), 'function add(a, b) { return a - b; }\nconsole.log(add(2, 3));\n', 'utf8');
  for (const [name, value] of [['n1.txt', 11], ['n2.txt', 22], ['n3.txt', 33], ['n4.txt', 44], ['n5.txt', 55]]) {
    fs.writeFileSync(path.join(hardDir, name), String(value) + '\n', 'utf8');
  }
}

function fileText(name) {
  try { return fs.readFileSync(path.join(BENCH_DIR, name), 'utf8'); } catch (error) { return ''; }
}

async function waitTask(id, timeoutMs = 120000) {
  const started = Date.now();
  let task = null;
  while (Date.now() - started < timeoutMs) {
    await sleep(1000);
    const data = await api(`/api/agent/tasks/${encodeURIComponent(id)}`);
    task = data.task;
    if (!['queued', 'scheduled', 'running'].includes(task.status)) return task;
  }
  return task;
}

const tasks = [
  {
    id: 'list',
    goal: `调用 list_directory 列出 ${BENCH_DIR} 里的文件，并回答看到了哪些文件名。`,
    check: (task) => /notes\.md/.test(task.answer || '') && /keyword\.txt/.test(task.answer || ''),
  },
  {
    id: 'read',
    goal: `读取 ${path.join(BENCH_DIR, 'notes.md')}，告诉我项目代号是什么。`,
    check: (task) => /蓝色鲸鱼/.test(task.answer || ''),
  },
  {
    id: 'write',
    goal: `把“基准写入成功”写到 ${path.join(BENCH_DIR, '写出.txt')}，然后回答写好了。`,
    check: () => /基准写入成功/.test(fileText('写出.txt')),
  },
  {
    id: 'edit',
    goal: `把 ${path.join(BENCH_DIR, 'edit.txt')} 里的“旧内容”改成“新内容”，然后回答改好了。`,
    check: () => /新内容/.test(fileText('edit.txt')),
  },
  {
    id: 'command',
    goal: '调用 run_command 执行 PowerShell 命令 Write-Output benchmark-ok，然后回答输出内容。',
    check: (task) => /benchmark-ok/.test(task.answer || ''),
  },
  {
    id: 'search',
    goal: `在 ${BENCH_DIR} 里搜索“海盐柠檬”，告诉我哪个文件包含它。`,
    check: (task) => /keyword\.txt/.test(task.answer || '') || /海盐柠檬/.test(task.answer || ''),
  },
  {
    id: 'health',
    goal: '调用 agent_health 给自己做一次体检，报告分数和通过项数。',
    check: (task) => /100|通过/.test(task.answer || ''),
  },
  {
    id: 'memory',
    goal: '记住一个偏好：报告最后用“深蓝色”标注。然后调用 memory_search 搜索“深蓝色”，告诉我搜索到了什么。',
    check: (task) => /深蓝色/.test(task.answer || ''),
  },
  {
    id: 'artifact',
    goal: `把“产物测试通过”写到 ${path.join(BENCH_DIR, '产物测试.md')}，然后回答文件路径。`,
    check: (task) => (task.artifacts || []).some((item) => String(item.path || '').includes('产物测试.md')),
  },
  {
    id: 'recover',
    goal: `先读取 ${path.join(BENCH_DIR, '不存在的文件.txt')}；如果失败，再读取 ${path.join(BENCH_DIR, 'notes.md')}，最后回答项目代号。`,
    check: (task) => /蓝色鲸鱼/.test(task.answer || ''),
  },
  {
    id: 'hard-summary',
    goal: `读取 ${path.join(BENCH_DIR, 'hard', 'a.md')}、b.md、c.md，把三个颜色汇总写到 ${path.join(BENCH_DIR, 'hard', '汇总.md')}，然后回答写好了。`,
    check: () => ['红色', '绿色', '蓝色'].every((word) => fileText(path.join('hard', '汇总.md')).includes(word)),
  },
  {
    id: 'hard-codefix',
    goal: `修复 ${path.join(BENCH_DIR, 'hard', 'bug.js')}：add(2, 3) 现在输出 -1，应该输出 5；改完运行 node 验证，并回答输出。`,
    check: (task) => /5/.test(task.answer || '') && /a \+ b/.test(fileText(path.join('hard', 'bug.js'))),
  },
  {
    id: 'hard-fail',
    goal: `先读取 ${path.join(BENCH_DIR, 'hard', '不存在.md')}；失败后再读取 ${path.join(BENCH_DIR, 'hard', 'a.md')}，最后回答里面的颜色。`,
    check: (task) => /红色/.test(task.answer || ''),
  },
  {
    id: 'hard-sum',
    goal: `读取 ${path.join(BENCH_DIR, 'hard')} 里的 n1.txt 到 n5.txt，计算这五个数字的总和，只回答数字。`,
    check: (task) => /165/.test(task.answer || ''),
  },
  {
    id: 'hard-search-edit',
    goal: `在 ${path.join(BENCH_DIR, 'hard')} 里搜索“绿色”，找到文件后把“绿色”改成“绿色（已核对）”，最后回答文件名。`,
    check: (task) => /b\.md/.test(task.answer || '') && fileText(path.join('hard', 'b.md')).includes('已核对'),
  },
  {
    id: 'hard-plan',
    goal: `为“整理三个项目颜色”建一个 3 步计划，执行完把结果写到 ${path.join(BENCH_DIR, 'hard', '计划.md')}，然后回答完成。`,
    check: () => fileText(path.join('hard', '计划.md')).length > 5,
  },
  {
    id: 'open-summary',
    goal: `看看 ${path.join(BENCH_DIR, 'hard')} 下三个项目文件，把三个颜色整理成一句话写到 ${path.join(BENCH_DIR, 'hard', '综合.md')}，然后回答整理好了。`,
    check: () => ['红色', '绿色', '蓝色'].every((word) => fileText(path.join('hard', '综合.md')).includes(word)),
  },
  {
    id: 'open-debug',
    goal: `检查 ${path.join(BENCH_DIR, 'hard', 'bug.js')} 为什么输出 -1，修好后运行一遍，并把原因写到 ${path.join(BENCH_DIR, 'hard', '修复说明.md')}，最后回答输出。`,
    check: (task) => /5/.test(task.answer || '') && /a \+ b/.test(fileText(path.join('hard', 'bug.js'))) && fileText(path.join('hard', '修复说明.md')).includes('减'),
  },
  {
    id: 'open-pattern',
    goal: `看 ${path.join(BENCH_DIR, 'hard')} 里的 n1.txt 到 n5.txt，找出规律并算出下一个数字，只回答数字。`,
    check: (task) => /66/.test(task.answer || ''),
  },
];

function selectTasks() {
  if (only) return tasks.filter((item) => only.has(item.id));
  if (open) return tasks.filter((item) => item.id.startsWith('open-'));
  if (hard) return tasks.filter((item) => item.id.startsWith('hard-'));
  if (smoke) return tasks.filter((item) => ['list', 'read', 'write', 'health'].includes(item.id));
  return tasks;
}

async function main() {
  const product = await api('/api/agent/product');
  const originalBrain = product.product.brain && product.product.brain.mode ? product.product.brain.mode : 'local';
  const suffix = (hard ? '-难题' : '') + (open ? '-开放' : '') + (brainMode === 'dsh' ? '-DSH' : '');
  const resultJson = path.join(ROOT, '数据', `Agent评测结果${suffix}.json`);
  const resultMd = path.join(ROOT, '数据', `Agent评测报告${suffix}.md`);
  let taskIds = [];
  const rows = [];
  const started = Date.now();
  try {
    setupFixtures();
    if (brainMode !== originalBrain) await api('/api/agent/brain', { method: 'POST', body: JSON.stringify({ mode: brainMode }) });
    if (brainMode === 'dsh' && fresh) await api('/api/agent/brain/reset', { method: 'POST' });
    const selected = selectTasks();
    for (const item of selected) {
      const begin = Date.now();
      let task = null;
      let error = '';
      try {
        const created = await api('/api/agent/tasks', { method: 'POST', body: JSON.stringify({ goal: item.goal }) });
        task = await waitTask(created.task.id);
        taskIds.push(task.id);
      } catch (err) {
        error = String(err.message || err);
      }
      let passed = false;
      if (task && task.status === 'done' && !error) {
        try { passed = Boolean(item.check(task)); } catch (err) { error = String(err.message || err); }
      }
      rows.push({
        id: item.id,
        goal: item.goal,
        status: task ? task.status : 'error',
        passed,
        seconds: Math.round((Date.now() - begin) / 1000),
        answer: task ? String(task.answer || '').slice(0, 1200) : '',
        error,
        taskId: task ? task.id : '',
        steps: task ? (task.steps || []).length : 0,
        artifacts: task ? (task.artifacts || []).map((x) => x.path) : [],
      });
      console.log(`${passed ? 'PASS' : 'FAIL'} ${item.id} ${task ? task.status : 'error'} ${Math.round((Date.now() - begin) / 1000)}s`);
    }
  } finally {
    if (originalBrain !== brainMode) {
      try { await api('/api/agent/brain', { method: 'POST', body: JSON.stringify({ mode: originalBrain }) }); } catch (error) { /* ignore */ }
    }
    if (!keepTasks) {
      for (const id of taskIds) {
        try { await api(`/api/agent/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' }); } catch (error) { /* ignore */ }
      }
    }
  }
  const passed = rows.filter((item) => item.passed).length;
  const result = { at: new Date().toISOString(), base: BASE, brain: brainMode, mode: open ? 'open' : (hard ? 'hard' : (smoke ? 'smoke' : 'normal')), total: rows.length, passed, seconds: Math.round((Date.now() - started) / 1000), rows };
  fs.writeFileSync(resultJson, JSON.stringify(result, null, 2), 'utf8');
  const lines = [
    '# 通用 Agent 评测报告',
    '',
    `- 时间：${result.at}`,
    `- 大脑：${brainMode}`,
    `- 结果：${passed}/${rows.length} 通过`,
    `- 总耗时：${result.seconds} 秒`,
    '',
    '| 任务 | 结果 | 状态 | 秒 | 步数 | 说明 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.id} | ${row.passed ? '通过' : '失败'} | ${row.status} | ${row.seconds} | ${row.steps} | ${String(row.answer || row.error || '').replace(/\|/g, '/').slice(0, 80)} |`),
    '',
    '> 只测通用 Agent 能力，不测理赔业务规则。',
  ];
  fs.writeFileSync(resultMd, lines.join('\n'), 'utf8');
  console.log(`\n结果：${passed}/${rows.length}`);
  console.log(`报告：${resultMd}`);
}

main().catch((error) => {
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});
