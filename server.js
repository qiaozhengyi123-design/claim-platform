/*
 * 自动理赔搭建平台 · 本地服务
 * 默认监听 127.0.0.1:8772（可用 PORT 环境变量覆盖），不对外联网（除主动配置的模型 / 飞书接口）。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile, spawn } = require('child_process');

const ROOT = __dirname;
const WEB = path.join(ROOT, '页面');
const DATA = path.join(ROOT, '数据');
const CASE_DIR = path.join(ROOT, '案例');
const TPL_DIR = path.join(ROOT, '模板');
const CHAT_IMAGE_DIR = path.join(DATA, '对话图片');
const BACKUP_DIR = path.join(DATA, '文件备份');
const FILE_LOG = path.join(DATA, '文件操作日志.txt');
const TOOL_LOG = path.join(DATA, '工具调用日志.txt');
const BROWSER_PROFILE = path.join(DATA, '浏览器配置');
const BROWSER_SHOTS = path.join(DATA, '浏览器截图');
const PDF_PAGES_DIR = path.join(DATA, 'PDF页面');
const DOWNLOAD_DIR = path.join(DATA, '下载');
const TEMP_DIR = path.join(DATA, '临时');
const CRASH_LOG = path.join(DATA, '崩溃日志.txt');
const SKILL_DIR = path.join(DATA, '技能');
const PERMISSIONS_FILE = path.join(DATA, '权限.json');
const DEFAULT_PERMISSIONS = { write: true, shell: true, desktop: true, gitCommit: true };
const CLAIMS_CONFIG_FILE = path.join(DATA, '系统接入.json');
const CLAIMS_RULES_FILE = path.join(DATA, '理赔规则.json');
const CLAIMS_RULES_HISTORY_FILE = path.join(DATA, '理赔规则历史.json');
const CLAIMS_PENDING_FILE = path.join(DATA, '规则待确认.json');
const CLAIMS_DECISION_FILE = path.join(DATA, '案件处置记录.json');
const CLAIMS_DECISION_PENDING_FILE = path.join(DATA, '案件待确认.json');
const DEFAULT_CLAIMS_RULES = { dedupeInvoices: false, selfPayCompare: 'raw', requirePolicyActive: true, requireImagesReadable: true };
const WORKSPACE_ROOT = path.join(ROOT, '..', '..');
const PORT = Number(process.env.PORT) || 8772;
// 桌面快捷方式用：启动时间比 server.js 改动时间早，说明打过补丁还没重启，双击会自动换新（048）
const SERVER_STARTED_AT = Date.now();

const FLOWS_FILE = path.join(DATA, 'flows.json');
const SETTINGS_FILE = path.join(DATA, 'settings.json');
const MODULES_FILE = path.join(DATA, '模块.json');
const RUNS_FILE = path.join(DATA, '运行记录.json');
const AGENT_TASKS_FILE = path.join(DATA, 'agent任务.json');
const TASK_ARCHIVE_DIR = path.join(DATA, '任务归档');
const MAINTENANCE_FILE = path.join(DATA, '运维配置.json');
const AGENT_HEALTH_HISTORY = path.join(DATA, 'Agent体检历史.jsonl');
const AGENT_REPAIR_PENDING = path.join(DATA, 'Agent修复待确认.json');
const AGENT_ALERT_ACK_FILE = path.join(DATA, 'Agent告警确认.json');
const AGENT_ALERT_STATE_FILE = path.join(DATA, 'Agent告警状态.json');
const AGENT_ALERT_LOG_FILE = path.join(DATA, 'Agent告警日志.jsonl');
const AGENT_ALERT_FIX_PENDING = path.join(DATA, 'Agent告警修复待确认.json');
const BRAIN_CONFIG_FILE = path.join(DATA, '大脑配置.json');
const DSH_SESSION_FILE = path.join(DATA, 'DSH大脑会话.json');
const DEFAULT_BRAIN_CONFIG = { mode: 'local', name: '本地模型', endpoint: '', note: 'DSH 作为大脑的桥接配置；未填 endpoint 时用本地模型' };
const CAPABILITY_ROUTES = [
  { id: 'files', name: '文件读写/搜索', owner: 'local-first', localTools: ['read_file', 'write_file', 'edit', 'glob', 'grep', 'list_directory', 'search_files'], dshTools: ['read', 'write', 'edit', 'glob', 'grep'], note: '文件直接在本机读写，快且保留备份' },
  { id: 'command', name: '命令执行', owner: 'local-first', localTools: ['run_command'], dshTools: ['pwsh'], note: '本地命令留在本地；需要 DSH 沙箱时才转' },
  { id: 'browser', name: '浏览器/网页操作', owner: 'local', localTools: ['browser_open', 'browser_click', 'browser_type', 'browser_download', 'browser_screenshot'], dshTools: [], note: 'DSH 没有浏览器手脚，必须本地' },
  { id: 'desktop', name: '桌面/UIA/截图', owner: 'local', localTools: ['desktop_screenshot', 'uia_action', 'desktop_windows'], dshTools: [], note: 'Windows 桌面只能本地做' },
  { id: 'office', name: 'Office/PDF/OCR', owner: 'local-first', localTools: ['read_docx', 'write_docx', 'read_pdf', 'read_spreadsheet', 'ocr_image', 'ocr_pdf'], dshTools: ['office', 'office-docx', 'office-pdf'], note: '本地原生库优先；复杂排版再转 DSH skill' },
  { id: 'claims', name: '理赔初审/规则/报告', owner: 'local', localTools: ['claims_review', 'claims_report', 'claims_compare', 'claims_decision', 'claims_drill'], dshTools: [], note: '业务规则和本地数据在本地，不能交出去' },
  { id: 'memory', name: '长期记忆/交接', owner: 'local', localTools: ['remember', 'recall', 'handoff_update', 'handoff_read', 'handoff_resume'], dshTools: [], note: '跨对话状态保存在本地文件' },
  { id: 'selfcheck', name: '体检/修复/趋势', owner: 'local', localTools: ['agent_health', 'agent_repair', 'agent_selfcheck', 'agent_dashboard', 'agent_trend'], dshTools: [], note: '本地状态只有本地能准确检查' },
  { id: 'taskstate', name: '任务状态/回放/审计', owner: 'local', localTools: ['audit_replay', 'task_archive', 'task_report'], dshTools: [], note: '任务记录在本机' },
  { id: 'websearch', name: '网页搜索/抓取', owner: 'local-first', localTools: ['web_search', 'fetch_url'], dshTools: ['web_search', 'web_fetch'], note: '本地搜索可用；需要 DSH 结果再转' },
  { id: 'skills', name: 'skill 安装/运行/推荐', owner: 'local-first', localTools: ['skill_install', 'use_skill', 'skill_suggest', 'skill_run'], dshTools: ['skill'], note: '本地下载和执行；DSH 负责编排' },
  { id: 'schedule', name: '定时/排队', owner: 'local-first', localTools: ['claims_schedule', 'schedule_task'], dshTools: ['schedule_create'], note: '本地任务队列优先' },
  { id: 'subagents', name: '多代理/复杂协作', owner: 'dsh', localTools: ['spawn_subagent', 'run_team'], dshTools: ['subagent', 'subagent_fork', 'workflow'], note: '本地有基础子代理；复杂树和工作流交 DSH' },
  { id: 'workflow', name: '工作流编排', owner: 'dsh', localTools: [], dshTools: ['workflow'], note: '跨很多子任务的编排交 DSH' },
  { id: 'goals', name: '跨轮目标/长期推进', owner: 'dsh', localTools: [], dshTools: ['create_goal', 'update_goal'], note: 'DSH 负责跨轮目标' },
  { id: 'plugins', name: '插件/MCP/扩展', owner: 'dsh', localTools: [], dshTools: ['plugin_manager', 'cordis_inspect_query'], note: '扩展点交 DSH' },
  { id: 'context', name: '长上下文/会话管理', owner: 'dsh', localTools: [], dshTools: ['goal', 'session'], note: 'DSH 的上下文管理更成熟' },
];
const CLAIMS_PLAN_FILE = path.join(DATA, '理赔演练计划.json');
const CLAIMS_DRILL_LOG = path.join(DATA, '理赔演练日志.jsonl');
const SKILL_USAGE_FILE = path.join(DATA, '技能使用.json');
const SKILL_PRUNE_PENDING = path.join(DATA, '技能清理待确认.json');
const DEFAULT_MAINTENANCE = { taskKeep: 100, archiveKeepDays: 30, backupKeepDays: 30, backupMaxMB: 200, memoryBackupKeep: 10 };
const AGENT_MEMORY_FILE = path.join(DATA, 'agent记忆.md');
const AGENT_RULES_FILE = path.join(DATA, 'agent行为准则.md');
const AGENT_RULES_SOURCE = path.join(ROOT, '源码', 'Agent行为准则.md');
const DEV_RULES_FILE = path.join(DATA, '开发规范.md');
const DEV_RULES_SOURCE = path.join(ROOT, '源码', '开发规范.md');
const REPO_MAP_FILE = path.join(DATA, 'repo-map.json');

for (const dir of [DATA, CASE_DIR, TPL_DIR, WEB, CHAT_IMAGE_DIR, BACKUP_DIR, BROWSER_PROFILE, BROWSER_SHOTS, PDF_PAGES_DIR, DOWNLOAD_DIR, TEMP_DIR, SKILL_DIR]) fs.mkdirSync(dir, { recursive: true });
if (!fs.existsSync(AGENT_RULES_FILE) && fs.existsSync(AGENT_RULES_SOURCE)) {
  try { fs.copyFileSync(AGENT_RULES_SOURCE, AGENT_RULES_FILE); } catch (error) { /* ignore */ }
}
if (!fs.existsSync(DEV_RULES_FILE) && fs.existsSync(DEV_RULES_SOURCE)) {
  try { fs.copyFileSync(DEV_RULES_SOURCE, DEV_RULES_FILE); } catch (error) { /* ignore */ }
}
if (!fs.existsSync(PERMISSIONS_FILE)) {
  try { fs.writeFileSync(PERMISSIONS_FILE, JSON.stringify(DEFAULT_PERMISSIONS, null, 2), 'utf8'); } catch (error) { /* ignore */ }
}
if (!fs.existsSync(CLAIMS_CONFIG_FILE)) {
  try { fs.writeFileSync(CLAIMS_CONFIG_FILE, JSON.stringify({ name: '理赔系统', baseUrl: '', loginUrl: '', username: '', password: '', dryRun: true, selectors: {} }, null, 2), 'utf8'); } catch (error) { /* ignore */ }
}
if (!fs.existsSync(CLAIMS_RULES_FILE)) {
  try { fs.writeFileSync(CLAIMS_RULES_FILE, JSON.stringify(DEFAULT_CLAIMS_RULES, null, 2), 'utf8'); } catch (error) { /* ignore */ }
}
if (!fs.existsSync(MAINTENANCE_FILE)) {
  try { fs.writeFileSync(MAINTENANCE_FILE, JSON.stringify(DEFAULT_MAINTENANCE, null, 2), 'utf8'); } catch (error) { /* ignore */ }
}
if (!fs.existsSync(BRAIN_CONFIG_FILE)) {
  try { fs.writeFileSync(BRAIN_CONFIG_FILE, JSON.stringify(DEFAULT_BRAIN_CONFIG, null, 2), 'utf8'); } catch (error) { /* ignore */ }
}

function logCrash(kind, error) {
  try {
    const detail = error && error.stack ? error.stack : String(error || '');
    fs.appendFileSync(CRASH_LOG, `\n[${nowIso()}] ${kind}\n${detail.slice(0, 4000)}\n`, 'utf8');
  } catch (logError) { /* ignore */ }
}
process.on('uncaughtException', (error) => {
  logCrash('uncaughtException', error);
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logCrash('unhandledRejection', reason);
});

/* ---------------------------------------------------------------- 基础工具 */

const nowIso = () => new Date().toISOString();
const uid = (prefix) => prefix + '-' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
const clone = (value) => JSON.parse(JSON.stringify(value));

function readJson(file, fallback) {
  try {
    let text = fs.readFileSync(file, 'utf8');
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    return JSON.parse(text);
  } catch (error) {
    try {
      let backup = fs.readFileSync(file + '.bak', 'utf8');
      if (backup.charCodeAt(0) === 0xfeff) backup = backup.slice(1);
      return JSON.parse(backup);
    } catch (backupError) {
      return fallback;
    }
  }
}
function writeJson(file, data) {
  const text = JSON.stringify(data, null, 2);
  const temp = file + '.tmp-' + process.pid;
  try {
    fs.writeFileSync(temp, text, 'utf8');
    if (fs.existsSync(file)) {
      try { fs.copyFileSync(file, file + '.bak'); } catch (error) { /* ignore */ }
    }
    try { fs.renameSync(temp, file); }
    catch (error) {
      fs.writeFileSync(file, text, 'utf8');
      try { fs.rmSync(temp, { force: true }); } catch (cleanupError) { /* ignore */ }
    }
  } catch (error) {
    try { fs.writeFileSync(file, text, 'utf8'); } catch (writeError) { /* ignore */ }
    try { fs.rmSync(temp, { force: true }); } catch (cleanupError) { /* ignore */ }
  }
}
function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function toNumber(value) {
  const n = Number(String(value == null ? '' : value).replace(/[,，\s元]/g, ''));
  return Number.isFinite(n) ? n : 0;
}
function money(value) {
  return (Math.round(Number(value || 0) * 100) / 100).toFixed(2);
}
function text(value) {
  return String(value == null ? '' : value).trim();
}
function parseDate(value) {
  const s = text(value).replace(/\//g, '-').slice(0, 10);
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function ageAt(birth, at) {
  const b = parseDate(birth);
  if (!b) return null;
  const a = parseDate(at) || new Date();
  let age = a.getFullYear() - b.getFullYear();
  if (a.getMonth() < b.getMonth() || (a.getMonth() === b.getMonth() && a.getDate() < b.getDate())) age--;
  return age;
}

/* ---------------------------------------------------------------- 设置 */

const DEFAULT_SETTINGS = {
  endpoint: 'https://api.deepseek.com',
  key: '',
  textModel: 'deepseek-flash',
  imageModel: 'deepseek-flash',
  enabled: false,
  feishuWebhook: '',
};

function normalizeModel(value, fallback = 'deepseek-flash') {
  let name = text(value).replace(/[（(].*?[）)]/g, '').trim();
  if (!name) return fallback;
  const lower = name.toLowerCase().replace(/\s+/g, '');
  if (lower.includes('v4.1') || lower.includes('v4-1') || lower.includes('flash')) return 'deepseek-flash';
  if (lower.includes('v4-pro') || lower.includes('v4pro')) return 'deepseek-v4-pro';
  return name;
}

function readSettings() {
  const settings = { ...DEFAULT_SETTINGS, ...readJson(SETTINGS_FILE, {}) };
  settings.textModel = normalizeModel(settings.textModel, DEFAULT_SETTINGS.textModel);
  settings.imageModel = normalizeModel(settings.imageModel, DEFAULT_SETTINGS.imageModel);
  return settings;
}
function writeSettings(body) {
  const clean = {
    endpoint: text(body.endpoint) || DEFAULT_SETTINGS.endpoint,
    key: text(body.key),
    textModel: normalizeModel(body.textModel, DEFAULT_SETTINGS.textModel),
    imageModel: normalizeModel(body.imageModel, DEFAULT_SETTINGS.imageModel),
    enabled: Boolean(body.enabled),
    feishuWebhook: text(body.feishuWebhook),
  };
  writeJson(SETTINGS_FILE, clean);
  return clean;
}

/* ---------------------------------------------------------------- 理赔模块资料 */

const DEFAULT_MODULES = [
  {
    id: 'read-case',
    name: '案件读取',
    icon: 'file',
    status: '待接入',
    summary: '从初审页面读取案件字段。',
    current: '案例库已经可以演练；实时读取当前案件还没有接。',
    done: ['案例字段结构已定', '案例库可以新增、删除', '读取节点能在流程里跑'],
    issues: [
      { level: '高', text: '实时读取通道未接，只能手工维护案例' },
      { level: '中', text: '页面字段标签还没有做映射校验' },
    ],
    directions: [
      '复用总助手 / 网页办事员的浏览器桥，一键读取当前初审页',
      '读取结果自动存成案例，减少手工录入',
      '字段缺失时在详情里标红，不静默通过',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }, { label: '案例库', type: 'cases' }],
  },
  {
    id: 'read-policy',
    name: '保单读取',
    icon: 'shield',
    status: '待接入',
    summary: '读取有效保单、险种、保险期间和客户资料。',
    current: '保单字段结构已定；采集保单资料还没有接进平台。',
    done: ['保单字段结构', '案例包含保单字段', '险种与保险期间校验可用'],
    issues: [
      { level: '高', text: '实时保单页读取未接' },
      { level: '中', text: '多保单选择规则还没有在真实页面验证' },
    ],
    directions: [
      '复用采集保单资料.py，读有效保单和客户详情',
      '有效保单优先级：本人 > 有效 > 意外伤害医疗',
      '读取失败时给出具体原因，不返回空结果',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }],
  },
  {
    id: 'compare',
    name: '信息比对',
    icon: 'columns',
    status: '已接入',
    summary: '对比理赔层与保单层的姓名、业务员、职业、单位、地址。',
    current: '姓名、业务员、职业已经能用；单位和地址的容错还没做。',
    done: ['两层字段映射', '不一致清单', '案例可验证'],
    issues: [
      { level: '中', text: '地址写法不同容易误报' },
      { level: '低', text: '多字段缺失时的提示还不够具体' },
    ],
    directions: [
      '加地址、单位的标准化和容错',
      '不一致项并排显示，直接标出差异',
      '支持人工忽略并记录原因',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }],
  },
  {
    id: 'rules',
    name: '规则判断',
    icon: 'scale',
    status: '已接入',
    summary: '普通/简易、险种期间、职业合理性、地址和票据规则。',
    current: '主要规则已经能判断；规则版本管理还没做。',
    done: ['普通/简易 4500 元阈值', '职业代码 2,087 条', '险种与保险期间', '地址详细度', '票据差额与重复'],
    issues: [
      { level: '中', text: '规则参数散在节点里，没有统一版本' },
      { level: '低', text: '职业规则是简化版，复杂职业还要补' },
    ],
    directions: [
      '规则集中管理，能看到版本和修改记录',
      '每条结论输出命中理由，方便人工复核',
      '支持不同机构、不同险种的规则包',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }],
  },
  {
    id: 'media',
    name: '影像与票据',
    icon: 'scan',
    status: '进行中',
    summary: '影像转正、拆页、票据识别和费用清单核对。',
    current: '票据核对规则可用；影像整理和 OCR 还没有接。',
    done: ['案例票据数据', '票款合计、差额、重复票规则', '票据明细可从案例带进流程'],
    issues: [
      { level: '高', text: 'RapidOCR / 云端识别未接' },
      { level: '高', text: '影像整理 EXE 未接' },
      { level: '中', text: '票据种类只覆盖发票和费用清单' },
    ],
    directions: [
      '先接 RapidOCR 做本地兜底',
      '再接图片模型处理模糊票据',
      '影像整理一键调用现有 EXE',
      '识别结果保留原图位置，方便回看',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }],
  },
  {
    id: 'ledger',
    name: '台账登记',
    icon: 'table',
    status: '进行中',
    summary: '把结果整理成台账一行，交给自动填表。',
    current: '台账行能用剪贴板复制；直接写入 WPS 还没接。',
    done: ['按列生成台账行', '一键复制', '可以和自动填表配合'],
    issues: [
      { level: '中', text: '还要手工打开自动填表粘贴' },
      { level: '中', text: '列映射固定，换模板要改' },
    ],
    directions: [
      '接自动填表直接写入',
      '台账列映射可配置',
      '写入失败时保留草稿和错误原因',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }],
  },
  {
    id: 'notify',
    name: '通知与月报',
    icon: 'send',
    status: '待接入',
    summary: '飞书通知、发送记录和月度汇总。',
    current: '通知文案能生成；Webhook 发送还没配，月报还没做。',
    done: ['通知模板', '案件类型和问题数量能带入'],
    issues: [
      { level: '高', text: '飞书 Webhook 未配置' },
      { level: '中', text: '月报数据来源还没定' },
    ],
    directions: [
      '配飞书机器人，发送前先预览',
      '月报从台账和运行记录汇总',
      '发送失败可重试，并留下记录',
    ],
    actions: [{ label: '打开相关流程', type: 'flow', target: 'flow-seed-1' }],
  },
  {
    id: 'flow',
    name: '流程编排',
    icon: 'layers',
    status: '已接入',
    summary: '把各个模块串成一条可执行的理赔流程。',
    current: '节点画布、保存、运行、人工确认都能用；分支和异常跳转还没做。',
    done: ['16 个节点', '画布连线、保存、运行', '人工确认暂停', '流程模板和案例'],
    issues: [
      { level: '中', text: '只按主线执行，不支持分支' },
      { level: '中', text: '实时节点未接，流程仍然只是演练' },
      { level: '低', text: '节点多的时候画布偏复杂' },
    ],
    directions: [
      '加分支和异常处理：补件、调查、退回',
      '把常用做法固化成模板',
      '支持批量运行和定时运行',
      '给每个节点加负责人和耗时',
    ],
    actions: [{ label: '打开流程库', type: 'flows' }],
  },
];

function loadModules() {
  let modules = readJson(MODULES_FILE, null);
  if (!Array.isArray(modules) || !modules.length) {
    modules = clone(DEFAULT_MODULES);
    writeJson(MODULES_FILE, modules);
  }
  return modules;
}
function saveModules(modules) {
  writeJson(MODULES_FILE, modules);
}

function moduleActionLabel(mod) {
  const action = (mod.actions || [])[0];
  if (!action) return '查看';
  if (action.type === 'flow') return '打开相关流程';
  if (action.type === 'flows') return '打开流程库';
  if (action.type === 'cases') return '案例库';
  return action.label || '查看';
}

function localModuleAnswer(mod, question, settings) {
  const q = text(question);
  const head = `「${mod.name}」现在是「${mod.status}」。`;
  const top = (mod.issues || [])[0];
  const directions = (mod.directions || []).slice(0, 3);
  if (/怎么用|使用|入口|在哪|不会/.test(q)) {
    const next = moduleActionLabel(mod) === '案例库' ? '在「工作流库」里可以打开案例库，案例由你手动新增。' : `点「${moduleActionLabel(mod)}」可以去看对应流程。`;
    return `这个模块负责：${mod.summary || '暂无说明'}。${next} 不会操作就直接在这里问。`;
  }
  if (/卡|哪里|到哪|现状/.test(q)) {
    return `${head} 当前情况：${mod.current || '暂无说明'}${top ? ` 最需要先处理：${top.text}。` : ''}`;
  }
  if (/改|整改|下一步|设计|方向|先做|怎么办/.test(q)) {
    const steps = directions.map((item, index) => `${index + 1}. ${item}`).join(' ');
    return `${head} 建议按这个顺序：${steps || '先把当前情况补清楚。'}${top ? ` 先处理「${top.text}」。` : ''}`;
  }
  if (/api|接口|模型|密钥|连不上|连接/i.test(q)) {
    return '点右上角「接口设置」，填接口地址、密钥、模型，先点「测试连接」，成功再保存。' + (settings.key ? '' : ' 现在还没有保存密钥。') + ' 如果提示模型名不对，确认模型名是 deepseek-flash。';
  }
  if (/软件|平台|开始|整体|怎么弄/.test(q)) {
    return '先从「工作流库」选一条流程，看节点和运行结果；要补案例就到「案例库」手动新增。所有运行都是演练，不写真实系统。';
  }
  return `${head} 当前：${mod.current || '暂无说明'} 下一步建议：${directions[0] || '先补这个模块的说明'}。`;
}

const COORDINATOR_RE = /总经理|总控|总管/;

// —— 171 条款查询：数据\\条款库\\ 里 DSH 爬来的条款（PDF/Word），工具\\条款库\\建索引.py 抽成文字写 _索引.json ——
const CLAUSE_DIR = path.join(DATA, '条款库');
const clauseState = { at: 0, idx: null, running: false };
function clauseIndex() {
  const f = path.join(CLAUSE_DIR, '_索引.json');
  let m = 0; try { m = fs.statSync(f).mtimeMs; } catch (e) { return { 建于: '', 共: 0, 文件: [] }; }
  if (!clauseState.idx || clauseState.at !== m) { clauseState.idx = readJson(f, { 文件: [] }); clauseState.at = m; }
  return clauseState.idx;
}
const clauseNorm = (t) => String(t || '').toLowerCase().replace(/[\s（）()【】\[\]「」《》<>·・\-_—、，,.:：]/g, '');
function clauseSearch(q) {
  const files = clauseIndex().文件 || [];
  const brief = (f, score) => ({ id: f.id, name: f.name, rel: f.rel, ext: f.ext, pages: (f.pages || []).length, noText: !!f.无文字, error: f.错误 || '', score });
  if (!clauseNorm(q)) return files.map((f) => brief(f, 0)).sort((a, b) => a.name.localeCompare(b.name, 'zh'));   // 173：空搜给全部，页面自己按拼音/模糊搜
  // 口头叫法换成条款名里的写法再找一遍，取高分（重疾 → 重大疾病）
  const variants = [...new Set([String(q), String(q).replace(/重疾/g, '重大疾病').replace(/意外险/g, '意外伤害').replace(/医疗险/g, '医疗保险')])];
  const scoreOf = (n, qq) => {
    const nq = clauseNorm(qq), terms = String(qq).split(/\s+/).map(clauseNorm).filter(Boolean), chars = [...new Set(nq)];
    if (n.includes(nq)) return 100 - Math.min(40, (n.length - nq.length) / 2);   // 名字里整串都有
    if (terms.length > 1 && terms.every((t) => n.includes(t))) return 60;   // 空格隔开的几个词都有
    const hit = chars.filter((c) => n.includes(c)).length / chars.length;   // 记不全名字，大部分字对得上
    return hit >= 0.7 && nq.length >= 3 ? 40 * hit : 0;
  };
  const out = [];
  for (const f of files) {
    const n = clauseNorm(f.name);
    const score = Math.max(...variants.map((v) => scoreOf(n, v)));
    if (score) out.push(brief(f, score));
  }
  return out.sort((a, b) => b.score - a.score || a.name.length - b.name.length).slice(0, 100);
}
function clauseReindex() {
  if (clauseState.running) return { ok: false, error: '正在建索引，等它跑完' };
  const py = ['C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe'].find((x) => fs.existsSync(x)) || findPythonPath();
  clauseState.running = true;
  require('child_process').execFile(py, [path.join(ROOT, '工具', '条款库', '建索引.py')],
    { timeout: 6 * 3600000, windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
    (err, out, errOut) => {
      clauseState.running = false;
      clauseState.last = err ? '建索引出错：' + String(errOut || err.message || err).trim().slice(-300) : String(out || '').trim().split(/\r?\n/).pop();
    });
  return { ok: true };
}
function findPythonPath() {
  const candidates = [
    path.join(ROOT, '程序', 'python', 'Scripts', 'python.exe'),
    'C:\\Users\\qzy\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\python\\python.exe',
    'C:\\Program Files\\Python312\\python.exe',
    'C:\\Program Files\\Python311\\python.exe',
    'C:\\Program Files\\Python310\\python.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'python.exe'),
  ];
  for (const candidate of candidates) {
    try { if (candidate && fs.existsSync(candidate)) return candidate; } catch (error) { /* ignore */ }
  }
  return 'python';
}

function toolDesktop(action, args) {
  const python = findPythonPath();
  const script = path.join(ROOT, '源码', '桌面工具.py');
  if (!fs.existsSync(script)) return Promise.resolve({ ok: false, error: '缺少桌面工具脚本' });
  return new Promise((resolve) => {
    execFile(
      python,
      [script, action, JSON.stringify(args || {})],
      { timeout: 30000, windowsHide: true, encoding: 'utf8', maxBuffer: 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
      (error, stdout, stderr) => {
        if (stdout && stdout.trim()) {
          try { resolve(JSON.parse(stdout.trim())); return; } catch (parseError) { /* fallthrough */ }
        }
        resolve({ ok: false, error: (stderr || (error && error.message) || '桌面操作失败').toString().slice(0, 1000) });
      }
    );
  });
}


const BROWSER = { context: null, page: null, launching: null };

async function ensureBrowserPage(headless = true) {
  if (BROWSER.page && !BROWSER.page.isClosed()) return BROWSER.page;
  if (BROWSER.launching) return BROWSER.launching;
  BROWSER.launching = (async () => {
    fs.mkdirSync(TEMP_DIR, { recursive: true });
    process.env.TEMP = TEMP_DIR;
    process.env.TMP = TEMP_DIR;
    const { chromium } = require('playwright-core');
    const context = await chromium.launchPersistentContext(BROWSER_PROFILE, {
      channel: 'chrome',
      headless: Boolean(headless),
      viewport: null,
      acceptDownloads: true,
      args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
    });
    const pages = context.pages();
    const page = pages[0] || await context.newPage();
    page.setDefaultTimeout(12000);
    BROWSER.context = context;
    BROWSER.page = page;
    return page;
  })();
  try {
    return await BROWSER.launching;
  } finally {
    BROWSER.launching = null;
  }
}

async function browserSnapshot(page, maxChars = 3000) {
  const title = await page.title().catch(() => '');
  const text = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
  return {
    ok: true,
    title,
    url: page.url(),
    text: String(text || '').slice(0, Math.max(500, Math.min(20000, Number(maxChars) || 3000))),
  };
}

async function toolBrowserOpen(args) {
  let url = text(args.url);
  if (!url) return { ok: false, error: '缺少网址' };
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) url = 'https://' + url;
  const page = await ensureBrowserPage(args.headless === false ? false : true);
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(500);
  return browserSnapshot(page, args.maxChars || 3000);
}

async function toolBrowserRead(args) {
  const page = await ensureBrowserPage(true);
  return browserSnapshot(page, args.maxChars || 5000);
}

async function toolBrowserClick(args) {
  const target = text(args.target);
  if (!target) return { ok: false, error: '缺少要点击的元素' };
  const page = await ensureBrowserPage(true);
  let locator = page.locator(target).first();
  try {
    if (await page.locator(target).count() === 0) {
      locator = page.getByText(target, { exact: false }).first();
    }
  } catch (error) {
    locator = page.getByText(target, { exact: false }).first();
  }
  await locator.click({ timeout: 10000 });
  await page.waitForTimeout(600);
  return browserSnapshot(page, args.maxChars || 3000);
}

async function toolBrowserType(args) {
  const target = text(args.target);
  const value = String(args.text == null ? '' : args.text);
  if (!target) return { ok: false, error: '缺少输入框' };
  const page = await ensureBrowserPage(true);
  const locator = page.locator(target).first();
  await locator.fill(value, { timeout: 10000 });
  if (args.submit) await locator.press('Enter');
  await page.waitForTimeout(500);
  return browserSnapshot(page, args.maxChars || 3000);
}

async function toolBrowserUpload(args) {
  const target = text(args.target);
  const files = Array.isArray(args.files) ? args.files.map(resolveToolPath) : [];
  if (!target || !files.length) return { ok: false, error: '缺少上传控件或文件' };
  for (const file of files) {
    if (!fs.existsSync(file)) return { ok: false, error: '文件不存在：' + file };
  }
  const page = await ensureBrowserPage(true);
  await page.locator(target).first().setInputFiles(files, { timeout: 15000 });
  await page.waitForTimeout(500);
  return { ...(await browserSnapshot(page, args.maxChars || 3000)), files: files.length };
}

async function toolBrowserSelect(args) {
  const target = text(args.target);
  const value = String(args.value == null ? '' : args.value);
  if (!target) return { ok: false, error: '缺少下拉框' };
  const page = await ensureBrowserPage(true);
  await page.locator(target).first().selectOption(value, { timeout: 10000 });
  await page.waitForTimeout(400);
  return { ...(await browserSnapshot(page, args.maxChars || 3000)), value };
}

async function toolBrowserWait(args) {
  const page = await ensureBrowserPage(true);
  if (args.target) {
    await page.locator(String(args.target)).first().waitFor({
      state: String(args.state || 'visible'),
      timeout: Math.max(1000, Math.min(30000, Number(args.timeout) || 10000)),
    });
  } else {
    await page.waitForTimeout(Math.max(100, Math.min(30000, Number(args.ms) || 1000)));
  }
  return browserSnapshot(page, args.maxChars || 3000);
}

async function toolBrowserDownload(args) {
  const page = await ensureBrowserPage(true);
  const target = text(args.target);
  const timeout = Math.max(5000, Math.min(60000, Number(args.timeout) || 30000));
  const waitDownload = page.waitForEvent('download', { timeout });
  if (target) await page.locator(target).first().click({ timeout: 10000 });
  const download = await waitDownload;
  const suggested = download.suggestedFilename() || `download-${Date.now()}`;
  const targetPath = args.path ? resolveToolPath(args.path) : path.join(DOWNLOAD_DIR, suggested);
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  await download.saveAs(targetPath);
  return { ok: true, path: targetPath, url: page.url(), filename: suggested };
}

async function toolBrowserCookies(args) {
  const context = BROWSER.context;
  if (!context) return { ok: false, error: '浏览器还没打开' };
  const action = text(args.action) || 'list';
  if (action === 'set') {
    const name = text(args.name);
    if (!name) return { ok: false, error: '缺少 cookie 名称' };
    const cookie = {
      name,
      value: String(args.value == null ? '' : args.value),
      domain: text(args.domain) || '127.0.0.1',
      path: text(args.path) || '/',
    };
    await context.addCookies([cookie]);
  } else if (action === 'clear') {
    await context.clearCookies();
  } else if (action !== 'list') {
    return { ok: false, error: '未知 cookie 操作：' + action };
  }
  const cookies = await context.cookies();
  return {
    ok: true,
    action,
    count: cookies.length,
    cookies: cookies.map((cookie) => ({
      name: cookie.name,
      domain: cookie.domain,
      path: cookie.path,
      expires: cookie.expires,
      httpOnly: cookie.httpOnly,
      secure: cookie.secure,
    })),
  };
}

async function toolBrowserTabs(args) {
  const context = BROWSER.context;
  if (!context) return { ok: false, error: '浏览器还没打开' };  const action = text(args.action) || 'list';
  const pages = context.pages();
  if (action === 'list') {
    const list = await Promise.all(pages.map(async (page, index) => ({
      index,
      title: await page.title().catch(() => ''),
      url: page.url(),
      active: page === BROWSER.page,
    })));
    return { ok: true, action, count: pages.length, pages: list };
  }
  if (action === 'new') {
    const page = await context.newPage();
    if (text(args.url)) await page.goto(text(args.url), { waitUntil: 'domcontentloaded', timeout: 45000 });
    BROWSER.page = page;
    await page.bringToFront();
    return { ...(await browserSnapshot(page, 3000)), action, index: pages.length };
  }
  if (action === 'switch') {
    const index = Math.max(0, Math.min(pages.length - 1, Number(args.index) || 0));
    const page = pages[index];
    if (!page) return { ok: false, error: '没有这个标签页' };
    BROWSER.page = page;
    await page.bringToFront();
    return { ...(await browserSnapshot(page, 3000)), action, index };
  }
  if (action === 'close') {
    const index = Math.max(0, Math.min(pages.length - 1, Number(args.index) || 0));
    const page = pages[index];
    if (!page) return { ok: false, error: '没有这个标签页' };
    await page.close();
    const remaining = context.pages();
    BROWSER.page = remaining[Math.min(index, remaining.length - 1)] || null;
    return { ok: true, action, closed: index, remaining: remaining.length };
  }
  return { ok: false, error: '未知标签页操作：' + action };
}

async function toolBrowserScreenshot(args) {
  const page = await ensureBrowserPage(true);
  const target = args.path ? resolveToolPath(args.path) : path.join(BROWSER_SHOTS, `browser-${Date.now()}.png`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  await page.screenshot({ path: target, fullPage: Boolean(args.fullPage) });
  return { ok: true, path: target, url: page.url(), title: await page.title().catch(() => '') };
}

async function toolBrowserEval(args) {
  const script = text(args.script);
  if (!script) return { ok: false, error: '缺少脚本' };
  const page = await ensureBrowserPage(true);
  const result = await page.evaluate(script);
  return { ok: true, url: page.url(), result: typeof result === 'string' ? result.slice(0, 8000) : result };
}

async function toolBrowserClose() {
  if (!BROWSER.context) return { ok: true, closed: false };
  await BROWSER.context.close().catch(() => {});
  BROWSER.context = null;
  BROWSER.page = null;
  return { ok: true, closed: true };
}

const CODE_EXTS = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.py', '.cs', '.json', '.md', '.html', '.css']);
const CODE_SKIP = new Set(['node_modules', '.git', '程序', '数据', '构建临时', '__pycache__', '.pnpm', '预览']);

function runProcess(file, args, cwd, timeout = 120000) {
  return new Promise((resolve) => {
    execFile(file, args, { cwd, timeout, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        code: error && typeof error.code === 'number' ? error.code : 0,
        stdout: String(stdout || '').slice(0, 20000),
        stderr: String(stderr || '').slice(0, 8000),
        error: error ? String(error.message || error) : '',
      });
    });
  });
}

function walkCodeFiles(root, limit = 2000, maxDepth = 8) {
  const files = [];
  const walk = (dir, depth) => {
    if (files.length >= limit || depth > maxDepth) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) { return; }
    for (const entry of entries) {
      if (files.length >= limit) return;
      if (entry.isDirectory()) {
        if (!CODE_SKIP.has(entry.name) && !entry.name.startsWith('.')) walk(path.join(dir, entry.name), depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (CODE_EXTS.has(ext)) files.push(path.join(dir, entry.name));
    }
  };
  walk(root, 0);
  return files;
}

function extractCodeInfo(file, content) {
  const ext = path.extname(file).toLowerCase();
  const symbols = [];
  const imports = [];
  const add = (list, value) => {
    const item = String(value || '').trim();
    if (item && !list.includes(item) && list.length < 30) list.push(item);
  };
  if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext)) {
    for (const match of content.matchAll(/\b(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) add(symbols, match[1]);
    for (const match of content.matchAll(/(?:require\s*\(\s*['"]([^'"]+)['"]|from\s+['"]([^'"]+)['"])/g)) add(imports, match[1] || match[2]);
  } else if (ext === '.py') {
    for (const match of content.matchAll(/^\s*(?:def|class)\s+([A-Za-z_]\w*)/gm)) add(symbols, match[1]);
    for (const match of content.matchAll(/^\s*(?:from|import)\s+([A-Za-z_][\w.]*)/gm)) add(imports, match[1]);
  } else if (ext === '.cs') {
    for (const match of content.matchAll(/\b(?:class|void|Task)\s+([A-Za-z_]\w*)/g)) add(symbols, match[1]);
    for (const match of content.matchAll(/^\s*using\s+([\w.]+);/gm)) add(imports, match[1]);
  } else if (ext === '.md') {
    for (const match of content.matchAll(/^#{1,3}\s+(.+)$/gm)) add(symbols, match[1].slice(0, 80));
  }
  return { symbols, imports };
}

function toolRepoMap(args) {
  const root = resolveToolPath(args.path || ROOT);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) return { ok: false, error: '目录不存在：' + root };
  const files = walkCodeFiles(root, Math.max(100, Math.min(5000, Number(args.limit) || 2000)));
  const entries = [];
  const byExt = {};
  for (const file of files) {
    const ext = path.extname(file).toLowerCase();
    byExt[ext] = (byExt[ext] || 0) + 1;
    let content = '';
    try {
      const stat = fs.statSync(file);
      if (stat.size <= 300000) content = fs.readFileSync(file, 'utf8');
    } catch (error) { /* ignore */ }
    const info = content ? extractCodeInfo(file, content) : { symbols: [], imports: [] };
    entries.push({
      path: path.relative(root, file).replace(/\\/g, '/'),
      ext,
      lines: content ? content.split(/\r?\n/).length : null,
      symbols: info.symbols.slice(0, 20),
      imports: info.imports.slice(0, 12),
    });
  }
  const map = { root, generatedAt: nowIso(), fileCount: entries.length, byExt, files: entries };
  fs.mkdirSync(path.dirname(REPO_MAP_FILE), { recursive: true });
  fs.writeFileSync(REPO_MAP_FILE, JSON.stringify(map, null, 2), 'utf8');
  return {
    ok: true,
    root,
    fileCount: entries.length,
    byExt,
    files: entries.slice(0, 120),
    cache: REPO_MAP_FILE,
  };
}

function toolFindSymbols(args) {
  const query = text(args.query);
  if (!query) return { ok: false, error: '缺少搜索词' };
  const root = resolveToolPath(args.path || ROOT);
  const limit = Math.max(1, Math.min(100, Number(args.limit) || 40));
  const files = walkCodeFiles(root, 3000);
  const results = [];
  const lower = query.toLowerCase();
  for (const file of files) {
    if (results.length >= limit) break;
    const relative = path.relative(root, file).replace(/\\/g, '/');
    if (relative.toLowerCase().includes(lower)) results.push({ path: relative, line: 0, kind: 'file', text: relative });
    let content = '';
    try { if (fs.statSync(file).size <= 300000) content = fs.readFileSync(file, 'utf8'); } catch (error) { continue; }
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length && results.length < limit; index += 1) {
      if (lines[index].toLowerCase().includes(lower)) {
        results.push({ path: relative, line: index + 1, kind: 'line', text: lines[index].trim().slice(0, 200) });
      }
    }
  }
  return { ok: true, query, root, count: results.length, results };
}

function toolOutlineFile(args) {
  const file = resolveToolPath(args.path);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { ok: false, error: '文件不存在：' + file };
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  const ext = path.extname(file).toLowerCase();
  const symbols = [];
  for (let index = 0; index < lines.length && symbols.length < 200; index += 1) {
    const line = lines[index];
    let match = null;
    if (['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(ext)) {
      match = line.match(/^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/)
        || line.match(/^\s*class\s+([A-Za-z_$][\w$]*)/)
        || line.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/);
    } else if (ext === '.py') {
      match = line.match(/^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)/) || line.match(/^\s*class\s+([A-Za-z_]\w*)/);
    } else if (ext === '.cs') {
      match = line.match(/\b(?:class|void|Task)\s+([A-Za-z_]\w*)/);
    }
    if (match) symbols.push({ name: match[1], line: index + 1, text: line.trim().slice(0, 200) });
  }
  return { ok: true, path: file, relative: path.relative(ROOT, file).replace(/\\/g, '/'), count: symbols.length, symbols };
}

function toolFindReferences(args) {
  const symbol = text(args.symbol || args.query);
  if (!symbol) return { ok: false, error: '缺少符号名' };
  const root = resolveToolPath(args.path || ROOT);
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 80));
  const files = walkCodeFiles(root, 3000);
  const results = [];
  const pattern = new RegExp('\\b' + symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'g');
  for (const file of files) {
    if (results.length >= limit) break;
    let content = '';
    try { if (fs.statSync(file).size <= 300000) content = fs.readFileSync(file, 'utf8'); } catch (error) { continue; }
    const lines = content.split(/\r?\n/);
    for (let index = 0; index < lines.length && results.length < limit; index += 1) {
      pattern.lastIndex = 0;
      const match = pattern.exec(lines[index]);
      if (!match) continue;
      results.push({
        path: path.relative(root, file).replace(/\\/g, '/'),
        line: index + 1,
        column: match.index + 1,
        text: lines[index].trim().slice(0, 200),
      });
    }
  }
  return { ok: true, symbol, root, count: results.length, results };
}

function findGitPath() {
  const local = path.join(ROOT, '程序', 'PortableGit', 'bin', 'git.exe');
  return fs.existsSync(local) ? local : 'git';
}

function findPnpmCommand() {
  const candidates = [
    'C:\\Users\\qzy\\.dsh\\dsh-runtimes\\dsh-primary-runtime\\dependencies\\pnpm\\bin\\pnpm.cjs',
    path.join(ROOT, 'node_modules', '.bin', 'pnpm.cmd'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate.endsWith('.cjs') ? { file: process.execPath, args: [candidate] } : { file: candidate, args: [] };
    }
  }
  return null;
}

async function toolRunChecks(args) {
  const root = resolveToolPath(args.path || ROOT);
  if (!fs.existsSync(root)) return { ok: false, error: '目录不存在：' + root };
  const wanted = Array.isArray(args.checks) ? args.checks.map(String) : null;
  const commands = [];
  const packageFile = path.join(root, 'package.json');
  const pkg = readJson(packageFile, null);
  if (pkg && pkg.scripts) {
    const pnpm = findPnpmCommand();
    for (const name of ['test', 'lint', 'typecheck', 'build']) {
      if (!pkg.scripts[name]) continue;
      if (wanted && !wanted.includes(name)) continue;
      if (pnpm) commands.push({ name, file: pnpm.file, args: [...pnpm.args, 'run', name] });
      else commands.push({ name, file: process.platform === 'win32' ? 'npm.cmd' : 'npm', args: ['run', name] });
    }
  }
  if ((!wanted || wanted.includes('syntax')) && fs.existsSync(path.join(root, 'server.js'))) {
    commands.push({ name: 'server-syntax', file: process.execPath, args: ['--check', 'server.js'] });
  }
  if ((!wanted || wanted.includes('python')) && fs.existsSync(path.join(root, '源码'))) {
    const python = findPythonPath();
    commands.push({ name: 'python-compile', file: python, args: ['-m', 'compileall', '-q', '源码'] });
  }
  if (!commands.length) return { ok: true, root, count: 0, results: [], note: '没有检测到可运行的检查' };
  const results = [];
  for (const command of commands) {
    const started = Date.now();
    const result = await runProcess(command.file, command.args, root, 120000);
    results.push({
      name: command.name,
      ok: result.ok,
      code: result.code,
      seconds: Math.round((Date.now() - started) / 1000),
      output: (result.stdout + '\n' + result.stderr).trim().slice(0, 6000),
    });
  }
  return { ok: results.every((item) => item.ok), root, count: results.length, results };
}

async function gitFallbackStatus(root) {
  const git = require('isomorphic-git');
  const fsModule = require('fs');
  const matrix = await git.statusMatrix({ fs: fsModule, dir: root });
  const changed = matrix.filter((row) => !(row[1] === 1 && row[2] === 1 && row[3] === 1));
  let branch = '';
  let lastCommit = '';
  try { branch = String(await git.currentBranch({ fs: fsModule, dir: root, fullname: false }) || ''); } catch (error) { /* ignore */ }
  try {
    const log = await git.log({ fs: fsModule, dir: root, depth: 1 });
    if (log && log[0]) lastCommit = `${log[0].oid.slice(0, 7)} ${log[0].commit.message.split('\n')[0]}`;
  } catch (error) { /* ignore */ }
  return {
    ok: true,
    root,
    engine: 'isomorphic-git',
    status: [`## ${branch || 'HEAD'}`, ...changed.map((row) => `${row[0]} head=${row[1]} work=${row[2]} stage=${row[3]}`)].join('\n'),
    lastCommit,
    changed: changed.length,
  };
}

async function gitFallbackDiff(root) {
  const git = require('isomorphic-git');
  const fsModule = require('fs');
  const diffLib = require('diff');
  const matrix = await git.statusMatrix({ fs: fsModule, dir: root });
  const changed = matrix.filter((row) => !(row[1] === 1 && row[2] === 1 && row[3] === 1));
  let treeOid = null;
  try {
    const head = await git.resolveRef({ fs: fsModule, dir: root, ref: 'HEAD' });
    const commit = await git.readCommit({ fs: fsModule, dir: root, oid: head });
    treeOid = commit.commit.tree;
  } catch (error) { /* no commits */ }
  const pieces = [];
  for (const [filepath, head, work] of changed) {
    let oldText = '';
    let newText = '';
    try {
      if (head > 0 && treeOid) {
        const blob = await git.readBlob({ fs: fsModule, dir: root, oid: treeOid, filepath });
        oldText = Buffer.from(blob.blob).toString('utf8');
      }
    } catch (error) { /* treat as empty */ }
    try {
      if (work > 0) newText = fs.readFileSync(path.join(root, filepath), 'utf8');
    } catch (error) { newText = ''; }
    if (oldText.includes('\u0000') || newText.includes('\u0000')) {
      pieces.push(`二进制文件变更：${filepath}`);
      continue;
    }
    pieces.push(diffLib.createTwoFilesPatch(filepath, filepath, oldText, newText, '', '', { context: 3 }));
  }
  return {
    ok: true,
    root,
    engine: 'isomorphic-git',
    stat: changed.map((row) => `${row[0]} head=${row[1]} work=${row[2]} stage=${row[3]}`).join('\n'),
    diff: pieces.join('\n').slice(0, 30000),
    changed: changed.length,
  };
}

async function toolGitInit(args) {
  const root = resolveToolPath(args.path || ROOT);
  fs.mkdirSync(root, { recursive: true });
  const git = require('isomorphic-git');
  await git.init({ fs: require('fs'), dir: root });
  return { ok: true, root, engine: 'isomorphic-git', initialized: true };
}

async function gitFallbackCommit(root, message) {
  const git = require('isomorphic-git');
  const fsModule = require('fs');
  const matrix = await git.statusMatrix({ fs: fsModule, dir: root });
  for (const [filepath, head, work, stage] of matrix) {
    if (!(head === 1 && work === 1 && stage === 1)) {
      if (work === 0) await git.remove({ fs: fsModule, dir: root, filepath });
      else await git.add({ fs: fsModule, dir: root, filepath });
    }
  }
  const commit = await git.commit({
    fs: fsModule,
    dir: root,
    message,
    author: { name: 'Local Agent', email: 'agent@local' },
  });
  return { ok: true, root, engine: 'isomorphic-git', commit, message };
}

async function toolGitStatus(args) {
  const root = resolveToolPath(args.path || ROOT);
  const check = await runProcess(findGitPath(), ['-C', root, 'rev-parse', '--is-inside-work-tree'], root, 20000);
  if (!check.ok || !check.stdout.includes('true')) {
    try { return await gitFallbackStatus(root); } catch (error) { return { ok: false, error: '不是 Git 仓库：' + root + '；' + String(error.message || error) }; }
  }
  const status = await runProcess(findGitPath(), ['-C', root, 'status', '--short', '--branch'], root, 20000);
  const head = await runProcess(findGitPath(), ['-C', root, 'log', '-1', '--oneline'], root, 20000);
  return { ok: true, root, engine: 'git', status: status.stdout.trim(), lastCommit: head.stdout.trim() };
}

async function toolGitDiff(args) {
  const root = resolveToolPath(args.path || ROOT);
  const check = await runProcess(findGitPath(), ['-C', root, 'rev-parse', '--is-inside-work-tree'], root, 20000);
  if (!check.ok || !check.stdout.includes('true')) {
    try { return await gitFallbackDiff(root); } catch (error) { return { ok: false, error: '不是 Git 仓库：' + root + '；' + String(error.message || error) }; }
  }
  const stat = await runProcess(findGitPath(), ['-C', root, 'diff', '--stat'], root, 20000);
  const diff = await runProcess(findGitPath(), ['-C', root, 'diff', '--unified=1'], root, 20000);
  return { ok: true, root, engine: 'git', stat: stat.stdout.trim(), diff: diff.stdout.slice(0, 30000) };
}

async function toolGitCommit(args) {
  const root = resolveToolPath(args.path || ROOT);
  const message = text(args.message);
  if (!message) return { ok: false, error: '缺少提交说明' };
  const check = await runProcess(findGitPath(), ['-C', root, 'rev-parse', '--is-inside-work-tree'], root, 20000);
  if (!check.ok || !check.stdout.includes('true')) {
    try { return await gitFallbackCommit(root, message); } catch (error) { return { ok: false, error: '不是 Git 仓库：' + root + '；' + String(error.message || error) }; }
  }
  const add = await runProcess(findGitPath(), ['-C', root, 'add', '-A'], root, 30000);
  if (!add.ok) return { ok: false, error: add.error || add.stderr };
  const commit = await runProcess(findGitPath(), ['-C', root, 'commit', '-m', message], root, 60000);
  return { ok: commit.ok, root, engine: 'git', message, output: (commit.stdout + '\n' + commit.stderr).trim().slice(0, 4000) };
}

async function toolGitRemote(args) {
  const root = resolveToolPath(args.path || ROOT);
  const git = require('isomorphic-git');
  const fsModule = require('fs');
  const action = text(args.action || 'list');
  try {
    if (action === 'add') {
      const name = text(args.name || 'origin');
      const url = text(args.url);
      if (!url) return { ok: false, error: '缺少远端地址 url' };
      await git.addRemote({ fs: fsModule, dir: root, remote: name, url });
      const remotes = await git.listRemotes({ fs: fsModule, dir: root });
      return { ok: true, root, action, remotes };
    }
    if (action === 'remove') {
      const name = text(args.name || 'origin');
      await git.deleteRemote({ fs: fsModule, dir: root, remote: name });
      const remotes = await git.listRemotes({ fs: fsModule, dir: root });
      return { ok: true, root, action, remotes };
    }
    const remotes = await git.listRemotes({ fs: fsModule, dir: root });
    return { ok: true, root, action: 'list', remotes };
  } catch (error) {
    return { ok: false, root, error: String(error.message || error) };
  }
}

async function toolGitPush(args) {
  const root = resolveToolPath(args.path || ROOT);
  const git = require('isomorphic-git');
  const http = require('isomorphic-git/http/node');
  const fsModule = require('fs');
  try {
    const remotes = await git.listRemotes({ fs: fsModule, dir: root });
    if (!remotes.length) return { ok: false, root, error: '没有配置远端；先用 git_remote add 设置 origin' };
    const remote = text(args.remote || 'origin');
    const target = remotes.find((item) => item.remote === remote);
    if (!target) return { ok: false, root, error: '没有这个远端：' + remote, remotes };
    const branch = await git.currentBranch({ fs: fsModule, dir: root, fullname: false });
    const ref = text(args.ref || branch || 'master');
    const token = text(args.token || process.env.GIT_TOKEN || '');
    if (!token) return { ok: false, root, remote, ref, error: '推送需要 token；传 token 或设置 GIT_TOKEN' };
    const nativeGit = findGitPath();
    if (nativeGit !== 'git') {
      const args = ['-C', root, '-c', `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString('base64')}`, 'push', remote, `${ref}:${ref}`];
      const result = await runProcess(nativeGit, args, root, 120000);
      return {
        ok: result.ok,
        root,
        remote,
        ref,
        engine: 'git',
        output: (result.stdout + '\n' + result.stderr).trim().slice(0, 8000),
        error: result.ok ? '' : (result.error || result.stderr || 'push failed'),
      };
    }
    const result = await git.push({
      fs: fsModule,
      http,
      dir: root,
      remote,
      ref,
      onAuth: () => ({ username: text(args.username || 'x-access-token'), password: token }),
    });
    return { ok: true, root, remote, ref, result: result && result.refs ? result.refs : result };
  } catch (error) {
    return { ok: false, root, error: String(error.message || error) };
  }
}

async function toolGithubPr(args) {
  const repo = text(args.repo);
  const title = text(args.title);
  const head = text(args.head);
  const base = text(args.base || 'main');
  const token = text(args.token || process.env.GITHUB_TOKEN || '');
  const apiBase = text(args.apiBase || 'https://api.github.com').replace(/\/+$/, '');
  if (!repo || !title || !head) return { ok: false, error: '缺少 repo/title/head' };
  if (!token) return { ok: false, error: '创建 PR 需要 token；传 token 或设置 GITHUB_TOKEN' };
  try {
    const response = await fetch(`${apiBase}/repos/${repo}/pulls`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
        'User-Agent': 'local-agent',
      },
      body: JSON.stringify({ title, head, base, body: text(args.body) }),
    });
    const data = await response.json().catch(() => ({}));
    return { ok: response.ok, status: response.status, url: data.html_url || '', message: data.message || '' };
  } catch (error) {
    return { ok: false, error: String(error.message || error) };
  }
}

async function toolGithubActions(args) {
  const repo = text(args.repo);
  if (!repo) return { ok: false, error: '缺少 repo（owner/name）' };
  const token = text(args.token || process.env.GITHUB_TOKEN || '');
  const apiBase = text(args.apiBase || 'https://api.github.com').replace(/\/+$/, '');
  try {
    const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'local-agent' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(`${apiBase}/repos/${repo}/actions/runs?per_page=5`, { headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) return { ok: false, status: response.status, error: data.message || 'GitHub API error' };
    return {
      ok: true,
      repo,
      authenticated: Boolean(token),
      runs: (data.workflow_runs || []).map((run) => ({
        id: run.id,
        name: run.name,
        branch: run.head_branch,
        status: run.status,
        conclusion: run.conclusion,
        url: run.html_url,
        createdAt: run.created_at,
      })),
    };
  } catch (error) {
    return { ok: false, error: String(error.message || error) };
  }
}

async function toolRuntimeDiagnostics() {
  const result = {
    ok: true,
    node: process.version,
    pid: process.pid,
    port: PORT,
    root: ROOT,
    python: findPythonPath(),
    appProcess: null,
    health: null,
    crashTail: [],
    startupTail: [],
  };
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/health`);
    result.health = await response.json();
  } catch (error) { result.health = { ok: false, error: String(error.message || error) }; }
  try {
    const textLog = fs.readFileSync(path.join(DATA, '启动日志.txt'), 'utf8');
    result.startupTail = textLog.split(/\r?\n/).filter(Boolean).slice(-8);
  } catch (error) { /* ignore */ }
  try {
    const crash = fs.readFileSync(CRASH_LOG, 'utf8');
    result.crashTail = crash.split(/\r?\n/).filter(Boolean).slice(-12);
  } catch (error) { /* ignore */ }
  return result;
}

const DEBUG_PROCESSES = new Map();

async function toolNodeDebug(args) {
  const script = resolveToolPath(args.script);
  if (!script || !fs.existsSync(script)) return { ok: false, error: '脚本不存在：' + script };
  const port = Math.max(1024, Math.min(65535, Number(args.port) || 9229));
  const child = spawn(process.execPath, [`--inspect-brk=127.0.0.1:${port}`, script, ...(Array.isArray(args.args) ? args.args.map(String) : [])], {
    cwd: path.dirname(script),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  DEBUG_PROCESSES.set(child.pid, child);
  let output = '';
  child.stdout.on('data', (chunk) => { output += String(chunk); });
  child.stderr.on('data', (chunk) => { output += String(chunk); });
  const started = Date.now();
  while (Date.now() - started < 3000 && !output.includes('ws://')) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  const websocket = (output.match(/ws:\/\/[^\s]+/) || [])[0] || '';
  child.on('exit', () => DEBUG_PROCESSES.delete(child.pid));
  return {
    ok: Boolean(websocket),
    pid: child.pid,
    script,
    port,
    websocket,
    inspector: `http://127.0.0.1:${port}/json/list`,
    note: '已启动 --inspect-brk；连接调试器后才会继续执行。用 node_debug_stop 结束。',
    output: output.slice(0, 4000),
  };
}

function toolNodeDebugStop(args) {
  const pid = Number(args.pid);
  const child = DEBUG_PROCESSES.get(pid);
  if (!child) return { ok: false, error: '没有这个调试进程：' + pid };
  child.kill();
  DEBUG_PROCESSES.delete(pid);
  return { ok: true, pid };
}

function toolListTools() {
  return {
    ok: true,
    count: COORDINATOR_TOOLS.length,
    tools: COORDINATOR_TOOLS.map((item) => ({
      name: item.function && item.function.name,
      description: item.function && item.function.description,
    })),
  };
}

function toolPermissionStatus() {
  return { ok: true, permissions: readPermissions(), file: PERMISSIONS_FILE };
}

function toolPermissionSet(args) {
  const patch = {};
  for (const key of Object.keys(DEFAULT_PERMISSIONS)) {
    if (args[key] !== undefined) patch[key] = Boolean(args[key]);
  }
  if (!Object.keys(patch).length) return { ok: false, error: '没有要修改的权限' };
  const permissions = writePermissions(patch);
  return { ok: true, permissions, file: PERMISSIONS_FILE };
}

function parseSkillMeta(content, fallbackName) {
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  let title = fallbackName;
  let summary = '';
  if (frontmatter) {
    const meta = frontmatter[1];
    const nameMatch = meta.match(/^name:\s*(.+)$/m);
    const descMatch = meta.match(/^description:\s*(.+)$/m);
    if (nameMatch) title = nameMatch[1].trim();
    if (descMatch) summary = descMatch[1].trim();
  }
  if (!summary) {
    summary = content
      .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line && !line.startsWith('#') && line !== '---') || '';
  }
  return { name: title, description: summary.slice(0, 160), title, summary: summary.slice(0, 160) };
}

function toolListSkills() {
  const skills = [];
  for (const entry of fs.readdirSync(SKILL_DIR, { withFileTypes: true })) {
    let name = '';
    let full = '';
    let content = '';
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      name = path.basename(entry.name, '.md');
      full = path.join(SKILL_DIR, entry.name);
    } else if (entry.isDirectory()) {
      const candidate = path.join(SKILL_DIR, entry.name, 'SKILL.md');
      if (!fs.existsSync(candidate)) continue;
      name = entry.name;
      full = candidate;
    } else {
      continue;
    }
    try { content = fs.readFileSync(full, 'utf8').slice(0, 8000); } catch (error) { continue; }
    const meta = parseSkillMeta(content, name);
    skills.push({ name, title: meta.title, summary: meta.summary, path: full });
  }
  return { ok: true, root: SKILL_DIR, count: skills.length, skills };
}

function toolUseSkill(args) {
  const name = text(args.name);
  if (!name) return { ok: false, error: '缺少技能名称' };
  const candidates = [];
  for (const entry of fs.readdirSync(SKILL_DIR, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) candidates.push({ name: path.basename(entry.name, '.md'), full: path.join(SKILL_DIR, entry.name) });
    if (entry.isDirectory() && fs.existsSync(path.join(SKILL_DIR, entry.name, 'SKILL.md'))) candidates.push({ name: entry.name, full: path.join(SKILL_DIR, entry.name, 'SKILL.md') });
  }
  const found = candidates.find((item) => item.name.toLowerCase() === name.toLowerCase());
  if (!found) return { ok: false, error: '没有找到技能：' + name, skills: candidates.map((item) => item.name) };
  return { ok: true, name: found.name, path: found.full, content: fs.readFileSync(found.full, 'utf8').slice(0, 20000) };
}

async function downloadGithubTree(repo, sourcePath, branch, token, destination) {
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'local-agent' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const files = [];
  let bytes = 0;
  const walk = async (relative) => {
    if (files.length >= 150 || bytes > 10 * 1024 * 1024) return;
    const encoded = relative.split('/').map(encodeURIComponent).join('/');
    const response = await fetch(`https://api.github.com/repos/${repo}/contents/${encoded}?ref=${encodeURIComponent(branch)}`, { headers });
    if (!response.ok) throw new Error(`GitHub API HTTP ${response.status} for ${relative}`);
    const items = await response.json();
    if (!Array.isArray(items)) throw new Error('GitHub 返回的不是目录：' + relative);
    for (const item of items) {
      if (files.length >= 150 || bytes > 10 * 1024 * 1024) break;
      if (item.type === 'dir') {
        await walk(item.path);
        continue;
      }
      if (item.type !== 'file' || !item.download_url) continue;
      const fileResponse = await fetch(item.download_url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (!fileResponse.ok) throw new Error(`下载失败 ${item.path}: HTTP ${fileResponse.status}`);
      const buffer = Buffer.from(await fileResponse.arrayBuffer());
      bytes += buffer.length;
      const localPath = path.relative(sourcePath, item.path);
      const target = path.join(destination, localPath);
      if (!target.startsWith(destination)) throw new Error('非法路径：' + item.path);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, buffer);
      files.push(item.path);
    }
  };
  await walk(sourcePath);
  return { files, bytes };
}

async function toolSkillRun(args) {
  const name = text(args.name);
  const script = text(args.script);
  if (!name || !script) return { ok: false, error: '需要 name 和 script' };
  const skillDir = path.join(SKILL_DIR, name);
  if (!fs.existsSync(skillDir) || !fs.statSync(skillDir).isDirectory()) return { ok: false, error: '没有这个整包 skill：' + name };
  const full = path.resolve(skillDir, script);
  if (!full.startsWith(path.resolve(skillDir))) return { ok: false, error: '脚本路径越界' };
  if (!fs.existsSync(full)) return { ok: false, error: '脚本不存在：' + full };
  const ext = path.extname(full).toLowerCase();
  let file = '';
  if (ext === '.py') file = findPythonPath();
  else if (['.js', '.mjs', '.cjs'].includes(ext)) file = process.execPath;
  else return { ok: false, error: '只支持 .py/.js/.mjs/.cjs 脚本' };
  const extra = Array.isArray(args.args) ? args.args.map(String) : [];
  const result = await runProcess(file, [full, ...extra], skillDir, 180000);
  const rawOutput = (result.stdout + '\n' + result.stderr).trim();
  if (!result.ok) {
    const missing = rawOutput.match(/ModuleNotFoundError: No module named ['"]([^'"]+)['"]/);
    if (missing) {
      const moduleName = missing[1];
      const packageMap = {
        PIL: 'Pillow',
        fitz: 'PyMuPDF',
        docx: 'python-docx',
        pptx: 'python-pptx',
        openpyxl: 'openpyxl',
        yaml: 'PyYAML',
        cv2: 'opencv-python',
      };
      const packageName = packageMap[moduleName] || moduleName;
      const nativeMap = {
        pdf2image: ['read_pdf', 'ocr_pdf'],
        pypdf: ['read_pdf', 'ocr_pdf'],
        fitz: ['read_pdf', 'ocr_pdf', 'ocr_image'],
        pdfplumber: ['read_pdf'],
        PIL: ['ocr_image'],
        docx: ['read_docx', 'write_docx'],
        openpyxl: ['read_spreadsheet', 'write_spreadsheet'],
        playwright: ['browser_open', 'browser_read', 'browser_click', 'browser_type'],
      };
      const nativeAlternatives = nativeMap[moduleName] || [];
      const installable = /^[A-Za-z0-9_.-]+$/.test(packageName);
      let installed = false;
      if (args.installMissing && installable) {
        const install = await runProcess(findPythonPath(), ['-m', 'pip', 'install', '--disable-pip-version-check', packageName], skillDir, 180000);
        installed = install.ok;
        if (installed) {
          const retry = await runProcess(file, [full, ...extra], skillDir, 180000);
          return {
            ok: retry.ok,
            skill: name,
            script: path.relative(skillDir, full),
            installed: packageName,
            exitCode: retry.code,
            output: (retry.stdout + '\n' + retry.stderr).trim().slice(0, 12000),
          };
        }
      }
      return {
        ok: false,
        skill: name,
        script: path.relative(skillDir, full),
        missingDependency: moduleName,
        packageName,
        canInstall: installable,
        installed,
        nativeAlternatives,
        recommendation: nativeAlternatives.length
          ? `优先用平台已有工具：${nativeAlternatives.join('、')}；不够再考虑装 ${packageName}`
          : '没有直接替代，评估后再装',
        hint: installable ? `缺少 Python 包 ${packageName}；可以装，也可以换用平台原生工具。` : '缺少依赖，且包名不适合自动安装。',
        installCommand: installable ? `程序\\python\\Scripts\\python.exe -m pip install ${packageName}` : '',
        output: rawOutput.slice(0, 4000),
      };
    }
  }
  return {
    ok: result.ok,
    error: result.ok ? '' : (result.stderr || result.error || `脚本退出码 ${result.code}`).slice(0, 3000),
    skill: name,
    script: path.relative(skillDir, full),
    exitCode: result.code,
    output: rawOutput.slice(0, 12000),
  };
}

async function toolSkillInstall(args) {  const repo = text(args.repo);
  const branch = text(args.branch || 'main');
  let filePath = text(args.path || 'SKILL.md');
  if (args.bundle && repo) {
    const name = text(args.name || path.basename(filePath) || '导入技能').replace(/[\\/:*?"<>|]/g, '_');
    const destination = path.join(SKILL_DIR, name);
    const backup = fs.existsSync(destination) ? backupTarget(destination) : '';
    fs.mkdirSync(destination, { recursive: true });
    try {
      const downloaded = await downloadGithubTree(repo, filePath, branch, text(args.token || process.env.GITHUB_TOKEN || ''), destination);
      return { ok: true, bundle: true, name, repo, branch, path: destination, backup, files: downloaded.files, bytes: downloaded.bytes, skills: toolListSkills().skills };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  }
  let source = text(args.url);
  if (!source && repo) source = `https://raw.githubusercontent.com/${repo}/${branch}/${filePath}`;
  if (!source) return { ok: false, error: '需要 url，或 repo + path' };
  source = source.replace('https://github.com/', 'https://raw.githubusercontent.com/');
  source = source.replace('/blob/', '/');
  const token = text(args.token || process.env.GITHUB_TOKEN || '');
  try {
    let response = await fetch(source, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok && !source.endsWith('SKILL.md')) {
      const fallback = source.replace(/\/+$/, '') + '/SKILL.md';
      response = await fetch(fallback, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      if (response.ok) source = fallback;
    }
    if (!response.ok) return { ok: false, error: `下载失败：HTTP ${response.status}`, source };
    const content = await response.text();
    if (!content.trim()) return { ok: false, error: '下载内容为空', source };
    if (content.length > 300000) return { ok: false, error: '技能文件过大', source };
    const name = text(args.name || path.basename(filePath, '.md') || '导入技能').replace(/[\\/:*?"<>|]/g, '_');
    const destination = path.join(SKILL_DIR, name + '.md');
    const backup = fs.existsSync(destination) ? backupTarget(destination) : '';
    fs.writeFileSync(destination, content, 'utf8');
    return { ok: true, name, source, path: destination, backup, bytes: Buffer.byteLength(content, 'utf8'), skills: toolListSkills().skills };
  } catch (error) {
    return { ok: false, error: String(error.message || error), source };
  }
}

function toolAuditRecent(args) {
  const limit = Math.max(1, Math.min(200, Number(args.limit) || 60));
  let log = [];
  try {
    const lines = fs.readFileSync(FILE_LOG, 'utf8').split(/\r?\n/).filter(Boolean);
    log = lines.slice(-limit);
  } catch (error) { log = []; }
  let toolCalls = [];
  try {
    const lines = fs.readFileSync(TOOL_LOG, 'utf8').split(/\r?\n/).filter(Boolean);
    toolCalls = lines.slice(-limit);
  } catch (error) { toolCalls = []; }
  return {
    ok: true,
    fileLogPath: FILE_LOG,
    toolLogPath: TOOL_LOG,
    fileLogLines: log,
    toolLogLines: toolCalls,
    recentTasks: recentAgentTasks().slice(0, 12),
  };
}

function toolAuditReplay(args) {
  const id = text(args.taskId || args.id);
  const candidates = recentAgentTasks();
  const task = id ? AGENT_TASKS.get(id) : (candidates.find((item) => item.steps && item.steps.length) || candidates[0]);
  if (!task) return { ok: false, error: '没有找到任务' };
  return {
    ok: true,
    id: task.id,
    goal: task.goal,
    status: task.status,
    createdAt: task.createdAt,
    finishedAt: task.finishedAt,
    steps: (task.steps || []).map((step, index) => ({
      index: index + 1,
      type: step.type,
      label: step.label || step.text || '',
      at: step.at,
    })),
  };
}

function toolHandoffUpdate(args) {
  const file = path.join(ROOT, '会话继承.md');
  if (!fs.existsSync(file)) return { ok: false, error: '缺少会话继承.md' };
  const summary = text(args.summary);
  const next = text(args.next);
  if (!summary && !next) return { ok: false, error: '至少给 summary 或 next' };
  const backup = backupTarget(file);
  const block = `\n### ${nowIso()} 自动进度快照\n\n- 完成：${summary || '见上'}\n- 下一步：${next || '继续当前目标'}\n`;
  fs.appendFileSync(file, block, 'utf8');
  return { ok: true, path: file, backup, appended: block.trim(), bytes: Buffer.byteLength(block, 'utf8') };
}

function toolClaimsReport(args) {
  const dir = resolveToolPath(args.path || path.join(ROOT, '案例'));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { ok: false, error: '目录不存在：' + dir };
  const files = fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.json')).sort();
  const results = files.map((name) => {
    const result = toolClaimsReview({ path: path.join(dir, name) });
    return { file: name, ...result };
  });
  const summary = {
    total: results.length,
    high: results.filter((item) => item.risk === '高').length,
    medium: results.filter((item) => item.risk === '中').length,
    low: results.filter((item) => item.risk === '低').length,
  };
  const rules = readClaimsRules();
  const rulesHash = claimsRulesHash(rules);
  const lines = [
    '# 理赔初审演练报告',
    '',
    `生成时间：${nowIso()}`,
    `案件目录：${dir}`,
    `规则版本：${rulesHash}`,
    '',
    '## 本次规则',
    '',
    `- 重复票去重：${rules.dedupeInvoices ? '是' : '否'}`,
    `- 自费比较：${rules.selfPayCompare === 'deduped' ? '去重后票面' : '原始票面'}`,
    `- 保期校验：${rules.requirePolicyActive ? '开' : '关'}`,
    `- 影像可读校验：${rules.requireImagesReadable ? '开' : '关'}`,
    '',
    '## 汇总',
    '',
    `- 总件数：${summary.total}`,
    `- 高风险：${summary.high}`,
    `- 中风险：${summary.medium}`,
    `- 低风险：${summary.low}`,
    '',
    '## 逐案意见',
    '',
  ];
  for (const item of results) {
    lines.push(`### ${item.file}`);
    lines.push('');
    lines.push(`- 案件号：${item.caseNo || '未知'}`);
    lines.push(`- 被保险人：${item.insured || '未知'}`);
    lines.push(`- 风险：${item.risk || '未知'}`);
    lines.push(`- 结论：${item.conclusion || ''}`);
    lines.push(`- 票据合计：${item.totalInvoice || 0}`);
    lines.push('- 核对明细：');
    for (const check of item.checks || []) {
      lines.push(`  - ${check.ok ? '通过' : '关注'} ${check.name}：${check.detail}；证据：${JSON.stringify(check.evidence || {})}`);
    }
    lines.push('');
  }
  lines.push('> 本报告是本地演练结果，不连接真实理赔系统，也不自动提交。');
  const report = path.join(DATA, '案件初审报告.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, dir, report, summary, rules, rulesHash, results };
}

function toolClaimsDrill(args = {}) {
  const report = toolClaimsReport({});
  if (!report.ok) throw new Error('初审报告失败：' + (report.error || '未知错误'));
  const compare = toolClaimsCompare({});
  if (!compare.ok) throw new Error('规则对比失败：' + (compare.error || '未知错误'));
  const casePath = args.casePath
    ? resolveToolPath(args.casePath)
    : path.join(ROOT, '案例', '03-风险案件-险种过期.json');
  let decision = null;
  if (fs.existsSync(casePath)) {
    const preview = toolClaimsDecision({ action: 'preview', path: casePath });
    decision = { preview, confirmed: null };
    if (args.confirmDecision && preview.token) {
      decision.confirmed = toolClaimsDecision({ action: 'confirm', token: preview.token, decision: 'manual', note: text(args.note) || '演练' });
    }
  }
  const index = toolClaimsIndex({ fill: true });
  return {
    ok: true,
    report: report.report,
    compare: compare.report,
    decision,
    index: index.report,
    summary: {
      total: report.summary && report.summary.total,
      high: report.summary && report.summary.high,
      low: report.summary && report.summary.low,
      changed: compare.changed,
      amountDiff: compare.amountDiff,
      decisionConfirmed: Boolean(decision && decision.confirmed && decision.confirmed.confirmed),
      missingIndex: index.missing,
    },
    note: '本地演练：不连接真实理赔系统，不提交。',
  };
}

let CLAIMS_PLAN_TIMER = null;

function readClaimsPlan() {
  return { enabled: false, time: '09:00', lastRun: '', ...readJson(CLAIMS_PLAN_FILE, {}) };
}

function nextClaimsRun(time) {
  const match = String(time || '').match(/^(\d{2}):(\d{2})$/);
  if (!match) return null;
  const now = new Date();
  const next = new Date(now);
  next.setHours(Number(match[1]), Number(match[2]), 0, 0);
  if (next.getTime() <= now.getTime()) next.setDate(next.getDate() + 1);
  return next;
}

function runClaimsDrillNow(trigger = 'manual') {
  let result = null;
  let text = '';
  let errorMessage = '';
  try {
    result = toolClaimsDrill({ confirmDecision: false });
    const trendBefore = toolAgentTrend();
    const highAlerts = trendBefore.highAlerts || [];
    let alertFix = null;
    if (highAlerts.length) alertFix = toolAgentAlertFix({ action: 'preview' });
    const dashboard = toolAgentDashboard();
    text = [
      `理赔演练完成（${trigger}）`,
      `- 初审报告：${result.report}`,
      `- 规则对比：${result.compare}`,
      `- 总索引：${result.index}`,
      `- Agent总览：${dashboard.report}`,
      `- 汇总：${result.summary.total} 件，高风险 ${result.summary.high} 件；规则对比变化 ${result.summary.changed} 件，金额差 ${result.summary.amountDiff}`,
      ...(highAlerts.length ? [`- 高优先级告警：${highAlerts.length} 条；修复动作 ${alertFix && alertFix.actions ? alertFix.actions.length : 0} 项；确认码：${alertFix && alertFix.token ? alertFix.token : '无'}`] : ['- 高优先级告警：无']),
      '- 处置只预览，未确认；不连接真实系统，不提交。',
    ].join('\n');
  } catch (error) {
    errorMessage = String(error.message || error);
    text = `理赔演练失败：${errorMessage}`;
  }
  const task = {
    id: uid('task'),
    goal: '每日理赔演练：生成初审报告、规则对比和总索引，不确认处置。',
    status: result ? 'done' : 'error',
    steps: [{ type: 'thought', text, time: nowIso() }],
    answer: text,
    images: [],
    parentId: null,
    depth: 0,
    runAt: null,
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  AGENT_TASKS.set(task.id, task);
  saveAgentTasks();
  try {
    fs.appendFileSync(CLAIMS_DRILL_LOG, JSON.stringify({ at: nowIso(), trigger, status: task.status, taskId: task.id, error: errorMessage, answer: text }) + '\n', 'utf8');
  } catch (error) { /* ignore */ }
  return task;
}

function readLastClaimsDrillLog() {
  try {
    const lines = fs.readFileSync(CLAIMS_DRILL_LOG, 'utf8').trim().split(/\r?\n/);
    return lines.length ? JSON.parse(lines[lines.length - 1]) : null;
  } catch (error) {
    return null;
  }
}

function scheduleClaimsPlan() {
  if (CLAIMS_PLAN_TIMER) clearTimeout(CLAIMS_PLAN_TIMER);
  CLAIMS_PLAN_TIMER = null;
  const plan = readClaimsPlan();
  if (!plan.enabled) return null;
  const next = nextClaimsRun(plan.time);
  if (!next) return null;
  const delay = Math.max(1000, next.getTime() - Date.now());
  CLAIMS_PLAN_TIMER = setTimeout(async () => {
    try {
      const task = runClaimsDrillNow('每日定时');
      writeJson(CLAIMS_PLAN_FILE, { ...plan, lastRun: nowIso(), lastTaskId: task.id });
    } catch (error) {
      const task = {
        id: uid('task'),
        goal: '每日理赔演练',
        status: 'error',
        steps: [{ type: 'thought', text: '每日演练启动失败：' + String(error.message || error), time: nowIso() }],
        answer: '每日演练启动失败：' + String(error.message || error),
        images: [],
        parentId: null,
        depth: 0,
        runAt: null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      };
      AGENT_TASKS.set(task.id, task);
      saveAgentTasks();
      try { fs.appendFileSync(CLAIMS_DRILL_LOG, JSON.stringify({ at: nowIso(), trigger: '每日定时', status: 'error', taskId: task.id, error: String(error.message || error) }) + '\n', 'utf8'); } catch (inner) { /* ignore */ }
    }
    scheduleClaimsPlan();
  }, delay);
  return next.toISOString();
}

function toolClaimsSchedule(args) {
  const action = text(args.action || 'get');
  if (action === 'runNow') {
    const task = runClaimsDrillNow('手动立即');
    return { ok: true, taskId: task.id, status: task.status, answer: task.answer };
  }
  if (action === 'set') {
    const time = text(args.time);
    if (!/^\d{2}:\d{2}$/.test(time)) return { ok: false, error: 'time 要 HH:MM' };
    const plan = { enabled: args.enabled !== false, time, lastRun: readClaimsPlan().lastRun || '' };
    writeJson(CLAIMS_PLAN_FILE, plan);
    const nextRun = scheduleClaimsPlan();
    return { ok: true, plan, nextRun, file: CLAIMS_PLAN_FILE };
  }
  if (action === 'cancel') {
    const plan = { ...readClaimsPlan(), enabled: false };
    writeJson(CLAIMS_PLAN_FILE, plan);
    if (CLAIMS_PLAN_TIMER) clearTimeout(CLAIMS_PLAN_TIMER);
    CLAIMS_PLAN_TIMER = null;
    return { ok: true, enabled: false, plan };
  }
  return { ok: true, plan: readClaimsPlan(), nextRun: readClaimsPlan().enabled ? nextClaimsRun(readClaimsPlan().time) : null, last: readLastClaimsDrillLog(), file: CLAIMS_PLAN_FILE };
}

function toolClaimsIndex(args = {}) {
  const files = [
    { name: '案件初审报告', file: path.join(DATA, '案件初审报告.md'), fill: () => toolClaimsReport({}) },
    { name: '规则对比报告', file: path.join(DATA, '规则对比报告.md'), fill: () => toolClaimsCompare({}) },
    { name: '案件处置日报', file: path.join(DATA, '案件处置日报.md'), fill: () => toolClaimsDecision({ action: 'summary' }) },
    { name: '任务运行报告', file: path.join(DATA, '任务运行报告.md'), fill: () => toolTaskReport({ limit: 10 }) },
    { name: 'Agent能力体检', file: path.join(DATA, 'Agent能力体检.md'), fill: () => toolAgentHealth() },
  ];
  const filled = [];
  if (args.fill) {
    for (const item of files) {
      if (!fs.existsSync(item.file)) {
        try { item.fill(); filled.push(item.name); } catch (error) { /* ignore */ }
      }
    }
  }
  const rows = files.map((item) => {
    let exists = false;
    let size = 0;
    let updated = '';
    try {
      const stat = fs.statSync(item.file);
      exists = stat.isFile();
      size = stat.size;
      updated = stat.mtime.toISOString();
    } catch (error) { /* ignore */ }
    return { ...item, exists, size, updated };
  });
  const report = path.join(DATA, '演练总索引.md');
  const lastDrill = readLastClaimsDrillLog();
  const alert = Boolean(lastDrill && lastDrill.status !== 'done');
  const lines = [
    '# 理赔初审演练总索引',
    '',
    ...(alert ? [`> ⚠ 最近一次演练失败：${lastDrill.error || lastDrill.status}`, ''] : []),
    `生成时间：${nowIso()}`,
    '',
    '| 报告 | 状态 | 大小 | 更新时间 |',
    '| --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.name} | ${row.exists ? '有' : '缺'} | ${row.size} 字节 | ${row.updated || '-'} |`),
    '',
    '## 最近演练',
    '',
    ...(lastDrill
      ? [
          `- 时间：${lastDrill.at}`,
          `- 触发：${lastDrill.trigger}`,
          `- 状态：${lastDrill.status}`,
          ...(lastDrill.error ? [`- 失败原因：${lastDrill.error}`] : []),
          `- 任务：${lastDrill.taskId}`,
        ]
      : ['- 暂无演练记录']),
    '',
    '> 只索引本地演练文件，不连接真实理赔系统。',
  ];
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, report, rows, filled, lastDrill, alert, missing: rows.filter((row) => !row.exists).map((row) => row.name) };
}

function toolClaimsCompare(args) {
  const dir = resolveToolPath(args.path || path.join(ROOT, '案例'));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { ok: false, error: '目录不存在：' + dir };
  const files = fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.json')).sort();
  const baseRules = readClaimsRules();
  const altRules = {
    ...baseRules,
    dedupeInvoices: args.altDedupe !== undefined ? Boolean(args.altDedupe) : true,
    selfPayCompare: args.altSelfPay === 'raw' ? 'raw' : 'deduped',
  };
  const rows = files.map((name) => {
    const file = path.join(dir, name);
    const base = toolClaimsReview({ path: file });
    const alt = toolClaimsReview({ path: file, rules: altRules });
    return {
      file: name,
      caseNo: base.caseNo,
      base: { risk: base.risk, totalInvoice: base.totalInvoice, failed: base.failed, rulesHash: base.rulesHash },
      alt: { risk: alt.risk, totalInvoice: alt.totalInvoice, failed: alt.failed, rulesHash: alt.rulesHash },
      riskChanged: base.risk !== alt.risk,
      amountDiff: Number(alt.totalInvoice || 0) - Number(base.totalInvoice || 0),
    };
  });
  const lines = [
    '# 理赔规则对比报告',
    '',
    `生成时间：${nowIso()}`,
    '',
    '## 对比口径',
    '',
    `- 基准规则：去重=${baseRules.dedupeInvoices ? '是' : '否'}，自费比较=${baseRules.selfPayCompare || 'raw'}，版本=${claimsRulesHash(baseRules)}`,
    `- 备选规则：去重=${altRules.dedupeInvoices ? '是' : '否'}，自费比较=${altRules.selfPayCompare}，版本=${claimsRulesHash(altRules)}`,
    '',
    '## 逐案差异',
    '',
  ];
  for (const row of rows) {
    lines.push(`### ${row.file}`);
    lines.push('');
    lines.push(`- 基准：风险 ${row.base.risk}，票面合计 ${row.base.totalInvoice}，关注 ${row.base.failed} 项`);
    lines.push(`- 备选：风险 ${row.alt.risk}，票面合计 ${row.alt.totalInvoice}，关注 ${row.alt.failed} 项`);
    lines.push(`- 金额差：${row.amountDiff}`);
    lines.push(`- 风险变化：${row.riskChanged ? '有' : '无'}`);
    lines.push('');
  }
  const report = path.join(DATA, '规则对比报告.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return {
    ok: true,
    dir,
    report,
    baseRules,
    altRules,
    rows,
    changed: rows.filter((row) => row.riskChanged || row.amountDiff !== 0).length,
    amountDiff: rows.reduce((sum, row) => sum + row.amountDiff, 0),
  };
}

function readMaintenance() {
  return { ...DEFAULT_MAINTENANCE, ...readJson(MAINTENANCE_FILE, {}) };
}

function backupEntrySize(file) {
  try {
    const stat = fs.statSync(file);
    if (stat.isFile()) return stat.size;
    if (!stat.isDirectory()) return 0;
    return fs.readdirSync(file).reduce((sum, name) => sum + backupEntrySize(path.join(file, name)), 0);
  } catch (error) {
    return 0;
  }
}

function toolMaintenance(args) {
  const action = text(args.action || 'get');
  const config = readMaintenance();
  if (action === 'cleanup') {
    const days = Math.max(1, Math.min(3650, Number(args.days) || Number(config.backupKeepDays) || 30));
    const maxMB = Math.max(1, Math.min(1024 * 1024, Number(args.maxMB) || Number(config.backupMaxMB) || 200));
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const entries = fs.existsSync(BACKUP_DIR) ? fs.readdirSync(BACKUP_DIR) : [];
    const files = entries.map((name) => {
      const file = path.join(BACKUP_DIR, name);
      const match = name.match(/(\d{4}-\d{2}-\d{2})/);
      const stat = fs.statSync(file);
      const time = match ? new Date(match[1] + 'T00:00:00').getTime() : stat.mtimeMs;
      return { name, file, time, mtime: stat.mtimeMs, size: backupEntrySize(file) };
    });
    const oldFiles = files.filter((item) => item.time < cutoff).map((item) => item.name);
    const newest = [...files].sort((a, b) => (b.time - a.time) || (b.mtime - a.mtime))[0];
    const protectedFiles = args.protectNewest === false || !newest ? [] : [newest.name];
    const totalBytes = files.reduce((sum, item) => sum + item.size, 0);
    const maxBytes = maxMB * 1024 * 1024;
    let excess = Math.max(0, totalBytes - maxBytes);
    const sizeFiles = [];
    for (const item of [...files].sort((a, b) => a.time - b.time)) {
      if (excess <= 0) break;
      if (oldFiles.includes(item.name) || protectedFiles.includes(item.name)) continue;
      sizeFiles.push(item.name);
      excess -= item.size;
    }
    const candidates = [...new Set([...oldFiles.filter((name) => !protectedFiles.includes(name)), ...sizeFiles])];
    const candidateBytes = files.filter((item) => candidates.includes(item.name)).reduce((sum, item) => sum + item.size, 0);
    const overLimitAfter = totalBytes - candidateBytes > maxBytes;
    const recommendation = overLimitAfter
      ? (candidates.length
          ? `清理后仍超出上限 ${Math.round((totalBytes - candidateBytes - maxBytes) / 1024 / 1024 * 100) / 100}MB，需要调大 backupMaxMB 或手动确认删除更多。`
          : '只剩受保护的最新备份，仍超出上限；可调大 backupMaxMB，或关闭 protectNewest 后确认删除。')
      : '清理后不会超出容量上限。';
    const deleted = [];
    if (args.confirm) {
      for (const name of candidates) {
        try { fs.rmSync(path.join(BACKUP_DIR, name), { recursive: true, force: true }); deleted.push(name); } catch (error) { /* ignore */ }
      }
    }
    return {
      ok: true,
      dryRun: !args.confirm,
      days,
      maxMB,
      totalMB: Math.round(totalBytes / 1024 / 1024 * 100) / 100,
      oldFiles,
      sizeFiles,
      protectedFiles,
      overLimit: Math.max(0, totalBytes - maxBytes) > 0,
      overLimitAfter,
      recommendation,
      candidates,
      deleted,
      dir: BACKUP_DIR,
    };
  }
  if (action === 'set') {
    const next = { ...config };
    if (args.taskKeep !== undefined) next.taskKeep = Math.max(1, Math.min(1000, Number(args.taskKeep) || 100));
    if (args.archiveKeepDays !== undefined) next.archiveKeepDays = Math.max(1, Math.min(3650, Number(args.archiveKeepDays) || 30));
    if (args.backupKeepDays !== undefined) next.backupKeepDays = Math.max(1, Math.min(3650, Number(args.backupKeepDays) || 30));
    if (args.backupMaxMB !== undefined) next.backupMaxMB = Math.max(1, Math.min(1024 * 1024, Number(args.backupMaxMB) || 200));
    if (args.memoryBackupKeep !== undefined) next.memoryBackupKeep = Math.max(1, Math.min(1000, Number(args.memoryBackupKeep) || 10));
    writeJson(MAINTENANCE_FILE, next);
    return { ok: true, config: next, file: MAINTENANCE_FILE };
  }
  return { ok: true, config, file: MAINTENANCE_FILE };
}

function archiveOneTask(task) {
  if (!task) return '';
  try { fs.mkdirSync(TASK_ARCHIVE_DIR, { recursive: true }); } catch (error) { /* ignore */ }
  const file = path.join(TASK_ARCHIVE_DIR, `任务归档-${today()}.jsonl`);
  fs.appendFileSync(file, JSON.stringify(task) + '\n', 'utf8');
  AGENT_TASKS.delete(task.id);
  saveAgentTasks();
  return file;
}

function archiveAgentTasks(keep = 100) {
  const keepCount = Math.max(1, Math.min(1000, Number(keep) || 100));
  const sorted = Array.from(AGENT_TASKS.values())
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const keepIds = new Set(sorted.slice(0, keepCount).map((task) => task.id));
  const old = sorted.filter((task) => !keepIds.has(task.id) && ['done', 'error', 'cancelled', 'interrupted'].includes(task.status));
  if (!old.length) return { archived: 0, keep: sorted.length, file: '' };
  try { fs.mkdirSync(TASK_ARCHIVE_DIR, { recursive: true }); } catch (error) { /* ignore */ }
  const file = path.join(TASK_ARCHIVE_DIR, `任务归档-${today()}.jsonl`);
  const content = old.map((task) => JSON.stringify(task)).join('\n') + '\n';
  fs.appendFileSync(file, content, 'utf8');
  for (const task of old) AGENT_TASKS.delete(task.id);
  return { archived: old.length, keep: AGENT_TASKS.size, file };
}

function readArchivedTasks() {
  if (!fs.existsSync(TASK_ARCHIVE_DIR)) return [];
  const files = fs.readdirSync(TASK_ARCHIVE_DIR).filter((name) => name.endsWith('.jsonl')).sort();
  const rows = [];
  for (const name of files) {
    let text = '';
    try { text = fs.readFileSync(path.join(TASK_ARCHIVE_DIR, name), 'utf8'); } catch (error) { continue; }
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { rows.push({ ...JSON.parse(line), archiveFile: name }); } catch (error) { /* ignore */ }
    }
  }
  return rows;
}

function toolTaskArchive(args) {
  const action = text(args.action || 'archive');
  if (action === 'list') {
    const query = text(args.query);
    const from = text(args.from);
    const to = text(args.to);
    const rows = readArchivedTasks()
      .filter((task) => {
        const day = String(task.createdAt || task.updatedAt || '').slice(0, 10);
        return (!query || String(task.goal || '').includes(query) || String(task.id || '').includes(query))
          && (!from || day >= from)
          && (!to || day <= to);
      })
      .slice(-30)
      .map((task) => ({ id: task.id, goal: task.goal, status: task.status, createdAt: task.createdAt, updatedAt: task.updatedAt, archiveFile: task.archiveFile }));
    return { ok: true, count: rows.length, tasks: rows, from, to, dir: TASK_ARCHIVE_DIR };
  }
  if (action === 'restore') {
    const id = text(args.id);
    if (!id) return { ok: false, error: '需要 id' };
    if (AGENT_TASKS.has(id)) return { ok: false, error: '这个任务已经在最近任务里' };
    const task = readArchivedTasks().find((row) => row.id === id);
    if (!task) return { ok: false, error: '归档里没有这个任务' };
    delete task.archiveFile;
    task.restoredAt = nowIso();
    AGENT_TASKS.set(task.id, task);
    saveAgentTasks();
    return { ok: true, restored: true, id, task };
  }
  if (action === 'cleanup') {
    const days = Math.max(1, Math.min(3650, Number(args.days) || Number(readMaintenance().archiveKeepDays) || 30));
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
    const files = fs.existsSync(TASK_ARCHIVE_DIR) ? fs.readdirSync(TASK_ARCHIVE_DIR).filter((name) => name.endsWith('.jsonl')) : [];
    const oldFiles = files.filter((name) => {
      const match = name.match(/(\d{4}-\d{2}-\d{2})/);
      const time = match ? new Date(match[1] + 'T00:00:00').getTime() : fs.statSync(path.join(TASK_ARCHIVE_DIR, name)).mtimeMs;
      return time < cutoff;
    });
    const deleted = [];
    if (args.confirm) {
      for (const name of oldFiles) {
        const file = path.join(TASK_ARCHIVE_DIR, name);
        try {
          const backup = backupTarget(file);
          fs.rmSync(file, { force: true });
          deleted.push({ name, backup });
        } catch (error) { /* ignore */ }
      }
    }
    return { ok: true, dryRun: !args.confirm, days, oldFiles, deleted, dir: TASK_ARCHIVE_DIR };
  }
  const result = archiveAgentTasks(Number(args.keep) || 100);
  return { ok: true, ...result, note: result.archived ? '旧任务已归档到 数据\\任务归档' : '没有需要归档的任务' };
}

function toolTaskReport(args, context) {
  const limit = Math.max(1, Math.min(50, Number(args.limit) || 10));
  const currentId = context && context.task ? context.task.id : '';
  const tasks = Array.from(AGENT_TASKS.values())
    .filter((task) => task.id !== currentId)
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, limit);
  const counts = {};
  for (const task of tasks) counts[task.status || 'unknown'] = (counts[task.status || 'unknown'] || 0) + 1;
  const lines = [
    '# 任务运行报告',
    '',
    `生成时间：${nowIso()}`,
    '',
    '## 汇总',
    '',
    `- 最近任务：${tasks.length}`,
    ...Object.entries(counts).map(([key, value]) => `- ${key}：${value}`),
    '',
    '## 明细',
    '',
  ];
  for (const task of tasks) {
    lines.push(`### ${task.id}`);
    lines.push('');
    lines.push(`- 目标：${String(task.goal || '').slice(0, 300)}`);
    lines.push(`- 状态：${task.status}`);
    lines.push(`- 更新时间：${task.updatedAt || ''}`);
    lines.push(`- 结果：${String(task.answer || '').slice(0, 500)}`);
    lines.push('');
  }
  lines.push('> 只汇总本地 Agent 任务，不连接真实理赔系统。');
  const report = path.join(DATA, '任务运行报告.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, report, count: tasks.length, counts, tasks: tasks.map((task) => ({ id: task.id, goal: task.goal, status: task.status, answer: task.answer })) };
}

function toolClaimsDecision(args) {
  const action = text(args.action || 'preview');
  const records = readJson(CLAIMS_DECISION_FILE, []);
  if (action === 'list') {
    return { ok: true, count: records.length, records: records.slice(-20), file: CLAIMS_DECISION_FILE };
  }
  if (action === 'summary') {
    const casesDir = resolveToolPath(args.path || path.join(ROOT, '案例'));
    const cases = fs.existsSync(casesDir)
      ? fs.readdirSync(casesDir).filter((name) => name.toLowerCase().endsWith('.json')).map((name) => path.join(casesDir, name))
      : [];
    const pending = [];
    for (const file of cases) {
      const review = toolClaimsReview({ path: file });
      if (!records.some((record) => record.caseNo === review.caseNo)) {
        pending.push({ file: path.basename(file), caseNo: review.caseNo, insured: review.insured, risk: review.risk });
      }
    }
    const byDecision = {};
    const byRisk = {};
    for (const record of records) {
      byDecision[record.decision || 'manual'] = (byDecision[record.decision || 'manual'] || 0) + 1;
      byRisk[record.risk || '未知'] = (byRisk[record.risk || '未知'] || 0) + 1;
    }
    const lines = [
      '# 理赔案件处置日报',
      '',
      `生成时间：${nowIso()}`,
      '',
      '## 汇总',
      '',
      `- 处置记录：${records.length}`,
      `- 待处置案件：${pending.length}`,
      ...Object.entries(byDecision).map(([key, value]) => `- ${key}：${value}`),
      ...Object.entries(byRisk).map(([key, value]) => `- 风险 ${key}：${value}`),
      '',
      '## 待处置',
      '',
      ...(pending.length ? pending.map((item) => `- ${item.caseNo}（${item.insured}，${item.risk}风险）`) : ['- 无']),
      '',
      '> 只统计本地演练记录，不连接真实理赔系统，不自动提交。',
    ];
    const report = path.join(DATA, '案件处置日报.md');
    fs.writeFileSync(report, lines.join('\n'), 'utf8');
    return { ok: true, report, total: records.length, pending, byDecision, byRisk, file: CLAIMS_DECISION_FILE };
  }
  if (action === 'schedule') {
    const casesDir = resolveToolPath(args.path || path.join(ROOT, '案例'));
    const cases = fs.existsSync(casesDir)
      ? fs.readdirSync(casesDir).filter((name) => name.toLowerCase().endsWith('.json')).map((name) => path.join(casesDir, name))
      : [];
    const pending = [];
    for (const file of cases) {
      const review = toolClaimsReview({ path: file });
      if (!records.some((record) => record.caseNo === review.caseNo)) {
        pending.push({ file: path.basename(file), caseNo: review.caseNo, insured: review.insured, risk: review.risk });
      }
    }
    if (!pending.length) return { ok: false, error: '没有待处置案件' };
    const delaySeconds = Math.max(60, Math.min(7 * 24 * 60 * 60, Number(args.delaySeconds) || 3600));
    const goal = `处理理赔待处置案件：${pending.map((item) => `${item.caseNo}（${item.insured}，${item.risk}风险）`).join('、')}。先 claims_decision preview，确认后再 confirm；只写本地记录，不提交真实系统。`;
    const scheduled = toolScheduleTask({ goal, delaySeconds });
    return { ok: true, scheduled: true, taskId: scheduled.id, runAt: scheduled.runAt, pending, goal };
  }
  if (action === 'preview') {
    const file = resolveToolPath(args.path || '');
    if (!file || !fs.existsSync(file)) return { ok: false, error: '案件文件不存在：' + file };
    const review = toolClaimsReview({ path: file });
    const token = crypto.randomBytes(4).toString('hex');
    const pending = { token, at: nowIso(), file, review };
    writeJson(CLAIMS_DECISION_PENDING_FILE, pending);
    return {
      ok: true,
      preview: true,
      token,
      file,
      caseNo: review.caseNo,
      insured: review.insured,
      risk: review.risk,
      conclusion: review.conclusion,
      failed: review.suggestions,
      note: '高风险必须先人工确认；确认后用 action=confirm + token 记录处置，不会提交真实系统。',
    };
  }
  if (action === 'confirm') {
    const pending = readJson(CLAIMS_DECISION_PENDING_FILE, null);
    if (!pending) return { ok: false, error: '没有待确认的案件处置' };
    if (text(args.token) !== pending.token) return { ok: false, error: '确认 token 不匹配' };
    const decision = text(args.decision) || 'manual';
    const record = {
      at: nowIso(),
      file: pending.file,
      caseNo: pending.review.caseNo || '',
      insured: pending.review.insured || '',
      risk: pending.review.risk || '',
      decision,
      note: text(args.note) || '',
      submitted: false,
    };
    records.push(record);
    writeJson(CLAIMS_DECISION_FILE, records.slice(-200));
    try { fs.rmSync(CLAIMS_DECISION_PENDING_FILE, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, confirmed: true, record, file: CLAIMS_DECISION_FILE, note: '只写本地处置记录，没有提交真实系统。' };
  }
  if (action === 'cancel') {
    try { fs.rmSync(CLAIMS_DECISION_PENDING_FILE, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, canceled: true };
  }
  return { ok: false, error: 'action 支持 preview/confirm/cancel/list' };
}

async function toolCodeDiagnostics(args) {
  const root = resolveToolPath(args.path || ROOT);
  const limit = Math.max(1, Math.min(80, Number(args.limit) || 30));
  const files = walkCodeFiles(root, 500);
  const problems = [];
  let checked = 0;
  for (const file of files) {
    if (checked >= limit) break;
    const ext = path.extname(file).toLowerCase();
    if (!['.js', '.mjs', '.cjs', '.json', '.py'].includes(ext)) continue;
    checked += 1;
    const relative = path.relative(root, file).replace(/\\/g, '/');
    if (ext === '.json') {
      try { JSON.parse(fs.readFileSync(file, 'utf8')); } catch (error) { problems.push({ path: relative, error: String(error.message || error) }); }
      continue;
    }
    if (ext === '.py') {
      const result = await runProcess(findPythonPath(), ['-m', 'py_compile', file], root, 30000);
      if (!result.ok) problems.push({ path: relative, error: (result.stderr || result.stdout || result.error).slice(0, 1000) });
      continue;
    }
    const result = await runProcess(process.execPath, ['--check', file], root, 30000);
    if (!result.ok) problems.push({ path: relative, error: (result.stderr || result.stdout || result.error).slice(0, 1000) });
  }
  return { ok: problems.length === 0, root, checked, problemCount: problems.length, problems };
}

function offsetToPosition(text, offset) {
  const before = text.slice(0, Math.max(0, offset));
  const lines = before.split('\n');
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function toolTsIntel(args) {
  const ts = require('typescript');
  const root = resolveToolPath(args.path || ROOT);
  const file = resolveToolPath(args.file || path.join(root, 'server.js'));
  if (!fs.existsSync(file)) return { ok: false, error: '文件不存在：' + file };
  const requested = text(args.action || 'symbols');
  const allFiles = walkCodeFiles(root, 2000).filter((item) => ['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx'].includes(path.extname(item).toLowerCase()));
  if (!allFiles.includes(file)) allFiles.push(file);
  const versions = new Map();
  const options = {
    allowJs: true,
    checkJs: false,
    noEmit: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.NodeJs,
    jsx: ts.JsxEmit.Preserve,
    skipLibCheck: true,
  };
  const host = {
    getScriptFileNames: () => allFiles,
    getScriptVersion: (name) => {
      try { return String(fs.statSync(name).mtimeMs); } catch (error) { return '0'; }
    },
    getScriptSnapshot: (name) => {
      try { return ts.ScriptSnapshot.fromString(fs.readFileSync(name, 'utf8')); } catch (error) { return undefined; }
    },
    getCurrentDirectory: () => root,
    getCompilationSettings: () => options,
    getDefaultLibFileName: (opts) => ts.getDefaultLibFilePath(opts),
    fileExists: (name) => fs.existsSync(name),
    readFile: (name) => { try { return fs.readFileSync(name, 'utf8'); } catch (error) { return undefined; } },
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  };
  const service = ts.createLanguageService(host, ts.createDocumentRegistry());
  let source = fs.readFileSync(file, 'utf8');
  let offset = 0;
  if (Number.isFinite(Number(args.line)) && Number.isFinite(Number(args.column))) {
    const lines = source.split(/\r?\n/);
    const lineIndex = Math.max(0, Math.min(lines.length - 1, Number(args.line) - 1));
    offset = lines.slice(0, lineIndex).reduce((sum, line) => sum + line.length + 1, 0) + Math.max(0, Number(args.column) - 1);
  } else if (args.query) {
    const found = source.indexOf(String(args.query));
    if (found < 0) return { ok: false, error: '文件里找不到：' + args.query };
    offset = found;
  }
  try {
    if (requested === 'definition') {
      const definitions = service.getDefinitionAtPosition(file, offset) || [];
      return {
        ok: true,
        engine: 'typescript',
        action: requested,
        definitions: definitions.slice(0, 20).map((item) => {
          const content = fs.readFileSync(item.fileName, 'utf8');
          return { path: item.fileName, ...offsetToPosition(content, item.textSpan.start) };
        }),
      };
    }
    if (requested === 'references') {
      const groups = service.findReferences(file, offset) || [];
      const results = [];
      for (const group of groups) {
        for (const ref of group.references || []) {
          const content = fs.readFileSync(ref.fileName, 'utf8');
          results.push({ path: ref.fileName, ...offsetToPosition(content, ref.textSpan.start) });
          if (results.length >= 100) break;
        }
        if (results.length >= 100) break;
      }
      return { ok: true, engine: 'typescript', action: requested, count: results.length, references: results };
    }
    if (requested === 'diagnostics') {
      const diagnostics = service.getSyntacticDiagnostics(file).slice(0, 50).map((item) => ({
        line: item.start && item.start.line + 1,
        column: item.start && item.start.character + 1,
        code: item.code,
        message: ts.flattenDiagnosticMessageText(item.messageText, '\n'),
      }));
      return { ok: diagnostics.length === 0, engine: 'typescript', action: requested, count: diagnostics.length, diagnostics };
    }
    const tree = service.getNavigationTree(file);
    const symbols = [];
    const walk = (node, depth) => {
      if (!node || symbols.length >= 300) return;
      if (node.name) {
        const pos = node.spans && node.spans[0] ? offsetToPosition(source, node.spans[0].start) : { line: 0, column: 0 };
        symbols.push({ name: node.name, kind: node.kind, depth, ...pos });
      }
      for (const child of node.childItems || []) walk(child, depth + 1);
    };
    walk(tree, 0);
    if (!symbols.length) {
      const fallback = toolOutlineFile({ path: file });
      return { ...fallback, engine: 'typescript+regex', action: 'symbols' };
    }
    return { ok: true, engine: 'typescript', action: 'symbols', count: symbols.length, symbols };
  } finally {
    service.dispose();
  }
}

async function toolPyDiagnostics(args) {
  const target = resolveToolPath(args.path || path.join(ROOT, '源码'));
  const pyright = path.join(ROOT, 'node_modules', 'pyright', 'index.js');
  if (!fs.existsSync(pyright)) return { ok: false, error: 'pyright 未安装' };
  const result = await runProcess(process.execPath, [pyright, '--outputjson', '--pythonpath', findPythonPath(), target], ROOT, 180000);
  let parsed = null;
  try { parsed = JSON.parse(result.stdout); } catch (error) { return { ok: false, error: 'pyright 输出解析失败', output: result.stdout.slice(0, 3000) }; }
  const diagnostics = (parsed.generalDiagnostics || []).slice(0, 50).map((item) => ({
    file: item.file,
    line: item.range && item.range.start ? item.range.start.line + 1 : 0,
    column: item.range && item.range.start ? item.range.start.character + 1 : 0,
    severity: item.severity,
    message: item.message,
    rule: item.rule,
  }));
  return {
    ok: (parsed.summary && parsed.summary.errorCount) === 0,
    error: (parsed.summary && parsed.summary.errorCount) ? `Pyright 发现 ${parsed.summary.errorCount} 个错误` : '',
    target,
    summary: parsed.summary || {},
    count: diagnostics.length,
    diagnostics,
  };
}

async function toolUiaAction(args) {
  const windowTitle = text(args.window || args.title);
  const action = text(args.action || 'list');
  const handle = Number(args.hwnd || args.handle || 0);
  if (!windowTitle && !handle) return { ok: false, error: '缺少窗口标题或句柄' };
  const script = path.join(ROOT, '源码', 'UIA工具.ps1');
  if (!fs.existsSync(script)) return { ok: false, error: '缺少 UIA 工具脚本' };
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const parameters = [shell, '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-WindowTitle', windowTitle || '', '-Action', action];
  if (handle) parameters.push('-WindowHandle', String(handle));
  if (args.automationId) parameters.push('-AutomationId', text(args.automationId));
  if (args.name) parameters.push('-Name', text(args.name));
  if (args.value !== undefined) parameters.push('-Value', text(args.value));
  const result = await runProcess(parameters[0], parameters.slice(1), ROOT, 60000);
  let parsed = null;
  try { parsed = JSON.parse(result.stdout.trim()); } catch (error) { return { ok: false, error: 'UIA 输出解析失败', output: result.stdout.slice(0, 4000), stderr: result.stderr.slice(0, 2000) }; }
  return parsed;
}

function readClaimsConfig() {
  return { name: '理赔系统', baseUrl: '', loginUrl: '', username: '', password: '', dryRun: true, selectors: {}, ...readJson(CLAIMS_CONFIG_FILE, {}) };
}

function readClaimsRules() {
  return { ...DEFAULT_CLAIMS_RULES, ...readJson(CLAIMS_RULES_FILE, {}) };
}

function claimsRulesHash(rules) {
  return crypto.createHash('sha1').update(JSON.stringify(rules || {})).digest('hex').slice(0, 10);
}

function buildNextClaimsRules(args, before) {
  const next = { ...before };
  for (const key of ['dedupeInvoices', 'requirePolicyActive', 'requireImagesReadable']) {
    if (args[key] !== undefined) next[key] = Boolean(args[key]);
  }
  if (args.selfPayCompare !== undefined) {
    next.selfPayCompare = args.selfPayCompare === 'deduped' ? 'deduped' : 'raw';
  }
  return next;
}

function writeClaimsRulesChange(before, next, source) {
  const history = readJson(CLAIMS_RULES_HISTORY_FILE, []);
  const changed = Object.keys(DEFAULT_CLAIMS_RULES).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(next[key]));
  if (changed.length) {
    history.push({ at: nowIso(), before, after: next, source, changed });
    writeJson(CLAIMS_RULES_HISTORY_FILE, history.slice(-100));
    writeJson(CLAIMS_RULES_FILE, next);
  }
  return changed;
}

function toolClaimsRules(args) {
  const action = text(args.action || 'get');
  const history = readJson(CLAIMS_RULES_HISTORY_FILE, []);
  if (action === 'history') {
    return { ok: true, count: history.length, history: history.slice(-30), file: CLAIMS_RULES_HISTORY_FILE };
  }
  if (action === 'rollback') {
    if (!history.length) return { ok: false, error: '没有可回退的规则历史' };
    const index = Math.max(1, Math.min(history.length, Number(args.index) || history.length));
    const entry = history[index - 1];
    if (!entry || !entry.before) return { ok: false, error: '历史记录不完整' };
    const before = readClaimsRules();
    const next = { ...DEFAULT_CLAIMS_RULES, ...entry.before };
    history.push({ at: nowIso(), before, after: next, source: 'rollback', fromEntry: entry.at });
    writeJson(CLAIMS_RULES_FILE, next);
    writeJson(CLAIMS_RULES_HISTORY_FILE, history.slice(-100));
    return { ok: true, rules: next, rolledBackTo: entry.at, file: CLAIMS_RULES_FILE };
  }
  if (action === 'preview') {
    const before = readClaimsRules();
    const next = buildNextClaimsRules(args, before);
    const changed = Object.keys(DEFAULT_CLAIMS_RULES).filter((key) => JSON.stringify(before[key]) !== JSON.stringify(next[key]));
    if (!changed.length) return { ok: false, error: '没有要改的规则' };
    const impact = toolClaimsCompare({
      path: args.path || path.join(ROOT, '案例'),
      altDedupe: next.dedupeInvoices,
      altSelfPay: next.selfPayCompare,
    });
    const token = crypto.randomBytes(4).toString('hex');
    const pending = {
      token,
      at: nowIso(),
      before,
      next,
      changed,
      impact: { changed: impact.changed, amountDiff: impact.amountDiff, rows: impact.rows },
    };
    writeJson(CLAIMS_PENDING_FILE, pending);
    return { ok: true, preview: true, token, before, next, changed, impact, report: impact.report, note: '确认后用 action=apply + token 生效，15分钟内有效' };
  }
  if (action === 'apply') {
    const pending = readJson(CLAIMS_PENDING_FILE, null);
    if (!pending) return { ok: false, error: '没有待确认的规则修改' };
    if (text(args.token) !== pending.token) return { ok: false, error: '确认 token 不匹配' };
    if (Date.now() - new Date(pending.at).getTime() > 15 * 60 * 1000) return { ok: false, error: '确认已过期，请重新 preview' };
    const changed = writeClaimsRulesChange(pending.before, pending.next, 'claims_rules_preview');
    try { fs.rmSync(CLAIMS_PENDING_FILE, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, rules: pending.next, changed, applied: true, file: CLAIMS_RULES_FILE };
  }
  if (action === 'cancel') {
    try { fs.rmSync(CLAIMS_PENDING_FILE, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, canceled: true };
  }
  if (action === 'set') {
    const before = readClaimsRules();
    const next = buildNextClaimsRules(args, before);
    const changed = writeClaimsRulesChange(before, next, 'claims_rules');
    return { ok: true, rules: next, changed, historyCount: history.length, file: CLAIMS_RULES_FILE };
  }
  return { ok: true, rules: readClaimsRules(), file: CLAIMS_RULES_FILE };
}

function toolClaimsStatus() {
  const config = readClaimsConfig();
  return {
    ok: true,
    configured: Boolean(config.loginUrl || config.baseUrl),
    name: config.name,
    loginUrl: config.loginUrl,
    baseUrl: config.baseUrl,
    dryRun: config.dryRun !== false,
    hasCredentials: Boolean(config.username && config.password),
    file: CLAIMS_CONFIG_FILE,
  };
}

function toolClaimsConfigure(args) {
  const config = readClaimsConfig();
  for (const key of ['name', 'baseUrl', 'loginUrl', 'username', 'password']) {
    if (args[key] !== undefined) config[key] = text(args[key]);
  }
  if (args.dryRun !== undefined) config.dryRun = Boolean(args.dryRun);
  if (args.selectors && typeof args.selectors === 'object') config.selectors = args.selectors;
  writeJson(CLAIMS_CONFIG_FILE, config);
  return toolClaimsStatus();
}

async function toolClaimsOpen() {
  const config = readClaimsConfig();
  if (!config.loginUrl) return { ok: false, error: '还没有配置登录地址，先 claims_configure 设置 loginUrl' };
  const page = await ensureBrowserPage(false);
  await page.goto(config.loginUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(800);
  return {
    ok: true,
    loginUrl: config.loginUrl,
    note: '已打开登录页；请人工登录，登录态会保存在独立浏览器配置里。',
    snapshot: await browserSnapshot(page, 3000),
  };
}

async function toolClaimsSnapshot(args) {
  if (!BROWSER.page || BROWSER.page.isClosed()) return { ok: false, error: '浏览器还没打开' };
  return { ok: true, url: BROWSER.page.url(), snapshot: await browserSnapshot(BROWSER.page, args.maxChars || 5000) };
}

function toolClaimsReview(args) {
  let payload = args.case;
  if (!payload && args.path) {
    const file = resolveToolPath(args.path);
    if (!fs.existsSync(file)) return { ok: false, error: '案件文件不存在：' + file };
    payload = readJson(file, null);
  }
  if (!payload) return { ok: false, error: '缺少 case 对象或 path' };
  const data = payload.data || payload;
  const checks = [];
  const add = (name, ok, detail, level = 'medium', evidence = {}) => checks.push({ name, ok, detail, level, evidence });
  const required = ['caseNo', 'insured', 'claimType', 'accidentDate'];
  for (const field of required) add(`字段 ${field}`, Boolean(data[field]), data[field] ? String(data[field]) : '缺失', 'high', { field, value: data[field] || '' });
  const policy = data.policy || {};
  if (policy.endDate && data.accidentDate) {
    const expired = String(data.accidentDate) > String(policy.endDate);
    add('事故日期在保险期间', !expired, `事故 ${data.accidentDate}，保单止期 ${policy.endDate}`, 'high', { accidentDate: data.accidentDate, policyEndDate: policy.endDate });
  }
  const invoices = Array.isArray(data.invoices) ? data.invoices : [];
  const numbers = invoices.map((item) => String(item.no || '')).filter(Boolean);
  const duplicates = numbers.filter((value, index) => numbers.indexOf(value) !== index);
  add('票据号不重复', duplicates.length === 0, duplicates.length ? '重复：' + [...new Set(duplicates)].join('、') : `${numbers.length} 张票据`, 'high', { duplicateNumbers: [...new Set(duplicates)], invoiceNumbers: numbers });
  const total = invoices.reduce((sum, item) => sum + toNumber(item.amount), 0);
  const seenNumbers = new Set();
  const dedupedTotal = invoices.reduce((sum, item) => {
    const number = String(item.no || '');
    if (number && seenNumbers.has(number)) return sum;
    if (number) seenNumbers.add(number);
    return sum + toNumber(item.amount);
  }, 0);
  const rules = args.rules ? { ...DEFAULT_CLAIMS_RULES, ...args.rules } : readClaimsRules();
  const useDeduped = Boolean(rules.dedupeInvoices);
  const appliedTotal = useDeduped ? dedupedTotal : total;
  add('票据金额合计', invoices.length > 0, `${invoices.length} 张，票面合计 ${money(total)}${useDeduped ? `；去重后 ${money(dedupedTotal)}` : '；未去重'}`, 'medium', {
    invoiceCount: invoices.length,
    rawTotal: total,
    dedupedTotal,
    dedupeInvoices: useDeduped,
    invoices: invoices.map((item) => ({ no: item.no, amount: item.amount })),
  });
  if (data.selfPay !== undefined) {
    const compareMode = rules.selfPayCompare === 'deduped' ? 'deduped' : 'raw';
    const selfPayBase = compareMode === 'deduped' ? dedupedTotal : total;
    add('自费金额不高于票面', selfPayBase >= toNumber(data.selfPay), `自费 ${money(data.selfPay)} / ${compareMode === 'deduped' ? '去重后' : '票面'} ${money(selfPayBase)}`, 'medium', { selfPay: data.selfPay, rawTotal: total, dedupedTotal, selfPayBase, selfPayCompare: compareMode });
  }
  const unreadable = Number(data.images && data.images.unreadable || 0);
  add('影像可读', unreadable === 0, unreadable ? `${unreadable} 张不可读` : `${(data.images && data.images.count) || 0} 张`, 'medium', { imageCount: (data.images && data.images.count) || 0, unreadable });
  const failed = checks.filter((item) => !item.ok);
  const high = failed.some((item) => item.level === 'high');
  const risk = high ? '高' : failed.length ? '中' : '低';
  return {
    ok: true,
    dryRun: true,
    caseNo: data.caseNo || '',
    insured: data.insured || '',
    risk,
    conclusion: high ? '需人工复核，暂不建议自动通过' : failed.length ? '有提示项，建议人工确认' : '材料表面完整，可进入人工复核',
    checks,
    failed: failed.length,
    totalInvoice: appliedTotal,
    totalInvoiceRaw: total,
    totalInvoiceDeduped: dedupedTotal,
    dedupeInvoices: useDeduped,
    rules: rules,
    rulesHash: claimsRulesHash(rules),
    suggestions: failed.map((item) => item.name + '：' + item.detail),
    note: '这是本地演练规则，不连接真实理赔系统，也不自动提交。',
  };
}

function toolClaimsReviewBatch(args) {  const dir = resolveToolPath(args.path || path.join(ROOT, '案例'));
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { ok: false, error: '目录不存在：' + dir };
  const files = fs.readdirSync(dir).filter((name) => name.toLowerCase().endsWith('.json'));
  const results = files.map((name) => {
    const file = path.join(dir, name);
    const result = toolClaimsReview({ path: file });
    return { file: name, ...result };
  });
  const summary = {
    total: results.length,
    high: results.filter((item) => item.risk === '高').length,
    medium: results.filter((item) => item.risk === '中').length,
    low: results.filter((item) => item.risk === '低').length,
  };
  const report = path.join(DATA, '案件审核报告.json');
  writeJson(report, { generatedAt: nowIso(), dir, summary, results });
  return { ok: results.every((item) => item.ok), dir, report, summary, results };
}

async function toolWebappSmoke(args) {
  const url = text(args.url || 'http://127.0.0.1:8772');
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'url 必须 http/https' };
  const script = path.join(ROOT, '源码', '网页测试.py');
  if (!fs.existsSync(script)) return { ok: false, error: '缺少网页测试脚本' };
  const screenshot = args.screenshot ? resolveToolPath(args.screenshot) : path.join(BROWSER_SHOTS, `webapp-${Date.now()}.png`);
  const result = await runProcess(findPythonPath(), [script, JSON.stringify({ url, screenshot })], ROOT, 120000);
  if (!result.ok) return { ok: false, error: result.error || result.stderr || '网页测试失败', output: result.stdout.slice(0, 3000) };
  try { return JSON.parse(result.stdout.trim()); } catch (error) { return { ok: false, error: '网页测试输出解析失败', output: result.stdout.slice(0, 3000) }; }
}

async function toolDevAcceptance() {
  const shell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = path.join(ROOT, '源码', '开发验收.ps1');
  if (!fs.existsSync(script)) return { ok: false, error: '缺少开发验收脚本：' + script };
  const result = await runProcess(shell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script], ROOT, 180000);
  return {
    ok: result.ok,
    error: result.ok ? '' : '开发验收有失败项',
    script,
    exitCode: result.code,
    report: path.join(DATA, '开发验收报告.txt'),
    output: (result.stdout + '\n' + result.stderr).trim().slice(-12000),
  };
}

async function toolRunTests(args) {
  const root = resolveToolPath(args.path || ROOT);
  const files = walkCodeFiles(root, 2000)
    .filter((file) => /\.(test|spec)\.(js|mjs|cjs)$/i.test(file))
    .slice(0, 30);
  if (!files.length) return { ok: true, root, count: 0, tests: [], note: '没有找到 node --test 文件' };
  const result = await runProcess(process.execPath, ['--test', ...files], root, 180000);
  const output = (result.stdout + '\n' + result.stderr).trim();
  return {
    ok: result.ok,
    root,
    count: files.length,
    files: files.map((file) => path.relative(root, file).replace(/\\/g, '/')),
    exitCode: result.code,
    output: output.slice(0, 12000),
  };
}

async function toolReviewChanges(args) {  const root = resolveToolPath(args.path || ROOT);
  const checks = await toolRunChecks({ path: root });
  const diagnostics = await toolCodeDiagnostics({ path: root });
  let git = null;
  let diff = null;
  try { git = await toolGitStatus({ path: root }); } catch (error) { git = { ok: false, error: String(error.message || error) }; }
  try { diff = await toolGitDiff({ path: root }); } catch (error) { diff = { ok: false, error: String(error.message || error) }; }
  return {
    ok: Boolean(checks.ok && diagnostics.ok),
    root,
    checks,
    diagnostics,
    git,
    diff: diff && diff.diff ? String(diff.diff).slice(0, 16000) : '',
    diffStat: diff && diff.stat ? String(diff.stat).slice(0, 4000) : '',
  };
}

function toolReadSpreadsheet(args) {
  const XLSX = require('xlsx');
  const target = resolveToolPath(args.path);
  if (!fs.existsSync(target)) return { ok: false, error: '文件不存在：' + target };
  const book = XLSX.readFile(target, { cellDates: true });
  const sheets = book.SheetNames.map((name) => {
    const rows = XLSX.utils.sheet_to_json(book.Sheets[name], { header: 1, defval: '', raw: false });
    return {
      name,
      rowCount: rows.length,
      colCount: rows.reduce((max, row) => Math.max(max, row.length), 0),
      truncated: rows.length > 200,
      data: rows.slice(0, 200).map((row) => row.slice(0, 30)),
    };
  });
  return { ok: true, path: target, sheets };
}

function toolWriteSpreadsheet(args) {
  const XLSX = require('xlsx');
  const target = resolveToolPath(args.path);
  if (!text(args.path)) return { ok: false, error: '缺少文件路径' };
  const sheets = Array.isArray(args.sheets) ? args.sheets : [];
  if (!sheets.length) return { ok: false, error: '缺少 sheets 数据' };
  const book = XLSX.utils.book_new();
  sheets.forEach((sheet, index) => {
    const name = text(sheet.name) || `Sheet${index + 1}`;
    const rows = Array.isArray(sheet.data) ? sheet.data : [];
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(rows), name.slice(0, 31));
  });
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const backup = fs.existsSync(target) ? backupTarget(target) : null;
  XLSX.writeFile(book, target);
  return { ok: true, path: target, sheets: sheets.length, bytes: fs.statSync(target).size, backup };
}

async function toolReadDocx(args) {
  const mammoth = require('mammoth');
  const target = resolveToolPath(args.path);
  if (!fs.existsSync(target)) return { ok: false, error: '文件不存在：' + target };
  const result = await mammoth.extractRawText({ path: target });
  return { ok: true, path: target, text: String(result.value || '').slice(0, 30000), messages: (result.messages || []).slice(0, 10) };
}

async function toolReadPdf(args) {
  const { PDFParse } = require('pdf-parse');
  const target = resolveToolPath(args.path);
  if (!fs.existsSync(target)) return { ok: false, error: '文件不存在：' + target };
  const parser = new PDFParse({ data: fs.readFileSync(target) });
  try {
    const result = await parser.getText();
    return {
      ok: true,
      path: target,
      pages: result.total || (Array.isArray(result.pages) ? result.pages.length : null),
      text: String(result.text || '').slice(0, 30000),
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

async function toolOcrPdf(args) {
  const { PDFParse } = require('pdf-parse');
  const target = resolveToolPath(args.path);
  if (!fs.existsSync(target)) return { ok: false, error: '文件不存在：' + target };
  const maxPages = Math.max(1, Math.min(20, Number(args.maxPages) || 10));
  const parser = new PDFParse({ data: fs.readFileSync(target) });
  try {
    const shot = await parser.getScreenshot({ scale: 1.5, imageBuffer: true, imageDataUrl: false, first: maxPages });
    const pages = Array.isArray(shot.pages) ? shot.pages : [];
    const results = [];
    for (let index = 0; index < pages.length; index += 1) {
      const imagePath = path.join(PDF_PAGES_DIR, `${path.basename(target)}-p${index + 1}.png`);
      fs.writeFileSync(imagePath, Buffer.from(pages[index].data));
      const ocr = await runOcr(imagePath);
      results.push({ page: index + 1, image: imagePath, ok: ocr.ok, text: ocr.ok ? ocr.text : '', error: ocr.ok ? undefined : ocr.error });
    }
    return {
      ok: true,
      path: target,
      pages: results.length,
      results,
      text: results.map((item) => `--- 第 ${item.page} 页 ---\n${item.text || item.error || ''}`).join('\n'),
    };
  } finally {
    await parser.destroy().catch(() => {});
  }
}

async function toolWriteDocx(args) {
  const docx = require('docx');
  const target = resolveToolPath(args.path);
  if (!text(args.path)) return { ok: false, error: '缺少文件路径' };
  const paragraphs = Array.isArray(args.paragraphs) ? args.paragraphs : [];
  const tables = Array.isArray(args.tables) ? args.tables : [];
  const children = [];
  if (text(args.title)) {
    children.push(new docx.Paragraph({ text: text(args.title), heading: docx.HeadingLevel.TITLE }));
  }
  for (const item of paragraphs) {
    if (typeof item === 'string') {
      children.push(new docx.Paragraph({ children: [new docx.TextRun(item)] }));
    } else if (item && typeof item === 'object') {
      const heading = item.heading === 1 ? docx.HeadingLevel.HEADING_1 : item.heading === 2 ? docx.HeadingLevel.HEADING_2 : null;
      children.push(new docx.Paragraph({
        children: [new docx.TextRun(String(item.text || ''))],
        ...(heading ? { heading } : {}),
      }));
    }
  }
  for (const table of tables) {
    const rows = (Array.isArray(table.rows) ? table.rows : []).map((row) => new docx.TableRow({
      children: (Array.isArray(row) ? row : []).map((cell) => new docx.TableCell({
        children: [new docx.Paragraph(String(cell == null ? '' : cell))],
      })),
    }));
    if (rows.length) children.push(new docx.Table({ rows, width: { size: 100, type: docx.WidthType.PERCENTAGE } }));
  }
  if (!children.length) return { ok: false, error: '没有要写入的内容' };
  const doc = new docx.Document({ sections: [{ children }] });
  const buffer = await docx.Packer.toBuffer(doc);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const backup = fs.existsSync(target) ? backupTarget(target) : null;
  fs.writeFileSync(target, buffer);
  return { ok: true, path: target, bytes: buffer.length, backup };
}

function decodeHtml(value) {
  return String(value || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&ensp;/gi, ' ')
    .replace(/&emsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

async function toolWebSearch(args) {
  const query = text(args.query);
  if (!query) return { ok: false, error: '缺少搜索词' };
  const limit = Math.max(1, Math.min(10, Number(args.limit) || 5));
  let response;
  try {
    response = await fetch('https://www.bing.com/search?q=' + encodeURIComponent(query), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    return { ok: false, error: '搜索失败：' + (error.message || String(error)) };
  }
  if (!response.ok) return { ok: false, error: '搜索请求失败：HTTP ' + response.status };
  const html = await response.text();
  const blocks = html.split('<li class="b_algo"').slice(1);
  const results = [];
  for (const block of blocks) {
    const link = block.match(/<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!link) continue;
    const snippet = block.match(/<p[^>]*>([\s\S]*?)<\/p>/);
    results.push({
      title: decodeHtml(link[2]),
      url: link[1],
      snippet: snippet ? decodeHtml(snippet[1]).slice(0, 300) : '',
    });
    if (results.length >= limit) break;
  }
  return { ok: true, query, count: results.length, results };
}

async function toolFetchUrl(args) {
  let url = text(args.url);
  if (!url) return { ok: false, error: '缺少网址' };
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) url = 'https://' + url;
  let response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
      signal: AbortSignal.timeout(30000),
    });
  } catch (error) {
    return { ok: false, error: '抓取失败：' + (error.message || String(error)), url };
  }
  const type = response.headers.get('content-type') || '';
  if (!response.ok) return { ok: false, error: 'HTTP ' + response.status, url };
  if (!/text|html|json|xml/i.test(type)) {
    return { ok: false, error: '不是文本页面：' + type, url };
  }
  const body = await response.text();
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const stripped = /html/i.test(type) ? decodeHtml(body.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')) : body.trim();
  return {
    ok: true,
    url,
    title: titleMatch ? decodeHtml(titleMatch[1]) : '',
    text: stripped.slice(0, Math.max(1000, Math.min(30000, Number(args.maxChars) || 10000))),
  };
}



function resolveToolPath(input) {
  let raw = text(input);
  if (!raw) return WORKSPACE_ROOT;
  if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) raw = raw.replace(/^~/, process.env.USERPROFILE || '');
  return path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(WORKSPACE_ROOT, raw);
}

function auditToolCall(name, args) {
  try {
    const safe = { ...(args || {}) };
    for (const key of ['content', 'text', 'key', 'value', 'token']) delete safe[key];
    fs.appendFileSync(TOOL_LOG, `[${nowIso()}] ${name} ${JSON.stringify(safe).slice(0, 2000)}\n`, 'utf8');
  } catch (error) { /* ignore */ }
}

function toolLog(name, detail, result) {
  try {
    fs.appendFileSync(FILE_LOG, `[${nowIso()}] ${name} ${JSON.stringify(detail)}\n${JSON.stringify(result).slice(0, 1000)}\n`, 'utf8');
  } catch (error) { /* ignore */ }
}

function backupTarget(target) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = `${stamp}-${crypto.randomBytes(2).toString('hex')}-${path.basename(target) || 'root'}`;
  const destination = path.join(BACKUP_DIR, name);
  fs.cpSync(target, destination, { recursive: true, force: false, errorOnExist: false });
  return destination;
}

function toolListDirectory(args) {
  const target = resolveToolPath(args.path);
  const limit = Math.max(1, Math.min(1000, Number(args.limit) || 300));
  const recursive = Boolean(args.recursive);
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) return { ok: false, error: '不是文件夹：' + target };
  const items = [];
  const walk = (dir, depth) => {
    if (items.length >= limit) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) { return; }
    for (const entry of entries) {
      if (items.length >= limit) return;
      const full = path.join(dir, entry.name);
      let info;
      try { info = fs.statSync(full); } catch (error) { continue; }
      items.push({
        name: entry.name,
        path: full,
        type: entry.isDirectory() ? 'dir' : 'file',
        size: entry.isDirectory() ? null : info.size,
        modified: info.mtime.toISOString(),
      });
      if (recursive && entry.isDirectory() && !entry.isSymbolicLink() && depth < 6) walk(full, depth + 1);
    }
  };
  walk(target, 0);
  return { ok: true, path: target, count: items.length, truncated: items.length >= limit, items };
}

function toolReadFile(args) {
  const target = resolveToolPath(args.path);
  const maxBytes = Math.max(1000, Math.min(2 * 1024 * 1024, Number(args.maxBytes) || 300000));
  const stat = fs.statSync(target);
  if (!stat.isFile()) return { ok: false, error: '不是文件：' + target };
  const buffer = fs.readFileSync(target);
  if (buffer.includes(0)) return { ok: false, error: '这是二进制文件，不能按文本读取', path: target, size: stat.size };
  const slice = buffer.slice(0, maxBytes);
  return {
    ok: true,
    path: target,
    size: stat.size,
    truncated: buffer.length > maxBytes,
    content: slice.toString('utf8'),
  };
}

function toolWriteFile(args) {
  const target = resolveToolPath(args.path);
  if (!text(args.path)) return { ok: false, error: '缺少文件路径' };
  const content = String(args.content == null ? '' : args.content);
  const append = args.mode === 'append';
  fs.mkdirSync(path.dirname(target), { recursive: true });
  let backup = null;
  if (fs.existsSync(target)) backup = backupTarget(target);
  if (append) fs.appendFileSync(target, content, 'utf8');
  else fs.writeFileSync(target, content, 'utf8');
  return { ok: true, path: target, bytes: Buffer.byteLength(content), backup, appended: append };
}

function toolDeletePath(args) {
  const target = resolveToolPath(args.path);
  if (!text(args.path)) return { ok: false, error: '缺少路径' };
  if (!fs.existsSync(target)) return { ok: false, error: '路径不存在：' + target };
  const parsed = path.parse(target);
  if (target === parsed.root) return { ok: false, error: '不能删除磁盘根目录' };
  const backup = backupTarget(target);
  fs.rmSync(target, { recursive: true, force: true });
  return { ok: true, path: target, backup };
}

function toolSearchFiles(args) {
  const query = text(args.query);
  if (!query) return { ok: false, error: '缺少搜索词' };
  const target = resolveToolPath(args.path);
  const limit = Math.max(1, Math.min(500, Number(args.limit) || 100));
  const contentMode = Boolean(args.content);
  const results = [];
  const started = Date.now();
  const walk = (dir, depth) => {
    if (results.length >= limit || Date.now() - started > 20000 || depth > 8) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (error) { return; }
    for (const entry of entries) {
      if (results.length >= limit || Date.now() - started > 20000) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory() && !entry.isSymbolicLink()) { walk(full, depth + 1); continue; }
      if (!entry.isFile()) continue;
      if (!contentMode) {
        if (entry.name.toLowerCase().includes(query.toLowerCase())) {
          let info = null;
          try { info = fs.statSync(full); } catch (error) { /* ignore */ }
          results.push({ path: full, size: info ? info.size : null });
        }
        continue;
      }
      try {
        const info = fs.statSync(full);
        if (info.size > 300000) continue;
        const buffer = fs.readFileSync(full);
        if (buffer.includes(0)) continue;
        const content = buffer.toString('utf8');
        if (content.includes(query)) results.push({ path: full, size: info.size, line: content.slice(0, 400) });
      } catch (error) { /* ignore */ }
    }
  };
  walk(target, 0);
  return { ok: true, path: target, query, contentMode, count: results.length, results, timedOut: Date.now() - started > 20000 };
}

function toolRunCommand(args) {
  const command = text(args.command);
  if (!command) return Promise.resolve({ ok: false, error: '缺少命令' });
  const cwd = resolveToolPath(args.cwd || WORKSPACE_ROOT);
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve) => {
    execFile(
      fs.existsSync(powershell) ? powershell : 'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { cwd, timeout: 60000, windowsHide: true, encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error || Boolean(stdout),
          cwd,
          command,
          exitCode: error && typeof error.code === 'number' ? error.code : 0,
          stdout: String(stdout || '').slice(0, 20000),
          stderr: String(stderr || '').slice(0, 4000),
          timedOut: Boolean(error && error.killed),
        });
      }
    );
  });
}

const COORDINATOR_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_modules',
      description: '列出平台所有理赔模块的当前状态和主要问题',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_module',
      description: '读取一个理赔模块的完整资料（已完成、整改建议、设计方向）',
      parameters: {
        type: 'object',
        properties: { moduleId: { type: 'string', description: '模块 id 或模块名称' } },
        required: ['moduleId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_flows',
      description: '列出平台所有流程',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_flow',
      description: '按流程运行一次演练，返回结论和问题；流程可能在人工确认处暂停',
      parameters: {
        type: 'object',
        properties: {
          flowId: { type: 'string', description: '流程 id 或流程名称' },
          caseId: { type: 'string', description: '可选，案例 id；不填用第一个案例' },
        },
        required: ['flowId'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_directory',
      description: '列出本机文件夹内容，支持全盘路径；递归时最多 6 层',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '绝对路径，或相对于工作区的路径' },
          recursive: { type: 'boolean' },
          limit: { type: 'number', description: '最多返回多少项，默认 300' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: '按文件名或文件内容搜索本机文件；全盘搜索可能较慢',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          path: { type: 'string', description: '搜索起点，默认工作区' },
          content: { type: 'boolean', description: 'true 时搜索文件内容，否则只搜文件名' },
          limit: { type: 'number' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取文本文件内容；二进制文件会拒绝',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          maxBytes: { type: 'number' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'repo_map',
      description: '扫描代码库，生成文件、符号和 import 地图；用于开发前理解结构',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_symbols',
      description: '按符号名、函数名或代码文本搜索代码文件，返回文件和行号',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          path: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_checks',
      description: '自动检测并运行语法检查、package.json 的 test/lint/typecheck/build、Python 编译检查',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          checks: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_tests',
      description: '运行项目里的 Node 原生测试文件（*.test.js / *.spec.js）',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'code_diagnostics',
      description: '逐文件检查 JS/JSON/Python 语法，返回文件级诊断',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'py_diagnostics',
      description: '用 pyright 检查 Python 类型和导入问题',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'outline_file',
      description: '列出一个代码文件里的函数/类/主要符号和行号',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'find_references',
      description: '查找一个符号在代码库里的所有引用位置',
      parameters: {
        type: 'object',
        properties: {
          symbol: { type: 'string' },
          path: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['symbol'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ts_intel',
      description: 'TypeScript 语言服务级能力：definition、references、symbols、diagnostics',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          file: { type: 'string' },
          action: { type: 'string', enum: ['definition', 'references', 'symbols', 'diagnostics'] },
          line: { type: 'number' },
          column: { type: 'number' },
          query: { type: 'string' },
        },
        required: ['file', 'action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'review_changes',
      description: '一次汇总 Git 差异、结构化检查和逐文件诊断，用于改完代码后的评审闭环',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'dev_acceptance',
      description: '运行本地开发验收脚本，检查服务、语法、TypeScript、Git、Python、CI 和窗口',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_tools',
      description: '列出当前 Agent 可调用的工具名称和说明',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'permission_status',
      description: '查看当前 write/shell/desktop/gitCommit 权限',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'permission_set',
      description: '切换 write/shell/desktop/gitCommit 权限；用于只读模式或限制操作',
      parameters: {
        type: 'object',
        properties: {
          write: { type: 'boolean' },
          shell: { type: 'boolean' },
          desktop: { type: 'boolean' },
          gitCommit: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_skills',
      description: '列出 数据/技能 目录下的技能',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'use_skill',
      description: '读取指定技能的完整内容',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_suggest',
      description: '按目标关键词推荐本地已安装的 skill',
      parameters: {
        type: 'object',
        properties: {
          goal: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['goal'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_stats',
      description: '统计每个已安装 skill 的使用次数和从未使用项，写 数据/技能使用报告.md',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_panel',
      description: '生成技能面板：状态、推荐次数、使用率、本次推荐分和理由',
      parameters: {
        type: 'object',
        properties: { goal: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_prune',
      description: '列出从未使用的 skill，确认后备份并删除；默认只预览',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['preview', 'confirm', 'cancel'] },
          token: { type: 'string' },
          names: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_install',
      description: '从 GitHub raw / 普通 URL 下载 skill 到 数据/技能；支持 SKILL.md 目录回退',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          repo: { type: 'string' },
          path: { type: 'string' },
          branch: { type: 'string' },
          name: { type: 'string' },
          token: { type: 'string' },
          bundle: { type: 'boolean', description: 'true 时按 GitHub 目录整包下载 SKILL.md 和脚本/资料' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_run',
      description: '运行整包 skill 里的 Python/Node 脚本；缺依赖时返回 nativeAlternatives，优先用平台工具',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          script: { type: 'string' },
          args: { type: 'array', items: { type: 'string' } },
          installMissing: { type: 'boolean', description: '缺 Python 包时是否自动安装' },
        },
        required: ['name', 'script'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_create',
      description: '把一次任务里验证过的做法写成自己的 skill，存到 数据/技能',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          steps: { type: 'array', items: { type: 'string' } },
          content: { type: 'string' },
        },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'skill_validate',
      description: '验证自建 skill 至少有可执行步骤，通过后从草稿转为已验证',
      parameters: {
        type: 'object',
        properties: { name: { type: 'string' } },
        required: ['name'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'audit_recent',
      description: '查看最近的文件操作日志和 Agent 任务，用于审计',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'audit_replay',
      description: '按任务 id 回放 Agent 的步骤；不传 id 时取最近任务',
      parameters: {
        type: 'object',
        properties: { taskId: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'handoff_update',
      description: '把当前进度和下一步追加到 会话继承.md，供上下文满后新对话接续',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          next: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'handoff_read',
      description: '读取 会话继承.md 里最近的自动进度快照，用于新任务接续',
      parameters: {
        type: 'object',
        properties: { maxChars: { type: 'number' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'handoff_resume',
      description: '从最近交接快照创建并启动续做任务，自动带“核对已完成项/找未完成/继续/自检”四步计划',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_init',
      description: '在指定目录初始化 Git 仓库（没有 git.exe 时用 isomorphic-git）',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_status',
      description: '查看 Git 仓库状态和最近提交',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_diff',
      description: '查看 Git 工作区差异',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_commit',
      description: '把当前工作区所有改动加入 Git 并提交；不推送',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['message'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_remote',
      description: '列出、添加或删除 Git 远端（origin）',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          action: { type: 'string', enum: ['list', 'add', 'remove'] },
          name: { type: 'string' },
          url: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'git_push',
      description: '推送到已配置的 Git 远端；需要 token，不打印 token',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          remote: { type: 'string' },
          ref: { type: 'string' },
          token: { type: 'string' },
          username: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_pr',
      description: '用 GitHub API 创建 Pull Request；需要 repo/title/head/token',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          title: { type: 'string' },
          head: { type: 'string' },
          base: { type: 'string' },
          body: { type: 'string' },
          token: { type: 'string' },
          apiBase: { type: 'string' },
        },
        required: ['repo', 'title', 'head'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'github_actions',
      description: '查询 GitHub Actions 最近运行；公开仓库免 token，私有仓库需要 token',
      parameters: {
        type: 'object',
        properties: {
          repo: { type: 'string' },
          token: { type: 'string' },
          apiBase: { type: 'string' },
        },
        required: ['repo'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_status',
      description: '查看理赔系统接入配置状态；不返回密码',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_rules',
      description: '查看或设置理赔初审规则：是否按重复票号去重、是否要求保期内、是否要求影像可读',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'set', 'preview', 'apply', 'cancel', 'history', 'rollback'] },
          token: { type: 'string' },
          index: { type: 'number' },
          dedupeInvoices: { type: 'boolean' },
          selfPayCompare: { type: 'string', enum: ['raw', 'deduped'] },
          requirePolicyActive: { type: 'boolean' },
          requireImagesReadable: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_configure',
      description: '配置理赔系统登录地址、账号、是否演练；密码只写本地 数据/系统接入.json，不打印',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          baseUrl: { type: 'string' },
          loginUrl: { type: 'string' },
          username: { type: 'string' },
          password: { type: 'string' },
          dryRun: { type: 'boolean' },
          selectors: { type: 'object' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_open',
      description: '打开配置的理赔系统登录页，保留登录态；不自动提交',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_snapshot',
      description: '读取当前浏览器页面，用于确认理赔系统登录/页面状态',
      parameters: {
        type: 'object',
        properties: { maxChars: { type: 'number' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_review',
      description: '对案件 JSON 做本地演练审核：字段、保单期间、票据重复、金额、影像可读性；不提交',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          case: { type: 'object' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_review_batch',
      description: '批量审核 案例 目录下所有 JSON，汇总风险并写 数据/案件审核报告.json',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_report',
      description: '把 案例 目录批量审成一份 Markdown 初审意见，写到 数据/案件初审报告.md',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_index',
      description: '生成理赔演练总索引，列出初审/规则对比/处置日报/体检等文件状态',
      parameters: { type: 'object', properties: { fill: { type: 'boolean', description: '缺报告时自动补齐' } } },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_drill',
      description: '一条命令跑理赔演练：初审报告、规则对比、高风险处置预览/确认、总索引',
      parameters: {
        type: 'object',
        properties: {
          confirmDecision: { type: 'boolean' },
          casePath: { type: 'string' },
          note: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_schedule',
      description: '设置每日理赔演练时间，到点自动跑 claims_drill（不确认处置）',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'set', 'cancel', 'runNow'] },
          time: { type: 'string', description: 'HH:MM' },
          enabled: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_compare',
      description: '对比当前理赔规则和一套备选规则，逐案看金额和风险差异，写 数据/规则对比报告.md',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          altDedupe: { type: 'boolean' },
          altSelfPay: { type: 'string', enum: ['raw', 'deduped'] },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'claims_decision',
      description: '高风险案件处置前预览并确认；确认只写本地记录，不提交真实系统',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['preview', 'confirm', 'cancel', 'list', 'summary', 'schedule'] },
          path: { type: 'string' },
          delaySeconds: { type: 'number' },
          token: { type: 'string' },
          decision: { type: 'string', enum: ['approve', 'reject', 'manual'] },
          note: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'task_report',
      description: '汇总最近任务的成功/失败/取消情况，写 数据/任务运行报告.md',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'number' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'task_archive',
      description: '归档、查询或恢复旧任务；归档文件在 数据/任务归档',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['archive', 'list', 'restore', 'cleanup'] },
          keep: { type: 'number' },
          days: { type: 'number' },
          confirm: { type: 'boolean' },
          query: { type: 'string' },
          from: { type: 'string' },
          to: { type: 'string' },
          id: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'maintenance',
      description: '查看或设置运维配置：任务保留条数、归档保留天数',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['get', 'set', 'cleanup'] },
          taskKeep: { type: 'number' },
          archiveKeepDays: { type: 'number' },
          backupKeepDays: { type: 'number' },
          backupMaxMB: { type: 'number' },
          memoryBackupKeep: { type: 'number' },
          days: { type: 'number' },
          maxMB: { type: 'number' },
          protectNewest: { type: 'boolean' },
          confirm: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'backup_audit',
      description: '检查备份目录里已删除 skill 的孤儿备份，确认后清理',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'cleanup'] },
          confirm: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'webapp_smoke',
      description: '用 Python Playwright 打开网页，收集标题、正文、控制台错误并截图',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          screenshot: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'runtime_diagnostics',
      description: '检查本地服务健康、端口、启动日志和崩溃日志，用于调试',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'node_debug',
      description: '用 --inspect-brk 启动一个 Node 脚本，返回调试 WebSocket 和 inspector 地址',
      parameters: {
        type: 'object',
        properties: {
          script: { type: 'string' },
          port: { type: 'number' },
          args: { type: 'array', items: { type: 'string' } },
        },
        required: ['script'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'node_debug_stop',
      description: '结束由 node_debug 启动的调试进程',
      parameters: {
        type: 'object',
        properties: { pid: { type: 'number' } },
        required: ['pid'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: '写入或追加本机文件，自动创建目录；覆盖已有文件前会备份到 数据/文件备份',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          content: { type: 'string' },
          mode: { type: 'string', enum: ['overwrite', 'append'] },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_path',
      description: '删除本机文件或文件夹；不会直接永久删除，会先移到 数据/文件备份',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: '在本机执行 PowerShell 命令，返回输出；用于批量处理、复制、移动等',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string' },
          cwd: { type: 'string', description: '工作目录，默认工作区' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: '把用户长期偏好、规则、教训写入本地记忆文件',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          kind: { type: 'string', description: 'preference/rule/lesson/fact' },
          priority: { type: 'string', enum: ['P1', 'P2', 'P3'], description: 'P1 硬偏好/硬规则，P2 一般，P3 临时进度' },
        },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_search',
      description: '在长期记忆里按关键词搜索',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'number' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_maintain',
      description: '整理长期记忆：去重、可选清理过期条目；默认只预览不改',
      parameters: {
        type: 'object',
        properties: {
          dryRun: { type: 'boolean' },
          dedupe: { type: 'boolean' },
          expireDays: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_conflicts',
      description: '检查 P1 硬规则之间有没有明显冲突，列出候选供人工确认',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_edit',
      description: '按片段修改或删除一条长期记忆；默认只预览，确认后改并自动备份',
      parameters: {
        type: 'object',
        properties: {
          match: { type: 'string' },
          newText: { type: 'string' },
          remove: { type: 'boolean' },
          all: { type: 'boolean' },
          dryRun: { type: 'boolean' },
        },
        required: ['match'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'memory_restore',
      description: '查看或恢复长期记忆的历史备份；恢复前会再备份当前版本',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'restore', 'cleanup'] },
          index: { type: 'number' },
          keep: { type: 'number' },
          confirm: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_health',
      description: '给本地 Agent 做能力体检：运行时、记忆、技能、规则、上次验收',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_repair',
      description: '体检异常时先预览可自动修复项，拿 token 再确认修复',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['preview', 'confirm', 'cancel'] },
          token: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_selfcheck',
      description: '一条命令完成体检、自动修复（可选）和复检',
      parameters: {
        type: 'object',
        properties: { autoRepair: { type: 'boolean' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_dashboard',
      description: '生成 Agent 总览：健康、技能、理赔演练、任务状态',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_trend',
      description: '对比每日 Agent 总览归档，看健康分、技能数、任务数变化',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_alert_ack',
      description: '确认或静音趋势告警；确认后不再重复显示，但保留记录',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'ack', 'clear'] },
          text: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'agent_alert_fix',
      description: '按高优先级告警生成修复计划，确认后补任务/体检修复/补索引',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['preview', 'confirm', 'cancel'] },
          token: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall',
      description: '读取本地长期记忆',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ocr_image',
      description: '用本地 RapidOCR 识别图片文字，返回文字内容',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_open',
      description: '用 Chrome 打开网址，返回标题、地址和正文',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          headless: { type: 'boolean', description: '是否无界面运行，默认 true；需要登录时传 false' },
          maxChars: { type: 'number' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_read',
      description: '读取当前浏览器页面的标题、地址和正文',
      parameters: {
        type: 'object',
        properties: { maxChars: { type: 'number' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: '点击当前页面上的元素，target 可以是 CSS 选择器或可见文字',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string' }, maxChars: { type: 'number' } },
        required: ['target'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: '在输入框填写文字，可选回车提交',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'CSS 选择器' },
          text: { type: 'string' },
          submit: { type: 'boolean' },
        },
        required: ['target', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_upload',
      description: '给网页的文件上传控件选择本机文件',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: '文件输入框的 CSS 选择器' },
          files: { type: 'array', items: { type: 'string' } },
        },
        required: ['target', 'files'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_select',
      description: '选择下拉框的选项',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['target', 'value'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_wait',
      description: '等待页面元素出现或等待若干毫秒',
      parameters: {
        type: 'object',
        properties: {
          ms: { type: 'number' },
          target: { type: 'string' },
          state: { type: 'string' },
          timeout: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_download',
      description: '点击页面上的下载链接并保存文件；不传 target 则等待页面自行触发下载',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string' },
          path: { type: 'string' },
          timeout: { type: 'number' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_tabs',
      description: '管理浏览器标签页：list 列出、new 新建、switch 切换、close 关闭',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'new', 'switch', 'close'] },
          index: { type: 'number' },
          url: { type: 'string' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_cookies',
      description: '查看/设置/清空浏览器 cookie（只返回名称和域，不返回值）',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'set', 'clear'] },
          name: { type: 'string' },
          value: { type: 'string' },
          domain: { type: 'string' },
          path: { type: 'string' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_screenshot',
      description: '截取当前页面，保存到本机',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '可选保存路径' },
          fullPage: { type: 'boolean' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_eval',
      description: '在当前页面执行 JavaScript，返回结果',
      parameters: {
        type: 'object',
        properties: { script: { type: 'string' } },
        required: ['script'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'browser_close',
      description: '关闭 Agent 打开的浏览器',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_spreadsheet',
      description: '读取 xlsx/xls/csv 表格，返回每个工作表的行列数据',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_spreadsheet',
      description: '创建或覆盖 xlsx 表格；sheets 是 [{name, data: 二维数组}]，覆盖前自动备份',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          sheets: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                data: { type: 'array', items: { type: 'array' } },
              },
              required: ['name', 'data'],
            },
          },
        },
        required: ['path', 'sheets'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_docx',
      description: '读取 Word .docx 的正文文字',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_pdf',
      description: '读取 PDF 的文字内容',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ocr_pdf',
      description: '把扫描版 PDF 逐页渲染成图片，再用 RapidOCR 识别文字',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          maxPages: { type: 'number', description: '最多识别几页，默认 10' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_docx',
      description: '创建或覆盖 Word .docx；paragraphs 是字符串或 {text, heading}，tables 是 {rows: [[...]]}',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string' },
          title: { type: 'string' },
          paragraphs: { type: 'array', items: { type: 'object' } },
          tables: { type: 'array', items: { type: 'object' } },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: '用 Bing 搜索网页，返回标题、链接和摘要',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          limit: { type: 'number', description: '最多返回几条，默认 5' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: '抓取网页并返回标题和正文文字；动态页面用浏览器工具',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string' },
          maxChars: { type: 'number' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'spawn_subagent',
      description: '派一个子代理并行做一个独立子任务，返回子任务 id',
      parameters: {
        type: 'object',
        properties: { goal: { type: 'string' } },
        required: ['goal'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'subagent_wait',
      description: '等待子代理完成并取回结果，最多等 seconds 秒',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          seconds: { type: 'number' },
        },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'subagent_result',
      description: '立即查看子代理状态和结果，不等待',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_subagents',
      description: '列出当前任务派出的子代理',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'schedule_task',
      description: '安排一个延迟执行的 Agent 任务，最长 7 天；返回任务 id',
      parameters: {
        type: 'object',
        properties: {
          goal: { type: 'string' },
          delaySeconds: { type: 'number', description: '延迟多少秒执行' },
        },
        required: ['goal', 'delaySeconds'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_workflow',
      description: '把多个独立任务并行派给子代理，等待全部完成并合并结果',
      parameters: {
        type: 'object',
        properties: {
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: { goal: { type: 'string' } },
              required: ['goal'],
            },
          },
          seconds: { type: 'number' },
        },
        required: ['tasks'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'run_team',
      description: '团队协作：多个执行者并行做完，再让审查者检查漏项/假完成',
      parameters: {
        type: 'object',
        properties: {
          goal: { type: 'string' },
          tasks: {
            type: 'array',
            items: {
              type: 'object',
              properties: { goal: { type: 'string' } },
              required: ['goal'],
            },
          },
          seconds: { type: 'number' },
        },
        required: ['goal', 'tasks'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'plan_set',
      description: '给当前任务建立 3-8 步计划；复杂任务先建计划再动手',
      parameters: {
        type: 'object',
        properties: {
          steps: { type: 'array', items: { type: 'string' } },
        },
        required: ['steps'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'plan_update',
      description: '更新计划中的一步：pending/doing/done/skipped',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number' },
          status: { type: 'string', enum: ['pending', 'doing', 'done', 'skipped'] },
          note: { type: 'string' },
        },
        required: ['index', 'status'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'plan_get',
      description: '查看当前任务计划和剩余步骤',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'plan_revise',
      description: '核对发现原计划对不上时，用新证据重写步骤；必须写 reason',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string' },
          steps: { type: 'array', items: { type: 'string' } },
        },
        required: ['reason', 'steps'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'report_blocked',
      description: '确实做不下去时，带证据报告卡点：reason、tried、evidence、need；会写入记忆和交接条',
      parameters: {
        type: 'object',
        properties: {
          reason: { type: 'string' },
          tried: { type: 'array', items: { type: 'string' } },
          evidence: { type: 'string' },
          need: { type: 'string' },
          nextActions: { type: 'array', items: { type: 'string' } },
        },
        required: ['reason', 'evidence'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_screenshot',
      description: '截取当前 Windows 桌面，保存到本机',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_windows',
      description: '列出当前打开的窗口标题',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_activate',
      description: '按标题激活一个窗口',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_click',
      description: '在屏幕坐标点击',
      parameters: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          button: { type: 'string' },
          clicks: { type: 'number' },
        },
        required: ['x', 'y'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_type',
      description: '向当前焦点窗口输入文字，支持中文',
      parameters: {
        type: 'object',
        properties: { text: { type: 'string' } },
        required: ['text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_set_text',
      description: '直接向指定窗口的 Edit 控件写文字，不依赖前台焦点',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          text: { type: 'string' },
        },
        required: ['title', 'text'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_close',
      description: '关闭指定标题的窗口',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' } },
        required: ['title'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'uia_action',
      description: '用 Windows UI Automation 列出控件、调用按钮、读取/设置控件值；不依赖前台键盘焦点',
      parameters: {
        type: 'object',
        properties: {
          window: { type: 'string' },
          hwnd: { type: 'number' },
          action: { type: 'string', enum: ['list', 'invoke', 'get', 'set'] },
          automationId: { type: 'string' },
          name: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['action'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_key',
      description: '按一个键，例如 enter、tab、esc、f5',
      parameters: {
        type: 'object',
        properties: { key: { type: 'string' } },
        required: ['key'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_hotkey',
      description: '按组合键，例如 ["ctrl","c"]',
      parameters: {
        type: 'object',
        properties: { keys: { type: 'array', items: { type: 'string' } } },
        required: ['keys'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'desktop_scroll',
      description: '滚动鼠标滚轮，负数向下',
      parameters: {
        type: 'object',
        properties: { amount: { type: 'number' } },
        required: ['amount'],
      },
    },
  },
];

function findModuleByKey(key) {
  const target = text(key);
  return loadModules().find((item) => item.id === target || item.name === target);
}

function compactToolResult(result) {
  if (!result || typeof result !== 'object') return result;
  const copy = { ...result };
  for (const key of ['content', 'text', 'stdout']) {
    if (typeof copy[key] === 'string' && copy[key].length > 30000) {
      copy[key] = copy[key].slice(0, 30000) + '\n…（已截断）';
    }
  }
  if (Array.isArray(copy.items) && copy.items.length > 100) copy.items = copy.items.slice(0, 100);
  if (Array.isArray(copy.results) && copy.results.length > 10) copy.results = copy.results.slice(0, 10);
  if (Array.isArray(copy.sheets)) {
    copy.sheets = copy.sheets.map((sheet) => ({
      ...sheet,
      data: Array.isArray(sheet.data) ? sheet.data.slice(0, 50).map((row) => Array.isArray(row) ? row.slice(0, 15) : row) : sheet.data,
    }));
  }
  return copy;
}

function subagentBrief(task) {
  return {
    id: task.id,
    goal: task.goal,
    status: task.status,
    answer: task.answer || '',
    stepCount: (task.steps || []).length,
    parentId: task.parentId || null,
  };
}

async function toolSpawnSubagent(args, context) {
  const goal = text(args.goal);
  if (!goal) return { ok: false, error: '缺少子任务目标' };
  const parent = context && context.task;
  const depth = parent ? (Number(parent.depth) || 0) + 1 : 0;
  if (depth > 2) return { ok: false, error: '子代理最多两层，不能再派' };
  const child = createAgentTask(goal, { parentId: parent ? parent.id : null, depth });
  return { ok: true, id: child.id, goal, status: child.status, depth };
}

async function toolSubagentWait(args) {
  const id = text(args.id);
  if (!id) return { ok: false, error: '缺少子代理 id' };
  const timeout = Math.max(1, Math.min(60, Number(args.seconds) || 30));
  const started = Date.now();
  while (Date.now() - started < timeout * 1000) {
    const task = AGENT_TASKS.get(id);
    if (!task) return { ok: false, error: '没有这个子代理' };
    if (!['queued', 'running'].includes(task.status)) return { ok: true, ...subagentBrief(task) };
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const task = AGENT_TASKS.get(id);
  return task ? { ok: true, timedOut: true, ...subagentBrief(task) } : { ok: false, error: '没有这个子代理' };
}

async function waitSubagentComplete(id, seconds = 60, attempts = 4) {
  let result = null;
  for (let index = 0; index < attempts; index += 1) {
    result = await toolSubagentWait({ id, seconds });
    if (!result || !result.timedOut) return result;
  }
  return result;
}

function toolSubagentResult(args) {
  const task = AGENT_TASKS.get(text(args.id));
  if (!task) return { ok: false, error: '没有这个子代理' };
  return { ok: true, ...subagentBrief(task) };
}

function toolListSubagents(context) {
  const parentId = context && context.task ? context.task.id : null;
  const tasks = Array.from(AGENT_TASKS.values())
    .filter((task) => (parentId ? task.parentId === parentId : Boolean(task.parentId)))
    .slice(-10)
    .map(subagentBrief);
  return { ok: true, parentId, count: tasks.length, tasks };
}

function toolScheduleTask(args, context) {
  const goal = text(args.goal);
  if (!goal) return { ok: false, error: '缺少定时任务目标' };
  const seconds = Math.max(10, Math.min(7 * 24 * 60 * 60, Number(args.delaySeconds) || 60));
  const runAt = new Date(Date.now() + seconds * 1000).toISOString();
  const parent = context && context.task;
  const task = createAgentTask(goal, {
    parentId: parent ? parent.id : null,
    depth: parent ? (Number(parent.depth) || 0) + 1 : 0,
    runAt,
  });
  return { ok: true, id: task.id, goal, runAt, status: task.status };
}

async function toolRunWorkflow(args, context) {
  const inputs = Array.isArray(args.tasks) ? args.tasks : [];
  const goals = inputs
    .map((item) => typeof item === 'string' ? item : item && item.goal)
    .map((goal) => text(goal))
    .filter(Boolean)
    .slice(0, 4);
  if (!goals.length) return { ok: false, error: '缺少并行任务目标' };
  const parent = context && context.task;
  const children = goals.map((goal) => createAgentTask(goal, {
    parentId: parent ? parent.id : null,
    depth: parent ? (Number(parent.depth) || 0) + 1 : 0,
  }));
  const results = [];
  for (const child of children) {
    results.push(await waitSubagentComplete(child.id, args.seconds || 60, 3));
  }
  return { ok: true, count: results.length, results };
}

async function toolRunTeam(args, context) {
  const inputs = Array.isArray(args.tasks) ? args.tasks : [];
  const goals = inputs
    .map((item) => typeof item === 'string' ? item : item && item.goal)
    .map((goal) => text(goal))
    .filter(Boolean)
    .slice(0, 4);
  if (!goals.length) return { ok: false, error: '缺少团队任务目标' };
  const parent = context && context.task;
  const workers = goals.map((goal) => createAgentTask(goal, {
    parentId: parent ? parent.id : null,
    depth: parent ? (Number(parent.depth) || 0) + 1 : 0,
  }));
  const workerResults = [];
  for (const worker of workers) {
    workerResults.push(await waitSubagentComplete(worker.id, args.seconds || 60, 3));
  }
  const reviewGoal = [
    '你是审查者。下面是一个总目标和几个执行者的结果。',
    '总目标：' + text(args.goal || '完成团队任务'),
    '执行结果：',
    ...workerResults.map((result, index) => `#${index + 1} ${result.answer || result.error || '无结果'}`),
    '请检查：完成了吗？有没有漏项、错误、假完成？给出通过/需补做和具体补做项。',
    '最后单独输出一行 JSON：{"passed": true 或 false, "blocking": true 或 false, "fixes": ["要补做的事项"]}',
  ].join('\n');
  const reviewer = createAgentTask(reviewGoal, {
    parentId: parent ? parent.id : null,
    depth: parent ? (Number(parent.depth) || 0) + 1 : 0,
  });
  const review = await waitSubagentComplete(reviewer.id, args.seconds || 60, 4);
  let parsedReview = null;
  try {
    const match = String(review.answer || '').match(/\{[\s\S]*\}/);
    if (match) parsedReview = JSON.parse(match[0]);
  } catch (error) { /* ignore */ }
  let rework = null;
  let reworkReason = '';
  const fixes = parsedReview && Array.isArray(parsedReview.fixes) ? parsedReview.fixes.filter(Boolean) : [];
  const blocking = parsedReview && parsedReview.blocking === true;
  const needsFix = !review.timedOut && (
    (parsedReview && parsedReview.passed === false && (blocking || fixes.length > 0))
    || (!parsedReview && /必须返工|未通过|漏项|假完成/.test(String(review.answer || '')))
  );
  if (needsFix) {
    reworkReason = blocking ? '审查判定有阻断问题' : '审查列出了补做项';
    const fixText = fixes.length ? fixes.join('；') : '按审查意见补做';
    const fixGoal = [
      '你是返工执行者。完成下面总目标，重点修正审查者指出的问题。',
      '总目标：' + text(args.goal || '完成团队任务'),
      '原执行结果：',
      ...workerResults.map((result, index) => `#${index + 1} ${result.answer || result.error || '无结果'}`),
      '审查意见：' + fixText,
      '请实际执行修正，不要只给建议；完成后说明改了什么、证据是什么。',
    ].join('\n');
    const fixer = createAgentTask(fixGoal, {
      parentId: parent ? parent.id : null,
      depth: parent ? (Number(parent.depth) || 0) + 1 : 0,
    });
    rework = await waitSubagentComplete(fixer.id, args.seconds || 60, 4);
  }
  return {
    ok: true,
    count: workerResults.length,
    workers: workerResults.map((result, index) => ({ index: index + 1, goal: goals[index], result })),
    review,
    reviewParsed: parsedReview,
    rework,
    reworkReason: reworkReason || (review.timedOut ? '审查未完成，未返工' : '不需要返工'),
  };
}

function toolPlanSet(args, context) {  const task = context && context.task;
  if (!task) return { ok: false, error: '没有当前任务' };
  const steps = (Array.isArray(args.steps) ? args.steps : [])
    .map((step) => text(step))
    .filter(Boolean)
    .slice(0, 20);
  if (!steps.length) return { ok: false, error: '缺少计划步骤' };
  task.plan = steps.map((step, index) => ({ index: index + 1, text: step, status: 'pending' }));
  task.autoStuck = 0;
  task.lastAutoPending = steps.length;
  saveAgentTasks();
  return { ok: true, taskId: task.id, plan: task.plan };
}

function toolPlanUpdate(args, context) {
  const task = context && context.task;
  if (!task || !Array.isArray(task.plan) || !task.plan.length) return { ok: false, error: '还没有计划' };
  const index = Math.max(1, Math.min(task.plan.length, Number(args.index) || 0));
  const status = ['pending', 'doing', 'done', 'skipped'].includes(String(args.status)) ? String(args.status) : 'done';
  const note = text(args.note);
  if (status === 'done' && !note) return { ok: false, error: '标 done 必须写 note，说明证据（文件/命令/结果）' };
  task.plan[index - 1].status = status;
  if (note) task.plan[index - 1].note = note.slice(0, 500);
  task.autoStuck = 0;
  task.lastAutoPending = task.plan.filter((item) => item.status !== 'done' && item.status !== 'skipped').length;
  saveAgentTasks();
  return { ok: true, taskId: task.id, plan: task.plan, pending: task.plan.filter((item) => item.status !== 'done' && item.status !== 'skipped').length };
}

function toolPlanGet(args, context) {
  const task = context && context.task;
  if (!task) return { ok: false, error: '没有当前任务' };
  const plan = Array.isArray(task.plan) ? task.plan : [];
  return {
    ok: true,
    taskId: task.id,
    plan,
    pending: plan.filter((item) => item.status !== 'done' && item.status !== 'skipped').length,
    steps: plan.length,
  };
}

function toolPlanRevise(args, context) {
  const task = context && context.task;
  if (!task) return { ok: false, error: '没有当前任务' };
  const reason = text(args.reason);
  const steps = (Array.isArray(args.steps) ? args.steps : []).map((step) => text(step)).filter(Boolean).slice(0, 20);
  if (!reason) return { ok: false, error: '修正计划必须写 reason，说明哪里对不上' };
  if (!steps.length) return { ok: false, error: '修正计划缺少新步骤' };
  task.plan = steps.map((step, index) => ({ index: index + 1, text: step, status: 'pending' }));
  task.planRevision = { reason: reason.slice(0, 500), at: nowIso() };
  task.autoStuck = 0;
  task.lastAutoPending = steps.length;
  saveAgentTasks();
  return { ok: true, taskId: task.id, reason: task.planRevision.reason, plan: task.plan };
}

function toolReportBlocked(args, context) {
  const task = context && context.task;
  if (!task) return { ok: false, error: '没有当前任务' };
  const reason = text(args.reason);
  const evidence = text(args.evidence);
  if (!reason || !evidence) return { ok: false, error: '报告卡点必须写 reason 和 evidence' };
  const tried = Array.isArray(args.tried) ? args.tried.map(text).filter(Boolean) : [text(args.tried)].filter(Boolean);
  const need = text(args.need) || '需要用户补充信息或换一个可执行的路径';
  const nextActions = Array.isArray(args.nextActions)
    ? args.nextActions.map(text).filter(Boolean).slice(0, 5)
    : [
        `向用户确认：${need}`,
        '用 list_directory / search_files 重新定位可用路径或输入',
        '换工具或参数重试，完成后用 plan_get / dev_acceptance 自检',
      ];
  const report = [
    `卡住：${reason}`,
    `试过：${tried.length ? tried.join('；') : '暂无'}`,
    `证据：${evidence}`,
    `需要：${need}`,
    `下一步动作：${nextActions.join('；')}`,
  ].join('\n');
  task.status = 'error';
  task.answer = report;
  task.blockedReported = true;
  task.followup = nextActions;
  task.steps.push({ type: 'thought', text: report, time: nowIso() });
  recordStuck(task, report, nextActions);
  saveAgentTasks();
  return { ok: true, report, blocked: true, nextActions };
}

function toolTimeoutMs(name) {
  if (/^claims_drill|^run_workflow|^run_team/.test(name)) return 300000;
  if (/^run_command|^browser_|^desktop_|^uia_|^claims_|^node_debug|^agent_selfcheck/.test(name)) return 180000;
  return 60000;
}

function toolRetryCount(name) {
  return /^(read_file|list_directory|grep|glob|find_symbols|find_references|web_search|fetch_url|web_fetch|read_pdf|read_docx|read_spreadsheet|memory_search|recall)$/.test(name) ? 1 : 0;
}

function stableJson(value) {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableJson).join(',') + ']';
  return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + stableJson(value[key])).join(',') + '}';
}

function toolJournalKey(name, args) {
  const sideEffects = /^(write_file|delete_path|edit|git_commit|git_push|claims_decision|claims_configure|skill_install|skill_prune)$/;
  return sideEffects.test(name) ? name + ':' + stableJson(args || {}) : '';
}

async function executeCoordinatorTool(name, args, context = {}, options = {}) {
  const timeoutMs = Math.max(1000, Math.min(600000, Number(options.timeoutMs) || toolTimeoutMs(name)));
  const retries = Number.isFinite(Number(options.retries)) ? Math.max(0, Math.min(3, Number(options.retries))) : toolRetryCount(name);
  const task = context && context.task;
  const journalKey = task ? toolJournalKey(name, args) : '';
  if (journalKey && task.toolJournal && task.toolJournal[journalKey]) {
    return { ...task.toolJournal[journalKey], replayed: true };
  }
  let lastError = '';
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    let timer = null;
    try {
      const result = await Promise.race([
        executeCoordinatorToolInner(name, args, context),
        new Promise((resolve) => {
          timer = setTimeout(() => resolve({ ok: false, error: `工具超时（${timeoutMs}ms）：${name}`, timedOut: true, tool: name }), timeoutMs);
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (journalKey && result && result.ok !== false) {
        task.toolJournal = task.toolJournal || {};
        task.toolJournal[journalKey] = result;
        const keys = Object.keys(task.toolJournal);
        if (keys.length > 30) delete task.toolJournal[keys[0]];
        task.updatedAt = nowIso();
        saveAgentTasks();
      }
      return result;
    } catch (error) {
      if (timer) clearTimeout(timer);
      lastError = String(error && error.message ? error.message : error);
      if (attempt < retries && /timeout|timed out|ECONNRESET|ECONNREFUSED|fetch failed|socket hang up/i.test(lastError)) {
        await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
        continue;
      }
      return { ok: false, error: lastError, tool: name, attempts: attempt + 1 };
    }
  }
  return { ok: false, error: lastError || '工具调用失败', tool: name, attempts: retries + 1 };
}

async function executeCoordinatorToolInner(name, args, context = {}) {
  auditToolCall(name, args);
  const permissions = readPermissions();
  const denied = permissionDenied(name, permissions);
  if (denied) return { ok: false, error: denied, permissions };
  const modules = loadModules();
  if (name === 'list_modules') {
    return {
      ok: true,
      modules: modules.map((item) => ({
        id: item.id, name: item.name, status: item.status,
        current: item.current, issueCount: (item.issues || []).length,
      })),
    };
  }
  if (name === 'read_module') {
    const mod = modules.find((item) => item.id === text(args.moduleId) || item.name === text(args.moduleId));
    return mod ? { ok: true, module: mod } : { ok: false, error: '没有这个模块' };
  }
  if (name === 'list_flows') {
    return {
      ok: true,
      flows: loadFlows().map(publishedFlow).filter(Boolean).map((flow) => ({ id: flow.id, name: flow.name, nodeCount: (flow.nodes || []).length, desc: flow.desc })),
    };
  }
  if (name === 'run_flow') {
    const flow = loadFlows().map(publishedFlow).filter(Boolean).find((item) => item.id === text(args.flowId) || item.name === text(args.flowId));
    if (!flow) return { ok: false, error: '没有这个流程' };
    const cases = loadCases();
    const caseId = text(args.caseId) || (cases[0] ? cases[0].id : '');
    if (!caseId) return { ok: false, error: '案例库是空的' };
    const run = await startRun({ flow, caseId });
    return {
      ok: true,
      flowId: flow.id,
      flowName: flow.name,
      status: run.status,
      verdict: run.verdict,
      issues: run.issues,
      steps: run.steps.map((step) => ({ title: step.title, status: step.status, summary: step.summary })),
    };
  }
  if (name === 'list_directory') {
    const result = toolListDirectory(args);
    toolLog(name, { path: resolveToolPath(args.path), recursive: Boolean(args.recursive) }, result);
    return result;
  }
  if (name === 'search_files') {
    const result = toolSearchFiles(args);
    toolLog(name, { query: args.query, path: args.path, content: Boolean(args.content) }, result);
    return result;
  }
  if (name === 'read_file') {
    const result = toolReadFile(args);
    toolLog(name, { path: resolveToolPath(args.path) }, { ok: result.ok, size: result.size, truncated: result.truncated, error: result.error });
    return result;
  }
  if (name === 'repo_map') {
    const result = toolRepoMap(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT) }, { ok: result.ok, fileCount: result.fileCount, error: result.error });
    return result;
  }
  if (name === 'find_symbols') {
    const result = toolFindSymbols(args);
    toolLog(name, { query: args.query }, { ok: result.ok, count: result.count, error: result.error });
    return result;
  }
  if (name === 'run_checks') {
    const result = await toolRunChecks(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT), checks: args.checks }, { ok: result.ok, count: result.count });
    return result;
  }
  if (name === 'run_tests') {
    const result = await toolRunTests(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT) }, { ok: result.ok, count: result.count });
    return result;
  }
  if (name === 'code_diagnostics') {
    const result = await toolCodeDiagnostics(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT), limit: args.limit }, { ok: result.ok, checked: result.checked, problemCount: result.problemCount });
    return result;
  }
  if (name === 'py_diagnostics') {
    const result = await toolPyDiagnostics(args);
    toolLog(name, { path: resolveToolPath(args.path || path.join(ROOT, '源码')) }, { ok: result.ok, errorCount: result.summary && result.summary.errorCount });
    return result;
  }
  if (name === 'outline_file') {
    return toolOutlineFile(args);
  }
  if (name === 'find_references') {
    const result = toolFindReferences(args);
    toolLog(name, { symbol: args.symbol }, { ok: result.ok, count: result.count });
    return result;
  }
  if (name === 'ts_intel') {
    const result = toolTsIntel(args);
    toolLog(name, { file: args.file, action: args.action }, { ok: result.ok, count: result.count || (result.definitions && result.definitions.length) });
    return result;
  }
  if (name === 'review_changes') {
    const result = await toolReviewChanges(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT) }, { ok: result.ok, problemCount: result.diagnostics && result.diagnostics.problemCount });
    return result;
  }
  if (name === 'dev_acceptance') return toolDevAcceptance();
  if (name === 'list_tools') return toolListTools();
  if (name === 'permission_status') return toolPermissionStatus();
  if (name === 'permission_set') {
    const result = toolPermissionSet(args);
    toolLog(name, { patch: args }, result);
    return result;
  }
  if (name === 'list_skills') return toolListSkills();
  if (name === 'use_skill') {
    const result = toolUseSkill(args);
    if (result.ok) recordSkillUse(result.name || args.name, 'use', context && context.task ? context.task.id : '');
    return result;
  }
  if (name === 'skill_install') {
    const result = await toolSkillInstall(args);
    toolLog(name, { url: args.url, repo: args.repo, path: args.path }, { ok: result.ok, name: result.name, error: result.error });
    return result;
  }
  if (name === 'skill_run') {
    const result = await toolSkillRun(args);
    if (result.ok) recordSkillUse(result.skill || args.name, 'run', context && context.task ? context.task.id : '');
    return result;
  }
  if (name === 'skill_create') return toolSkillCreate(args);
  if (name === 'skill_validate') return toolSkillValidate(args);
  if (name === 'skill_suggest') return toolSkillSuggest(args);
  if (name === 'skill_stats') return toolSkillStats();
  if (name === 'skill_panel') return toolSkillPanel(args);
  if (name === 'skill_prune') return toolSkillPrune(args, context);
  if (name === 'audit_recent') return toolAuditRecent(args);
  if (name === 'audit_replay') return toolAuditReplay(args);
  if (name === 'handoff_update') return toolHandoffUpdate(args);
  if (name === 'handoff_read') return toolHandoffRead(args);
  if (name === 'handoff_resume') return toolHandoffResume(args, context);
  if (name === 'git_status') {
    const result = await toolGitStatus(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT) }, { ok: result.ok, error: result.error });
    return result;
  }
  if (name === 'git_init') {
    const result = await toolGitInit(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT) }, result);
    return result;
  }
  if (name === 'git_diff') {
    const result = await toolGitDiff(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT) }, { ok: result.ok });
    return result;
  }
  if (name === 'git_commit') {
    const result = await toolGitCommit(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT), message: args.message }, { ok: result.ok, error: result.error });
    return result;
  }
  if (name === 'git_remote') {
    const result = await toolGitRemote(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT), action: args.action, name: args.name }, result);
    return result;
  }
  if (name === 'git_push') {
    const result = await toolGitPush(args);
    toolLog(name, { path: resolveToolPath(args.path || ROOT), remote: args.remote, ref: args.ref }, { ok: result.ok, error: result.error });
    return result;
  }
  if (name === 'github_pr') {
    const result = await toolGithubPr(args);
    toolLog(name, { repo: args.repo, head: args.head, base: args.base }, { ok: result.ok, status: result.status, error: result.error });
    return result;
  }
  if (name === 'github_actions') {
    const result = await toolGithubActions(args);
    toolLog(name, { repo: args.repo }, { ok: result.ok, count: result.runs && result.runs.length, error: result.error });
    return result;
  }
  if (name === 'claims_status') return toolClaimsStatus();
  if (name === 'claims_rules') return toolClaimsRules(args);
  if (name === 'claims_configure') {
    const result = toolClaimsConfigure(args);
    toolLog(name, { loginUrl: args.loginUrl, dryRun: args.dryRun }, result);
    return result;
  }
  if (name === 'claims_open') return toolClaimsOpen();
  if (name === 'claims_snapshot') return toolClaimsSnapshot(args);
  if (name === 'claims_review') return toolClaimsReview(args);
  if (name === 'claims_review_batch') return toolClaimsReviewBatch(args);
  if (name === 'claims_report') return toolClaimsReport(args);
  if (name === 'claims_index') return toolClaimsIndex(args);
  if (name === 'claims_drill') return toolClaimsDrill(args);
  if (name === 'claims_schedule') return toolClaimsSchedule(args);
  if (name === 'claims_compare') return toolClaimsCompare(args);
  if (name === 'claims_decision') return toolClaimsDecision(args);
  if (name === 'task_report') return toolTaskReport(args, context);
  if (name === 'task_archive') return toolTaskArchive(args);
  if (name === 'maintenance') return toolMaintenance(args);
  if (name === 'backup_audit') return toolBackupAudit(args);
  if (name === 'webapp_smoke') {
    const result = await toolWebappSmoke(args);
    toolLog(name, { url: args.url }, { ok: result.ok, title: result.title, errors: result.consoleErrors && result.consoleErrors.length });
    return result;
  }
  if (name === 'runtime_diagnostics') return toolRuntimeDiagnostics();
  if (name === 'node_debug') {
    const result = await toolNodeDebug(args);
    toolLog(name, { script: resolveToolPath(args.script), port: args.port }, { ok: result.ok, pid: result.pid, error: result.error });
    return result;
  }
  if (name === 'node_debug_stop') return toolNodeDebugStop(args);
  if (name === 'write_file') {
    const result = toolWriteFile(args);
    toolLog(name, { path: resolveToolPath(args.path), bytes: result.bytes, mode: args.mode || 'overwrite' }, result);
    return result;
  }
  if (name === 'delete_path') {
    const result = toolDeletePath(args);
    toolLog(name, { path: resolveToolPath(args.path) }, result);
    return result;
  }
  if (name === 'run_command') {
    const result = await toolRunCommand(args);
    toolLog(name, { command: args.command, cwd: result.cwd }, { ok: result.ok, exitCode: result.exitCode, timedOut: result.timedOut });
    return result;
  }
  if (name === 'remember') {
    const content = String(args.text || '').trim().slice(0, 1000);
    if (!content) return { ok: false, error: '没有要记住的内容' };
    appendAgentMemory(content, text(args.kind || ''), text(args.priority || ''));
    const result = { ok: true, remembered: content, kind: text(args.kind || ''), priority: text(args.priority || '') };
    toolLog(name, { length: content.length, kind: args.kind, priority: args.priority }, result);
    return result;
  }
  if (name === 'memory_search') return toolMemorySearch(args);
  if (name === 'memory_maintain') return toolMemoryMaintain(args);
  if (name === 'memory_conflicts') return toolMemoryConflicts();
  if (name === 'memory_edit') return toolMemoryEdit(args);
  if (name === 'memory_restore') return toolMemoryRestore(args);
  if (name === 'agent_health') return toolAgentHealth();
  if (name === 'agent_repair') return toolAgentRepair(args);
  if (name === 'agent_selfcheck') return toolAgentSelfcheck(args);
  if (name === 'agent_dashboard') return toolAgentDashboard();
  if (name === 'agent_trend') return toolAgentTrend();
  if (name === 'agent_alert_ack') return toolAgentAlertAck(args);
  if (name === 'agent_alert_fix') return toolAgentAlertFix(args);
  if (name === 'recall') {
    return { ok: true, memory: readAgentMemory().slice(0, 4000) };
  }
  if (name === 'ocr_image') {
    const target = resolveToolPath(args.path);
    const ocr = await runOcr(target);
    const result = ocr.ok
      ? { ok: true, path: target, text: ocr.text }
      : { ok: false, error: ocr.error, path: target };
    toolLog(name, { path: target }, { ok: result.ok, length: (result.text || '').length, error: result.error });
    return result;
  }
  if (name === 'browser_open') {
    const result = await toolBrowserOpen(args);
    toolLog(name, { url: args.url, headless: Boolean(args.headless) }, { ok: result.ok, title: result.title, url: result.url, error: result.error });
    return result;
  }
  if (name === 'browser_read') {
    return toolBrowserRead(args);
  }
  if (name === 'browser_click') {
    const result = await toolBrowserClick(args);
    toolLog(name, { target: args.target }, { ok: result.ok, title: result.title, url: result.url });
    return result;
  }
  if (name === 'browser_type') {
    const result = await toolBrowserType(args);
    toolLog(name, { target: args.target, submit: Boolean(args.submit) }, { ok: result.ok, url: result.url });
    return result;
  }
  if (name === 'browser_upload') {
    const result = await toolBrowserUpload(args);
    toolLog(name, { target: args.target, files: args.files }, { ok: result.ok, url: result.url, error: result.error });
    return result;
  }
  if (name === 'browser_select') {
    const result = await toolBrowserSelect(args);
    toolLog(name, { target: args.target, value: args.value }, { ok: result.ok, url: result.url });
    return result;
  }
  if (name === 'browser_wait') {
    return toolBrowserWait(args);
  }
  if (name === 'browser_download') {
    const result = await toolBrowserDownload(args);
    toolLog(name, { target: args.target, path: result.path }, { ok: result.ok, path: result.path, error: result.error });
    return result;
  }
  if (name === 'browser_tabs') {
    const result = await toolBrowserTabs(args);
    toolLog(name, { action: args.action, index: args.index }, { ok: result.ok, count: result.count, remaining: result.remaining });
    return result;
  }
  if (name === 'browser_cookies') {
    const result = await toolBrowserCookies(args);
    toolLog(name, { action: args.action }, { ok: result.ok, count: result.count, error: result.error });
    return result;
  }
  if (name === 'browser_screenshot') {
    const result = await toolBrowserScreenshot(args);
    toolLog(name, { path: result.path }, { ok: result.ok });
    return result;
  }
  if (name === 'browser_eval') {
    const result = await toolBrowserEval(args);
    toolLog(name, { length: String(args.script || '').length }, { ok: result.ok });
    return result;
  }
  if (name === 'browser_close') {
    const result = await toolBrowserClose();
    toolLog(name, {}, result);
    return result;
  }
  if (name === 'read_spreadsheet') {
    const result = toolReadSpreadsheet(args);
    toolLog(name, { path: resolveToolPath(args.path) }, { ok: result.ok, sheets: result.sheets ? result.sheets.length : 0, error: result.error });
    return result;
  }
  if (name === 'write_spreadsheet') {
    const result = toolWriteSpreadsheet(args);
    toolLog(name, { path: resolveToolPath(args.path), sheets: Array.isArray(args.sheets) ? args.sheets.length : 0 }, result);
    return result;
  }
  if (name === 'read_docx') {
    const result = await toolReadDocx(args);
    toolLog(name, { path: resolveToolPath(args.path) }, { ok: result.ok, length: String(result.text || '').length, error: result.error });
    return result;
  }
  if (name === 'read_pdf') {
    const result = await toolReadPdf(args);
    toolLog(name, { path: resolveToolPath(args.path) }, { ok: result.ok, pages: result.pages, length: String(result.text || '').length, error: result.error });
    return result;
  }
  if (name === 'ocr_pdf') {
    const result = await toolOcrPdf(args);
    toolLog(name, { path: resolveToolPath(args.path), maxPages: args.maxPages }, { ok: result.ok, pages: result.pages, error: result.error });
    return result;
  }
  if (name === 'write_docx') {
    const result = await toolWriteDocx(args);
    toolLog(name, { path: resolveToolPath(args.path), bytes: result.bytes }, result);
    return result;
  }
  if (name === 'web_search') {
    const result = await toolWebSearch(args);
    toolLog(name, { query: args.query, limit: args.limit }, { ok: result.ok, count: result.count, error: result.error });
    return result;
  }
  if (name === 'fetch_url') {
    const result = await toolFetchUrl(args);
    toolLog(name, { url: args.url }, { ok: result.ok, title: result.title, length: String(result.text || '').length, error: result.error });
    return result;
  }
  if (name === 'spawn_subagent') return toolSpawnSubagent(args, context);
  if (name === 'subagent_wait') return toolSubagentWait(args);
  if (name === 'subagent_result') return toolSubagentResult(args);
  if (name === 'list_subagents') return toolListSubagents(context);
  if (name === 'schedule_task') return toolScheduleTask(args, context);
  if (name === 'run_workflow') return toolRunWorkflow(args, context);
  if (name === 'run_team') return toolRunTeam(args, context);
  if (name === 'plan_set') return toolPlanSet(args, context);
  if (name === 'plan_update') return toolPlanUpdate(args, context);
  if (name === 'plan_get') return toolPlanGet(args, context);
  if (name === 'plan_revise') return toolPlanRevise(args, context);
  if (name === 'report_blocked') return toolReportBlocked(args, context);
  if (name === 'desktop_screenshot') {
    const result = await toolDesktop('screenshot', args);
    toolLog(name, {}, result);
    return result;
  }
  if (name === 'desktop_windows') {
    return toolDesktop('windows', args);
  }
  if (name === 'desktop_activate') {
    const result = await toolDesktop('activate', args);
    toolLog(name, { title: args.title }, result);
    return result;
  }
  if (name === 'desktop_click') {
    const result = await toolDesktop('click', args);
    toolLog(name, { x: args.x, y: args.y }, result);
    return result;
  }
  if (name === 'desktop_type') {
    const result = await toolDesktop('type', args);
    toolLog(name, { length: String(args.text || '').length }, result);
    return result;
  }
  if (name === 'desktop_set_text') {
    const result = await toolDesktop('set_text', args);
    toolLog(name, { title: args.title, length: String(args.text || '').length }, result);
    return result;
  }
  if (name === 'desktop_close') {
    const result = await toolDesktop('close', args);
    toolLog(name, { title: args.title }, result);
    return result;
  }
  if (name === 'uia_action') {
    const result = await toolUiaAction(args);
    toolLog(name, { window: args.window, action: args.action, automationId: args.automationId, name: args.name }, { ok: result.ok, count: result.count, error: result.error });
    return result;
  }
  if (name === 'desktop_key') {
    return toolDesktop('key', args);
  }
  if (name === 'desktop_hotkey') {
    return toolDesktop('hotkey', args);
  }
  if (name === 'desktop_scroll') {
    return toolDesktop('scroll', args);
  }
  return { ok: false, error: '未知工具' };
}

function toolActionLabel(name, result) {
  if (!result || result.ok === false) return `调用 ${name} 失败：${(result && result.error) || '未知错误'}`;
  if (name === 'list_modules') return `读取了 ${result.modules ? result.modules.length : 0} 个模块`;
  if (name === 'read_module') return `读取了模块「${result.module ? result.module.name : ''}」`;

  if (name === 'list_flows') return `读取了 ${result.flows ? result.flows.length : 0} 条流程`;
  if (name === 'run_flow') return `运行了「${result.flowName || ''}」：${result.status === 'paused' ? '等待人工确认' : result.status === 'done' ? '完成' : result.status}`;
  if (name === 'list_directory') return `列出了 ${result.path || ''}：${result.count || 0} 项`;
  if (name === 'search_files') return `搜索到 ${result.count || 0} 个结果`;
  if (name === 'read_file') return `读取了 ${result.path || ''}`;
  if (name === 'repo_map') return `扫描了 ${result.fileCount || 0} 个代码文件`;
  if (name === 'find_symbols') return `找到 ${result.count || 0} 处符号匹配`;
  if (name === 'run_checks') return `检查 ${result.count || 0} 项：${result.ok ? '通过' : '有失败'}`;
  if (name === 'run_tests') return `测试 ${result.count || 0} 个文件：${result.ok ? '通过' : '失败'}`;
  if (name === 'code_diagnostics') return `诊断 ${result.checked || 0} 个文件：${result.problemCount || 0} 个问题`;
  if (name === 'py_diagnostics') return `Pyright：${result.summary ? result.summary.errorCount : 0} 个错误`;
  if (name === 'outline_file') return `列出 ${result.count || 0} 个符号`;
  if (name === 'find_references') return `找到 ${result.count || 0} 处引用`;
  if (name === 'ts_intel') return `TS 语言服务：${result.action || ''}，${result.count || (result.definitions && result.definitions.length) || 0} 条`;
  if (name === 'review_changes') return `评审：检查${result.checks && result.checks.ok ? '通过' : '失败'}，诊断${result.diagnostics && result.diagnostics.problemCount ? '有异常' : '通过'}`;
  if (name === 'dev_acceptance') return result.ok ? '开发验收通过' : '开发验收失败';
  if (name === 'list_tools') return `共 ${result.count || 0} 个工具`;
  if (name === 'permission_status') return '读取了权限';
  if (name === 'permission_set') return '更新了权限';
  if (name === 'list_skills') return `共 ${result.count || 0} 个技能`;
  if (name === 'use_skill') return `读取技能「${result.name || ''}」`;
  if (name === 'skill_install') return `安装了技能「${result.name || ''}」`;
  if (name === 'skill_run') return `运行技能脚本：${result.skill || ''}/${result.script || ''}`;
  if (name === 'skill_create') return `已创建 skill：${result.name || ''}`;
  if (name === 'skill_validate') return `skill 验证：${result.name || ''}，${result.steps || 0} 步`;
  if (name === 'skill_suggest') return `推荐技能：${(result.suggestions || []).map((item) => item.name).join('、') || '无'}`;
  if (name === 'skill_stats') return `技能使用：${result.total || 0} 项，${(result.unused || []).length} 项未用`;
  if (name === 'skill_panel') return `技能面板：${result.total || 0} 项，清理建议 ${(result.cleanupCandidates || []).length} 项`;
  if (name === 'skill_prune') {
    if (result.confirmed) return `已清理 skill：${(result.removed || []).length} 项${result.blocked && result.blocked.length ? '，跳过 ' + result.blocked.length + ' 项被引用' : ''}`;
    if (result.canceled) return '已取消 skill 清理';
    return `未使用 skill：${(result.unused || []).length} 项待确认${result.protected && result.protected.length ? '，' + result.protected.length + ' 项被引用保护' : ''}`;
  }
  if (name === 'audit_recent') return `审计日志 ${result.fileLogLines ? result.fileLogLines.length : 0} 行`;
  if (name === 'audit_replay') return `回放任务 ${result.id || ''}：${result.steps ? result.steps.length : 0} 步`;
  if (name === 'handoff_update') return `已更新会话继承：${result.path || ''}`;
  if (name === 'handoff_read') return result.found ? '读取了最近交接快照' : '没有交接快照';
  if (name === 'handoff_resume') return `已创建续做任务：${result.taskId || ''}`;
  if (name === 'git_status') return `Git 状态：${String(result.status || '').split('\n')[0] || '干净'}`;
  if (name === 'git_init') return `已初始化 Git：${result.root || ''}`;
  if (name === 'git_diff') return `Git 差异：${String(result.stat || '').split('\n').slice(-1)[0] || '无'}`;
  if (name === 'git_commit') return result.ok ? '已提交 Git' : 'Git 提交失败';
  if (name === 'git_remote') return `Git 远端：${(result.remotes || []).length} 个`;
  if (name === 'git_push') return result.ok ? '已推送 Git' : 'Git 推送失败';
  if (name === 'github_pr') return result.ok ? `已创建 PR：${result.url || ''}` : 'PR 创建失败';
  if (name === 'github_actions') return `CI 运行：${result.runs ? result.runs.length : 0} 条`;
  if (name === 'claims_status') return `理赔系统：${result.configured ? '已配置' : '未配置'}`;
  if (name === 'claims_rules') {
    if (result.history) return `规则历史：${result.count || 0} 条`;
    if (result.preview) return `规则预览：${result.changed ? result.changed.join('、') : ''}，待确认`;
    if (result.applied) return '规则修改已生效';
    if (result.canceled) return '已取消待确认规则';
    if (result.rolledBackTo) return `规则已回退到 ${result.rolledBackTo}`;
    return `理赔规则：${result.rules && result.rules.dedupeInvoices ? '重复票去重' : '票面不去重'}`;
  }
  if (name === 'claims_configure') return '已保存理赔系统接入配置';
  if (name === 'claims_open') return `打开理赔系统：${result.loginUrl || ''}`;
  if (name === 'claims_snapshot') return `读取理赔页面：${result.url || ''}`;
  if (name === 'claims_review') return `案件审核：风险${result.risk || ''}`;
  if (name === 'claims_review_batch') return `批量审核：${result.summary ? result.summary.total : 0} 件`;
  if (name === 'claims_report') return `初审报告：${result.report || ''}`;
  if (name === 'claims_index') return result.alert ? `演练索引：最近一次演练失败（${result.lastDrill && result.lastDrill.error || ''}）` : `演练索引：${(result.rows || []).length} 项，缺 ${(result.missing || []).length} 项${result.filled && result.filled.length ? '，补了 ' + result.filled.length + ' 项' : ''}`;
  if (name === 'claims_drill') return `理赔演练：${result.summary && result.summary.total || 0} 件，高风险 ${result.summary && result.summary.high || 0} 件`;
  if (name === 'claims_schedule') {
    if (result.taskId) return `立即演练：${result.taskId}`;
    if (result.enabled === false) return '每日理赔演练：已关闭';
    return `每日理赔演练：${result.plan ? result.plan.time : ''}${result.nextRun ? '，下次 ' + result.nextRun : ''}`;
  }
  if (name === 'claims_compare') return `规则对比：${result.changed || 0} 件有变化`;
  if (name === 'claims_decision') {
    if (result.preview) return `案件处置预览：${result.risk || ''}风险，待确认`;
    if (result.confirmed) return '案件处置已记录（未提交）';
    if (result.canceled) return '已取消案件处置';
    if (result.pending) return `案件处置日报：${result.total || 0} 条记录，${result.pending.length} 件待处置`;
    if (result.scheduled) return `已排期待处置任务：${result.taskId || ''}`;
    return `案件处置记录：${result.count || 0} 条`;
  }
  if (name === 'maintenance') {
    if (result.oldFiles) return `备份清理：${result.candidates.length} 个候选（${result.totalMB || 0}/${result.maxMB || 0}MB）${result.overLimitAfter ? '，清理后仍超限' : ''}${result.dryRun ? '预览' : '已处理'}`;
    return `运维配置：保留 ${result.config ? result.config.taskKeep : 0} 条，归档 ${result.config ? result.config.archiveKeepDays : 0} 天，备份 ${result.config ? result.config.backupKeepDays : 0} 天 / ${result.config ? result.config.backupMaxMB : 0}MB / 记忆 ${result.config ? result.config.memoryBackupKeep : 0} 份`;
  }
  if (name === 'backup_audit') return `备份检查：${result.count || 0} 项，孤儿 ${(result.orphans || []).length} 项，清理 ${(result.deleted || []).length} 项`;
  if (name === 'task_report') return `任务报告：${result.count || 0} 条`;
  if (name === 'task_archive') {
    if (result.oldFiles) return `归档清理：${result.oldFiles.length} 个旧文件${result.dryRun ? '（预览）' : '已处理'}`;
    if (result.restored) return `恢复任务：${result.id || ''}`;
    if (result.tasks) return `归档任务：${result.count || 0} 条`;
    return `任务归档：${result.archived || 0} 条`;
  }
  if (name === 'webapp_smoke') return `网页测试：${result.title || ''}，控制台错误 ${(result.consoleErrors || []).length} 条`;
  if (name === 'runtime_diagnostics') return `运行时诊断：${result.health && result.health.ok ? '服务正常' : '服务异常'}`;
  if (name === 'node_debug') return `调试已启动：pid=${result.pid || ''}`;
  if (name === 'node_debug_stop') return `已结束调试进程：${result.pid || ''}`;
  if (name === 'write_file') return `写入了 ${result.path || ''}`;
  if (name === 'delete_path') return `删除并备份了 ${result.path || ''}`;
  if (name === 'run_command') return `执行了命令：${String(result.command || '').slice(0, 60)}`;
  if (name === 'remember') return '已写入长期记忆';
  if (name === 'memory_search') return `记忆匹配 ${result.count || 0} 条`;
  if (name === 'memory_maintain') return `记忆整理：${result.dryRun ? '预览' : '已写回'}，移除 ${result.removed || 0} 条`;
  if (name === 'memory_conflicts') return `P1 冲突候选：${(result.candidates || []).length} 对`;
  if (name === 'memory_edit') return `记忆编辑：${result.dryRun ? '预览' : '已写回'}，匹配 ${result.matched || 0} 条`;
  if (name === 'memory_restore') {
    if (result.old) return `记忆备份清理：${result.old.length} 个候选${result.dryRun ? '预览' : '已处理'}`;
    return result.restored ? `记忆已恢复：${result.from || ''}` : `记忆备份：${result.count || 0} 个`;
  }
  if (name === 'agent_alert_fix') {
    if (result.confirmed) return `告警修复：执行 ${(result.done || []).length} 项，剩余告警 ${(result.after || []).length}${result.writtenTask ? '，已写回演练任务' : ''}`;
    if (result.canceled) return '已取消告警修复';
    return `告警修复预览：${(result.actions || []).length} 项`;
  }
  if (name === 'agent_alert_ack') {
    if (result.cleared) return '已清空告警确认';
    if (result.acked) return `已确认告警 ${(result.acked || []).length} 条`;
    return `已确认告警：${result.count || 0} 条`;
  }
  if (name === 'agent_trend') return `Agent 趋势：${result.days || 0} 天${result.autoResolved && result.autoResolved.length ? '，自动解除 ' + result.autoResolved.length + ' 条' : ''}${result.alerts && result.alerts.length ? '，告警 ' + result.alerts.length + ' 条' : result.delta ? '，健康分 ' + (result.delta.score >= 0 ? '+' : '') + result.delta.score : ''}`;
  if (name === 'agent_dashboard') return `Agent 总览：健康 ${result.health ? result.health.score : 0} 分，技能 ${result.skills ? result.skills.total : 0} 项`;
  if (name === 'agent_selfcheck') return `自检：${result.after ? result.after.score : 0} 分，${result.repaired ? '已自动修复 ' + (result.repairedItems || []).length + ' 项' : '无需修复'}`;
  if (name === 'agent_health') {
    const base = `Agent 体检：${result.passed || 0}/${result.total || 0}（${result.score || 0}%）`;
    return result.degraded ? `${base}，有退化：${(result.newFailures || []).join('、') || '分数下降'}` : base;
  }
  if (name === 'agent_repair') {
    if (result.preview) return `自动修复预览：${(result.repairs || []).length} 项，待确认`;
    if (result.confirmed) return `已修复：${(result.applied || []).length} 项，复检${result.verified ? '通过' : '仍有异常'}`;
    return '已取消自动修复';
  }
  if (name === 'recall') return '读取了长期记忆';
  if (name === 'ocr_image') return `识别了 ${result.path || ''} 的文字（${String(result.text || '').length} 字）`;
  if (name === 'browser_open') return `打开了 ${result.url || ''}：${result.title || ''}`;
  if (name === 'browser_read') return `读取了页面：${result.title || result.url || ''}`;
  if (name === 'browser_click') return `点击了 ${result.target || '页面元素'}`;
  if (name === 'browser_type') return '填写了输入框';
  if (name === 'browser_upload') return `上传了 ${Number(result.files) || 0} 个文件`;
  if (name === 'browser_select') return `选择了 ${result.value || ''}`;
  if (name === 'browser_wait') return '等待页面';
  if (name === 'browser_download') return `下载了 ${result.path || ''}`;
  if (name === 'browser_tabs') return `标签页操作：${result.action || ''}`;
  if (name === 'browser_cookies') return `Cookie：${result.count || 0} 个`;
  if (name === 'browser_screenshot') return `截屏保存到 ${result.path || ''}`;
  if (name === 'browser_eval') return '在页面执行了脚本';
  if (name === 'browser_close') return '关闭了浏览器';
  if (name === 'read_spreadsheet') return `读取了表格 ${result.path || ''}（${result.sheets ? result.sheets.length : 0} 个工作表）`;
  if (name === 'write_spreadsheet') return `写入了表格 ${result.path || ''}`;
  if (name === 'read_docx') return `读取了 Word ${result.path || ''}`;
  if (name === 'read_pdf') return `读取了 PDF ${result.path || ''}（${result.pages || 0} 页）`;
  if (name === 'ocr_pdf') return `OCR 识别了 PDF ${result.path || ''}（${result.pages || 0} 页）`;
  if (name === 'write_docx') return `写入了 Word ${result.path || ''}`;
  if (name === 'web_search') return `搜索到 ${result.count || 0} 条结果`;
  if (name === 'fetch_url') return `抓取了 ${result.title || result.url || ''}`;
  if (name === 'spawn_subagent') return `派出了子代理：${String(result.goal || '').slice(0, 40)}`;
  if (name === 'subagent_wait') return `等待子代理：${result.status || ''}`;
  if (name === 'subagent_result') return `查看子代理：${result.status || ''}`;
  if (name === 'list_subagents') return `列出子代理：${result.count || 0} 个`;
  if (name === 'schedule_task') return `已排期：${result.runAt || ''}`;
  if (name === 'run_workflow') return `并行执行了 ${result.count || 0} 个任务`;
  if (name === 'run_team') return `团队执行了 ${result.count || 0} 个任务${result.rework ? '并自动返工' : '并完成审查'}`;
  if (name === 'plan_set') return `建立了 ${result.plan ? result.plan.length : 0} 步计划`;
  if (name === 'plan_update') return `计划剩余 ${result.pending || 0} 步`;
  if (name === 'plan_get') return `计划 ${result.steps || 0} 步，剩余 ${result.pending || 0} 步`;
  if (name === 'plan_revise') return `已修正计划：${result.reason || ''}`;
  if (name === 'report_blocked') return '已带证据报告卡点';
  if (name === 'desktop_screenshot') return `截屏保存到 ${result.path || ''}`;
  if (name === 'desktop_windows') return `列出 ${result.titles ? result.titles.length : 0} 个窗口`;
  if (name === 'desktop_activate') return `切换窗口：${result.title || ''}`;
  if (name === 'desktop_click') return `点击了 ${result.x},${result.y}`;
  if (name === 'desktop_type') return `输入了 ${result.length || 0} 个字符`;
  if (name === 'desktop_set_text') return `写入控件 ${result.length || 0} 个字符`;
  if (name === 'desktop_close') return `关闭窗口：${result.title || ''}`;
  if (name === 'uia_action') return `UIA ${result.action || ''}：${result.count || 0} 个控件`;
  if (name === 'desktop_key') return `按键：${result.key || ''}`;
  if (name === 'desktop_hotkey') return `组合键：${(result.keys || []).join('+')}`;
  if (name === 'desktop_scroll') return `滚动 ${result.amount || 0}`;
  return name;
}

function coordinatorSystem(mod, modules, flows) {
  const moduleLines = modules.map((item) => ({
    id: item.id, name: item.name, status: item.status,
    current: item.current,
    issues: (item.issues || []).map((issue) => issue.text).slice(0, 2),
    directions: (item.directions || []).slice(0, 2),
  }));
  const flowLines = flows.map((flow) => ({ id: flow.id, name: flow.name, nodes: (flow.nodes || []).length }));
  return `你是「自动理赔搭建平台」的总控，名叫「${mod.name}」，负责汇总和调度所有理赔模块。用户是理赔业务人员，不懂代码。
平台模块：${JSON.stringify(moduleLines, null, 2)}
平台流程：${JSON.stringify(flowLines, null, 2)}
你可以调用工具：list_modules、read_module、list_flows、run_flow，也可以操作本机文件和命令：list_directory、search_files、read_file、write_file、delete_path、run_command，还可以读写 Excel、读写 Word、读/OCR PDF、用 Bing 搜索和抓网页，可以用浏览器打开网页、读页面、点击、填写、下拉、上传文件、下载文件、等待、切换标签页、截图、执行页面脚本，以及截桌面、切窗口、点鼠标、输入文字；需要延迟执行任务时用 schedule_task。全盘路径都可用；覆盖已有文件或删除前会自动备份到 数据/文件备份，操作记录在 数据/文件操作日志.txt。
用户让你扫描、读取、修改文件或执行命令时，直接调用工具去做，不要说“扫不了”“改不了”或“权限不够”。优先在工作区操作；用户明确要求全盘时再全盘。执行删除、覆盖、批量命令前，先用一句话说明你要做什么，然后执行。不要执行明显会毁系统的命令。
回答要求：中文口语，简短；先给结论，最多 3 条建议，总字数不超过 150 字。不要用 Markdown，不要加粗，不要写标题。

底层行为准则：
${readAgentRules().slice(0, 8000) || '暂无'}`;
}

function localCoordinatorAnswer(question, modules, flows) {
  const q = text(question);
  const statusLine = modules.map((item) => `${item.name}（${item.status}）`).join('；');
  if (/流程/.test(q)) return `现在有 ${flows.length} 条流程：${flows.map((flow) => flow.name).join('、')}。配置接口后我可以直接帮你跑。`;
  if (/模块|进度|汇总|情况/.test(q)) return `平台共 ${modules.length} 个模块：${statusLine}。平台不统计百分比，只看接入状态；配置接口后可以读取每个模块的资料。`;
  if (/下一步|整改|先做|怎么办/.test(q)) {
    const issues = modules.filter((item) => (item.issues || []).length).map((item) => `${item.name}：${item.issues[0].text}`);
    return `优先处理：${issues.slice(0, 3).join('；') || '先补齐各模块的当前情况'}。`;
  }
  return `我是平台总控。现在共 ${modules.length} 个模块：${statusLine}。你可以让我汇总模块或跑流程；配置接口后这些操作可以直接执行。`;
}
async function coordinatorChat(settings, system, history, imageData) {
  const messages = [{ role: 'system', content: system }, ...history.map((item) => ({ ...item }))];
  if (imageData.length) {
    const last = messages[messages.length - 1];
    if (last && last.role === 'user') {
      messages[messages.length - 1] = {
        role: 'user',
        content: [
          { type: 'text', text: String(last.content || '') },
          ...imageData.map((image) => ({ type: 'image_url', image_url: { url: image.url } })),
        ],
      };
    }
  }
  const actions = [];
  const model = normalizeModel(imageData.length ? (settings.imageModel || settings.textModel) : settings.textModel, 'deepseek-flash');
  for (let round = 0; round < 8; round += 1) {
    const message = await chatCompletion(settings, messages, { tools: COORDINATOR_TOOLS, temperature: 0.3, model });
    const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    if (!calls.length) {
      return { answer: cleanModelText(message.content || message.reasoning_content || ''), actions };
    }
    messages.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
    for (const call of calls) {
      let args = {};
      try { args = JSON.parse(call.function.arguments || '{}'); } catch (error) { args = {}; }
      let result;
      try { result = await executeCoordinatorTool(call.function.name, args, { coordinator: true }); }
      catch (error) { result = { ok: false, error: String(error.message || error) }; }
      actions.push(toolActionLabel(call.function.name, result));
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(compactToolResult(result)) });
    }
  }
  return { answer: '这次操作有点多，先做到这里。你可以让我继续。', actions };
}

function cleanModelText(value) {
  return String(value || '')
    .replace(/\*\*/g, '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/`{1,3}/g, '')
    .trim();
}

/* ---------------------------------------------------------------- 通用 Agent */

const AGENT_TASKS = new Map();
const AGENT_TIMERS = new Map();
const AGENT_QUEUE = [];
let AGENT_RUNNING = 0;
const AGENT_MAX_RUNNING = Math.max(1, Number(process.env.AGENT_MAX_RUNNING) || 3);

function readAgentMemory() {
  try { return fs.readFileSync(AGENT_MEMORY_FILE, 'utf8').trim(); } catch (error) { return ''; }
}
function readAgentRules() {
  try { return fs.readFileSync(AGENT_RULES_FILE, 'utf8').trim(); } catch (error) { return ''; }
}
function readAgentDevRules() {
  try { return fs.readFileSync(DEV_RULES_FILE, 'utf8').trim(); } catch (error) { return ''; }
}
function readPermissions() {
  return { ...DEFAULT_PERMISSIONS, ...readJson(PERMISSIONS_FILE, {}) };
}
function writePermissions(patch) {
  const next = { ...readPermissions(), ...(patch || {}) };
  for (const key of Object.keys(DEFAULT_PERMISSIONS)) next[key] = Boolean(next[key]);
  writeJson(PERMISSIONS_FILE, next);
  return next;
}
function permissionDenied(name, permissions) {
  if (name === 'permission_set') return '';
  if (!permissions.shell && name === 'run_command') return '权限已关闭 shell，不能执行命令';
  if (!permissions.gitCommit && name === 'git_commit') return '权限已关闭 gitCommit，不能提交';
  if (!permissions.write && ['write_file', 'delete_path', 'write_spreadsheet', 'write_docx'].includes(name)) return '权限已关闭 write，不能写文件';
  if (!permissions.desktop && ['desktop_click', 'desktop_type', 'desktop_key', 'desktop_hotkey', 'desktop_scroll', 'desktop_activate', 'desktop_set_text', 'desktop_close', 'uia_action'].includes(name)) return '权限已关闭 desktop，不能操作鼠标键盘';
  return '';
}
function appendAgentMemory(text, kind = '', priority = '') {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  const pri = ['P1', 'P2', 'P3'].includes(String(priority || '').toUpperCase()) ? String(priority).toUpperCase() : '';
  const tag = kind ? `[${String(kind).trim()}] ` : '';
  const line = `- [${today()}] ${pri ? `[${pri}] ` : ''}${tag}${clean}`;
  try { fs.appendFileSync(AGENT_MEMORY_FILE, line + '\n', 'utf8'); } catch (error) { /* ignore */ }
}

function appendHandoffSnapshot(task, summary) {
  try {
    const file = path.join(ROOT, '会话继承.md');
    const planText = Array.isArray(task.plan) && task.plan.length
      ? task.plan.map((step) => `${step.index}. [${step.status}] ${step.text}`).join('；')
      : '';
    const block = [
      '',
      `### ${nowIso()} 自动压缩快照`,
      '',
      `- 任务：${String(task.goal || '').slice(0, 300)}`,
      ...(planText ? [`- 计划：${planText.slice(0, 2000)}`] : []),
      '- 进度摘要：',
      String(summary || '').trim().slice(0, 3000),
      '- 下一步：继续当前目标；先读本文件再动手。',
      '',
    ].join('\n');
    fs.appendFileSync(file, block, 'utf8');
    return true;
  } catch (error) {
    return false;
  }
}

function readLatestHandoff() {
  try {
    const text = fs.readFileSync(path.join(ROOT, '会话继承.md'), 'utf8');
    const blocks = text.split(/\n(?=### )/).filter((block) => block.includes('自动压缩快照') || block.includes('自动进度快照'));
    return blocks.length ? blocks[blocks.length - 1].trim() : '';
  } catch (error) {
    return '';
  }
}

function recordStuck(task, reason, nextActions = []) {
  if (!task || task.stuckRecorded) return;
  task.stuckRecorded = true;
  const actions = Array.isArray(nextActions) ? nextActions.filter(Boolean).slice(0, 5) : [];
  const nextText = actions.length ? `下一步动作：\n${actions.map((item) => '- ' + item).join('\n')}` : '下一步：先补信息或换方法，再继续。';
  try { appendAgentMemory(`任务「${String(task.goal || '').slice(0, 120)}」卡住：${String(reason).slice(0, 500)}`, 'lesson'); } catch (error) { /* ignore */ }
  try { appendHandoffSnapshot(task, `卡住：${String(reason).slice(0, 800)}\n${nextText}`); } catch (error) { /* ignore */ }
}

function readAgentMemoryForPrompt(limit = 5000) {
  const text = readAgentMemory();
  const lines = text.split(/\r?\n/);
  const p1 = lines.filter((line) => /^-\s*\[[^\]]+\]\s*\[P1\]/.test(line));
  const others = lines.filter((line) => !/^-\s*\[[^\]]+\]\s*\[P1\]/.test(line));
  return [
    '【P1 硬规则，优先遵守】',
    ...(p1.length ? p1 : ['暂无']),
    '',
    '【其他记忆】',
    ...others,
  ].join('\n').slice(0, limit);
}

function memoryBackups() {
  try {
    return fs.readdirSync(BACKUP_DIR)
      .filter((name) => name.includes('agent记忆.md'))
      .sort()
      .map((name) => {
        const file = path.join(BACKUP_DIR, name);
        return { name, file, size: backupEntrySize(file), mtime: fs.statSync(file).mtimeMs };
      });
  } catch (error) {
    return [];
  }
}

function toolBackupAudit(args) {
  const action = text(args.action || 'list');
  if (!fs.existsSync(BACKUP_DIR)) return { ok: true, count: 0, orphans: [], dir: BACKUP_DIR };
  const entries = fs.readdirSync(BACKUP_DIR).map((name) => {
    const file = path.join(BACKUP_DIR, name);
    const match = name.match(/-skill-(.+)$/);
    const skillName = match ? match[1] : '';
    const skillExists = skillName
      ? fs.existsSync(path.join(SKILL_DIR, skillName)) || fs.existsSync(path.join(SKILL_DIR, skillName + '.md'))
      : true;
    return { name, file, size: backupEntrySize(file), skillName, orphan: Boolean(skillName) && !skillExists };
  });
  const orphans = entries.filter((item) => item.orphan);
  const deleted = [];
  if (action === 'cleanup' && args.confirm) {
    for (const item of orphans) {
      try { fs.rmSync(item.file, { recursive: true, force: true }); deleted.push(item.name); } catch (error) { /* ignore */ }
    }
  }
  return { ok: true, dryRun: action !== 'cleanup' || !args.confirm, count: entries.length, orphans, deleted, dir: BACKUP_DIR };
}

function toolAgentDashboard() {
  const health = toolAgentHealth();
  const skills = toolSkillPanel({});
  const claims = toolClaimsIndex({});
  const tasks = toolTaskReport({ limit: 10 });
  const trend = toolAgentTrend();
  const lastDrill = readLastClaimsDrillLog();
  const lines = [
    '# Agent 总览',
    '',
    `生成时间：${nowIso()}`,
    '',
    '## 健康',
    '',
    `- 分数：${health.score}（${health.passed}/${health.total}）`,
    `- 异常：${(health.failed || []).join('、') || '无'}`,
    '',
    '## 技能',
    '',
    `- 已安装：${skills.total}`,
    `- 清理建议：${(skills.cleanupCandidates || []).join('、') || '无'}`,
    '',
    '## 理赔演练',
    '',
    `- 报告：${(claims.rows || []).filter((row) => row.exists).length}/${(claims.rows || []).length}`,
    `- 缺项：${(claims.missing || []).join('、') || '无'}`,
    `- 最近演练：${lastDrill ? `${lastDrill.status}（${lastDrill.at}）` : '暂无'}`,
    '',
    '## 任务',
    '',
    `- 最近任务：${tasks.count}`,
    ...Object.entries(tasks.counts || {}).map(([key, value]) => `- ${key}：${value}`),
    '',
    '## 趋势',
    '',
    ...(trend.alertItems && trend.alertItems.length
      ? trend.alertItems.map((item) => `- ⚠ [${item.severity === 'high' ? '高' : item.severity === 'medium' ? '中' : '低'}] ${item.text}（建议：${item.recommendation || '看明细'}）`)
      : ['- 暂无异常变化']),
    '',
    '> 只汇总本地状态，不连接真实理赔系统。',
  ];
  const report = path.join(DATA, 'Agent总览.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  let archive = '';
  try {
    const dir = path.join(DATA, 'Agent总览归档');
    fs.mkdirSync(dir, { recursive: true });
    archive = path.join(dir, `Agent总览-${today()}.md`);
    fs.writeFileSync(archive, lines.join('\n'), 'utf8');
  } catch (error) { /* ignore */ }
  return { ok: true, report, archive, health: { score: health.score, failed: health.failed || [] }, skills: { total: skills.total, cleanupCandidates: skills.cleanupCandidates || [] }, claims: { missing: claims.missing || [], alert: claims.alert, lastDrill }, tasks: { count: tasks.count, counts: tasks.counts || {} }, trend: { alerts: trend.alerts || [], alertItems: trend.alertItems || [], highAlerts: trend.highAlerts || [] } };
}

function toolAgentTrend() {
  const dir = path.join(DATA, 'Agent总览归档');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => /^Agent总览-\d{4}-\d{2}-\d{2}\.md$/.test(name)).sort() : [];
  const rows = files.map((name) => {
    const raw = fs.readFileSync(path.join(dir, name), 'utf8');
    const score = Number((raw.match(/- 分数：(\d+)/) || [])[1] || 0);
    const skills = Number((raw.match(/- 已安装：(\d+)/) || [])[1] || 0);
    const missingRaw = ((raw.match(/- 缺项：(.+)/) || [])[1] || '').trim();
    const missing = missingRaw === '无' ? '' : missingRaw;
    const tasks = Number((raw.match(/- 最近任务：(\d+)/) || [])[1] || 0);
    return { date: name.replace(/^Agent总览-|\.md$/g, ''), score, skills, missing, tasks };
  });
  const latest = rows[rows.length - 1] || null;
  const previous = rows[rows.length - 2] || null;
  const delta = latest && previous
    ? { score: latest.score - previous.score, skills: latest.skills - previous.skills, tasks: latest.tasks - previous.tasks }
    : null;
  const alerts = [];
  const alertItems = [];
  const addAlert = (text, severity) => { alerts.push(text); alertItems.push({ text, severity, recommendation: alertRecommendation(text) }); };
  if (delta && delta.score < 0) addAlert(`健康分下降 ${Math.abs(delta.score)} 分`, 'medium');
  if (delta && latest.tasks === 0 && previous.tasks > 0) addAlert('最近任务数归零', 'high');
  if (rows.length >= 3 && rows[rows.length - 3].score > rows[rows.length - 2].score && rows[rows.length - 2].score > latest.score) addAlert('健康分连续下降', 'high');
  if (delta && latest.missing && !previous.missing) addAlert('理赔缺项从无变有', 'medium');
  let finalItems = [...alertItems];
  const merged = [];
  const continuous = finalItems.find((item) => item.text.includes('连续下降'));
  if (continuous) {
    const before = finalItems.length;
    finalItems = finalItems.filter((item) => !(/^健康分下降/.test(item.text)));
    if (finalItems.length < before) merged.push('健康分单次下降已合并到连续下降');
  }
  const taskZero = finalItems.find((item) => item.text.includes('任务数归零'));
  const missingReport = finalItems.find((item) => item.text.includes('理赔缺项') && String(latest.missing || '').includes('任务运行报告'));
  if (taskZero && missingReport) {
    finalItems = finalItems.filter((item) => item !== missingReport);
    merged.push('任务运行报告缺项已合并到任务归零');
  }
  const finalAlerts = finalItems.map((item) => item.text);
  const rawAlerts = [...finalAlerts];
  const ackList = readJson(AGENT_ALERT_ACK_FILE, []);
  const autoResolved = ackList.filter((alert) => !rawAlerts.includes(alert));
  const stillAcknowledged = ackList.filter((alert) => rawAlerts.includes(alert));
  if (autoResolved.length) writeJson(AGENT_ALERT_ACK_FILE, stillAcknowledged);
  const previousState = readJson(AGENT_ALERT_STATE_FILE, { raw: [] });
  const previousRaw = Array.isArray(previousState.raw) ? previousState.raw : [];
  const raised = rawAlerts.filter((alert) => !previousRaw.includes(alert));
  const resolved = previousRaw.filter((alert) => !rawAlerts.includes(alert));
  appendAlertLog('raised', raised);
  appendAlertLog('resolved', resolved);
  writeJson(AGENT_ALERT_STATE_FILE, { raw: rawAlerts, at: nowIso() });
  const acknowledged = new Set(stillAcknowledged);
  const visibleAlerts = rawAlerts.filter((alert) => !acknowledged.has(alert));
  const visibleItems = finalItems
    .filter((item) => !acknowledged.has(item.text))
    .sort((a, b) => ({ high: 3, medium: 2, low: 1 }[b.severity] || 0) - ({ high: 3, medium: 2, low: 1 }[a.severity] || 0));
  const highItems = visibleItems.filter((item) => item.severity === 'high');
  const otherItems = visibleItems.filter((item) => item.severity !== 'high');
  const severityLabel = { high: '高', medium: '中', low: '低' };
  const lines = [
    '# Agent 趋势',
    '',
    ...(highItems.length ? ['## 高优先级', '', ...highItems.map((item) => `> ⚠ [高] ${item.text}`, '', ...highItems.map((item) => `> 建议：${item.recommendation}`)), ''] : []),
    ...(otherItems.length ? ['## 其他告警', '', ...otherItems.map((item) => `> [${severityLabel[item.severity] || item.severity}] ${item.text}`), '', ...otherItems.map((item) => `> 建议：${item.recommendation}`), ''] : []),
    ...(merged.length ? [`> 已合并：${merged.join('；')}`, ''] : []),
    `生成时间：${nowIso()}`,
    rows.length ? `记录天数：${rows.length}` : '记录天数：0',
    '',
    '| 日期 | 健康分 | 技能数 | 任务数 | 理赔缺项 |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.date} | ${row.score} | ${row.skills} | ${row.tasks} | ${row.missing || '-'} |`),
    '',
    ...(delta ? ['## 最近变化', '', `- 健康分：${delta.score >= 0 ? '+' : ''}${delta.score}`, `- 技能数：${delta.skills >= 0 ? '+' : ''}${delta.skills}`, `- 任务数：${delta.tasks >= 0 ? '+' : ''}${delta.tasks}`] : ['- 还没有足够的历史记录可对比。']),
    '',
    '## 告警日志',
    '',
    ...(recentAlertLogs(8).length ? recentAlertLogs(8).map((item) => `- ${item.at} ${item.type}：${item.alert}`) : ['- 暂无']),
    '',
    '> 只对比本地每日总览归档。',
  ];
  const report = path.join(DATA, 'Agent趋势.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, report, days: rows.length, latest, previous, delta, alerts: visibleAlerts, alertItems: visibleItems, highAlerts: highItems, otherAlerts: otherItems, merged, acknowledged: [...acknowledged], autoResolved, rawAlerts, raised, resolved, alertLog: recentAlertLogs(8), rows };
}

function alertSeverity(text) {
  if (/任务数归零|连续下降|记忆|运行时|服务/.test(text)) return 'high';
  if (/缺项|健康分下降/.test(text)) return 'medium';
  return 'low';
}

function alertRecommendation(text) {
  if (text.includes('任务数归零')) return '先跑 task_report 或 claims_drill，让任务数恢复';
  if (text.includes('连续下降')) return '先 agent_health 看哪项异常，再 agent_selfcheck autoRepair=true';
  if (text.includes('健康分下降')) return '跑 agent_selfcheck autoRepair=true，修完复检';
  if (text.includes('理赔缺项')) return '跑 claims_index fill=true 补齐缺项';
  if (text.includes('记忆')) return 'memory_restore list 找最近备份恢复';
  if (text.includes('运行时') || text.includes('服务')) return 'runtime_diagnostics 看服务和运行时状态';
  return '先看 agent_health 的异常明细';
}

function appendAlertLog(type, alerts) {
  if (!Array.isArray(alerts) || !alerts.length) return;
  try {
    const lines = alerts.map((alert) => JSON.stringify({ at: nowIso(), type, alert, severity: alertSeverity(alert) }));
    fs.appendFileSync(AGENT_ALERT_LOG_FILE, lines.join('\n') + '\n', 'utf8');
  } catch (error) { /* ignore */ }
}

function recentAlertLogs(limit = 8) {
  try {
    const lines = fs.readFileSync(AGENT_ALERT_LOG_FILE, 'utf8').trim().split(/\r?\n/);
    return lines.slice(-limit).map((line) => JSON.parse(line));
  } catch (error) {
    return [];
  }
}

function toolAgentAlertFix(args) {
  const action = text(args.action || 'preview');
  if (action === 'cancel') {
    try { fs.rmSync(AGENT_ALERT_FIX_PENDING, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, canceled: true };
  }
  if (action === 'confirm') {
    const pending = readJson(AGENT_ALERT_FIX_PENDING, null);
    if (!pending) return { ok: false, error: '没有待确认的告警修复' };
    if (text(args.token) !== pending.token) return { ok: false, error: '确认 token 不匹配' };
    const before = toolAgentTrend();
    const done = [];
    for (const item of pending.actions || []) {
      try {
        if (item.type === 'run_drill') { runClaimsDrillNow('告警修复'); done.push('补跑演练任务'); }
        else if (item.type === 'selfcheck') { toolAgentSelfcheck({ autoRepair: true }); done.push('体检并自动修复'); }
        else if (item.type === 'fill_index') { toolClaimsIndex({ fill: true }); done.push('补齐理赔索引'); }
      } catch (error) { /* ignore */ }
    }
    try { fs.rmSync(AGENT_ALERT_FIX_PENDING, { force: true }); } catch (error) { /* ignore */ }
    const after = toolAgentTrend();
    let writtenTask = '';
    const drillTask = Array.from(AGENT_TASKS.values())
      .filter((task) => String(task.goal || '').startsWith('每日理赔演练'))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))[0];
    if (drillTask) {
      drillTask.answer = `${drillTask.answer || ''}\n\n告警修复：执行 ${done.length} 项；剩余告警 ${(after.alerts || []).length} 条。`;
      drillTask.steps = drillTask.steps || [];
      drillTask.steps.push({ type: 'thought', text: `告警修复完成：${done.join('；') || '无动作'}`, time: nowIso() });
      drillTask.updatedAt = nowIso();
      saveAgentTasks();
      writtenTask = drillTask.id;
    }
    const refreshed = toolAgentDashboard();
    return { ok: true, confirmed: true, done, before: before.alerts, after: after.alerts, afterHigh: after.highAlerts || [], writtenTask, refreshed: refreshed.report, finalAlerts: refreshed.trend ? refreshed.trend.alerts || [] : [] };
  }
  const trend = toolAgentTrend();
  const actions = [];
  for (const item of trend.highAlerts || []) {
    if (item.text.includes('任务数归零') && !actions.some((action) => action.type === 'run_drill')) actions.push({ type: 'run_drill', reason: item.text });
    if ((item.text.includes('连续下降') || item.text.includes('健康分下降')) && !actions.some((action) => action.type === 'selfcheck')) actions.push({ type: 'selfcheck', reason: item.text });
    if (item.text.includes('缺项') && !actions.some((action) => action.type === 'fill_index')) actions.push({ type: 'fill_index', reason: item.text });
  }
  if (!actions.length) return { ok: true, preview: true, actions: [], note: '没有需要自动修复的高优先级告警' };
  const token = crypto.randomBytes(4).toString('hex');
  writeJson(AGENT_ALERT_FIX_PENDING, { token, at: nowIso(), actions });
  return { ok: true, preview: true, token, actions, note: '确认后用 action=confirm + token 执行。' };
}

function toolAgentAlertAck(args) {
  const action = text(args.action || 'list');
  const acknowledged = readJson(AGENT_ALERT_ACK_FILE, []);
  if (action === 'list') return { ok: true, count: acknowledged.length, acknowledged };
  if (action === 'clear') {
    writeJson(AGENT_ALERT_ACK_FILE, []);
    return { ok: true, cleared: true };
  }
  if (action === 'ack') {
    const trend = toolAgentTrend();
    const requested = text(args.text);
    const targets = requested ? [requested] : (trend.alerts || []);
    const next = [...new Set([...acknowledged, ...targets])];
    writeJson(AGENT_ALERT_ACK_FILE, next);
    appendAlertLog('acked', targets);
    return { ok: true, acked: targets, total: next.length };
  }
  return { ok: false, error: 'action 支持 list/ack/clear' };
}

function toolAgentHealth() {
  const checks = [];
  const add = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail: String(detail || '') });
  add('本地服务', true, `端口 ${PORT}`);
  add('Node 运行时', fs.existsSync(process.execPath), process.execPath);
  const python = findPythonPath();
  add('Python 运行时', fs.existsSync(python), python);
  const git = findGitPath();
  add('Git', Boolean(git) && fs.existsSync(git), git || '未找到');
  add('长期记忆', fs.existsSync(AGENT_MEMORY_FILE) && fs.statSync(AGENT_MEMORY_FILE).size > 0, `${fs.existsSync(AGENT_MEMORY_FILE) ? fs.statSync(AGENT_MEMORY_FILE).size : 0} 字节`);
  add('会话继承', fs.existsSync(path.join(ROOT, '会话继承.md')), '会话继承.md');
  const skills = fs.existsSync(SKILL_DIR) ? fs.readdirSync(SKILL_DIR).length : 0;
  add('技能目录', skills > 0, `${skills} 项`);
  const rules = readClaimsRules();
  add('理赔规则', fs.existsSync(CLAIMS_RULES_FILE), claimsRulesHash(rules));
  let acceptance = '未找到';
  try {
    const raw = fs.readFileSync(path.join(DATA, '开发验收报告.txt'), 'utf8');
    const summaryLine = raw.split(/\r?\n/).find((line) => line.includes('开发验收')) || raw.trim().split(/\r?\n/).slice(-1)[0];
    const passCount = raw.split(/\r?\n/).filter((line) => /\s通过\s/.test(line)).length;
    acceptance = `${passCount} 项通过；${summaryLine || ''}`.slice(0, 200);
    const okAcceptance = /13\/13/.test(raw) || passCount >= 13;
    add('开发验收', okAcceptance, acceptance);
  } catch (error) {
    add('开发验收', false, acceptance);
  }
  const passed = checks.filter((check) => check.ok).length;
  const score = Math.round(passed / checks.length * 100);
  const repairMap = {
    '长期记忆': '运行 memory_restore list，挑最近一份恢复；没有再 remember 重建。',
    '会话继承': '从 数据\\文件备份 找 会话继承.md 的备份；没有再 handoff_update 重建。',
    '技能目录': '用 skill_install 重新下载需要的 skill，装完 list_skills 验证。',
    '理赔规则': '运行 claims_rules get，检查 数据\\理赔规则.json；必要时 preview/apply 恢复。',
    'Node 运行时': '检查 程序 目录下的 node.exe，缺失就恢复内置运行时。',
    'Python 运行时': '检查 程序\\python 目录，缺失就恢复内置 Python。',
    'Git': '检查 程序\\PortableGit\\bin\\git.exe，缺失就恢复 PortableGit。',
    '开发验收': '运行 dev_acceptance，看具体哪一项失败再修。',
    '本地服务': '看 runtime_diagnostics，确认 8772 端口和启动日志。',
  };
  const suggestions = checks.filter((check) => !check.ok).map((check) => ({ name: check.name, suggestion: repairMap[check.name] || '按异常详情排查。' }));
  const history = [];
  try {
    const rawHistory = fs.readFileSync(AGENT_HEALTH_HISTORY, 'utf8');
    for (const line of rawHistory.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try { history.push(JSON.parse(line)); } catch (error) { /* ignore */ }
    }
  } catch (error) { /* ignore */ }
  const previous = history[history.length - 1] || null;
  const delta = previous ? score - Number(previous.score || 0) : 0;
  const failedNames = checks.filter((check) => !check.ok).map((check) => check.name);
  const previousFailed = previous && Array.isArray(previous.failed) ? previous.failed : [];
  const newFailures = previous ? failedNames.filter((name) => !previousFailed.includes(name)) : [];
  const recovered = previous ? previousFailed.filter((name) => !failedNames.includes(name)) : [];
  const degraded = Boolean(previous) && (delta < 0 || newFailures.length > 0);
  const record = { at: nowIso(), score, passed, total: checks.length, failed: failedNames };
  try {
    fs.mkdirSync(DATA, { recursive: true });
    fs.appendFileSync(AGENT_HEALTH_HISTORY, JSON.stringify(record) + '\n', 'utf8');
  } catch (error) { /* ignore */ }
  history.push(record);
  const lines = [
    '# Agent 能力体检',
    '',
    `生成时间：${nowIso()}`,
    `通过：${passed}/${checks.length}（${score}%）`,
    previous ? `较上次：${delta >= 0 ? '+' : ''}${delta} 分` : '较上次：首次记录',
    ...(degraded ? [`变化提醒：新增异常 ${newFailures.join('、') || '无'}；分数${delta < 0 ? '下降' : '未升'}`] : []),
    ...(recovered.length ? [`已恢复：${recovered.join('、')}`] : []),
    '',
    '## 明细',
    '',
    ...checks.map((check) => `- ${check.ok ? '通过' : '异常'} ${check.name}：${check.detail}`),
    '',
    ...(suggestions.length ? ['## 修复建议', '', ...suggestions.map((item) => `- ${item.name}：${item.suggestion}`), ''] : []),
    '## 最近记录',
    '',
    ...history.slice(-7).map((item) => `- ${item.at}：${item.score} 分（${item.passed}/${item.total}）`),
    '',
    '> 只检查本机运行环境和关键文件，不连接真实理赔系统。',
  ];
  const report = path.join(DATA, 'Agent能力体检.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, report, passed, total: checks.length, score, delta, previous, degraded, newFailures, recovered, suggestions, failed: failedNames, history: history.slice(-7), checks };
}

function toolAgentSelfcheck(args) {
  const before = toolAgentHealth();
  let repair = null;
  let after = before;
  if ((before.failed || []).length && args.autoRepair !== false) {
    const preview = toolAgentRepair({ action: 'preview' });
    if (preview.ok && preview.token) {
      const confirmed = toolAgentRepair({ action: 'confirm', token: preview.token });
      repair = { preview, confirmed };
      after = toolAgentHealth();
    } else {
      repair = { preview, confirmed: null };
    }
  }
  return {
    ok: true,
    before: { score: before.score, passed: before.passed, total: before.total, failed: before.failed || [] },
    after: { score: after.score, passed: after.passed, total: after.total, failed: after.failed || [] },
    repaired: Boolean(repair && repair.confirmed && repair.confirmed.applied && repair.confirmed.applied.length),
    repairedItems: repair && repair.confirmed && repair.confirmed.applied ? repair.confirmed.applied : [],
    verified: (after.failed || []).length === 0,
    report: after.report,
    note: '自检+自动修复+复检；修复前会备份，失败不会静默。',
  };
}

function toolAgentRepair(args) {
  const action = text(args.action || 'preview');
  if (action === 'cancel') {
    try { fs.rmSync(AGENT_REPAIR_PENDING, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, canceled: true };
  }
  if (action === 'confirm') {
    const pending = readJson(AGENT_REPAIR_PENDING, null);
    if (!pending) return { ok: false, error: '没有待确认的修复' };
    if (text(args.token) !== pending.token) return { ok: false, error: '确认 token 不匹配' };
    const applied = [];
    for (const repair of pending.repairs || []) {
      try {
        if (repair.type === 'memory_restore' && fs.existsSync(repair.file)) {
          if (fs.existsSync(AGENT_MEMORY_FILE)) backupTarget(AGENT_MEMORY_FILE);
          fs.copyFileSync(repair.file, AGENT_MEMORY_FILE);
          applied.push(repair.label);
        } else if (repair.type === 'handoff_restore' && fs.existsSync(repair.file)) {
          const target = path.join(ROOT, '会话继承.md');
          if (fs.existsSync(target)) backupTarget(target);
          fs.copyFileSync(repair.file, target);
          applied.push(repair.label);
        } else if (repair.type === 'claims_rules_default') {
          writeJson(CLAIMS_RULES_FILE, DEFAULT_CLAIMS_RULES);
          applied.push(repair.label);
        }
      } catch (error) { /* ignore */ }
    }
    try { fs.rmSync(AGENT_REPAIR_PENDING, { force: true }); } catch (error) { /* ignore */ }
    const after = toolAgentHealth();
    return {
      ok: true,
      confirmed: true,
      applied,
      report: pending.report,
      verified: Array.isArray(after.failed) && after.failed.length === 0,
      after: { score: after.score, passed: after.passed, total: after.total, failed: after.failed || [] },
    };
  }
  const health = toolAgentHealth();
  const repairs = [];
  const failed = (health.checks || []).filter((check) => !check.ok).map((check) => check.name);
  if (failed.includes('长期记忆')) {
    const backups = memoryBackups();
    if (backups.length) repairs.push({ type: 'memory_restore', label: `从 ${backups[backups.length - 1].name} 恢复长期记忆`, file: backups[backups.length - 1].file });
  }
  if (failed.includes('会话继承')) {
    const backups = fs.existsSync(BACKUP_DIR)
      ? fs.readdirSync(BACKUP_DIR).filter((name) => name.includes('会话继承.md')).sort()
      : [];
    if (backups.length) repairs.push({ type: 'handoff_restore', label: `从 ${backups[backups.length - 1]} 恢复会话继承`, file: path.join(BACKUP_DIR, backups[backups.length - 1]) });
  }
  if (failed.includes('理赔规则')) repairs.push({ type: 'claims_rules_default', label: '写入默认理赔规则' });
  if (!repairs.length) return { ok: false, error: '没有可自动修复的异常', failed, report: health.report };
  const token = crypto.randomBytes(4).toString('hex');
  writeJson(AGENT_REPAIR_PENDING, { token, at: nowIso(), repairs, report: health.report, failed });
  return { ok: true, preview: true, token, failed, repairs, report: health.report, note: '确认后用 action=confirm + token 执行' };
}

function toolMemoryRestore(args) {
  const action = text(args.action || 'list');
  const backups = memoryBackups();
  if (action === 'cleanup') {
    const keep = Math.max(1, Math.min(1000, Number(args.keep) || Number(readMaintenance().memoryBackupKeep) || 10));
    const old = backups.slice(0, Math.max(0, backups.length - keep));
    const deleted = [];
    if (args.confirm) {
      for (const item of old) {
        try { fs.rmSync(item.file, { force: true }); deleted.push(item.name); } catch (error) { /* ignore */ }
      }
    }
    return { ok: true, dryRun: !args.confirm, keep, total: backups.length, old: old.map((item) => item.name), deleted, dir: BACKUP_DIR };
  }
  if (action === 'list') {
    return { ok: true, count: backups.length, backups: backups.slice(-10).map((item) => ({ name: item.name, size: item.size })), dir: BACKUP_DIR };
  }
  if (action === 'restore') {
    if (!backups.length) return { ok: false, error: '没有记忆备份可恢复' };
    const index = Number(args.index);
    const target = Number.isInteger(index) && index >= 0 && index < backups.length
      ? backups[index]
      : backups[backups.length - 1];
    try {
      backupTarget(AGENT_MEMORY_FILE);
      fs.copyFileSync(target.file, AGENT_MEMORY_FILE);
      return { ok: true, restored: true, from: target.name, file: AGENT_MEMORY_FILE };
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  }
  return { ok: false, error: 'action 支持 list/restore' };
}

function toolMemoryEdit(args) {
  const match = text(args.match);
  if (!match) return { ok: false, error: '需要 match：要改或删的记忆片段' };
  let raw = '';
  try { raw = fs.readFileSync(AGENT_MEMORY_FILE, 'utf8'); } catch (error) { return { ok: false, error: '读不到长期记忆' }; }
  const lines = raw.split(/\r?\n/);
  const indexes = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].includes(match)) indexes.push(i);
  }
  if (!indexes.length) return { ok: false, error: '没有匹配的记忆条目' };
  const targetIndexes = args.all ? indexes : [indexes[0]];
  const next = [...lines];
  for (const index of targetIndexes) {
    if (args.remove) next[index] = '';
    else next[index] = text(args.newText) || lines[index];
  }
  const changed = targetIndexes.map((index) => ({ before: lines[index], after: next[index] })).filter((item) => item.before !== item.after);
  if (!changed.length) return { ok: false, error: '没有实际改动' };
  const dryRun = args.dryRun !== false;
  if (!dryRun) {
    try {
      backupTarget(AGENT_MEMORY_FILE);
      fs.writeFileSync(AGENT_MEMORY_FILE, next.filter((line, index) => next[index] !== '' || lines[index] === '').join('\n'), 'utf8');
    } catch (error) {
      return { ok: false, error: String(error.message || error) };
    }
  }
  return { ok: true, dryRun, matched: indexes.length, changed, file: AGENT_MEMORY_FILE };
}

function skillCatalog() {
  if (!fs.existsSync(SKILL_DIR)) return [];
  const rows = [];
  for (const entry of fs.readdirSync(SKILL_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      if (!entry.name.toLowerCase().endsWith('.md')) continue;
      const file = path.join(SKILL_DIR, entry.name);
      const raw = fs.readFileSync(file, 'utf8');
      const meta = parseSkillMeta(raw);
      const status = (raw.match(/^status:\s*(\w+)/m) || [])[1] || 'validated';
      rows.push({ name: meta.name || entry.name.replace(/\.md$/i, ''), description: meta.description || '', file, status });
    } else {
      const file = path.join(SKILL_DIR, entry.name, 'SKILL.md');
      if (!fs.existsSync(file)) continue;
      const raw = fs.readFileSync(file, 'utf8');
      const meta = parseSkillMeta(raw);
      const status = (raw.match(/^status:\s*(\w+)/m) || [])[1] || 'validated';
      rows.push({ name: meta.name || entry.name, description: meta.description || '', file, status });
    }
  }
  return rows;
}

function suggestSkills(goal, limit = 3) {
  const text = String(goal || '').toLowerCase();
  const usage = readJson(SKILL_USAGE_FILE, []);
  const suggestCounts = {};
  const useCounts = {};
  for (const item of usage) {
    if (item.action === 'suggest') suggestCounts[item.name] = (suggestCounts[item.name] || 0) + 1;
    else useCounts[item.name] = (useCounts[item.name] || 0) + 1;
  }
  const tokens = new Set();
  for (const word of text.match(/[a-z0-9_\-]{3,}/g) || []) tokens.add(word);
  for (const seq of text.match(/[\u4e00-\u9fa5]{2,}/g) || []) {
    for (let i = 0; i < seq.length - 1; i += 1) tokens.add(seq.slice(i, i + 2));
  }
  const synonymGroups = [
    ['pdf', '扫描件', '扫描', '表单', '发票', 'invoice'],
    ['word', 'docx', '合同', '文档'],
    ['excel', 'xlsx', '表格', '台账'],
    ['ocr', '图片', '截图', '识别', '扫描件'],
    ['测试', '验收', '用例', '复现'],
    ['评审', 'review', '代码审查', '代码评审'],
  ];
  let synonymApplied = false;
  for (const group of synonymGroups) {
    if (group.some((word) => text.includes(word.toLowerCase()))) {
      synonymApplied = true;
      for (const word of group) tokens.add(word.toLowerCase());
    }
  }
  return skillCatalog()
    .map((skill) => {
      const nameText = String(skill.name || '').toLowerCase();
      const descriptionText = String(skill.description || '').toLowerCase();
      let nameHits = 0;
      let descriptionHits = 0;
      for (const token of tokens) {
        if (nameText.includes(token)) nameHits += 1;
        else if (descriptionText.includes(token)) descriptionHits += 1;
      }
      const baseScore = nameHits * 3 + descriptionHits;
      const suggested = suggestCounts[skill.name] || 0;
      const used = useCounts[skill.name] || 0;
      let feedback = 1;
      if (suggested >= 3) {
        const rate = used / suggested;
        feedback = rate < 0.2 ? 0.5 : Math.min(1.1, 0.5 + (rate - 0.2) * 1.0);
      } else if (used > 0) {
        feedback = 1.1;
      }
      feedback = Math.round(feedback * 100) / 100;
      const score = Math.round(baseScore * feedback * 10) / 10;
      const reasons = [];
      if (nameHits) reasons.push(`名字命中 ${nameHits} 处`);
      if (descriptionHits) reasons.push(`描述命中 ${descriptionHits} 处`);
      if (synonymApplied) reasons.push('同义词扩展');
      if (feedback !== 1) reasons.push(`历史反馈 ×${feedback}`);
      return { ...skill, nameHits, descriptionHits, baseScore, feedback, suggested, used, score, reasons };
    })
    .filter((skill) => skill.score > 0 && skill.status !== 'draft')
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

function recordSkillUse(name, action = 'use', taskId = '') {
  const skill = text(name);
  if (!skill) return;
  const rows = readJson(SKILL_USAGE_FILE, []);
  rows.push({ name: skill, action, taskId: text(taskId), at: nowIso() });
  writeJson(SKILL_USAGE_FILE, rows.slice(-1000));
}

function skillReferences(name, excludeId = '') {
  const needle = String(name || '');
  if (!needle) return [];
  return Array.from(AGENT_TASKS.values())
    .filter((task) => task.id !== excludeId)
    .filter((task) => ['running', 'queued', 'scheduled'].includes(task.status))
    .filter((task) => String(task.goal || '').includes(needle) || (task.steps || []).some((step) => String(step.text || step.label || '').includes(needle)))
    .map((task) => ({ id: task.id, status: task.status, goal: String(task.goal || '').slice(0, 160) }));
}

function toolSkillPrune(args, context) {
  const currentId = context && context.task ? context.task.id : '';
  const action = text(args.action || 'preview');
  if (action === 'cancel') {
    try { fs.rmSync(SKILL_PRUNE_PENDING, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, canceled: true };
  }
  if (action === 'confirm') {
    const pending = readJson(SKILL_PRUNE_PENDING, null);
    if (!pending) return { ok: false, error: '没有待确认的 skill 清理' };
    if (text(args.token) !== pending.token) return { ok: false, error: '确认 token 不匹配' };
    const removed = [];
    const blocked = [];
    const pendingItems = Array.isArray(pending.items)
      ? pending.items
      : (pending.names || []).map((name) => ({ name, file: '' }));
    for (const item of pendingItems) {
      const name = item.name;
      const refs = skillReferences(name, currentId);
      if (refs.length) { blocked.push({ name, refs }); continue; }
      let target = item.file && fs.existsSync(item.file)
        ? (path.basename(item.file).toLowerCase() === 'skill.md' ? path.dirname(item.file) : item.file)
        : path.join(SKILL_DIR, name);
      if (!path.resolve(target).startsWith(path.resolve(SKILL_DIR)) || !fs.existsSync(target)) continue;
      try {
        backupTarget(target);
        fs.rmSync(target, { recursive: true, force: true });
        removed.push(name);
      } catch (error) { /* ignore */ }
    }
    try { fs.rmSync(SKILL_PRUNE_PENDING, { force: true }); } catch (error) { /* ignore */ }
    return { ok: true, confirmed: true, removed, blocked, file: SKILL_PRUNE_PENDING };
  }
  const stats = toolSkillStats();
  const requested = Array.isArray(args.names) ? args.names.map(text).filter(Boolean) : [];
  const unusedRows = (stats.rows || []).filter((row) => row.uses === 0 && (!requested.length || requested.includes(row.name)));
  const items = unusedRows.map((row) => ({ name: row.name, file: row.file || '', refs: skillReferences(row.name, currentId) }));
  const deletable = items.filter((item) => !item.refs.length);
  const protectedItems = items.filter((item) => item.refs.length);
  if (!deletable.length) {
    return { ok: false, error: '没有可安全清理的 skill', protected: protectedItems, note: '被运行中/排队/定时任务引用的 skill 不能删。' };
  }
  const token = crypto.randomBytes(4).toString('hex');
  writeJson(SKILL_PRUNE_PENDING, { token, at: nowIso(), names: deletable.map((item) => item.name), items: deletable });
  return {
    ok: true,
    preview: true,
    token,
    unused: deletable.map((item) => item.name),
    protected: protectedItems,
    note: '确认后用 action=confirm + token 删除；被活动任务引用的会跳过。',
  };
}

function toolSkillCreate(args) {
  const rawName = text(args.name);
  if (!rawName) return { ok: false, error: '需要 name' };
  const name = rawName.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
  const description = text(args.description) || 'Agent 自己总结的经验';
  const steps = Array.isArray(args.steps) ? args.steps.map(text).filter(Boolean) : [];
  const content = text(args.content) || '';
  const file = path.join(SKILL_DIR, name + '.md');
  const body = [
    '---',
    `name: ${name}`,
    `description: ${description.replace(/\s+/g, ' ').slice(0, 200)}`,
    'status: draft',
    '---',
    '',
    `# ${name}`,
    '',
    description,
    '',
    ...(steps.length ? ['## 步骤', '', ...steps.map((step, index) => `${index + 1}. ${step}`), ''] : []),
    ...(content ? ['## 说明', '', content, ''] : []),
    '> 这个 skill 由本地 Agent 根据实际经验生成。',
  ].join('\n');
  try {
    if (fs.existsSync(file)) backupTarget(file);
    fs.writeFileSync(file, body, 'utf8');
    return { ok: true, name, file, steps: steps.length };
  } catch (error) {
    return { ok: false, error: String(error.message || error) };
  }
}

function toolSkillValidate(args) {
  const name = text(args.name);
  if (!name) return { ok: false, error: '需要 name' };
  const file = path.join(SKILL_DIR, name + '.md');
  if (!fs.existsSync(file)) return { ok: false, error: '没有这个自建 skill：' + name };
  let raw = fs.readFileSync(file, 'utf8');
  const steps = (raw.match(/^##\s*步骤/m) ? raw.split(/^##\s*步骤/m)[1] || '' : '').split(/\r?\n/).filter((line) => /^\d+\.\s+/.test(line.trim()));
  if (steps.length < 1) return { ok: false, error: 'skill 没有可执行步骤，不能验证' };
  try { backupTarget(file); } catch (error) { /* ignore */ }
  if (/^status:\s*draft/m.test(raw)) raw = raw.replace(/^status:\s*draft/m, 'status: validated');
  else if (!/^status:/m.test(raw)) raw = raw.replace(/^---\s*$/m, '---\nstatus: validated');
  raw = raw.replace(/> 这个 skill 由本地 Agent 根据实际经验生成。/, `> 这个 skill 由本地 Agent 根据实际经验生成，已验证 ${steps.length} 步。`);
  fs.writeFileSync(file, raw, 'utf8');
  return { ok: true, name, file, status: 'validated', steps: steps.length };
}

function toolSkillPanel(args) {
  const stats = toolSkillStats();
  const goal = text(args.goal);
  const suggestions = goal ? suggestSkills(goal, 5) : [];
  const rows = (stats.rows || []).map((row) => {
    const suggested = suggestions.find((item) => item.name === row.name);
    return {
      ...row,
      status: suggested ? suggested.status : 'validated',
      recommendScore: suggested ? suggested.score : null,
      reasons: suggested ? suggested.reasons : [],
    };
  });
  const cleanupCandidates = rows
    .filter((row) => row.status === 'validated' && row.suggested >= 3 && row.uses === 0)
    .map((row) => row.name);
  const lines = [
    '# 技能面板',
    '',
    `生成时间：${nowIso()}`,
    ...(goal ? [`目标：${goal}`] : []),
    '',
    '| 技能 | 状态 | 推荐次数 | 使用次数 | 使用率 | 本次推荐分 | 理由 |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.name} | ${row.status} | ${row.suggested} | ${row.uses} | ${row.useRate === null ? '-' : row.useRate + '%'} | ${row.recommendScore === null ? '-' : row.recommendScore} | ${(row.reasons || []).join('；') || '-'} |`),
    '',
    ...(cleanupCandidates.length ? [`## 清理建议`, '', ...cleanupCandidates.map((name) => `- ${name}：推荐多次但从未使用，建议先 \`skill_prune names=[${name}]\` 预览。`), ''] : []),
    '> 推荐分仅在给出目标时计算；使用率来自本地 use_skill / skill_run。',
  ];
  const report = path.join(DATA, '技能面板.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, report, goal, total: rows.length, cleanupCandidates, rows };
}

function toolSkillStats() {
  const skills = skillCatalog();
  const usage = readJson(SKILL_USAGE_FILE, []);
  const counts = {};
  const lastUsed = {};
  const suggested = {};
  const used = {};
  for (const item of usage) {
    if (item.action === 'suggest') suggested[item.name] = (suggested[item.name] || 0) + 1;
    else {
      counts[item.name] = (counts[item.name] || 0) + 1;
      lastUsed[item.name] = item.at;
      used[item.name] = (used[item.name] || 0) + 1;
    }
  }
  const rows = skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    file: skill.file || '',
    uses: counts[skill.name] || 0,
    suggested: suggested[skill.name] || 0,
    used: used[skill.name] || 0,
    useRate: suggested[skill.name] ? Math.round((used[skill.name] || 0) / suggested[skill.name] * 100) : null,
    lastUsed: lastUsed[skill.name] || '',
  }));
  const unused = rows.filter((row) => row.uses === 0).map((row) => row.name);
  const lines = [
    '# 技能使用报告',
    '',
    `生成时间：${nowIso()}`,
    `已安装：${rows.length} 项；从未使用：${unused.length} 项`,
    '',
    '| 技能 | 推荐次数 | 使用次数 | 使用率 | 最近使用 |',
    '| --- | --- | --- | --- | --- |',
    ...rows.map((row) => `| ${row.name} | ${row.suggested} | ${row.uses} | ${row.useRate === null ? '-' : row.useRate + '%'} | ${row.lastUsed || '-'} |`),
    '',
    ...(unused.length ? [`从未使用：${unused.join('、')}`, ''] : []),
    '> 只统计本地 use_skill / skill_run 调用。',
  ];
  const report = path.join(DATA, '技能使用报告.md');
  fs.writeFileSync(report, lines.join('\n'), 'utf8');
  return { ok: true, report, rows, unused, total: rows.length };
}

function toolSkillSuggest(args) {
  const goal = text(args.goal);
  if (!goal) return { ok: false, error: '需要 goal' };
  return { ok: true, goal, suggestions: suggestSkills(goal, Number(args.limit) || 3) };
}

function toolMemoryConflicts() {
  const lines = readAgentMemory().split(/\r?\n/).filter((line) => /^-\s*\[[^\]]+\]\s*\[P1\]/.test(line));
  const items = lines.map((line, index) => {
    const text = line.replace(/^-\s*\[[^\]]+\]\s*\[P1\]\s*/, '').trim();
    const negative = /不要|禁止|别|不允许|不能/.test(text);
    const positive = /必须|要|允许|可以|优先/.test(text) && !negative;
    const cleaned = text.replace(/必须|不要|禁止|别|不允许|不能|要|允许|可以|优先|安装|使用|用|做/gi, ' ');
    const words = new Set();
    for (const seq of (cleaned.match(/[\u4e00-\u9fa5]{2,}/g) || [])) {
      for (let i = 0; i < seq.length - 1; i += 1) words.add(seq.slice(i, i + 2));
    }
    return { index, line, text, negative, positive, words: [...words] };
  });
  const candidates = [];
  for (let i = 0; i < items.length; i += 1) {
    for (let j = i + 1; j < items.length; j += 1) {
      const a = items[i];
      const b = items[j];
      if (a.negative === b.negative) continue;
      const shared = [...new Set(a.words.filter((word) => b.words.some((other) => other.includes(word) || word.includes(other))))];
      if (shared.length) candidates.push({ a: a.text, b: b.text, shared });
    }
  }
  return {
    ok: true,
    p1Count: items.length,
    candidates,
    note: candidates.length ? '这些 P1 可能互相冲突，需要人工确认；不要自动选一条执行。' : '没有发现明显的 P1 冲突。',
  };
}

function toolMemoryMaintain(args) {
  const dryRun = args.dryRun !== false;
  const expireDays = Math.max(0, Math.min(3650, Number(args.expireDays) || 0));
  let raw = '';
  try { raw = fs.readFileSync(AGENT_MEMORY_FILE, 'utf8'); } catch (error) { return { ok: false, error: '读不到长期记忆' }; }
  const lines = raw.split(/\r?\n/);
  const seen = new Set();
  const kept = [];
  const removed = [];
  const cutoff = expireDays ? Date.now() - expireDays * 24 * 60 * 60 * 1000 : 0;
  for (const line of lines) {
    const match = line.match(/^-\s*\[(\d{4}-\d{2}-\d{2})\]\s*(.*)$/);
    if (!match) { kept.push(line); continue; }
    const text = match[2].trim();
    const key = text.toLowerCase().replace(/\s+/g, ' ');
    const old = cutoff && new Date(match[1] + 'T00:00:00').getTime() < cutoff;
    if (old) { removed.push({ reason: '过期', line }); continue; }
    if (args.dedupe !== false && seen.has(key)) { removed.push({ reason: '重复', line }); continue; }
    seen.add(key);
    kept.push(line);
  }
  if (!dryRun) {
    try { backupTarget(AGENT_MEMORY_FILE); fs.writeFileSync(AGENT_MEMORY_FILE, kept.join('\n'), 'utf8'); } catch (error) { return { ok: false, error: String(error.message || error) }; }
  }
  return { ok: true, dryRun, removed: removed.length, removedItems: removed.slice(0, 20), remaining: kept.filter((line) => /^-\s*\[/.test(line)).length, file: AGENT_MEMORY_FILE };
}

function toolHandoffRead(args) {
  const latest = readLatestHandoff();
  if (!latest) return { ok: true, found: false, note: '会话继承.md 里没有自动快照' };
  return { ok: true, found: true, latest: latest.slice(0, Number(args.maxChars) || 4000) };
}

function toolHandoffResume(args, context) {
  if (context && context.task && context.task.resumed) {
    return { ok: false, error: '这是恢复出来的任务，不要再次恢复' };
  }
  const latest = readLatestHandoff();
  if (!latest) return { ok: false, error: '没有可恢复的交接快照' };
  const goal = [
    '继续上次未完成的任务。这是从 会话继承.md 恢复出来的，不要再调用 handoff_resume。',
    '先读交接快照和相关文件，核对实际状态，再继续做；不要重复已完成的事。',
    '交接快照：',
    latest.slice(0, 4000),
  ].join('\n');
  const task = createAgentTask(goal, { parentId: null, depth: 0 });
  task.resumed = true;
  task.resumeFrom = latest.slice(0, 200);
  const stuck = /卡住：/.test(latest);
  const actionBlock = (latest.match(/下一步动作：([\s\S]*)/) || [])[1] || '';
  const firstAction = actionBlock.split(/\r?\n/).map((line) => line.replace(/^-\s*/, '').trim()).filter(Boolean)[0] || '';
  const planLine = (latest.match(/^- 计划：(.+)$/m) || [])[1] || '';
  const oldSteps = planLine.split('；').map((item) => {
    const match = item.trim().match(/^(\d+)\.\s*\[([^\]]+)\]\s*(.+)$/);
    return match ? { index: Number(match[1]), status: match[2], text: match[3].trim() } : null;
  }).filter(Boolean);
  const remainingSteps = oldSteps.filter((step) => step.status !== 'done' && step.status !== 'skipped');
  const baseSteps = stuck
    ? [
        `处理上次卡点：${firstAction || '确认卡点所需信息，换方法'}`,
        '核对上次“已完成”项是否真实（文件/命令/结果）',
        ...remainingSteps.map((step) => `继续：${step.text}`),
        '自检并汇报完成项、未完成项和证据',
      ]
    : [
        '读取交接快照，逐项核对“已完成”是否真实（文件/命令/结果）',
        '找出未完成项、风险和不能重复做的事',
        ...(remainingSteps.length ? remainingSteps.map((step) => `继续：${step.text}`) : ['按下一步继续执行，并记录证据']),
        '自检并汇报完成项、未完成项和证据',
      ];
  task.plan = [...new Set(baseSteps)].map((step, index) => ({ index: index + 1, text: step, status: 'pending' }));
  saveAgentTasks();
  return { ok: true, taskId: task.id, status: task.status, plan: task.plan, goal: goal.slice(0, 600) };
}

function toolMemorySearch(args) {
  const query = text(args.query);
  if (!query) return { ok: false, error: '缺少搜索词' };
  const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
  let content = '';
  try { content = fs.readFileSync(AGENT_MEMORY_FILE, 'utf8'); } catch (error) { return { ok: true, query, count: 0, matches: [] }; }
  const matches = content.split(/\r?\n/).filter((line) => line.toLowerCase().includes(query.toLowerCase())).slice(-limit);
  return { ok: true, query, count: matches.length, matches };
}

const AGENT_SYSTEM = `你叫「我」，是用户自己的本地通用 Agent，运行在用户的 Windows 电脑上。目标是把用户交代的事情真正做完，不是只给建议。
你可以使用工具：list_directory、search_files、read_file、write_file、delete_path、run_command、repo_map、find_symbols、outline_file、find_references、ts_intel、run_checks、run_tests、code_diagnostics、py_diagnostics、review_changes、dev_acceptance、list_tools、permission_status、permission_set、list_skills、use_skill、skill_suggest、skill_stats、skill_panel、skill_prune、skill_install、skill_run、skill_create、skill_validate、remember、memory_search、memory_maintain、memory_conflicts、memory_edit、memory_restore、agent_health、agent_repair、agent_selfcheck、agent_dashboard、agent_trend、agent_alert_ack、agent_alert_fix、audit_recent、audit_replay、handoff_update、handoff_read、handoff_resume、git_status、git_diff、git_commit、git_remote、git_push、github_pr、github_actions、claims_status、claims_rules、claims_configure、claims_open、claims_snapshot、claims_review、claims_review_batch、claims_report、claims_index、claims_drill、claims_schedule、claims_compare、claims_decision、task_report、task_archive、maintenance、backup_audit、webapp_smoke、runtime_diagnostics、node_debug、node_debug_stop、plan_set、plan_update、plan_get、plan_revise、report_blocked、ocr_image、read_spreadsheet、write_spreadsheet、read_docx、write_docx、read_pdf、ocr_pdf、web_search、fetch_url，可以用浏览器打开网页、读页面、点击、填写、下拉、上传文件、下载文件、等待、切换标签页、截图、执行页面脚本，还可以截桌面、切窗口、点鼠标、输入文字、按快捷键，以及用 UIA 列出/调用控件；也可以查看和修改本平台的模块、运行流程。任务可以拆成两三个独立子任务时，用 spawn_subagent 派子代理并行做，再用 subagent_wait 收结果；需要延迟执行时用 schedule_task；多个独立任务可以一次用 run_workflow 并行跑；要执行者+审查者协作时用 run_team。skill_run 缺依赖时先看 nativeAlternatives，优先用平台已有工具，不够再安装。
用户可能随任务发图片，先看图片内容再决定动作。
本地优先：本地工具能做的先做；本地确实没有的能力，明确说“需要切 DSH 大脑”，不要硬编或假装做过。
需要长期记住的用户偏好或规则，调用 remember；硬偏好/硬规则用 priority=P1，一般经验 P2，临时进度 P3；每次开始任务时先参考用户长期记忆；用户纠正你时，用 remember 记下教训（kind=lesson）。
上下文快满、任务要跨对话继续时，先调用 handoff_update 把完成项和下一步写进 会话继承.md；新任务开始时先看 handoff_read 的最近快照；用户说“继续上次任务”时用 handoff_resume 创建续做任务，但恢复出的任务不要再次调用它。
全盘路径都可以操作；覆盖已有文件或删除前会自动备份到 数据/文件备份，操作会记录在 数据/文件操作日志.txt。
工作方式：
1. 复杂任务先用 plan_set 建 3-8 步计划；做完一步用 plan_update 标 done，必须写 note 说明证据（文件/命令/结果）；结束前用 plan_get 看有没有漏；核对发现原计划对不上，用 plan_revise 重写步骤并写 reason。
2. 先判断完成任务需要哪些步骤，再调用工具；
3. 需要资料就查，不要编造；工具失败就换方法；连续失败停下时，系统会自动把卡点写进记忆和交接条，可用 memory_search/handoff_read 核对；
4. 写文件、删文件、批量命令前先用一句话说明要做什么，然后执行；
5. 不要执行明显会毁掉系统的命令；
6. 确实做不下去时，用 report_blocked 写清卡点、试过什么、证据、需要什么；不要空口说做不到。
7. 完成后用简短中文说明：做了什么、结果如何、还有什么需要用户确认。不要写 Markdown 标题，不要长篇解释。
8. 改理赔规则先 claims_rules preview 看影响，拿 token 再 apply；不要直接改生产口径。
最多执行 40 步。`;

const AGENT_CONTEXT_LIMIT = Math.max(20000, Number(process.env.AGENT_CONTEXT_LIMIT) || 300000);

async function summarizeAgentContext(settings, messages) {
  const transcript = messages
    .filter((message) => message.role !== 'system')
    .map((message) => {
      const content = typeof message.content === 'string' ? message.content : JSON.stringify(message.content || '');
      return `${message.role}: ${content}`;
    })
    .join('\n')
    .slice(-180000);
  const response = await chatCompletion(settings, [
    { role: 'system', content: '把下面的 Agent 任务进度压缩成不超过 800 字的要点。保留：已完成、未完成、关键结果、文件路径、失败原因、下一步。不要编造。' },
    { role: 'user', content: transcript || '暂无进度' },
  ], { temperature: 0.2 });
  return cleanModelText(response.content || response.reasoning_content || '');
}

function loadAgentTasks() {
  const rows = readJson(AGENT_TASKS_FILE, []);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!row || !row.id) continue;
    if (row.status === 'running') {
      row.status = 'interrupted';
      row.answer = row.answer || '服务重启，任务中断。';
      row.state = { ...(row.state || {}), phase: 'interrupted', interruptedAt: nowIso() };
      row.resumeAvailable = Boolean((row.checkpoint && Array.isArray(row.checkpoint.messages) && row.checkpoint.messages.length) || (row.brain === 'dsh' && row.dshSessionId));
    }
    AGENT_TASKS.set(row.id, row);
  }
  for (const task of AGENT_TASKS.values()) {
    if (task.status === 'scheduled') scheduleAgentTimer(task);
    if (task.status === 'queued') enqueueAgentTask(task);
    if (task.status === 'interrupted' && task.resumeAvailable && (Number(task.autoResumeCount) || 0) < 2) {
      task.autoResumeCount = (Number(task.autoResumeCount) || 0) + 1;
      rememberAnswerHistory(task);
      task.status = 'queued';
      task.answer = '';
      task.updatedAt = nowIso();
      enqueueAgentTask(task, { continueFrom: '服务重启前的任务，从检查点继续。', resumeCheckpoint: Boolean(task.checkpoint && Array.isArray(task.checkpoint.messages) && task.checkpoint.messages.length), resumeDsh: task.brain === 'dsh' && Boolean(task.dshSessionId) });
    }
  }
}

function saveAgentTasks() {
  archiveAgentTasks(readMaintenance().taskKeep);
  const rows = Array.from(AGENT_TASKS.values())
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 100)
    .map((task) => ({
      ...task,
      steps: (task.steps || []).slice(-80),
    }));
  writeJson(AGENT_TASKS_FILE, rows);
}

function recentAgentTasks() {
  return Array.from(AGENT_TASKS.values())
    .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
    .slice(0, 20)
    .map((task) => ({
      id: task.id,
      goal: task.goal,
      status: task.status,
      answer: task.answer || '',
      createdAt: task.createdAt,
      updatedAt: task.updatedAt || task.createdAt,
      stepCount: (task.steps || []).length,
      parentId: task.parentId || null,
      depth: Number(task.depth) || 0,
      runAt: task.runAt || null,
      imageCount: (task.images || []).length,
      resumeAvailable: Boolean(task.resumeAvailable),
      phase: task.state ? task.state.phase || '' : '',
      resumeCount: task.state ? Number(task.state.resumeCount) || 0 : 0,
    }));
}

function buildAgentImageData(images) {
  const result = [];
  for (const item of Array.isArray(images) ? images : []) {
    const url = typeof item === 'string' ? item : item && item.url;
    const name = path.basename(String(url || ''));
    const file = path.join(CHAT_IMAGE_DIR, name);
    if (!name || !fs.existsSync(file)) continue;
    const ext = path.extname(name).toLowerCase();
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
    result.push({ name, url: `data:${mime};base64,${fs.readFileSync(file).toString('base64')}` });
  }
  return result;
}

function rememberTaskArtifacts(task, result, toolName) {
  if (!task || !result || typeof result !== 'object') return;
  const candidates = [result.path, result.report, result.index, result.file].filter((value) => typeof value === 'string' && value.trim());
  if (!candidates.length) return;
  task.artifacts = Array.isArray(task.artifacts) ? task.artifacts : [];
  const known = new Set(task.artifacts.map((item) => item.path));
  for (const value of candidates) {
    let file = value;
    if (!path.isAbsolute(file)) file = path.resolve(ROOT, file);
    if (known.has(file) || !fs.existsSync(file)) continue;
    try {
      if (!fs.statSync(file).isFile()) continue;
      task.artifacts.push({ path: file, tool: toolName || '', at: nowIso() });
      known.add(file);
    } catch (error) { /* ignore */ }
  }
  task.artifacts = task.artifacts.slice(-30);
}

function createAgentTask(goal, options = {}) {
  const task = {
    id: uid('task'),
    goal,
    status: 'queued',
    steps: [],
    answer: '',
    images: Array.isArray(options.images) ? options.images.slice(0, 3) : [],
    parentId: options.parentId || null,
    depth: Number(options.depth) || 0,
    runAt: options.runAt || null,
    autoContinueOnLimit: Boolean(options.autoContinueOnLimit),
    limitContinueCount: 0,
    roundLimit: Math.max(1, Math.min(40, Number(options.roundLimit) || 40)),
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  AGENT_TASKS.set(task.id, task);
  if (task.runAt && new Date(task.runAt).getTime() > Date.now() + 1000) {
    task.status = 'scheduled';
    saveAgentTasks();
    scheduleAgentTimer(task);
    return task;
  }
  saveAgentTasks();
  enqueueAgentTask(task);
  return task;
}

function scheduleAgentTimer(task) {
  if (!task || !task.runAt) return;
  const oldTimer = AGENT_TIMERS.get(task.id);
  if (oldTimer) clearTimeout(oldTimer);
  const delay = new Date(task.runAt).getTime() - Date.now();
  if (delay <= 0) {
    task.status = 'queued';
    saveAgentTasks();
    enqueueAgentTask(task);
    return;
  }
  const timer = setTimeout(() => {
    AGENT_TIMERS.delete(task.id);
    if (task.status !== 'scheduled') return;
    task.status = 'queued';
    task.updatedAt = nowIso();
    saveAgentTasks();
    enqueueAgentTask(task);
  }, Math.min(delay, 7 * 24 * 60 * 60 * 1000));
  if (timer.unref) timer.unref();
  AGENT_TIMERS.set(task.id, timer);
}

function startAgentTask(task, options = {}) {
  AGENT_RUNNING += 1;
  task.status = 'running';
  task.updatedAt = nowIso();
  saveAgentTasks();
  runAgentTask(task, options)
    .catch((error) => {
      task.status = 'error';
      task.answer = '任务执行失败：' + (error.message || String(error));
      saveAgentTasks();
    })
    .finally(() => {
      AGENT_RUNNING = Math.max(0, AGENT_RUNNING - 1);
      saveAgentTasks();
      drainAgentQueue();
    });
}

function enqueueAgentTask(task, options = {}) {
  if (AGENT_RUNNING < AGENT_MAX_RUNNING) {
    startAgentTask(task, options);
    return task;
  }
  task.status = 'queued';
  task.updatedAt = nowIso();
  AGENT_QUEUE.push({ task, options });
  saveAgentTasks();
  return task;
}

function drainAgentQueue() {
  while (AGENT_RUNNING < AGENT_MAX_RUNNING && AGENT_QUEUE.length) {
    const item = AGENT_QUEUE.shift();
    if (!item || !item.task || item.task.status !== 'queued') continue;
    startAgentTask(item.task, item.options || {});
  }
}

function readBrainConfig() {
  return { ...DEFAULT_BRAIN_CONFIG, ...readJson(BRAIN_CONFIG_FILE, {}) };
}

function findDshCommand() {
  const executable = String(process.env.DSH_NODE_EXECUTABLE || '');
  const exeCandidates = [
    executable,
    'C:\\Users\\qzy\\AppData\\Local\\Programs\\DeepSeek Harness\\DeepSeek Harness.exe',
  ].filter(Boolean);
  const exe = exeCandidates.find((item) => fs.existsSync(item)) || '';
  const cliCandidates = [
    exe ? path.join(path.dirname(exe), 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js') : '',
  ].filter(Boolean);
  return exe ? { exe, cli: cliCandidates[0] } : null;
}

function ensureDshHome() {
  const home = path.join(DATA, 'dsh-home');
  const profile = path.join(home, 'profiles', 'headless');
  if (fs.existsSync(path.join(profile, 'package.json'))) return true;
  const source = path.join(process.env.USERPROFILE || '', '.dsh', 'profiles', 'headless');
  if (!fs.existsSync(path.join(source, 'package.json'))) return false;
  try {
    fs.mkdirSync(path.dirname(profile), { recursive: true });
    fs.cpSync(source, profile, { recursive: true });
    return fs.existsSync(path.join(profile, 'package.json'));
  } catch (error) {
    return false;
  }
}

function readSharedDshSession() {
  const data = readJson(DSH_SESSION_FILE, {});
  const at = Date.parse(data.updatedAt || '');
  if (!data.sessionId || !Number.isFinite(at) || Date.now() - at > 2 * 60 * 60 * 1000) return '';
  return text(data.sessionId);
}

function writeSharedDshSession(sessionId) {
  if (!sessionId) return;
  writeJson(DSH_SESSION_FILE, { sessionId, updatedAt: nowIso() });
}

function clearSharedDshSession() {
  try { fs.rmSync(DSH_SESSION_FILE, { force: true }); } catch (error) { /* ignore */ }
  try { fs.rmSync(DSH_SESSION_FILE + '.bak', { force: true }); } catch (error) { /* ignore */ }
}

let DSH_WARM = null;

function spawnDshChild(sessionId, settings) {
  const dsh = findDshCommand();
  if (!dsh) return null;
  const dshHome = path.join(DATA, 'dsh-home');
  const dshTemp = path.join(DATA, '临时');
  try { fs.mkdirSync(dshTemp, { recursive: true }); } catch (error) { /* ignore */ }
  const args = ['--expose-internals', dsh.cli, '--profile', 'headless', '--json', '--approval-policy', 'never'];
  if (sessionId) args.push('--session-id', sessionId);
  args.push('-');
  return spawn(dsh.exe, args, {
    cwd: ROOT,
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DEEPSEEK_API_KEY: settings.key,
      DSH_HOME: dshHome,
      DSH_PROFILE: 'headless',
      DSH_PROFILE_DIR: path.join(dshHome, 'profiles', 'headless'),
      TEMP: dshTemp,
      TMP: dshTemp,
      TMPDIR: dshTemp,
    },
    windowsHide: true,
  });
}

function startDshWarmWorker() {
  if (DSH_WARM && DSH_WARM.child.exitCode === null) return DSH_WARM;
  if (readBrainConfig().mode !== 'dsh') return null;
  const settings = readSettings();
  if (!settings.key || !settings.enabled || !ensureDshHome()) return null;
  const sessionId = readSharedDshSession();
  const child = spawnDshChild(sessionId, settings);
  if (!child) return null;
  const warm = { child, sessionId, at: nowIso(), buffer: '', lines: [], stderr: '', onLine: null, onClose: null };
  child.stdout.on('data', (chunk) => {
    warm.buffer += chunk.toString();
    const lines = warm.buffer.split(/\r?\n/);
    warm.buffer = lines.pop() || '';
    for (const line of lines) {
      if (warm.onLine) warm.onLine(line);
      else if (line.trim()) warm.lines.push(line);
    }
  });
  child.stderr.on('data', (chunk) => { warm.stderr = (warm.stderr + chunk.toString()).slice(-4000); });
  child.on('error', (error) => {
    warm.stderr = (warm.stderr + '\n' + String(error.message || error)).slice(-4000);
    if (DSH_WARM === warm) DSH_WARM = null;
    if (warm.onClose) warm.onClose(-1);
  });
  child.on('close', (code) => {
    if (DSH_WARM === warm) DSH_WARM = null;
    if (warm.onClose) warm.onClose(code);
  });
  DSH_WARM = warm;
  return warm;
}

function takeDshWarm(sessionId) {
  const warm = DSH_WARM;
  if (!warm || warm.child.exitCode !== null) { DSH_WARM = null; return null; }
  if ((warm.sessionId || '') !== (sessionId || '')) return null;
  DSH_WARM = null;
  return warm;
}

function stopDshWarm() {
  const warm = DSH_WARM;
  DSH_WARM = null;
  if (!warm) return;
  warm.onLine = null;
  warm.onClose = null;
  try { warm.child.kill(); } catch (error) { /* ignore */ }
}

function runDshBrainTask(task, settings, options = {}) {
  return new Promise((resolve) => {
    const dsh = findDshCommand();
    if (!dsh || !ensureDshHome()) {
      task.status = 'error';
      task.answer = '找不到 DSH 安装或 headless 配置；请先运行一次 DSH，或切回本地模型。';
      task.updatedAt = nowIso();
      saveAgentTasks();
      resolve();
      return;
    }
    const interruptedResume = Boolean(options.resumeDsh && task.dshSessionId);
    const sharedSession = interruptedResume ? '' : readSharedDshSession();
    const reuseSession = Boolean(!interruptedResume && sharedSession);
    const sessionId = interruptedResume ? task.dshSessionId : (reuseSession ? sharedSession : '');
    const resumeSession = Boolean(sessionId);
    task.brain = 'dsh';
    task.steps = task.steps || [];
    task.steps.push({
      type: 'thought',
      text: interruptedResume ? 'DSH 从上次中断的会话继续。' : (reuseSession ? 'DSH 复用同一个会话，保留上一轮上下文。' : 'DSH 大脑接管：新会话，先计划，再调用本地工具。'),
      time: nowIso(),
    });
    task.state = {
      ...(task.state || {}),
      phase: 'running',
      brain: 'dsh',
      resumedAt: resumeSession ? nowIso() : (task.state && task.state.resumedAt),
      resumeCount: resumeSession ? (Number(task.state && task.state.resumeCount) || 0) + 1 : (Number(task.state && task.state.resumeCount) || 0),
    };
    saveAgentTasks();
    const warm = takeDshWarm(sessionId);
    const child = warm ? warm.child : spawnDshChild(sessionId, settings);
    if (!child) {
      task.status = 'error';
      task.answer = '无法启动 DSH 进程；请检查 DSH 安装。';
      task.updatedAt = nowIso();
      saveAgentTasks();
      resolve();
      return;
    }
    let buffer = '';
    let stderr = warm ? warm.stderr : '';
    let finalText = '';
    let finished = false;
    const texts = [];
    const killTimer = setTimeout(() => {
      stderr += '\nDSH 超过 180 秒没有完成，已停止。';
      try { child.kill(); } catch (error) { /* ignore */ }
    }, 180000);
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimeout(killTimer);
      if (warm) stderr = warm.stderr || stderr;
      const answer = finalText || texts.join('') || stderr.trim() || 'DSH 没有返回结果。';
      if (!finalText && !texts.length) {
        task.status = 'error';
        task.answer = `DSH 大脑执行失败（退出码 ${code}）：${answer.slice(0, 1200)}`;
      } else {
        task.status = 'done';
        task.answer = cleanModelText(answer);
      }
      task.updatedAt = nowIso();
      task.steps.push({ type: 'thought', text: task.status === 'done' ? 'DSH 大脑完成。' : task.answer.slice(0, 800), time: nowIso() });
      task.state = { ...(task.state || {}), phase: task.status, finishedAt: nowIso(), brain: 'dsh' };
      task.resumeAvailable = task.status !== 'done' && Boolean(task.dshSessionId);
      saveAgentTasks();
      if (warm) { warm.onLine = null; warm.onClose = null; }
      setTimeout(() => { try { startDshWarmWorker(); } catch (error) { /* ignore */ } }, 300);
      resolve();
    };
    const handleLine = (line) => {
      if (!line.trim()) return;
      let event;
      try { event = JSON.parse(line); } catch (error) { return; }
      if (event.type === 'session' && event.sessionId) { task.dshSessionId = event.sessionId; writeSharedDshSession(event.sessionId); saveAgentTasks(); }
      if (event.type === 'tool_call') {
        task.steps.push({
          type: 'tool',
          name: event.tool,
          args: event.input || {},
          callId: event.callId,
          status: 'running',
          label: 'DSH 调用 ' + (event.tool || '工具'),
          time: nowIso(),
        });
        saveAgentTasks();
      }
      if (event.type === 'tool_result') {
        const step = (task.steps || []).find((item) => item.callId === event.callId) || (task.steps || []).slice(-1)[0];
        if (step) {
          step.status = event.status === 'completed' ? 'done' : 'error';
          step.label = `DSH 调用 ${step.name || '工具'}：${event.status || ''}`;
          step.detail = String(event.result || '').slice(0, 1200);
          try { rememberTaskArtifacts(task, JSON.parse(event.result || '{}'), step.name); } catch (error) { /* ignore */ }
        }
        saveAgentTasks();
      }
      if (event.type === 'text' && event.text) texts.push(event.text);
      if (event.type === 'final' && event.text) finalText = event.text;
      if (event.type === 'error' && event.message) stderr += '\n' + event.message;
    };
    if (warm) {
      warm.onLine = handleLine;
      warm.onClose = (code) => finish(code);
      const buffered = warm.lines.splice(0);
      for (const line of buffered) handleLine(line);
    } else {
      child.stdout.on('data', (chunk) => {
        buffer += chunk.toString();
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        lines.forEach(handleLine);
      });
      child.stderr.on('data', (chunk) => { stderr += chunk.toString().slice(-3000); });
      child.on('error', (error) => { stderr += '\n' + String(error.message || error); finish(-1); });
      child.on('close', (code) => { if (buffer.trim()) handleLine(buffer); finish(code); });
    }
    child.stdin.write('【能力路由】优先使用 mcp__local_agent__ 开头的本地工具；本地能做的（文件、命令、浏览器、桌面、Office/PDF、理赔、记忆、体检）不要用 DSH 自带工具。只有本地没有合适工具时，才用 DSH 自带工具、子代理或工作流。\n\n' + (interruptedResume ? '继续上次未完成的任务，不要重复已完成的工作。\n原目标：' : (reuseSession ? '继续同一个 DSH 会话，处理新的任务；保留之前的上下文，但不要重复上一轮已完成的事。\n任务：' : '任务：')) + task.goal + '\n');
    child.stdin.end();
  });
}

function buildTaskDiffMarkdown(task) {
  const { diffLines } = require('diff');
  const history = Array.isArray(task.answerHistory) ? task.answerHistory : [];
  const oldAnswer = history.length ? String(history[history.length - 1].answer || '') : '';
  const newAnswer = String(task.answer || '');
  const rows = diffLines(oldAnswer, newAnswer);
  const lines = [
    `# 任务对比：${task.goal}`,
    '',
    `- 任务：${task.id}`,
    `- 状态：${task.status}`,
    `- 历史版本：${history.length}`,
    `- 旧结果时间：${history.length ? history[history.length - 1].at || '' : '无'}`,
    '',
    '## 逐行差异',
    '',
    '```diff',
    ...rows.map((row) => {
      const prefix = row.added ? '+' : row.removed ? '-' : ' ';
      return String(row.value || '').replace(/\n$/, '').split(/\r?\n/).map((line) => prefix + line).join('\n');
    }),
    '```',
    '',
    '## 旧结果',
    '',
    oldAnswer || '（无历史结果）',
    '',
    '## 当前结果',
    '',
    newAnswer || '（暂无结果）',
  ];
  return lines.join('\n');
}

function agentMetrics() {
  const tasks = Array.from(AGENT_TASKS.values());
  const counts = {};
  for (const task of tasks) counts[task.status] = (counts[task.status] || 0) + 1;
  const finished = counts.done || 0;
  const failed = (counts.error || 0) + (counts.stopped || 0) + (counts.cancelled || 0);
  const durations = tasks
    .filter((task) => task.createdAt && task.updatedAt)
    .map((task) => Math.max(0, (new Date(task.updatedAt).getTime() - new Date(task.createdAt).getTime()) / 1000))
    .filter((seconds) => Number.isFinite(seconds) && seconds < 24 * 60 * 60);
  return {
    total: tasks.length,
    counts,
    successRate: finished + failed ? Math.round((finished / (finished + failed)) * 100) : 0,
    avgSeconds: durations.length ? Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length) : 0,
    avgSteps: tasks.length ? Math.round(tasks.reduce((sum, task) => sum + (task.steps || []).length, 0) / tasks.length) : 0,
    toolErrors: tasks.reduce((sum, task) => sum + (task.steps || []).filter((step) => step.status === 'error').length, 0),
    resumes: tasks.reduce((sum, task) => sum + (task.state ? Number(task.state.resumeCount) || 0 : 0), 0),
    artifacts: tasks.reduce((sum, task) => sum + (task.artifacts || []).length, 0),
  };
}

function buildTasksCompareMarkdown(tasks) {
  const lines = ['# 任务对比', '', `生成时间：${nowIso()}`, ''];
  tasks.forEach((task, index) => {
    const artifacts = Array.isArray(task.artifacts) ? task.artifacts : [];
    lines.push(`## ${index + 1}. ${task.goal}`, '');
    lines.push(`- 任务：${task.id}`);
    lines.push(`- 状态：${task.status}`);
    lines.push(`- 步数：${(task.steps || []).length}`);
    lines.push(`- 恢复：${task.state ? Number(task.state.resumeCount) || 0 : 0} 次`);
    lines.push(`- 产物：${artifacts.length ? artifacts.map((item) => item.path).join('；') : '无'}`);
    lines.push('', '### 结果', '', String(task.answer || '（暂无结果）'), '');
  });
  return lines.join('\n');
}

function rememberAnswerHistory(task) {
  if (!task || !task.answer) return;
  task.answerHistory = Array.isArray(task.answerHistory) ? task.answerHistory : [];
  const last = task.answerHistory[task.answerHistory.length - 1];
  if (last && last.answer === task.answer) return;
  task.answerHistory.push({ answer: task.answer, status: task.status, at: task.updatedAt || nowIso() });
  task.answerHistory = task.answerHistory.slice(-10);
}

function compactAgentMessages(messages) {
  return (Array.isArray(messages) ? messages : []).slice(-20).map((message) => {
    const copy = { role: message.role, content: message.content };
    if (Array.isArray(message.content)) {
      copy.content = message.content.slice(0, 6).map((part) => {
        if (part && part.type === 'text') return { type: 'text', text: String(part.text || '').slice(0, 4000) };
        return part;
      });
    } else if (typeof copy.content === 'string') {
      copy.content = copy.content.slice(0, 4000);
    }
    if (message.tool_calls) copy.tool_calls = message.tool_calls;
    if (message.tool_call_id) copy.tool_call_id = message.tool_call_id;
    return copy;
  });
}

function saveAgentCheckpoint(task, messages, nextRound) {
  task.state = {
    ...(task.state || {}),
    phase: 'running',
    round: Number(nextRound) || 0,
    checkpointAt: nowIso(),
  };
  task.checkpoint = {
    round: Number(nextRound) || 0,
    savedAt: nowIso(),
    messages: compactAgentMessages(messages),
  };
  task.resumeAvailable = false;
  task.updatedAt = nowIso();
  saveAgentTasks();
}

async function runAgentTask(task, options = {}) {
  const settings = readSettings();
  if (!settings.key || !settings.enabled) {
    task.status = 'error';
    task.answer = '还没有启用云端模型，请先在「接口设置」里配置。';
    task.updatedAt = nowIso();
    saveAgentTasks();
    return;
  }
  task.status = 'running';
  task.updatedAt = nowIso();
  task.answer = '';
  task.state = { ...(task.state || {}), phase: 'running', brain: readBrainConfig().mode, startedAt: (task.state && task.state.startedAt) || nowIso() };
  task.resumeAvailable = false;
  if (options.continueFrom) {
    task.steps = task.steps || [];
    task.steps.push({ type: 'thought', text: '继续执行上一阶段没做完的部分。', time: nowIso() });
  } else {
    task.steps = [];
  }
  saveAgentTasks();
  if (readBrainConfig().mode === 'dsh') {
    await runDshBrainTask(task, settings, options);
    return;
  }
  const relevantSkills = suggestSkills(task.goal, 3);
  for (const skill of relevantSkills) recordSkillUse(skill.name, 'suggest', task.id);
  const systemContent = `${AGENT_SYSTEM}\n\n底层行为准则：\n${readAgentRules().slice(0, 12000) || '暂无'}\n\n开发规范：\n${readAgentDevRules().slice(0, 12000) || '暂无'}\n\n用户长期记忆（P1 优先）：\n${readAgentMemoryForPrompt(5000) || '暂无'}\n\n最近交接快照（仅参考，不要盲从）：\n${readLatestHandoff().slice(0, 2500) || '暂无'}${relevantSkills.length ? `\n\n可能相关的 skill（需要时 use_skill 读全文）：${relevantSkills.map((item) => `${item.name}（${item.description.slice(0, 80)}）`).join('；')}` : ''}`;
  const imageData = buildAgentImageData(task.images);
  const userContent = imageData.length
    ? [{ type: 'text', text: task.goal }, ...imageData.map((image) => ({ type: 'image_url', image_url: { url: image.url } }))]
    : task.goal;
  const messages = [
    { role: 'system', content: systemContent },
    { role: 'user', content: userContent },
  ];
  if (options.continueFrom) {
    messages.push({
      role: 'user',
      content: `上一个阶段的结果：\n${String(options.continueFrom).slice(0, 8000)}\n请继续完成原目标中还没做完的部分，不要重复已经完成的工作。`,
    });
  }
  let resumeRound = 0;
  if (options.resumeCheckpoint && task.checkpoint && Array.isArray(task.checkpoint.messages) && task.checkpoint.messages.length) {
    messages.length = 0;
    messages.push(...task.checkpoint.messages);
    resumeRound = Number(task.checkpoint.round) || 0;
    task.steps = task.steps || [];
    task.steps.push({ type: 'thought', text: `从第 ${resumeRound + 1} 轮检查点继续。`, time: nowIso() });
    task.state.resumedAt = nowIso();
    task.state.resumeCount = (Number(task.state.resumeCount) || 0) + 1;
  } else {
    saveAgentCheckpoint(task, messages, 0);
  }
  try {
    const maxRounds = Math.max(1, Math.min(40, Number(task.roundLimit) || 40));
    for (let offset = 0; offset < maxRounds; offset += 1) {
      const round = resumeRound + offset;
      if (task.cancelRequested) {
        task.status = 'cancelled';
        task.answer = '已停止。';
        break;
      }
      if (round > 0 && JSON.stringify(messages).length > AGENT_CONTEXT_LIMIT) {
        try {
          const summary = await summarizeAgentContext(settings, messages);
          if (summary) {
            const wroteHandoff = !task.handoffWritten && appendHandoffSnapshot(task, summary);
            if (wroteHandoff) task.handoffWritten = true;
            task.steps.push({
              type: 'thought',
              text: wroteHandoff ? '上下文已压缩，进度已写入 会话继承.md。' : '上下文已压缩，保留目标、关键结果和下一步。',
              time: nowIso(),
            });
            messages.length = 0;
            messages.push({ role: 'system', content: systemContent });
            messages.push({ role: 'user', content: `目标：${task.goal}\n\n之前进度摘要：\n${summary}` });
            saveAgentTasks();
          }
        } catch (error) { /* 压缩失败就继续用原上下文 */ }
      }
      const message = await chatCompletion(settings, messages, { tools: COORDINATOR_TOOLS, temperature: 0.3 });
      const content = String(message.content || '').trim();
      const calls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      if (calls.length && content) {
        task.steps.push({ type: 'thought', text: content.slice(0, 1200), time: nowIso() });
      }
      if (!calls.length) {
        const pendingSteps = Array.isArray(task.plan)
          ? task.plan.filter((step) => step.status !== 'done' && step.status !== 'skipped')
          : [];
        const autoCount = Number(task.autoContinueCount) || 0;
        if (pendingSteps.length && autoCount < 8 && !task.cancelRequested) {
          task.autoStuck = Number(task.lastAutoPending) === pendingSteps.length ? (Number(task.autoStuck) || 0) + 1 : 0;
          task.lastAutoPending = pendingSteps.length;
          if (task.autoStuck >= 3) {
            task.status = 'error';
            task.answer = `连续 3 次自动催办仍没有进展，卡在：${pendingSteps.map((step) => step.text).join('；')}。需要换方法或补充信息。`;
            recordStuck(task, task.answer);
            task.steps.push({ type: 'thought', text: task.answer, time: nowIso() });
            saveAgentTasks();
            break;
          }
          task.autoContinueCount = autoCount + 1;
          task.steps.push({
            type: 'thought',
            text: `计划还有 ${pendingSteps.length} 步，自动继续。`,
            time: nowIso(),
          });
          messages.push({ role: 'assistant', content: content || '' });
          messages.push({
            role: 'user',
            content: `计划还有 ${pendingSteps.length} 步没完成：${pendingSteps.map((step) => step.text).join('；')}。请直接继续执行，不要问用户；完成一步用 plan_update 写证据，全部完成后用 plan_get 检查。`,
          });
          saveAgentCheckpoint(task, messages, round + 1);
          continue;
        }
        if (pendingSteps.length) {
          task.status = 'error';
          task.answer = `任务还没完成，计划还剩 ${pendingSteps.length} 步：${pendingSteps.map((step) => step.text).join('；')}。`;
          recordStuck(task, task.answer);
          break;
        }
        task.status = 'done';
        task.answer = cleanModelText(content || message.reasoning_content || '任务完成。');
        break;
      }
      messages.push({ role: 'assistant', content: message.content || '', tool_calls: calls });
      for (const call of calls) {
        let args = {};
        try { args = JSON.parse(call.function.arguments || '{}'); } catch (error) { args = {}; }
        const step = {
          type: 'tool',
          name: call.function.name,
          args,
          status: 'running',
          label: '正在调用 ' + call.function.name,
          time: nowIso(),
        };
        task.steps.push(step);
        let result;
        try { result = await executeCoordinatorTool(call.function.name, args, { task }); }
        catch (error) { result = { ok: false, error: String(error.message || error) }; }
        step.status = result && result.ok === false ? 'error' : 'done';
        step.label = toolActionLabel(call.function.name, result);
        step.detail = JSON.stringify(result).slice(0, 1200);
        rememberTaskArtifacts(task, result, call.function.name);
        const failureKey = call.function.name + ':' + JSON.stringify(args).slice(0, 500);
        if (result && result.ok === false) {
          task.noSuccessStreak = (Number(task.noSuccessStreak) || 0) + 1;
          task.failureStreak = task.lastFailureKey === failureKey ? (Number(task.failureStreak) || 0) + 1 : 1;
          task.lastFailureKey = failureKey;
          task.lastFailureEvidence = String(result.error || result.stderr || result.stdout || '工具调用失败').slice(0, 1000);
          if (task.failureStreak >= 3) {
            const stuckText = `同一操作连续失败 ${task.failureStreak} 次，停下来换方法：先说明卡点，换工具/参数/路径；仍不行就报告卡在哪，不要原样再试。`;
            task.steps.push({ type: 'thought', text: stuckText, time: nowIso() });
            task.pendingStuckPrompt = stuckText;
            task.failureStreak = 0;
          }
          if (task.noSuccessStreak >= 5 && !task.noSuccessReported) {
            task.noSuccessReported = true;
            task.pendingStuckPrompt = '';
            toolReportBlocked({
              reason: `连续 ${task.noSuccessStreak} 次工具调用都失败，中间没有一次成功`,
              tried: [task.lastFailureKey || '最近一次工具调用'],
              evidence: task.lastFailureEvidence || '工具连续返回失败',
              need: '需要用户确认路径、权限、输入格式，或换一个可执行的方案',
            }, { task });
          }
          if (task.noSuccessStreak >= 8 && task.status !== 'error') {
            task.status = 'error';
            task.answer = `连续 ${task.noSuccessStreak} 次工具调用都失败，先停下：需要报告卡点和所需信息，不能继续硬试。`;
            recordStuck(task, task.answer);
            task.steps.push({ type: 'thought', text: task.answer, time: nowIso() });
          }
        } else {
          task.failureStreak = 0;
          task.lastFailureKey = '';
          task.noSuccessStreak = 0;
          task.noSuccessPrompted = false;
          task.noSuccessReported = false;
        }
        messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(compactToolResult(result)) });
        task.checkpoint = { round, savedAt: nowIso(), messages: compactAgentMessages(messages) };
        task.state = { ...(task.state || {}), phase: 'running', round, checkpointAt: nowIso() };
        task.updatedAt = nowIso();
        saveAgentTasks();
        if (task.cancelRequested) {
          task.status = 'cancelled';
          task.answer = '已停止。';
          break;
        }
      }
      if (task.pendingStuckPrompt) {
        messages.push({ role: 'user', content: task.pendingStuckPrompt });
        task.pendingStuckPrompt = '';
        saveAgentTasks();
      }
      saveAgentCheckpoint(task, messages, round + 1);
      if (['cancelled', 'error'].includes(task.status)) break;
    }
    if (task.status === 'running') {
      const reached = resumeRound + Math.max(1, Math.min(40, Number(task.roundLimit) || 40));
      if (task.autoContinueOnLimit && (Number(task.limitContinueCount) || 0) < 2) {
        saveAgentCheckpoint(task, messages, reached);
        task.limitContinueCount = (Number(task.limitContinueCount) || 0) + 1;
        task.status = 'queued';
        task.answer = `已经做到第 ${reached} 步，按“长任务自动续跑”再继续一轮（第 ${task.limitContinueCount} 次）。`;
        task.state = { ...(task.state || {}), phase: 'queued' };
        task.updatedAt = nowIso();
        saveAgentTasks();
        enqueueAgentTask(task, { continueFrom: task.answer, resumeCheckpoint: true });
        return;
      }
      task.status = 'stopped';
      task.answer = `已经做到第 ${reached} 步，先停在这里。可以点「继续」接着做，或把目标拆小一点。`;
    }
  } catch (error) {
    task.status = 'error';
    task.answer = '任务执行失败：' + (error.message || String(error));
    task.steps.push({ type: 'error', text: task.answer, time: nowIso() });
  }
  task.state = {
    ...(task.state || {}),
    phase: task.status,
    finishedAt: nowIso(),
    round: Number(task.state && task.state.round) || 0,
  };
  task.resumeAvailable = task.status !== 'done' && Boolean(task.checkpoint);
  if (task.status === 'done') task.checkpoint = null;
  task.updatedAt = nowIso();
  saveAgentTasks();
}

/* ---------------------------------------------------------------- 职业代码表 */

let OCCUPATIONS = null;
function occupations() {
  if (OCCUPATIONS) return OCCUPATIONS;
  OCCUPATIONS = {};
  const file = path.join(ROOT, '..', '总助手', '规则', '职业代码表.json');
  const rows = readJson(file, []);
  for (const item of Array.isArray(rows) ? rows : []) {
    const code = text(item['代码']);
    if (code) OCCUPATIONS[code] = item;
  }
  return OCCUPATIONS;
}

/* ---------------------------------------------------------------- 节点目录 */

const CHECK_NODE = { key: 'haltOnIssue', label: '发现问题时暂停流程', type: 'checkbox', default: false };

const NODE_TYPES = {
  start: {
    name: '开始',
    group: '流程',
    icon: 'play',
    color: '#6558e8',
    desc: '流程入口，接收一个案件。',
    fields: [{ key: 'note', label: '说明', type: 'text', default: '新案件进入' }],
    run(ctx, cfg) {
      return {
        summary: cfg.note || '流程开始',
        fields: [
          { label: '案件', value: ctx.case.caseNo || '未指定' },
          { label: '出险人', value: ctx.case.insured || '未指定' },
        ],
      };
    },
  },

  read_case: {
    name: '读取案件',
    group: '读取',
    icon: 'file',
    color: '#2f7de1',
    desc: '读取初审页面的立案号、出险人、职业、地址、自付金额等字段。',
    fields: [
      {
        key: 'source',
        label: '数据来源',
        type: 'select',
        default: 'case',
        options: [
          { value: 'case', label: '案例库（演练）' },
          { value: 'live', label: '浏览器实时读取' },
        ],
        help: '实时读取通道需要接入「总助手 / 网页办事员」桥；当前版本先用案例库把流程跑通。',
      },
    ],
    run(ctx, cfg) {
      if (cfg.source === 'live') {
        return {
          status: 'skipped',
          summary: '实时读取通道尚未接入，已跳过',
          note: '打开总助手读取案件后，可把结果存为案例再运行；接入桥之后这里会直接读当前案件。',
        };
      }
      const c = ctx.case;
      return {
        summary: `已读取案件 ${c.caseNo || '（无立案号）'}`,
        fields: [
          { label: '立案号', value: c.caseNo },
          { label: '出险人', value: c.insured },
          { label: '申请人', value: c.applicant },
          { label: '业务员', value: c.agent },
          { label: '案件类型', value: c.caseType },
          { label: '理赔类型', value: c.claimType },
          { label: '医院', value: c.hospital },
          { label: '职业', value: `${c.occupation || ''}${c.occupationCode ? '（' + c.occupationCode + '）' : ''}` },
          { label: '工作单位', value: c.workUnit },
          { label: '联系地址', value: c.address },
          { label: '事故日期', value: c.accidentDate },
          { label: '自付金额', value: c.selfPay == null ? '' : money(c.selfPay) + ' 元' },
        ],
        output: { case: c },
      };
    },
  },

  read_policy: {
    name: '读取保单',
    group: '读取',
    icon: 'shield',
    color: '#2f7de1',
    desc: '读取有效保单、险种、保险期间、业务员和客户资料。',
    fields: [
      {
        key: 'source',
        label: '数据来源',
        type: 'select',
        default: 'case',
        options: [
          { value: 'case', label: '案例库（演练）' },
          { value: 'live', label: '保单页实时读取' },
        ],
      },
    ],
    run(ctx, cfg) {
      if (cfg.source === 'live') {
        return { status: 'skipped', summary: '保单页实时通道尚未接入，已跳过', note: '现有「采集保单资料.py」可在接入后复用。' };
      }
      const p = ctx.policy || {};
      if (!p.riderName) return { status: 'error', summary: '案例里没有保单数据', issues: ['没有读到保单'] };
      return {
        summary: `已读取保单 ${p.policyNo || ''}`,
        fields: [
          { label: '保单号', value: p.policyNo },
          { label: '被保人', value: p.insured },
          { label: '投保人', value: p.holder },
          { label: '签单代理人', value: p.agent },
          { label: '职业', value: p.occupation },
          { label: '工作单位', value: p.workUnit },
          { label: '联系地址', value: p.address },
          { label: '险种名称', value: p.riderName },
          { label: '是否有效', value: p.status },
          { label: '保险期间', value: `${p.startDate} 至 ${p.endDate}` },
        ],
        output: { policy: p },
      };
    },
  },

  compare: {
    name: '两层信息比对',
    group: '核对',
    icon: 'columns',
    color: '#8b5bb5',
    desc: '对比理赔层与保单层的姓名、业务员、职业、单位、地址。',
    fields: [
      {
        key: 'compareFields',
        label: '比对字段',
        type: 'multiselect',
        default: ['name', 'agent', 'occupation'],
        options: [
          { value: 'name', label: '姓名' },
          { value: 'agent', label: '业务员' },
          { value: 'occupation', label: '职业' },
          { value: 'workUnit', label: '工作单位' },
          { value: 'address', label: '联系地址' },
        ],
      },
      CHECK_NODE,
    ],
    run(ctx, cfg) {
      const defs = {
        name: { label: '姓名', claim: 'insured', policy: 'insured' },
        agent: { label: '业务员', claim: 'agent', policy: 'agent' },
        occupation: { label: '职业', claim: 'occupation', policy: 'occupation' },
        workUnit: { label: '工作单位', claim: 'workUnit', policy: 'workUnit' },
        address: { label: '联系地址', claim: 'address', policy: 'address' },
      };
      const fieldsToCheck = (cfg.compareFields && cfg.compareFields.length ? cfg.compareFields : ['name', 'agent', 'occupation']).filter((k) => defs[k]);
      const issues = [];
      const rows = [];
      const p = ctx.policy || {};
      for (const key of fieldsToCheck) {
        const def = defs[key];
        const a = text(ctx.case[def.claim]);
        const b = text(p[def.policy]);
        const same = a && b && a === b;
        if (!a) issues.push(`理赔层没有读到${def.label}`);
        else if (!b) issues.push(`保单层没有读到${def.label}`);
        else if (!same) issues.push(`${def.label}不一致：理赔层「${a}」，保单层「${b}」`);
        rows.push({ label: def.label, value: `${a || '未读取'}  /  ${b || '未读取'}`, state: same ? 'ok' : 'bad' });
      }
      return {
        status: issues.length ? 'warning' : 'done',
        summary: issues.length ? `发现 ${issues.length} 处不一致或缺项` : `${fieldsToCheck.length} 个字段一致`,
        fields: rows,
        issues,
      };
    },
  },

  policy_check: {
    name: '险种与保险期间',
    group: '核对',
    icon: 'check-circle',
    color: '#8b5bb5',
    desc: '确认存在有效意外伤害医疗险种，且事故日期在保险期间内。',
    fields: [
      { key: 'riderKeyword', label: '险种关键字', type: 'text', default: '意外伤害医疗' },
      { key: 'statusKeyword', label: '有效状态关键字', type: 'text', default: '有效' },
      CHECK_NODE,
    ],
    run(ctx, cfg) {
      const p = ctx.policy || {};
      const riderKeyword = cfg.riderKeyword || '意外伤害医疗';
      const statusKeyword = cfg.statusKeyword || '有效';
      const accident = ctx.case.accidentDate;
      const start = parseDate(p.startDate);
      const end = parseDate(p.endDate);
      const acc = parseDate(accident);
      const issues = [];
      let matched = false;
      if (!p.riderName) issues.push('没有读到保单险种');
      else if (!String(p.riderName).includes(riderKeyword)) issues.push(`险种名称里没有「${riderKeyword}」`);
      else if (!String(p.status || '').includes(statusKeyword)) issues.push(`险种状态不是「${statusKeyword}」`);
      else if (!start || !end || !acc) issues.push('保险期间或事故日期无法识别');
      else if (!(start <= acc && acc <= end)) issues.push(`事故日期 ${accident} 不在保险期间 ${p.startDate} 至 ${p.endDate} 内`);
      else matched = true;
      return {
        status: matched ? 'done' : 'warning',
        summary: matched ? '险种有效且事故在保险期间内' : '险种或保险期间不符合',
        fields: [
          { label: '险种', value: p.riderName || '未读取' },
          { label: '状态', value: p.status || '未读取' },
          { label: '保险期间', value: `${p.startDate || '?'} 至 ${p.endDate || '?'}` },
          { label: '事故日期', value: accident || '未读取' },
        ],
        issues,
        output: { matched },
      };
    },
  },

  occupation_check: {
    name: '职业合理性',
    group: '核对',
    icon: 'briefcase',
    color: '#8b5bb5',
    desc: '按年龄、职业代码和工作单位，检查职业是否合情合理。',
    fields: [
      { key: 'checkAge', label: '检查年龄与身份', type: 'checkbox', default: true },
      { key: 'checkWorkUnit', label: '检查工作单位对应关系', type: 'checkbox', default: true },
      CHECK_NODE,
    ],
    run(ctx, cfg) {
      const c = ctx.case;
      const info = occupations()[text(c.occupationCode)];
      const issues = [];
      const age = ageAt(c.birthDate, c.accidentDate);
      if (!info) {
        issues.push(`职业代码 ${c.occupationCode || '（空）'} 不在职业清单里`);
      } else {
        const title = text(info['工作内容']);
        const category = text(info['类别']);
        const subType = text(info['细类']);
        const combined = `${title} ${subType} ${category}`;
        const workUnit = text(c.workUnit);
        const hasAny = (value, words) => words.some((w) => w && String(value || '').includes(w));
        const isFarmer = /农民|农夫|种植/.test(combined);
        const isStudent = combined.includes('学生');
        const isPreschool = combined.includes('学龄前');
        const isRetired = combined.includes('离退休');
        const isBusiness = hasAny(combined, ['个体', '营业员', '摊贩']) || hasAny(workUnit, ['超市', '商店', '个体', '经营']);
        if (cfg.checkAge !== false && age != null) {
          if (age <= 7 && !isPreschool) issues.push('年龄在 0 到 7 岁，职业应为学龄前儿童');
          if (age > 7 && age < 25 && !isStudent && !isFarmer && !isBusiness) issues.push('年龄在 7 到 24 岁，职业一般应为一般学生');
          if (((c.gender === '男' && age >= 60) || (c.gender === '女' && age >= 55)) && !isRetired && !isFarmer && !isBusiness) {
            issues.push('已达到离退休年龄，职业一般应为离退休人员（无兼职）');
          }
        }
        if (cfg.checkWorkUnit !== false) {
          if (isPreschool || isStudent || isRetired) {
            if (workUnit && !hasAny(workUnit, ['无', '学校', '退休', '学生', '幼儿园', '托儿所', '中学', '小学', '大学', '学院', '教育'])) issues.push('工作单位与职业身份看不出对应关系');
          } else if (isFarmer) {
            if (workUnit && !hasAny(workUnit, ['无', '农', '村', '种植', '养殖'])) issues.push('工作单位与农民身份看不出对应关系');
          } else if (!(isBusiness && hasAny(workUnit, ['超市', '商店', '个体', '经营']))) {
            const industryRules = {
              餐饮: ['餐', '饭', '酒店', '饭店', '餐厅', '食品', '饮'],
              保险: ['保险'],
              银行: ['银行'],
              证券: ['证券'],
              学校: ['学校', '学院', '大学', '教育', '培训'],
              医院: ['医院', '诊所', '卫生', '医疗'],
              医药: ['医药', '药房', '药业', '制药'],
              超市: ['超市', '商店', '零售', '商贸'],
              建筑: ['建筑', '工程', '施工', '建设'],
              运输: ['运输', '物流', '货运', '客运'],
              工厂: ['工厂', '制造', '生产', '车间'],
              农业: ['农业', '种植', '养殖', '农场', '村'],
              美容: ['美容', '美发', '理发'],
              物业: ['物业'],
              快递: ['快递', '配送', '外卖'],
            };
            for (const [industry, words] of Object.entries(industryRules)) {
              if (combined.includes(industry)) {
                if (!hasAny(workUnit, words)) issues.push('工作单位与职业类别看不出对应关系');
                break;
              }
            }
          }
        }
      }
      return {
        status: issues.length ? 'warning' : 'done',
        summary: issues.length ? `职业有 ${issues.length} 处疑问` : '职业与年龄、单位对应合理',
        fields: [
          { label: '年龄', value: age == null ? '无法计算' : age + ' 岁' },
          { label: '职业代码', value: c.occupationCode || '空' },
          { label: '职业内容', value: info ? info['工作内容'] : '不在职业清单' },
          { label: '工作单位', value: c.workUnit || '空' },
        ],
        issues,
      };
    },
  },

  address_check: {
    name: '地址详细度',
    group: '核对',
    icon: 'map-pin',
    color: '#8b5bb5',
    desc: '检查联系地址是否详细到楼栋、单元、室或村组门牌。',
    fields: [
      { key: 'minLength', label: '最短字数', type: 'number', default: 6 },
      CHECK_NODE,
    ],
    run(ctx, cfg) {
      const value = text(ctx.case.address);
      const min = Number(cfg.minLength) || 6;
      const issues = [];
      if (value.length < min) {
        issues.push('地址过短，无法判断详细程度');
      } else if (value.includes('村')) {
        if (!/(组|队|号)/.test(value)) issues.push('农村地址缺组、队或门牌号');
      } else {
        const hasRoad = /(街道|路|街|社区|小区|花园|苑|大厦|广场|胡同|巷)/.test(value);
        const hasNumber = /(号|栋|幢|单元|室|楼|\d+-\d+)/.test(value);
        if (!hasRoad || !hasNumber) {
          const missing = [];
          if (!hasRoad) missing.push('缺街道、社区或小区');
          if (!hasNumber) missing.push('缺楼栋、单元、室或门牌号');
          issues.push(missing.join('；'));
        }
      }
      return {
        status: issues.length ? 'warning' : 'done',
        summary: issues.length ? '地址不够详细' : '地址详细度符合要求',
        fields: [{ label: '联系地址', value: value || '空' }],
        issues,
      };
    },
  },

  invoice_ocr: {
    name: '票据识别',
    group: '影像票据',
    icon: 'scan',
    color: '#b27418',
    desc: '识别发票、费用清单的票号和金额，供核对节点使用。',
    fields: [
      {
        key: 'source',
        label: '识别方式',
        type: 'select',
        default: 'case',
        options: [
          { value: 'case', label: '案例票据（演练）' },
          { value: 'local', label: '本地 RapidOCR' },
          { value: 'cloud', label: '云端图片模型' },
        ],
        help: '本地识别入口：C:\\Users\\qzy\\Tools\\rapidocr；云端识别需要配置 API。当前版本先接案例数据。',
      },
    ],
    run(ctx, cfg) {
      if (cfg.source === 'local' || cfg.source === 'cloud') {
        return {
          status: 'skipped',
          summary: cfg.source === 'local' ? '本地 OCR 通道尚未接入' : '云端识别通道尚未接入',
          note: cfg.source === 'local' ? 'RapidOCR 已安装，下一步接入后可直接识别影像。' : '配置图片模型后即可接入。',
        };
      }
      const invoices = Array.isArray(ctx.invoices) ? ctx.invoices : [];
      const total = invoices.reduce((sum, item) => sum + toNumber(item.amount), 0);
      return {
        status: invoices.length ? 'done' : 'warning',
        summary: `识别到 ${invoices.length} 张票据，合计 ${money(total)} 元`,
        fields: [
          { label: '票据张数', value: invoices.length + ' 张' },
          { label: '识别金额合计', value: money(total) + ' 元' },
          { label: '票据明细', value: invoices.map((x) => `${x.no || '无票号'} ${x.item || ''} ${money(x.amount)}`).join('；') || '无' },
        ],
        issues: invoices.length ? [] : ['没有识别到票据'],
        output: { invoices, total },
      };
    },
  },

  invoice_check: {
    name: '票款核对',
    group: '影像票据',
    icon: 'receipt',
    color: '#b27418',
    desc: '把票据合计与案件自付金额核对，并检查重复票号。',
    fields: [
      { key: 'tolerance', label: '允许差额（元）', type: 'number', default: 0.01 },
      { key: 'checkDuplicate', label: '检查重复票据', type: 'checkbox', default: true },
      CHECK_NODE,
    ],
    run(ctx, cfg) {
      const invoices = Array.isArray(ctx.invoices) ? ctx.invoices : [];
      const total = invoices.reduce((sum, item) => sum + toNumber(item.amount), 0);
      const selfPay = toNumber(ctx.case.selfPay);
      const tolerance = cfg.tolerance == null ? 0.01 : toNumber(cfg.tolerance);
      const diff = Math.round((total - selfPay) * 100) / 100;
      const issues = [];
      if (invoices.length && Math.abs(diff) > tolerance) {
        issues.push(`票据合计 ${money(total)} 元与自付金额 ${money(selfPay)} 元相差 ${money(diff)} 元`);
      }
      if (cfg.checkDuplicate !== false) {
        const seen = new Map();
        for (const item of invoices) {
          const no = text(item.no);
          if (!no) continue;
          if (seen.has(no)) issues.push(`票据 ${no} 重复出现`);
          seen.set(no, true);
        }
      }
      ctx.vars.invoiceTotal = total;
      return {
        status: issues.length ? 'warning' : 'done',
        summary: issues.length ? `票款核对发现 ${issues.length} 个问题` : '票款一致，无重复票据',
        fields: [
          { label: '票据合计', value: money(total) + ' 元' },
          { label: '案件自付', value: money(selfPay) + ' 元' },
          { label: '差额', value: money(diff) + ' 元' },
        ],
        issues,
      };
    },
  },

  classify: {
    name: '普通 / 简易判断',
    group: '判断',
    icon: 'scale',
    color: '#6558e8',
    desc: '按自付金额合计判断案件类型：达到阈值走普通案件，否则走简易案件。',
    fields: [
      { key: 'threshold', label: '普通案件阈值（元）', type: 'number', default: 4500 },
      { key: 'highLabel', label: '达到阈值', type: 'text', default: '普通案件' },
      { key: 'lowLabel', label: '低于阈值', type: 'text', default: '简易案件' },
    ],
    run(ctx, cfg) {
      const amount = toNumber(ctx.case.selfPay);
      const threshold = cfg.threshold == null ? 4500 : toNumber(cfg.threshold);
      const expected = amount >= threshold ? cfg.highLabel || '普通案件' : cfg.lowLabel || '简易案件';
      ctx.vars.caseType = expected;
      ctx.vars.selfPay = amount;
      const current = text(ctx.case.caseType);
      const same = current === expected;
      return {
        status: 'done',
        summary: `自付 ${money(amount)} 元，应填「${expected}」`,
        fields: [
          { label: '自付金额', value: money(amount) + ' 元' },
          { label: '判断规则', value: `≥ ${threshold} 元为普通案件` },
          { label: '应填案件类型', value: expected },
          { label: '页面当前类型', value: current || '未读取', state: same ? 'ok' : 'bad' },
        ],
        issues: same ? [] : [`案件类型需要从「${current || '空'}」改为「${expected}」`],
      };
    },
  },

  human_confirm: {
    name: '人工确认',
    group: '流程',
    icon: 'user-check',
    color: '#1f9c76',
    desc: '流程在这里暂停，等你看完结论后再继续。',
    fields: [
      { key: 'title', label: '确认标题', type: 'text', default: '初审结论确认' },
      { key: 'note', label: '说明', type: 'textarea', default: '请核对上面各节点的结论，确认后再继续。保存和提交仍由你在理赔系统里操作。' },
      {
        key: 'checklist',
        label: '确认清单（每行一条）',
        type: 'textarea',
        default: '资料是否一致\n案件类型是否正确\n是否需要补件\n是否已核对影像和票据',
      },
    ],
    run(ctx, cfg) {
      return {
        status: 'waiting',
        summary: cfg.title || '等待人工确认',
        fields: [{ label: '说明', value: cfg.note || '' }],
        output: { checklist: String(cfg.checklist || '').split('\n').map((x) => x.trim()).filter(Boolean) },
      };
    },
  },

  ledger: {
    name: '生成台账行',
    group: '落地',
    icon: 'table',
    color: '#1f9c76',
    desc: '把结果整理成台账一行，复制后可用「自动填表」写入 WPS 台账。',
    fields: [
      {
        key: 'columns',
        label: '台账列',
        type: 'multiselect',
        default: ['caseNo', 'insured', 'caseType', 'claimType', 'hospital', 'selfPay', 'agent'],
        options: [
          { value: 'caseNo', label: '立案号' },
          { value: 'insured', label: '出险人' },
          { value: 'caseType', label: '案件类型' },
          { value: 'claimType', label: '理赔类型' },
          { value: 'hospital', label: '医院' },
          { value: 'selfPay', label: '自付金额' },
          { value: 'agent', label: '业务员' },
          { value: 'date', label: '登记日期' },
        ],
      },
      { key: 'clipboard', label: '生成可复制的整行文本', type: 'checkbox', default: true },
    ],
    run(ctx, cfg) {
      const defs = {
        caseNo: { label: '立案号', value: ctx.case.caseNo },
        insured: { label: '出险人', value: ctx.case.insured },
        caseType: { label: '案件类型', value: ctx.vars.caseType || ctx.case.caseType },
        claimType: { label: '理赔类型', value: ctx.case.claimType },
        hospital: { label: '医院', value: ctx.case.hospital },
        selfPay: { label: '自付金额', value: money(ctx.vars.selfPay != null ? ctx.vars.selfPay : ctx.case.selfPay) },
        agent: { label: '业务员', value: ctx.case.agent },
        date: { label: '登记日期', value: today() },
      };
      const columns = (cfg.columns && cfg.columns.length ? cfg.columns : Object.keys(defs)).filter((k) => defs[k]);
      const row = columns.map((key) => defs[key].value == null ? '' : String(defs[key].value));
      return {
        status: 'done',
        summary: `已生成 ${columns.length} 列台账行`,
        fields: columns.map((key) => ({ label: defs[key].label, value: row[columns.indexOf(key)] || '空' })),
        output: { columns: columns.map((key) => defs[key].label), row, clipboard: cfg.clipboard === false ? '' : row.join('\t') },
      };
    },
  },

  image_fix: {
    name: '影像整理',
    group: '影像票据',
    icon: 'image',
    color: '#b27418',
    desc: '批量转 JPG、自动转正、拆多页 TIFF。',
    fields: [
      { key: 'rotate', label: '自动转正', type: 'checkbox', default: true },
      { key: 'split', label: '拆多页 TIFF', type: 'checkbox', default: true },
      { key: 'format', label: '输出格式', type: 'select', default: 'JPG', options: [{ value: 'JPG', label: 'JPG' }, { value: 'PNG', label: 'PNG' }] },
    ],
    run(ctx, cfg) {
      const images = ctx.case.images || {};
      const count = Number(images.count) || 0;
      return {
        status: 'skipped',
        summary: count ? `案例含 ${count} 张影像，整理动作需接本地 EXE` : '没有影像数据',
        fields: [
          { label: '影像数量', value: count + ' 张' },
          { label: '自动转正', value: cfg.rotate === false ? '关' : '开' },
          { label: '拆多页', value: cfg.split === false ? '关' : '开' },
          { label: '输出格式', value: cfg.format || 'JPG' },
        ],
        note: '影像整理.exe 已安装在工作区，接入后由流程直接调用；当前仅展示参数。',
      };
    },
  },

  ai_review: {
    name: 'AI 复核',
    group: '判断',
    icon: 'sparkles',
    color: '#6558e8',
    desc: '把案件和已发现问题交给模型，生成复核意见。',
    fields: [
      { key: 'question', label: '复核要求', type: 'textarea', default: '请复核这个理赔案件的资料，指出风险点和需要人工确认的地方，300 字以内。' },
    ],
    async run(ctx, cfg, env) {
      const settings = env.settings;
      if (!settings.key || !settings.enabled) {
        return { status: 'skipped', summary: '尚未启用云端模型，跳过 AI 复核', note: '在「设置」里填 API 密钥并启用后，本节点会自动调用。' };
      }
      const payload = {
        caseNo: ctx.case.caseNo,
        insured: ctx.case.insured,
        selfPay: ctx.case.selfPay,
        caseType: ctx.vars.caseType || ctx.case.caseType,
        policy: ctx.policy,
        issues: ctx.issues,
      };
      const answer = await callModel(settings, [
        { role: 'system', content: '你是严谨的保险理赔初审复核员，只根据给定资料判断，不编造事实。用中文简短回答。' },
        { role: 'user', content: `${cfg.question || ''}\n\n案件资料：\n${JSON.stringify(payload, null, 2)}` },
      ], 0.3);
      return { status: 'done', summary: 'AI 复核完成', fields: [{ label: '复核意见', value: answer }], output: { answer } };
    },
  },

  notify: {
    name: '飞书通知',
    group: '落地',
    icon: 'send',
    color: '#1f9c76',
    desc: '生成通知文案；配置飞书机器人 Webhook 后可以直接发送。',
    fields: [
      {
        key: 'template',
        label: '通知内容',
        type: 'textarea',
        default: '【理赔进度】{{insured}}（{{caseNo}}）已按{{caseType}}处理，自付金额 {{selfPay}} 元。{{issuesText}}',
      },
      { key: 'send', label: '真的发送（需 Webhook）', type: 'checkbox', default: false },
    ],
    async run(ctx, cfg, env) {
      const settings = env.settings;
      const body = String(cfg.template || '')
        .replace(/\{\{insured\}\}/g, ctx.case.insured || '')
        .replace(/\{\{caseNo\}\}/g, ctx.case.caseNo || '')
        .replace(/\{\{caseType\}\}/g, ctx.vars.caseType || ctx.case.caseType || '')
        .replace(/\{\{selfPay\}\}/g, money(ctx.vars.selfPay != null ? ctx.vars.selfPay : ctx.case.selfPay))
        .replace(/\{\{issuesText\}\}/g, ctx.issues.length ? '待处理：' + ctx.issues.slice(0, 3).join('；') : '资料核对通过。');
      if (cfg.send) {
        if (!settings.feishuWebhook) {
          return { status: 'warning', summary: '没有配置飞书 Webhook，已生成文案但未发送', fields: [{ label: '通知内容', value: body }], issues: ['没有配置飞书机器人 Webhook'] };
        }
        const response = await fetch(settings.feishuWebhook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ msg_type: 'text', content: { text: body } }),
          signal: AbortSignal.timeout(15000),
        });
        const result = await response.text();
        return {
          status: response.ok ? 'done' : 'warning',
          summary: response.ok ? '飞书通知已发送' : `飞书返回 HTTP ${response.status}`,
          fields: [{ label: '通知内容', value: body }, { label: '发送结果', value: result.slice(0, 200) }],
          issues: response.ok ? [] : [`飞书发送失败：HTTP ${response.status}`],
        };
      }
      return { status: 'done', summary: '已生成通知文案（未发送）', fields: [{ label: '通知内容', value: body }], output: { body } };
    },
  },

  // —— 补件通知（2026-12-01 用户口径）：桌面小狗双击把台账圈选的行送进来，按机构分人拼消息，人工确认后用飞书 CLI 以本人身份发 ——
  bujian_build: {
    name: '补件通知 · 拼消息',
    group: '落地',
    icon: 'send',
    color: '#b26a00',
    desc: '把台账圈选、M 列有备注的行按 C 列机构分给对应的人，拼成补件通知；发过的行不重复发。',
    fields: [
      { key: 'contacts', label: '机构 → 飞书联系人（每行 机构=姓名；机构写一部分也能匹配）', type: 'textarea', default: '' },
      { key: 'days', label: '处理期限：立案日期往后几天', type: 'number', default: 5 },
      { key: 'ledger', label: '台账文件路径（工作台据此统计还没通知的问题件）', type: 'text', default: '' },
      { key: 'ledgerDays', label: '统计几天内立案的（1 = 只看今天）', type: 'number', default: 1 },
    ],
    run(ctx, cfg) {
      const rows = Array.isArray(ctx.case.rows) ? ctx.case.rows : [];
      const contacts = bujianContacts(cfg.contacts);
      const days = Number(cfg.days) > 0 ? Number(cfg.days) : 5;
      const groups = new Map();
      const problems = [];
      for (const r of rows) {
        const remark = String(r.remark || '').trim();
        if (!remark) continue;
        const key = bujianKey(r);
        const org = String(r.org || '').trim();
        const hit = contacts.find(([k]) => org === k) || contacts.find(([k]) => org.includes(k) || (org && k.includes(org)));
        if (!hit) { problems.push(`第 ${r.row} 行：机构「${org || '空'}」没配联系人（在本节点里加一行 机构=姓名）`); continue; }
        const d = bujianDate(r.date);
        if (!d) { problems.push(`第 ${r.row} 行：H 列立案日期「${r.date || '空'}」认不出来`); continue; }
        const due = new Date(d.getTime() + days * 86400000);
        const md = (x) => `${x.getMonth() + 1}月${x.getDate()}日`;
        const text = `${md(d)}上传，${md(due)}前处理\n${r.agent || ''}客户${r.insured || ''}，${remark}`;
        if (!groups.has(hit[1])) groups.set(hit[1], { to: hit[1], parts: [], keys: [] });
        groups.get(hit[1]).parts.push(text);
        groups.get(hit[1]).keys.push(key);
      }
      // 同一个人的几条合成一条消息，中间空一行
      const messages = [...groups.values()].map((g) => ({ to: g.to, text: g.parts.join('\n\n'), keys: g.keys }));
      ctx.vars.bujian = { messages, problems };
      return {
        status: messages.length ? 'done' : 'warning',
        summary: messages.length ? `要发给 ${messages.length} 个人，共 ${messages.reduce((n, m) => n + m.keys.length, 0)} 条` : '没有要发的',
        fields: messages.map((m) => ({ label: '发给 ' + m.to, value: m.text })).concat(problems.length ? [{ label: '不发的行', value: problems.join('\n') }] : []),
        issues: [],
      };
    },
  },

  bujian_send: {
    name: '补件通知 · 飞书发送',
    group: '落地',
    icon: 'send',
    color: '#1f9c76',
    desc: '用飞书官方命令行（lark-cli）以你本人身份发出补件通知；发成功的行记进「补件通知-已发.json」。',
    fields: [
      { key: 'ids', label: '姓名 → 飞书 open_id（每行 姓名=ou_xxx；任务单 021 登录后查到填这里）', type: 'textarea', default: '' },
      { key: 'larkCli', label: 'lark-cli 路径（留空自动找）', type: 'text', default: '' },
      { key: 'copyToSelf', label: '发完抄送本人一条（默认开）', type: 'checkbox', default: true },
      { key: 'copySelfId', label: '抄送对象 open_id（留空用 ids 里的「乔正一」）', type: 'text', default: '' },
      { key: 'dryRun', label: '只预演不真发（--dry-run）', type: 'checkbox', default: false },
      // 021 实测：用户身份发消息被 230027 拒（应用没开通/没发布），机器人身份能发（发送者显示应用名）
      { key: 'identity', label: '用谁的身份发', type: 'select', options: [{ value: 'bot', label: '机器人（应用名）' }, { value: 'user', label: '我本人（需管理员开通）' }], default: 'bot' },
    ],
    run(ctx, cfg) {
      const plan = ctx.vars.bujian || { messages: [] };
      if (!plan.messages.length) return { status: 'done', summary: '没有要发的' };
      const ids = new Map(bujianContacts(cfg.ids));
      const bin = bujianLarkCli(cfg.larkCli);
      const ok = [];
      const failed = [];
      for (const m of plan.messages) {
        const id = ids.get(m.to);
        if (!id) { failed.push(`${m.to}：没配 open_id（在「飞书发送」节点里加一行 ${m.to}=ou_xxx）`); continue; }
        if (!bin) { failed.push(`${m.to}：找不到 lark-cli（先按任务单 021 装好，或在节点里填路径）`); continue; }
        const args = ['api', 'POST', '/open-apis/im/v1/messages', '--as', cfg.identity === 'user' ? 'user' : 'bot',
          '--params', JSON.stringify({ receive_id_type: 'open_id' }),
          '--data', JSON.stringify({ receive_id: id, msg_type: 'text', content: JSON.stringify({ text: m.text }) })];
        if (cfg.dryRun) args.push('--dry-run');
        // 只发一次：lark-cli 的 DPoP 报错时消息可能已经发出去了，重试会造成重复发送
        const { spawnSync } = require('child_process');
        const r = spawnSync(bin, args, { encoding: 'utf8', timeout: 30000, windowsHide: true });
        const out = String(r.stdout || '') + String(r.stderr || '');
        if (/230027/.test(out)) { failed.push(`${m.to}：飞书拒绝以本人身份发（230027，应用权限没开通），把「用谁的身份发」改成机器人，或找管理员开通`); continue; }
        if (/230013/.test(out)) { failed.push(`${m.to}：机器人对该用户不可用（230013）——去开放平台把这个应用的「可用范围」加上他/他的部门，再发`); continue; }
        if (r.status === 0 && !/"code"\s*:\s*[1-9]/.test(out)) {
          ok.push(m.to);
          // 记下哪些台账行通知过：工作台「补件通知」卡片据此算还剩几件没通知（不拦重复发）
          if (!cfg.dryRun) { const sentMap = bujianSent(); for (const k of m.keys || []) sentMap[k] = nowIso(); bujianSaveSent(sentMap); }
          // 记下 message_id，方便以后撤回（用户 2026-12-01 要求）
          try {
            const mid = (out.match(/"message_id"\s*:\s*"([^"]+)"/) || [])[1] || '';
            if (mid) {
              const logFile = path.join(DATA, '补件通知-发送记录.json');
              const rec = readJson(logFile, []);
              rec.push({ at: nowIso(), to: m.to, message_id: mid, text: m.text });
              writeJson(logFile, rec.slice(-500));
            }
          } catch (e) { /* 记录失败不影响发送 */ }
          // 抄送本人：让乔正一也能看到刚发出去的内容
          const self = cfg.copyToSelf === false ? '' : (cfg.copySelfId || ids.get('乔正一') || '');
          if (self && self !== id) {
            const copyArgs = ['api', 'POST', '/open-apis/im/v1/messages', '--as', cfg.identity === 'user' ? 'user' : 'bot',
              '--params', JSON.stringify({ receive_id_type: 'open_id' }),
              '--data', JSON.stringify({ receive_id: self, msg_type: 'text', content: JSON.stringify({ text: `📤 已发给${m.to}：\n${m.text}` }) })];
            if (cfg.dryRun) copyArgs.push('--dry-run');
            spawnSync(bin, copyArgs, { encoding: 'utf8', timeout: 30000, windowsHide: true });
          }
        } else {
          failed.push(`${m.to}：${(out || String(r.error || '')).replace(/\s+/g, ' ').slice(0, 160)}`);
        }
      }
      ctx.vars.bujianResult = { ok, failed };
      return {
        status: failed.length ? 'warning' : 'done',
        summary: (cfg.dryRun ? '预演：' : '') + `发成功 ${ok.length} 人` + (failed.length ? `，失败 ${failed.length} 人` : ''),
        fields: [{ label: '成功', value: ok.join('、') || '无' }].concat(failed.length ? [{ label: '失败', value: failed.join('\n') }] : []),
        issues: failed,
      };
    },
  },

  end: {
    name: '结束',
    group: '流程',
    icon: 'flag',
    color: '#6558e8',
    desc: '汇总本次运行结论。',
    fields: [{ key: 'note', label: '结束说明', type: 'text', default: '检查完成，等待人工保存和提交' }],
    run(ctx, cfg) {
      const type = ctx.vars.caseType || ctx.case.caseType || '未判断';
      return {
        status: ctx.issues.length ? 'warning' : 'done',
        summary: ctx.issues.length ? `需人工处理 ${ctx.issues.length} 个问题` : '资料核查通过',
        fields: [
          { label: '结论', value: ctx.issues.length ? '需要人工处理' : '可以继续' },
          { label: '建议案件类型', value: type },
          { label: '说明', value: cfg.note || '' },
        ],
      };
    },
  },
};

// —— 动态技能节点（技能清单.json 里的技能自动变成可拖入的节点）——
try {
  const skillFile = path.join(DATA, '技能清单.json');
  if (fs.existsSync(skillFile)) {
    const skillList = JSON.parse(fs.readFileSync(skillFile, 'utf8'));
    const python = findPythonPath();
    skillList.forEach((sk, idx) => {
      if (!sk || !sk.name || !sk.exec) return;
      const type = 'skill-' + (sk.id || idx);
      NODE_TYPES[type] = {
        name: sk.name,
        skillId: sk.id || '',
        group: '技能',
        icon: 'tool',
        color: '#0f766e',
        desc: sk.detail || '技能节点',
        fields: [{ key: 'args', label: '参数（可选）', type: 'text', default: '' }],
        run(ctx, cfg) {
          const { spawnSync } = require('child_process');
          const rawArgs = String(cfg && cfg.args || '').trim();
          if (!rawArgs && sk.kind !== 'ego') {
            return { summary: sk.name + ' 未执行：请在本节点参数里填写（文件路径 / 案件号）', fields: [{ label: '提示', value: '没有参数不执行，避免误操作。' }] };
          }
          // 真实操作类技能：参数里没有案件号就先不执行，避免试跑直接开浏览器
          if (sk['需要案件号'] && !/LA\d{6,}/i.test(String(cfg && cfg.args || ''))) {
            return { summary: sk.name + ' 未执行：请在本节点参数里填案件号（LA…）', fields: [{ label: '提示', value: '真实操作类技能必须有案件号才执行；试跑不会开浏览器。' }] };
          }
          let bin, argv;
          if (sk.kind === 'python') { bin = python; argv = [sk.exec]; }
          else if (sk.kind === 'ego') { bin = 'powershell.exe'; argv = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\工作流模块\\队列执行.ps1', '-Kind', 'ego', '-Script', sk.exec]; }
          else if (sk.id === 'oneclick' || sk['需要控制台']) {
            // 脚本内部会驱动 ego，必须由带控制台的队列执行器来跑
            bin = 'powershell.exe';
            argv = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\工作流模块\\队列执行.ps1', '-Kind', 'pwsh', '-Script', sk.exec];
          } else { bin = 'powershell.exe'; argv = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', sk.exec]; }
          const extra = String(cfg && cfg.args || '').trim();
          const queueMode = (sk.kind === 'ego' || sk.id === 'oneclick' || sk['需要控制台']) ? true : false;
          if (queueMode) {
            argv = argv.concat(['-Args', extra]);
          } else if (extra) {
            // 支持带引号的参数：把 "a b" 当一个参数，引号本身去掉
            const tokens = [];
            const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
            let m;
            while ((m = re.exec(extra)) !== null) tokens.push(m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3]));
            argv = argv.concat(tokens);
          }
          const r = spawnSync(bin, argv, { cwd: ROOT, encoding: 'utf8', timeout: 300000 });
          const raw = String((r.stdout || '') + (r.stderr || '')).trim();
          let okRun = r.status === 0;
          if (/打开案件失败|CASE_NOT_FOUND|NO_CURRENT_DETAIL_PAGE|bootstrap|本批完成：0\/|QUEUE_TIMEOUT|执行失败/.test(raw)) okRun = false;
          const fsx = require('fs');
          const readJsonSafe = (file) => { try { return JSON.parse(fsx.readFileSync(file, 'utf8')); } catch (e) { return null; } };
          const fields = [{ label: '状态', value: okRun ? '执行成功' : '执行失败' }];
          const pick = (re) => { const m = raw.match(re); return m ? m[1] : ''; };
          const push = (label, value) => { if (value !== undefined && value !== null && String(value).trim() !== '') fields.push({ label, value: String(value) }); };
          const plainRule = (desc) => {
            const raw = String(desc || '');
            const m = raw.match(/^([A-Za-z]{1,4}-[^：:]{1,24}-\d+|R\d+)[：:]\s*/);
            const map = { 'R1': '案件类型', 'R2': '职业', 'R3': '地址', 'R4': '未成年关系', 'R5': '险种', 'R6': '既往赔案' };
            if (!m) return raw;
            const code = m[1];
            let name = map[code] || '';
            if (!name && /^C-职业/.test(code)) name = '职业';
            if (!name && /^C-医院/.test(code)) name = '医院';
            if (!name && /^C-发票/.test(code)) name = '发票';
            if (!name && /^C-影像/.test(code)) name = '影像';
            if (!name && /^C-材料/.test(code)) name = '材料';
            if (!name && /^C-分页/.test(code)) name = '分页';
            const rest = raw.slice(m[0].length);
            return name ? (name + '：' + rest) : rest;
          };
          const argsText = String(cfg && cfg.args || '');

          if (!okRun) {
            const errLines = raw.split(/\r?\n/).filter(Boolean).slice(-4).join(' ');
            fields.push({ label: '失败原因', value: errLines || ('退出码 ' + r.status) });
          } else if (sk.id === 'capture') {
            const dirIn = pick(/DIR=([^\r\n]+)/) || pick(/目录[：:]\s*([^\r\n]+)/);
            let dir = dirIn ? dirIn.trim().replace(/^CASE=.*? /, '') : '';
            const caseNo = pick(/CASE=(LA\d+)/) || pick(/detail case=(LA\d+)/);
            if (!dir && caseNo) dir = 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\保单层与理赔层信息对比\\原始\\案件-' + caseNo;
            if (!dir || !fsx.existsSync(dir)) {
              try {
                const root = 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\保单层与理赔层信息对比\\原始';
                const dirs = fsx.readdirSync(root).filter((n) => n.startsWith('案件-')).map((n) => ({ n, t: fsx.statSync(root + '\\' + n).mtimeMs })).sort((a, b) => b.t - a.t);
                if (dirs.length) dir = root + '\\' + dirs[0].n;
              } catch (e) { /* ignore */ }
            }
            if (dir) {
              const findFile = (prefix) => { try { const names = fsx.readdirSync(dir).filter((n) => n.startsWith(prefix) && n.endsWith('.json')); if (!names.length) return null; return path.join(dir, names.sort().pop()); } catch (e) { return null; } };
              const pol = readJsonSafe(findFile('Ego-07-保单客户信息-') || '');
              const occ = readJsonSafe(findFile('Ego-07-保单职业-') || '');
              const sup = readJsonSafe(findFile('Ego-07-补采2-') || '');
              const real = readJsonSafe(findFile('Ego-07-真实-') || '');
              const ins = pol && pol.被保人 ? pol.被保人 : {};
              const holder = pol && pol.投保人 ? pol.投保人 : {};
              const cust = (sup && sup.customer) || {};
              const want = String((cfg && cfg.args || '').match(/LA\d{6,}/) || [''])[0];
              if (want && caseNo && want !== caseNo) {
                fields.push({ label: '注意', value: '采集到的案件(' + caseNo + ')与请求(' + want + ')不一致，已停止展示细节' });
                return { summary: sk.name + '：案件不匹配', fields };
              }
              if (caseNo) push('立案号', caseNo);
              if (cust.name) push('被保人姓名', cust.name);
              if (cust.id_no) push('身份证号', cust.id_no);
              if (cust.id_type) push('证件类型', cust.id_type);
              if (cust.birth_date) push('出生日期', cust.birth_date);
              if (cust.occupation_raw) push('职业（理赔层）', cust.occupation_raw);
              if (cust.address_full) push('联系地址', cust.address_full);
              if (ins.姓名) push('保单层-被保人', ins.姓名);
              if (ins.证件号码) push('保单层-证件号', ins.证件号码);
              if (ins.证件有效起期) push('保单层-证件有效期', ins.证件有效起期 + ' 至 ' + (ins.证件有效止期 || ''));
              if (ins.职业) push('保单层-职业', ins.职业 + '　工作单位：' + (ins.工作单位 || '无'));
              if (holder.姓名) push('保单层-投保人', holder.姓名 + '　职业：' + (holder.职业 || ''));
              if (occ && occ.是否一致) push('职业是否一致', occ.是否一致 + (occ.不一致说明 ? '（' + occ.不一致说明 + '）' : ''));
              const riders = (sup && sup.policies) || [];
              const valid = riders.filter((x) => x && x.status === '有效').slice(0, 3);
              valid.forEach((x, i) => push('有效险种' + (i + 1), (x.rider_name || '') + '｜' + (x.policy_no || '') + '｜' + (x.period || '')));
            }
            if (!fields.some((f) => f.label === '立案号')) fields.push({ label: '提示', value: '采集完成，但没解析到案件目录：' + (raw.split('\n').slice(-2).join(' ') || '') });
          } else if (sk.id === 'compare') {
            const outIn = (argsText.match(/--out\s+"?([^"]+)"?/) || [])[1] || '';
            const outDir = outIn.trim();
            const result = outDir ? readJsonSafe(outDir + '\\对比结果.json') : null;
            if (result) {
              const ci = result.案件信息 || {};
              const cl = result.客户层信息 || {};
              push('立案号', ci.case_no);
              push('被保人姓名', cl.客户姓名);
              push('身份证号', cl.证件号码);
              push('证件类型', cl.证件类型);
              push('证件有效期', (cl.证件有效起期 || '') + ' 至 ' + (cl.证件有效止期 || ''));
              push('出生日期', cl.出生日期);
              push('职业（理赔层）', cl.职业);
              push('联系地址', cl.联系地址);
              push('手机', cl.联系电话);
              const po = result.保单职业 || {};
              if (po.被保人) push('保单层-被保人职业', (po.被保人.职业代码 || '') + '-' + (po.被保人.职业名称 || '') + '　工作单位：' + (po.被保人.工作单位 || ''));
              if (po.是否一致) push('职业是否一致', po.是否一致);
              if (result.影像材料识别) push('影像材料识别', '已登记 ' + (result.影像材料识别.已识别数量 || 0) + ' 类');
              const hits = Array.isArray(result.规则命中项) ? result.规则命中项 : [];
              hits.forEach((h, i) => push('问题' + (i + 1), plainRule((h.编号 ? h.编号 + '：' : '') + (h.说明 || ''))));
              const pends = Array.isArray(result.待核项) ? result.待核项 : [];
              pends.forEach((h, i) => push('待核' + (i + 1), plainRule((h.编号 ? h.编号 + '：' : '') + (h.说明 || ''))));
              if (result.统计) push('统计', '规则 ' + result.统计.规则总数 + ' 条；命中 ' + result.统计.命中 + '；通过 ' + result.统计.通过 + '；待核 ' + result.统计.待核);
              if (result.结论) push('结论', String(result.结论).slice(0, 120));
            } else {
              const total = pick(/规则\s*(\d+)\s*条/);
              const hit = pick(/命中\s*(\d+)/);
              const pass = pick(/通过\s*(\d+)/);
              const pend = pick(/待核\s*(\d+)/);
              const concl = pick(/结论：([^\n]+)/);
              if (total) push('规则总数', total + ' 条');
              if (hit) push('命中项', hit + ' 项');
              if (pass) push('通过', pass + ' 项');
              if (pend) push('待核', pend + ' 项');
              if (concl) push('结论', concl.trim());
            }
          } else if (sk.id === 'oneclick') {
            const caseNo = (String(cfg && cfg.args || '').match(/LA\d{6,}/) || [''])[0];
            const root = 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\保单层与理赔层信息对比\\原始';
            let result = null;
            if (caseNo) result = readJsonSafe(root + '\\案件-' + caseNo + '\\对比结果.json');
            if (!result) {
              try {
                const dirs = fsx.readdirSync(root).filter((n) => n.startsWith('案件-')).map((n) => ({ n, t: fsx.statSync(root + '\\' + n).mtimeMs })).sort((a, b) => b.t - a.t);
                if (dirs.length) result = readJsonSafe(root + '\\' + dirs[0].n + '\\对比结果.json');
              } catch (e) { /* ignore */ }
            }
            if (result) {
              const ci = result.案件信息 || {};
              const cl = result.客户层信息 || {};
              push('立案号', ci.case_no || caseNo);
              push('被保人姓名', cl.客户姓名);
              push('身份证号', cl.证件号码);
              push('证件有效期', (cl.证件有效起期 || '') + ' 至 ' + (cl.证件有效止期 || ''));
              push('职业（理赔层）', cl.职业);
              push('联系地址', cl.联系地址);
              const po = result.保单职业 || {};
              const caseDirForPol = caseNo ? (root + '\\案件-' + caseNo) : '';
              let polInfo = null;
              if (caseDirForPol) {
                try {
                  const names = fsx.readdirSync(caseDirForPol).filter((n) => n.startsWith('Ego-07-保单客户信息-') && n.endsWith('.json'));
                  if (names.length) polInfo = readJsonSafe(path.join(caseDirForPol, names.sort().pop()));
                } catch (e) { /* ignore */ }
              }
              const insP = polInfo && polInfo.被保人 ? polInfo.被保人 : {};
              const holderP = polInfo && polInfo.投保人 ? polInfo.投保人 : {};
              if (insP.姓名) push('保单层-被保人', insP.姓名);
              if (insP.证件号码) push('保单层-证件号', insP.证件号码);
              if (insP.证件有效起期) push('保单层-证件有效期', insP.证件有效起期 + ' 至 ' + (insP.证件有效止期 || ''));
              if (insP.职业) push('保单层-职业', insP.职业 + '　工作单位：' + (insP.工作单位 || '无'));
              if (holderP.姓名) push('保单层-投保人', holderP.姓名 + '　职业：' + (holderP.职业 || ''));
              if (po.被保人 && !insP.职业) push('保单层-职业', (po.被保人.职业名称 || '') + '　工作单位：' + (po.被保人.工作单位 || '无'));
              if (po.是否一致) push('职业是否一致', po.是否一致);
              const hits = Array.isArray(result.规则命中项) ? result.规则命中项 : [];
              hits.forEach((h, i) => push('问题' + (i + 1), plainRule((h.编号 ? h.编号 + '：' : '') + (h.说明 || ''))));
              const pends = Array.isArray(result.待核项) ? result.待核项 : [];
              pends.forEach((h, i) => push('待核' + (i + 1), plainRule((h.编号 ? h.编号 + '：' : '') + (h.说明 || ''))));
              if (result.统计) push('统计', '规则 ' + result.统计.规则总数 + ' 条；命中 ' + result.统计.命中 + '；通过 ' + result.统计.通过 + '；待核 ' + result.统计.待核);
            } else {
              const total = pick(/规则\s*(\d+)\s*条/); const hit = pick(/命中\s*(\d+)/); const pass = pick(/通过\s*(\d+)/); const pend = pick(/待核\s*(\d+)/);
              if (total) push('规则总数', total + ' 条'); if (hit) push('命中项', hit + ' 项'); if (pass) push('通过', pass + ' 项'); if (pend) push('待核', pend + ' 项');
            }
          } else if (sk.id === 'nav') {
            const c = pick(/detail case=(LA\d+)/);
            const ok = pick(/ok=(true|false)/);
            if (c) push('进入案件', c);
            push('详情页', ok === 'true' ? '已进入' : '未进入');
          } else if (sk.id === 'fill') {
            push('台账', raw.split(/\r?\n/).filter(Boolean).slice(0, 4).join(' '));
          }

          const summaryMap = { compare: '对比完成', capture: '采集完成', nav: '已进入案件详情', oneclick: '跑批完成', fill: '台账处理完成' };
          const key = sk.id;
          return { summary: sk.name + (okRun ? '：' + (summaryMap[key] || '执行完成') : '：执行失败'), fields };
        },
      };
    });
  }
} catch (error) { /* 技能节点加载失败不影响原节点 */ }

const CATALOG = Object.entries(NODE_TYPES).map(([type, def]) => ({
  type,
  skillId: def.skillId || '',
  name: def.name,
  group: def.group,
  icon: def.icon,
  color: def.color,
  desc: def.desc,
  fields: def.fields,
}));

/* ---------------------------------------------------------------- 模型调用 */

async function chatCompletion(settings, messages, options = {}) {
  if (!settings.key) throw new Error('还没有配置 API 密钥');
  const model = normalizeModel(options.model || settings.textModel, settings.textModel || 'deepseek-flash');
  const endpoint = String(settings.endpoint || 'https://api.deepseek.com').replace(/\/+$/, '');
  const body = {
    model,
    messages,
    temperature: options.temperature == null ? 0.4 : options.temperature,
    stream: false,
  };
  if (options.tools) {
    body.tools = options.tools;
    body.tool_choice = 'auto';
  }
  let lastError = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const response = await fetch(endpoint + '/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.key}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(90000),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        const message = data.error?.message || data.message || `HTTP ${response.status}`;
        if ((response.status === 429 || response.status >= 500) && attempt < 2) {
          lastError = new Error(message);
          await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
          continue;
        }
        throw new Error(message);
      }
      const message = data.choices?.[0]?.message;
      if (!message) throw new Error('模型没有返回消息');
      return message;
    } catch (error) {
      lastError = error;
      const retryable = /fetch failed|network|ECONNRESET|ECONNREFUSED|ETIMEDOUT|timeout|aborted/i.test(String(error.message || error));
      if (!retryable || attempt >= 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
    }
  }
  throw lastError || new Error('模型调用失败');
}

async function callModel(settings, messages, temperature = 0.4, modelOverride) {
  const message = await chatCompletion(settings, messages, { temperature, model: modelOverride });
  return (message.content || '').trim() || (message.reasoning_content || '').trim() || '模型没有返回内容';
}

function saveChatImage(dataUrl) {
  const match = String(dataUrl || '').match(/^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) throw new Error('图片格式不支持');
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const buffer = Buffer.from(match[2].replace(/\s/g, ''), 'base64');
  if (!buffer.length) throw new Error('图片是空的');
  if (buffer.length > 6 * 1024 * 1024) throw new Error('图片太大，请压到 6MB 以内');
  const name = `chat-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(CHAT_IMAGE_DIR, name), buffer);
  try {
    const files = fs.readdirSync(CHAT_IMAGE_DIR).filter((item) => item.startsWith('chat-')).sort();
    while (files.length > 200) fs.unlinkSync(path.join(CHAT_IMAGE_DIR, files.shift()));
  } catch (error) { /* ignore */ }
  return { name, url: '/api/chat-image/' + name, size: buffer.length };
}

function runOcr(file) {
  return new Promise((resolve) => {
    const localPython = path.join(ROOT, '程序', 'python', 'Scripts', 'python.exe');
    const externalPython = 'C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe';
    const python = fs.existsSync(localPython) ? localPython : externalPython;
    const localScript = path.join(ROOT, '源码', '本地识别.py');
    const externalScript = path.join(ROOT, '..', '分项办事员', '影像识别', '本地识别.py');
    const script = fs.existsSync(localScript) ? localScript : externalScript;
    if (!fs.existsSync(python) || !fs.existsSync(script)) {
      resolve({ ok: false, error: '本地识别不可用' });
      return;
    }
    execFile(python, [script, file], { timeout: 30000, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        resolve({ ok: false, error: String(stderr || error.message || '识别失败').slice(0, 300) });
        return;
      }
      try {
        const data = JSON.parse(stdout);
        const text = (data.items || []).map((item) => String(item.text || '').trim()).filter(Boolean).join('\n');
        resolve({ ok: true, text });
      } catch (parseError) {
        resolve({ ok: false, error: '识别结果解析失败' });
      }
    });
  });
}

/* ---------------------------------------------------------------- 流程与案例 */

function snapshotFlow(flow) {
  const { id, name, desc, tag, nodes, edges } = flow;
  return { id, name, desc, tag, nodes, edges };
}
function publishedFlow(flow) {
  if (!flow || !Array.isArray(flow.versions)) return flow;
  return flow.versions.find(v => v.number === flow.activeVersion)?.flow;
}
function loadFlows() {
  let flows = readJson(FLOWS_FILE, null);
  if (!Array.isArray(flows) || !flows.length) {
    const templates = loadTemplates();
    flows = templates.slice(0, 1).map((tpl, index) => ({
      id: 'flow-seed-' + (index + 1),
      name: tpl.name,
      desc: tpl.desc,
      tag: tpl.tag || '',
      nodes: clone(tpl.nodes),
      edges: clone(tpl.edges),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    }));
    writeJson(FLOWS_FILE, flows);
  }
  return flows;
}
function saveFlows(flows) {
  writeJson(FLOWS_FILE, flows);
}
function loadTemplates() {
  if (!fs.existsSync(TPL_DIR)) return [];
  return fs.readdirSync(TPL_DIR)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort()
    .map((name) => {
      const tpl = readJson(path.join(TPL_DIR, name), null);
      if (!tpl || !Array.isArray(tpl.nodes)) return null;
      return { id: path.basename(name, '.json'), name: tpl.name || path.basename(name, '.json'), desc: tpl.desc || '', tag: tpl.tag || '', nodes: tpl.nodes, edges: tpl.edges || [] };
    })
    .filter(Boolean);
}
function loadCases() {
  if (!fs.existsSync(CASE_DIR)) return [];
  return fs.readdirSync(CASE_DIR)
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort()
    .map((name) => {
      const item = readJson(path.join(CASE_DIR, name), null);
      if (!item || !item.data) return null;
      return {
        id: item.id || path.basename(name, '.json'),
        name: item.name || '未命名案例',
        tag: item.tag || '',
        brief: item.brief || '',
        selfPay: item.data.selfPay,
        expectedType: item.expectedType || '',
        data: item.data,
      };
    })
    .filter(Boolean);
}

function normalizeFlow(input) {
  const nodes = (Array.isArray(input.nodes) ? input.nodes : [])
    .filter((n) => n && NODE_TYPES[n.type])
    .map((n, index) => ({
      id: text(n.id) || 'n' + (index + 1),
      type: n.type,
      title: text(n.title) || NODE_TYPES[n.type].name,
      x: n.x != null && n.x !== '' && Number.isFinite(Number(n.x)) ? Number(n.x) : 80 + (index % 4) * 300,
      y: n.y != null && n.y !== '' && Number.isFinite(Number(n.y)) ? Number(n.y) : 80 + Math.floor(index / 4) * 160,
      config: n.config && typeof n.config === 'object' ? n.config : {},
    }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = (Array.isArray(input.edges) ? input.edges : [])
    .filter((e) => e && ids.has(e.from) && ids.has(e.to) && e.from !== e.to)
    .map((e, index) => ({ id: text(e.id) || 'e' + (index + 1), from: e.from, to: e.to }));
  return { nodes, edges };
}

/* ---------------------------------------------------------------- 运行引擎 */

const RUNS = new Map();

function orderNodes(flow) {
  const nodes = flow.nodes || [];
  const edges = flow.edges || [];
  const map = new Map(nodes.map((n) => [n.id, n]));
  const indegree = new Map(nodes.map((n) => [n.id, 0]));
  const next = new Map(nodes.map((n) => [n.id, []]));
  for (const edge of edges) {
    if (!map.has(edge.from) || !map.has(edge.to)) continue;
    next.get(edge.from).push(edge.to);
    indegree.set(edge.to, indegree.get(edge.to) + 1);
  }
  if (map.size !== nodes.length) throw new Error('流程有重复的节点编号');
  const queue = nodes.filter((node) => indegree.get(node.id) === 0);
  const order = [];
  for (let index = 0; index < queue.length; index++) {
    const node = queue[index];
    order.push(node);
    for (const id of next.get(node.id)) {
      const remaining = indegree.get(id) - 1;
      indegree.set(id, remaining);
      if (remaining === 0) queue.push(map.get(id));
    }
  }
  if (order.length !== nodes.length) throw new Error('流程包含循环连线，请调整后再试跑');
  return order;
}

function pushIssues(run, node, issues) {
  for (const issue of issues || []) run.issues.push({ nodeId: node.id, node: node.title, text: issue });
}

async function executeNode(run, node, settings) {
  const def = NODE_TYPES[node.type];
  const startedAt = Date.now();
  const env = { settings, cases: loadCases() };
  let result;
  try {
    result = (await def.run(run.context, node.config || {}, env)) || {};
  } catch (error) {
    result = { status: 'error', summary: '节点执行失败', issues: [error.message || String(error)] };
  }
  const issues = result.issues || [];
  pushIssues(run, node, issues);
  const step = {
    nodeId: node.id,
    type: node.type,
    title: node.title || def.name,
    status: result.status || (issues.length ? 'warning' : 'done'),
    summary: result.summary || '',
    fields: result.fields || [],
    issues,
    note: result.note || '',
    output: result.output || null,
    startedAt,
    ms: Date.now() - startedAt,
  };
  run.steps.push(step);
  if (result.status === 'waiting') {
    run.status = 'paused';
    run.pausedStep = step.nodeId;
    return false;
  }
  if (step.status === 'error') run.status = 'error';
  if (issues.length && node.config && node.config.haltOnIssue) {
    run.status = 'blocked';
    return false;
  }
  return true;
}

function verdictFor(run) {
  if (run.status === 'error') return { level: 'error', title: '流程中断', text: (run.issues[0] && run.issues[0].text) || '有节点执行失败。' };
  if (run.status === 'blocked') {
    return { level: 'warning', title: '流程已暂停', text: run.issues.length ? `按设置暂停：${run.issues[0].text}` : '检查节点发现阻断问题，按设置暂停。' };
  }
  const type = run.context.vars.caseType || run.context.case.caseType || '未判断';
  if (run.issues.length) {
    return { level: 'warning', title: '需要人工处理', text: `共 ${run.issues.length} 项问题，处理后再保存提交。` };
  }
  return { level: 'ok', title: '资料核查通过', text: `建议按「${type}」处理；保存和提交仍由本人在理赔系统里完成。` };
}

async function advance(run, settings) {
  const nodes = run._nodes;
  while (run.index < nodes.length) {
    const node = nodes[run.index];
    run.index += 1;
    const canContinue = await executeNode(run, node, settings);
    if (!canContinue) break;
  }
  if (run.status === 'running') {
    if (run.index >= nodes.length) {
      run.status = 'done';
      run.endedAt = nowIso();
      run.verdict = verdictFor(run);
    }
  } else if (run.status !== 'paused') {
    run.endedAt = run.endedAt || nowIso();
    run.verdict = run.verdict || verdictFor(run);
  }
  persistRuns();
}

function publicRun(run) {
  return {
    id: run.id,
    flowId: run.flowId,
    flowName: run.flowName,
    caseId: run.caseId,
    caseName: run.caseName,
    status: run.status,
    steps: run.steps.map((s) => ({ ...s, output: s.output && s.output.case ? undefined : s.output })),
    issues: run.issues,
    verdict: run.verdict || null,
    vars: run.context.vars,
    startedAt: run.startedAt,
    endedAt: run.endedAt || null,
    pausedStep: run.pausedStep || null,
  };
}

const HISTORY = [];
function persistRuns() {
  const recent = Array.from(RUNS.values())
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, 30)
    .map((run) => ({
      id: run.id,
      flowName: run.flowName,
      caseName: run.caseName,
      status: run.status,
      issues: run.issues.length,
      startedAt: run.startedAt,
      endedAt: run.endedAt || null,
    }));
  writeJson(RUNS_FILE, recent);
}
function recentRuns() {
  const saved = readJson(RUNS_FILE, []);
  return Array.isArray(saved) ? saved.slice(0, 8) : [];
}

async function startRun({ flow, caseId, caseData }) {
  let caseItem = null;
  if (caseData && typeof caseData === 'object') {
    // 允许不带案例库直接用一条临时案例试跑
    caseItem = { id: 'inline-case', name: caseData.caseNo || '临时案例', data: caseData };
  } else {
    const cases = loadCases();
    caseItem = caseId ? cases.find((c) => c.id === caseId) : cases[0];
    if (caseId && !caseItem) throw new Error('所选案例已不存在，请刷新案例库');
    if (!caseItem) throw new Error('案例库是空的，请先添加一个案例');
  }
  const normalized = normalizeFlow(flow);
  if (!normalized.nodes.length) throw new Error('流程里还没有节点');
  const ordered = orderNodes(normalized);
  const run = {
    id: uid('run'),
    flowId: flow.id || '',
    flowName: flow.name || '未命名流程',
    caseId: caseItem.id,
    caseName: caseItem.name,
    status: 'running',
    steps: [],
    issues: [],
    order: ordered.map((n) => n.id),
    _nodes: ordered,
    index: 0,
    context: null,
    startedAt: nowIso(),
    verdict: null,
  };
  // 让 ctx.issues 与 run.issues 共用同一个数组，节点里能读能写
  run.context = {
    case: clone(caseItem.data),
    policy: clone(caseItem.data.policy || {}),
    invoices: clone(caseItem.data.invoices || []),
    vars: {},
    issues: run.issues,
  };
  RUNS.set(run.id, run);
  await advance(run, readSettings());
  return publicRun(run);
}

/* ---------------------------------------------------------------- HTTP 工具 */

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' });
  res.end(body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 8_000_000) reject(new Error('请求太大'));
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}
function safeJoin(base, urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]).replace(/^\/+/, '');
  const target = path.resolve(base, clean);
  return target.startsWith(path.resolve(base)) ? target : null;
}
function serveFile(res, file) {
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    const mime = {
      '.html': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.mjs': 'text/javascript; charset=utf-8',   // 174：条款查询用的 ES 模块（PDF.js、拼音搜索），不给这个浏览器拒绝加载
      '.gif': 'image/gif',
      '.json': 'application/json; charset=utf-8',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.ico': 'image/x-icon',
      '.pdf': 'application/pdf',
      '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      '.doc': 'application/msword',
    };
    res.writeHead(200, { 'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

function ensureSkillExecutor() {
  try {
    const { spawn } = require('child_process');
    const script = 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\工作流模块\\ego队列执行器.ps1';
    if (!fs.existsSync(script)) return;
    const lock = path.join(path.dirname(script), 'ego队列', '执行器.pid');
    if (fs.existsSync(lock)) {
      const pidText = String(fs.readFileSync(lock, 'utf8')).trim();
      const pid = parseInt(pidText, 10);
      if (pid > 0) {
        try { process.kill(pid, 0); return; } catch (e) { /* 进程已退出，继续启动 */ }
      }
    }
    // 不从平台进程直接拉起执行器：平台进程无控制台，ego-browser 会连不上 ego_cli。
    // 执行器由 工作流模块\启动执行器.ps1 在带控制台的宿主里启动；这里只做存在性检查。
    try { fs.writeFileSync(path.join(path.dirname(script), 'ego队列', '执行器_提示.txt'), 'executor must be started by 启动执行器.ps1'); } catch (e) { /* ignore */ }
  } catch (error) { /* 启动失败不阻塞平台 */ }
}
setTimeout(() => { try { ensureSkillExecutor(); } catch (e) { /* ignore */ } }, 2000);

function capabilities() {
  // 2026-12-01 清理：只留现在流程里真在用的；旧的总助手、影像整理等已不在主线上，去掉
  const S = path.join(ROOT, '工作流', '01_自动理赔', '07初审', '脚本');
  const where = (cmd) => {
    try {
      const r = require('child_process').spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], { encoding: 'utf8', windowsHide: true });
      return String(r.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean)[0] || '';
    } catch (e) { return ''; }
  };
  let lark = '';
  try { lark = feishuSelfConfig().bin; } catch (e) { lark = ''; }
  const items = [
    { name: '浏览器自动化（ego-browser）', detail: '控制本机浏览器读内网页面、点按钮：初审采集、资料确认付款都靠它', file: where('ego-browser') },
    { name: '本地文字识别（RapidOCR）', detail: '影像逐页认字，图片不出本机', file: 'C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe' },
    { name: '初审规则引擎', detail: '保单层、理赔层、材料、影像规则判定（规则引擎.py）', file: path.join(S, '规则引擎.py') },
    { name: '影像识别与单据分类', detail: '认出每页是发票、病历还是身份证，抠发票金额（影像识别.py / 单据规则.py）', file: path.join(S, '影像识别.py') },
    { name: '职业代码规则库', detail: '职业代码表.json，判断职业类别', file: path.join(ROOT, '工作流', '01_自动理赔', '07初审', '规则', '职业代码表.json') },
    { name: '情况说明生成器', detail: '孙辈等关系证明的情况说明，直接出 JPG（签名样板在私有文件夹）', file: path.join(S, '情况说明生成.py') },
    { name: '资料确认付款脚本', detail: '工作台「资料确认 · 自动付款」每 5 分钟调用它', file: AUTOPAY_SCRIPT },
    { name: '飞书命令行（lark-cli）', detail: '机器人发补件通知、付款通知', file: lark },
    { name: '桌面小狗', detail: '台账里圈行后双击，发补件通知', file: path.join(ROOT, '工具', 'build', 'ddg.exe') },
    { name: '台账自动填写', detail: '自动填表 18 版', file: path.join(ROOT, '..', '..', '自动填表', '18版', 'CaseClipboardAssistant.exe') },
  ];
  // 追加「技能清单.json」里登记的能力（我们自己做好的技能，供工作流调用）
  try {
    const skillFile = path.join(DATA, '技能清单.json');
    if (fs.existsSync(skillFile)) {
      const skills = JSON.parse(fs.readFileSync(skillFile, 'utf8'));
      for (const sk of skills) {
        if (!sk || !sk.name) continue;
        items.push({ name: sk.name, detail: sk.detail || '', file: sk.exec || '', skill: true, skillId: sk.id || '', kind: sk.kind || '', status: sk.status || '已接入' });
      }
    }
  } catch (error) { /* 技能清单异常不影响原有能力 */ }
  return items.map((item) => {
    let exists = false;
    try { exists = fs.existsSync(item.file); } catch (error) { exists = false; }
    return { ...item, exists };
  });
}


/* ---------------------------------------------------------------- 补件通知 */
const BUJIAN_FLOW_ID = 'flow-bujian';
const BUJIAN_SENT_FILE = path.join(DATA, '补件通知-已发.json');
function bujianContacts(textValue) {
  return String(textValue || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => { const i = l.indexOf('='); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : null; })
    .filter((x) => x && x[0] && x[1]);
}
function bujianKey(r) {
  // 同一行同一条备注只发一次；备注改了算新的一条
  return [r.row, String(r.insured || '').trim(), String(r.date || '').trim(), String(r.remark || '').trim()].join('|');
}
function bujianSent() { const v = readJson(BUJIAN_SENT_FILE, {}); return v && typeof v === 'object' ? v : {}; }
function bujianSaveSent(v) { writeJson(BUJIAN_SENT_FILE, v); }
function bujianDate(value) {
  const t = String(value || '').trim();
  let m = t.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  m = t.match(/^(\d{1,2})\s*[-/.月]\s*(\d{1,2})日?$/);   // 只有月日：按今年
  if (m) return new Date(new Date().getFullYear(), Number(m[1]) - 1, Number(m[2]));
  if (/^\d{5}$/.test(t)) return new Date(Date.UTC(1899, 11, 30) + Number(t) * 86400000);   // 表格日期序号
  return null;
}
function bujianLarkCli(configured) {
  const { spawnSync } = require('child_process');
  if (configured && fs.existsSync(configured)) return configured;
  // npm 装的是 lark-cli.cmd 外壳；直接调 .cmd 要经过 cmd.exe，消息里的换行会被截断，所以找它背后的 exe
  const where = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['lark-cli'], { encoding: 'utf8' });
  const hits = String(where.stdout || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  for (const h of hits) {
    if (!/\.(cmd|ps1)$/i.test(h)) return h;
    const base = path.join(path.dirname(h), 'node_modules', '@larksuite', 'cli');
    const stack = [base];
    for (let depth = 0; stack.length && depth < 400; depth++) {
      const dir = stack.shift();
      let list = [];
      try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { continue; }
      for (const d of list) {
        const full = path.join(dir, d.name);
        if (d.isDirectory() && d.name !== 'node_modules') stack.push(full);
        else if (/^lark-cli(\.exe)?$/i.test(d.name)) return full;
      }
    }
  }
  return '';
}
function bujianFlow() {
  const flows = loadFlows();
  let flow = flows.find((f) => f.id === BUJIAN_FLOW_ID);
  if (!flow) {
    flow = {
      id: BUJIAN_FLOW_ID,
      name: '补件通知 · 飞书',
      desc: '桌面小狗双击触发：台账里圈选的行，M 列有备注的按机构发给对应的人；先在小狗卡片里确认再发。',
      tag: '通知',
      nodes: [
        { id: 'b1', type: 'start', title: '小狗双击', x: 80, y: 60, config: { note: '桌面小狗送来台账圈选的行' } },
        { id: 'b2', type: 'bujian_build', title: '拼补件通知', x: 400, y: 60, config: { contacts: '', days: 5 } },
        { id: 'b3', type: 'human_confirm', title: '小狗卡片确认', x: 720, y: 60, config: { title: '确认发送补件通知', note: '在小狗旁边的卡片里点「确认发送」', checklist: '收件人对不对\n内容对不对' } },
        { id: 'b4', type: 'bujian_send', title: '飞书发送', x: 1040, y: 60, config: { ids: '', larkCli: '', dryRun: false, identity: 'bot' } },
        { id: 'b5', type: 'end', title: '结束', x: 1360, y: 60, config: { note: '补件通知发完' } },
      ],
      edges: [{ from: 'b1', to: 'b2' }, { from: 'b2', to: 'b3' }, { from: 'b3', to: 'b4' }, { from: 'b4', to: 'b5' }],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    flows.push(flow);
    saveFlows(flows);
  }
  // 用户要求：平台里改完名字小狗立刻生效，所以直接用草稿，不取发布版本
  return flow;
}


/* ---------------------------------------------------------------- 飞书发给本人（自动付款等通知用） */
// 收件人和 lark-cli 配置都复用「补件通知 · 飞书」流程里「飞书发送」节点，用户只在一个地方维护
function feishuSelfConfig() {
  const flow = loadFlows().find((f) => f.id === BUJIAN_FLOW_ID);
  const node = flow && (flow.nodes || []).find((n) => n.type === 'bujian_send');
  const cfg = (node && node.config) || {};
  const ids = new Map(bujianContacts(cfg.ids));
  return { bin: bujianLarkCli(cfg.larkCli), self: cfg.copySelfId || ids.get('乔正一') || '', identity: cfg.identity === 'user' ? 'user' : 'bot' };
}
function feishuToSelf(text) {
  const { bin, self, identity } = feishuSelfConfig();
  if (!bin || !self) return { ok: false, error: !bin ? '找不到 lark-cli' : '「飞书发送」节点里没配本人 open_id' };
  const args = ['api', 'POST', '/open-apis/im/v1/messages', '--as', identity,
    '--params', JSON.stringify({ receive_id_type: 'open_id' }),
    '--data', JSON.stringify({ receive_id: self, msg_type: 'text', content: JSON.stringify({ text }) })];
  const r = require('child_process').spawnSync(bin, args, { encoding: 'utf8', timeout: 30000, windowsHide: true });
  const out = String(r.stdout || '') + String(r.stderr || '');
  return r.status === 0 && !/"code"\s*:\s*[1-9]/.test(out) ? { ok: true } : { ok: false, error: out.replace(/\s+/g, ' ').slice(0, 200) };
}

// 083：git 通道任务单做完的结果通知。用户要求：只能发给机器人和乔正一的私聊，绝不发给任何其他人。
// 收件人只认「乔正一」这一个人（成员表里的乔正一 → 节点里的本人 open_id），不从消息内容、任务单、参数里取收件人。
function notifyQiaoOnly(text) {
  const flow = loadFlows().find((f) => f.id === BUJIAN_FLOW_ID);
  const node = flow && (flow.nodes || []).find((n) => n.type === 'bujian_send');
  const cfg = (node && node.config) || {};
  const qiao = new Map(bujianContacts(cfg.ids)).get('乔正一') || cfg.copySelfId || '';
  const bin = bujianLarkCli(cfg.larkCli);
  if (!bin || !qiao) return { ok: false, error: !bin ? '找不到 lark-cli' : '没找到乔正一的 open_id' };
  const args = ['api', 'POST', '/open-apis/im/v1/messages', '--as', 'bot',
    '--params', JSON.stringify({ receive_id_type: 'open_id' }),
    '--data', JSON.stringify({ receive_id: qiao, msg_type: 'text', content: JSON.stringify({ text: String(text).slice(0, 1500) }) })];
  const r = require('child_process').spawnSync(bin, args, { encoding: 'utf8', timeout: 30000, windowsHide: true });
  const out = String(r.stdout || '') + String(r.stderr || '');
  return r.status === 0 && !/"code"\s*:\s*[1-9]/.test(out) ? { ok: true } : { ok: false, error: out.replace(/\s+/g, ' ').slice(0, 200) };
}

/* ---------------------------------------------------------------- 资料确认 · 自动付款（2026-12-01 用户要求：全天每 5 分钟查一次，有件就付，付了飞书告诉我） */
const AUTOPAY_CFG_FILE = path.join(DATA, '自动付款.json');
const AUTOPAY_LOG_FILE = path.join(DATA, '自动付款记录.json');
const AUTOPAY_SCRIPT = path.join(ROOT, '工作流', '01_自动理赔', '资料确认', '资料确认-付款.mjs');
const AUTOPAY_REPORT = 'C:/Users/qzy/Desktop/智能体平台总工作区/资料确认/资料确认-最近一次.json';
const autopayState = { running: false, lastAt: null, lastResult: '', lastErrorNotifiedAt: 0, stuckNotified: new Set() };
// 自动初审值守（041）：计划任务「理赔-初审值守」每 10 分钟扫 07 列表，新案自动初审并登记台账；开关默认关
const CHUSHEN_CFG_FILE = path.join(DATA, '自动初审.json');
const CHUSHEN_LOG_FILE = path.join(DATA, '自动初审记录.json');
const LEDGER_SENT_FILE = path.join(DATA, '台账登记-已发.json');
function chushenConfig() { return { enabled: false, intervalMin: 10, max: 5, register: true, ...readJson(CHUSHEN_CFG_FILE, {}) }; }
// 064：「立即跑一轮」不再调计划任务——这台电脑上从平台（node）里查/叫计划任务一律报「系统找不到指定的路径」
// （用户普通窗口里直接 node 调 schtasks、Get-ScheduledTask 都一样，直接在 PowerShell 里跑却正常，像是安全软件拦了）。
// 改成：平台只放一个「请马上跑」标记文件；计划任务改成每分钟醒一次，见到标记就跑，没标记且没到间隔就直接退出。
function runNowFlag(kind) {
  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(path.join(DATA, `立即跑一轮-${kind}.flag`), nowIso(), 'utf8');
}
// 自动填表（042）：平台一开就把填表 exe 拉起来（最小化），挂了再拉；收件夹里的整包卡住就飞书提醒
const FILLER_CFG = path.join(DATA, '自动填表.json');
const FILLER_EXE_NAME = 'CaseClipboardAssistant.exe';
function fillerConfig() {
  const cfg = { inbox: path.join(require('os').homedir(), 'Desktop', '智能体平台总工作区', '台账收件'), ...readJson(FILLER_CFG, {}) };
  // 146：内置——平台只用仓库里自己编译的这份（收件模式），不再指向桌面工具包那份；桌面那份留给用户手动用（剪贴板模式）
  cfg.exePath = path.join(ROOT, '工具', '外部工具', '自动填表', 'src', 'CaseClipboardAssistant', 'bin', FILLER_EXE_NAME);
  return cfg;
}
const fillerState = { error: '', startedAt: 0, stuckAlerted: '', downAlerted: false, restarts: 0, lnkMade: false };
// 146：收件模式每 30 秒写一次心跳；2 分钟没心跳 = 没在跑或卡死（12-08 16:23 起收件线卡住、进程还在，tasklist 看不出来）
function fillerHeartbeatAge() {
  // 164：收件改由 工具\\台账收件员（PowerShell -MTA 脚本）做，心跳在 数据\\台账收件员\\heartbeat.txt
  try { return Date.now() - fs.statSync(path.join(DATA, '台账收件员', 'heartbeat.txt')).mtimeMs; } catch (e) { return Infinity; }
}
function fillerRunning() {
  return process.platform === 'win32' && fillerHeartbeatAge() < 2 * 60000;
}
function fillerEnsure() {
  if (process.platform !== 'win32' || fillerRunning()) { fillerState.error = ''; return; }
  // 156/164：平台不自己拉起（平台起的进程连不上用户的 WPS），只提醒用户双击；开机启动文件夹里有指向它的快捷方式
  fillerState.error = '台账收件员没在跑，请双击 工具\\台账收件员\\启动台账收件员.vbs（开机会自动起）';
}
function fillerFiles(dir) {
  try { return fs.readdirSync(dir).filter((n) => n.toLowerCase().endsWith('.txt')).map((n) => ({ name: n, mtime: fs.statSync(path.join(dir, n)).mtimeMs })); } catch (e) { return []; }
}
function fillerInfo() {
  const cfg = fillerConfig();
  const pending = fillerFiles(cfg.inbox);
  const done = fillerFiles(path.join(cfg.inbox, '已处理')).sort((a, b) => b.mtime - a.mtime);
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  return { cfg, running: fillerRunning(), pending, done, todayN: done.filter((f) => f.mtime >= t0.getTime()).length };
}
function fillerWatch() {
  fillerEnsure();
  const info = fillerInfo();
  if (!info.running && !fillerState.downAlerted && (fillerState.error || Date.now() - fillerState.startedAt > 120000)) {
    fillerState.downAlerted = feishuToSelf('⚠️ 台账收件员没在跑' + (fillerState.error ? '：' + fillerState.error : '（拉起失败）') + '。自动初审的台账登记会先攒在收件夹里，程序起来后补登。').ok;
  } else if (info.running && fillerState.downAlerted) { fillerState.downAlerted = false; }
  const stuck = info.pending.filter((f) => Date.now() - f.mtime > 3 * 60000).map((f) => f.name.replace(/\.txt$/i, ''));
  const key = stuck.join(',');
  if (stuck.length && key !== fillerState.stuckAlerted) {
    if (feishuToSelf(`⚠️ 有 ${stuck.length} 件台账登记卡住 3 分钟了（${stuck.map((x) => x.slice(-4)).join('、')}）：多半是台账没在 WPS 里打开、单元格在编辑状态，或 WPS 正在自动保存。台账收件员会每分钟自动重试。`).ok) fillerState.stuckAlerted = key;
  } else if (!stuck.length) fillerState.stuckAlerted = '';
}
function chushenHandleReport(body) {
  const cases = Array.isArray(body.cases) ? body.cases.map((c) => ({ case_no: String(c.case_no || ''), ok: !!c.ok, ledger: String(c.ledger || ''), gone: !!c.gone, rerun: !!c.rerun })) : [];
  const entry = { at: String(body.at || nowIso()), ok: body.ok !== false, result: String(body.result || '').slice(0, 300), cases };
  const log = readJson(CHUSHEN_LOG_FILE, []);
  log.push(entry);
  writeJson(CHUSHEN_LOG_FILE, log.slice(-500));
  // 058：后台重采/补登不算「跑完 N 件」，只有新跑的件或有漏项才发飞书（昨晚每 10 分钟发一次就是因为把重采也算进去了）
  const gone = cases.filter((c) => c.gone).length;   // 066：已不在待办的不算失败，也不算「跑完」
  const fresh = cases.filter((c) => !c.gone && !c.rerun && !/^缺项重采|^补登/.test(c.ledger));   // 322：认图代码改了重跑的老件也不算
  const backfill = cases.filter((c) => /^补登/.test(c.ledger)).length;
  const failed = fresh.filter((c) => !c.ok).length;
  const missed = fresh.filter((c) => /采集漏了|没取到/.test(c.ledger));
  if (backfill && !fresh.length) feishuToSelf(`📒 台账补登了 ${backfill} 件（之前缺项、重采后齐了）。`);
  if (fresh.length) feishuToSelf(`自动初审跑完 ${fresh.length} 件` + (backfill ? `，另补登台账 ${backfill} 件` : '') + (failed ? `，${failed} 件没跑成` : '') + (gone ? `（另 ${gone} 件已不在待办，跳过）` : '') + (missed.length ? `；⚠️ ${missed.length} 件采集漏了信息、台账没登记（${missed.map((c) => '尾号' + c.case_no.slice(-4) + '：' + c.ledger.replace(/（.*$/, '')).join('；').slice(0, 200)}），已记下来，修好后会自动补登这几件` : '') + '。结果在工作台「自动初审」卡片里。');
  // 采集漏项记进仓库（只记尾号和缺的字段名，不含客户信息），Claude 拿来修采集
  if (missed.length) {
    const f = path.join(ROOT, '与Claude', '复核', `采集漏项-${String(entry.at).slice(0, 10)}.json`);
    const old = readJson(f, []);
    for (const c of missed) old.push({ at: entry.at, 尾号: c.case_no.slice(-4), 缺: c.ledger });
    writeJson(f, old);
  }
}
function autopayConfig() {
  return { enabled: true, intervalMin: 5, egoCmd: 'ego-browser', space: 'autopay-zlqr', ...readJson(AUTOPAY_CFG_FILE, {}) };
}
function autopayHandleResult(entry) {
  // 计划任务每轮报上来的结果：记日志（没件的不记）、付了发飞书、出错一小时最多提醒一次
  autopayState.lastAt = entry.at;
  autopayState.lastSeen = Date.now();   // 321：按「收到报告的时间」算有没有在跑（entry.at 是开跑时间，一轮跑 10 分钟就会被当成 15 分钟没报）
  autopayState.failStreak = entry.ok ? 0 : (autopayState.failStreak || 0) + 1;
  autopayState.lastResult = entry.result;
  const paid = [...new Set(entry.paid || [])];   // 同一件只算一次
  entry.paid = paid;
  if (paid.length || !entry.ok) autopayLog(entry);
  const stuck = (entry.stuck || []).filter((x) => !autopayState.stuckNotified.has(x));
  if (stuck.length) {
    stuck.forEach((x) => autopayState.stuckNotified.add(x));
    feishuToSelf(`⚠️ 资料确认：${stuck.length} 件点完确定 2 小时了还在工作队列，自动付款不会再点它们，请人工看一下：\n${stuck.join('\n')}`);
  }
  if (paid.length) {
    const sent = feishuToSelf(`💰 资料确认自动付款：付了 ${paid.length} 件\n${paid.join('\n')}`);
    if (!sent.ok) autopayLog({ at: nowIso(), trigger: 'notify', ok: false, result: '飞书通知没发出去：' + sent.error, paid: [] });
  } else if (!entry.ok && autopayState.failStreak >= 2 && Date.now() - autopayState.lastErrorNotifiedAt > 60 * 60000) {
    // 321：连着两轮出错才提醒（偶尔一轮 ego 没连上，下一轮就好了，不用打扰），一小时最多一次；报错带上前面几行（最后一行常只是「exited with code 1」）
    autopayState.lastErrorNotifiedAt = Date.now();
    feishuToSelf(`⚠️ 资料确认自动付款连着 ${autopayState.failStreak} 轮出错（${String(entry.detail || entry.result || '').slice(-160)}），工作台里看详情；没付的件下一轮会接着付`);
  }
}
function autopayLog(entry) {
  const list = readJson(AUTOPAY_LOG_FILE, []);
  list.push(entry);
  writeJson(AUTOPAY_LOG_FILE, list.slice(-300));
}
function autopayRunOnce(trigger) {
  if (autopayState.running) return Promise.resolve({ skipped: '上一轮还没跑完' });
  const cfg = autopayConfig();
  autopayState.running = true;
  const started = nowIso();
  const fileUrl = 'file:///' + AUTOPAY_SCRIPT.replace(/\\/g, '/');
  const code = `globalThis.EGO_ARGS={mode:'pay',max:'all',space:'${cfg.space}'};await import('${fileUrl}')`;
  return new Promise((resolve) => {
    // ego-browser 会检测 DSH 沙箱标记，必须把 DSH_* 环境变量清掉，否则报 cannot connect to ego_cli bootstrap
    const cleanEnv = { ...process.env };
    delete cleanEnv.DSH_SHELL;
    delete cleanEnv.DSH_SESSION_ID;
    delete cleanEnv.DSH_HOME;
    delete cleanEnv.DSH_PROFILE;
    delete cleanEnv.DSH_PROFILE_DIR;
    delete cleanEnv.DSH_WEB_URL;
    const child = require('child_process').spawn(cfg.egoCmd, ['nodejs', '-e', code], { windowsHide: true, env: cleanEnv });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const killer = setTimeout(() => { try { child.kill(); } catch (e) { /* 已结束 */ } }, 15 * 60000);
    child.on('close', (exitCode) => {
      clearTimeout(killer);
      autopayState.running = false;
      const lines = out.trim().split(/\r?\n/).filter(Boolean);
      const tag = lines.length ? lines[lines.length - 1].trim() : '无输出';
      let paid = [];
      try { const rep = JSON.parse(fs.readFileSync(AUTOPAY_REPORT, 'utf8')); if (Date.parse(rep.at) >= Date.parse(started) - 5000) paid = rep.paid || []; } catch (e) { /* 没报告就当没付 */ }
      const ok = exitCode === 0;
      const entry = { at: started, trigger, ok, result: tag.slice(0, 200), paid };
      autopayState.lastAt = started;
      autopayState.lastSeen = Date.now();
      autopayState.lastResult = tag;
      // 没件就不记（每 5 分钟一条会把记录刷满），只记付了的和出错的
      if (paid.length || !ok) autopayLog(entry);
      if (paid.length) {
        const sent = feishuToSelf(`💰 资料确认自动付款：付了 ${paid.length} 件\n${paid.join('\n')}`);
        if (!sent.ok) autopayLog({ at: nowIso(), trigger: 'notify', ok: false, result: '飞书通知没发出去：' + sent.error, paid: [] });
      } else if (!ok && Date.now() - autopayState.lastErrorNotifiedAt > 60 * 60000) {
        // 出错一小时最多提醒一次，别刷屏
        autopayState.lastErrorNotifiedAt = Date.now();
        feishuToSelf(`⚠️ 资料确认自动付款出错（${tag.slice(0, 80)}），平台工作台里看详情；没付的件下一轮会接着付`);
      }
      resolve(entry);
    });
  });
}
function autopayTick() {
  const cfg = autopayConfig();
  // 默认由计划任务「理赔-资料确认值守」跑（runner=schtasks），平台不自己 spawn；只有显式配置 runner=platform 才走旧路
  if (!cfg.enabled || cfg.runner !== 'platform') return;
  const last = Date.parse(autopayState.lastAt || 0) || 0;
  if (Date.now() - last >= cfg.intervalMin * 60000 - 5000) autopayRunOnce('定时');
}



/* ---------------------------------------------------------------- 影子期复核（2026-12-01：用户逐件复核机器结论，攒成表给 Claude 改规则） */
const REVIEW_FILE = path.join(DATA, '复核记录.json');
const REVIEW_SHARE_DIR = path.join(ROOT, '与Claude', '复核');
function reviewAll() { const v = readJson(REVIEW_FILE, {}); return v && typeof v === 'object' ? v : {}; }
function reviewSave(caseNo, rec) {
  const all = reviewAll();
  all[caseNo] = { ...rec, case: caseNo, at: nowIso() };
  writeJson(REVIEW_FILE, all);
  // 按天导出一份到仓库（DSH 收工时提交），Claude 从这里读
  try {
    fs.mkdirSync(REVIEW_SHARE_DIR, { recursive: true });
    const localDay = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const day = localDay(Date.now());   // 按本机日期分天（原来按 UTC，早上 8 点前的算到前一天）
    // 088：仓库公开，导出只留立案号尾号 4 位（原来写全号，违反红线）；096：批注原文里的人名换成「某某」
    const today = Object.values(all).filter((r) => localDay(r.at) === day).map(({ case: no, ...r }) => ({ 尾号: String(no || '').slice(-4), ...reviewScrub(r, no) }));
    writeJson(path.join(REVIEW_SHARE_DIR, `复核-${day}.json`), { 日期: day, 件数: today.length, 结论不对: today.filter((r) => r.verdict === 'wrong').length, 记录: today });
  } catch (e) { /* 导出失败不影响保存 */ }
  reviewPushSoon();
}
// 052：批阅后自动推给 Claude。最后一次批阅后等 3 分钟（连着批不会每件推一次），只提交 与Claude\复核 这个文件夹，
// 不碰 DSH 正在改的别的文件；推不上去（DSH 正在提交、远端有新提交）就 5 分钟后再试，最多 3 次，之后等 DSH 下次推送顺带带上
let reviewPushTimer = null;
function reviewPushSoon(delay = 3 * 60000, tries = 0) {
  clearTimeout(reviewPushTimer);
  reviewPushTimer = setTimeout(() => {
    const git = findGitPath();
    const rel = path.join('与Claude', '复核');
    const run = (args) => new Promise((resolve) => require('child_process').execFile(git, args, { cwd: ROOT, windowsHide: true, timeout: 60000 }, (err, out, errOut) => resolve({ ok: !err, text: String(out || '') + String(errOut || '') })));
    (async () => {
      await run(['add', '--', rel]);
      const c = await run(['commit', '--no-verify', '-m', `复核记录 ${new Date().toLocaleString('zh-CN', { hour12: false })}（平台批阅后自动提交）`, '--', rel]);
      if (!c.ok && !/nothing to commit|无文件要提交|nothing added/.test(c.text)) { if (tries < 3) reviewPushSoon(5 * 60000, tries + 1); return; }
      const p = await run(['push']);
      if (!p.ok && tries < 3) reviewPushSoon(5 * 60000, tries + 1);
    })();
  }, delay);
}
/* ---------------------------------------------------------------- 工作台：所有工作流 → 最近结果 → 详情（2026-12-01 改版） */
const CHUSHEN_BASE = process.env.CHUSHEN_BASE || 'C:\\Users\\qzy\\Desktop\\智能体平台总工作区\\保单层与理赔层信息对比';
const CHUSHEN_LIST_STALE_MIN = 60;   // 117：07 列表超过这么多分钟没刷新就算刷不出来了
const STATUS_TONE = { 通过: 'ok', 命中: 'bad', 待核: 'warn', 缺项: 'muted' };
function chushenCaseDirs() {
  const root = path.join(CHUSHEN_BASE, '原始');
  let list = [];
  try { list = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('案件-')); } catch (e) { return []; }
  let pool = null;
  return list.map((d) => {
    const dir = path.join(root, d.name);
    const file = path.join(dir, '对比结果.json');
    let mtime = 0;
    try { mtime = fs.statSync(file).mtimeMs; } catch (e) {
      // 116：点了重跑、还没重跑就办走了（不在案池）的件（115 尾号0589），对比结果只剩「重跑前」，平台和重审都认不到它——拿最后一份重跑前的放回去。
      // 还在案池的不动（值守看到没 对比结果.json 才会重跑它）
      const prev = chushenLatest(dir, '对比结果-重跑前-');
      if (!prev) return null;
      if (!pool) pool = chushenPool();
      if (!pool.size || pool.has(d.name.slice(3))) return null;
      try { fs.copyFileSync(prev, file); mtime = fs.statSync(file).mtimeMs; } catch (e2) { return null; }
    }
    return { caseNo: d.name.slice(3), dir, file, mtime };
  }).filter(Boolean).sort((a, b) => String(b.caseNo).localeCompare(String(a.caseNo)));  // 2026-12-03 用户要求：按立案号从大到小排，批阅时好找
}
// 229：影像标号（用户 12-13）：不按 1、2、3 标，按「发票1、发票2、费用清单1-1、费用清单2-1、费用清单2-2」——
// 费用清单跟着它对应的发票编号：先按金额对（清单合计 ≈ 某张发票，或 ≈ 几张发票加起来＝汇总清单，标「费用清单1~5-1」），
// 对不上就跟前面最近的那张发票；同一张发票的清单页接着往下数。其他类型按「类型+序号」。
function labelImages(images) {
  const tol = (v) => Math.max(0.5, v * 0.005);
  const invs = [];
  const count = {};
  for (const im of images) {
    if (im.type === '发票') {
      invs.push({ no: invs.length + 1, amt: Number(im._rec && (im._rec.金额合计 || im._rec.金额推算)) || 0,   /* 303：总金额读不到用三项支付相加 */ at: im.n, ticket: String((im._rec && im._rec.发票号码) || '').replace(/\D/g, '') });
      im.label = '发票' + invs.length;
    }
  }
  const nameOf = (nos) => (nos.length > 1 ? (nos.every((x, i) => i === 0 || x === nos[i - 1] + 1) ? nos[0] + '~' + nos[nos.length - 1] : nos.join('、')) : String(nos[0]));
  const usedInv = new Set();
  const byAmount = (totals) => {
    for (const t of totals) {
      // 283：几张发票金额一样（0731 疫苗费 4 张一样）时，先给还没配清单的那张，不全挂到第一张
      const same = invs.filter((v) => v.amt && Math.abs(v.amt - t) <= tol(t));
      const one = same.find((v) => !usedInv.has(v.no)) || same[0];
      if (one) { usedInv.add(one.no); return [one.no]; }
    }
    for (const t of totals) {   // 汇总清单：连着的几张发票加起来
      for (let i = 0; i < invs.length; i++) {
        let sum = 0;
        for (let j = i; j < invs.length; j++) {
          sum += invs[j].amt || 0;
          if (j > i && Math.abs(sum - t) <= tol(t)) return invs.slice(i, j + 1).map((v) => v.no);
        }
      }
    }
    return null;
  };
  // 先把清单页分成一份份（续页接在前一页后面），再按整份的合计金额对发票——合计常印在最后一页（0688：第3页才有合计）
  const docs = [];
  let open = null;
  for (const im of images) {
    if (im.type === '发票') { open = null; continue; }
    if (im.type !== '费用清单') {
      open = null;
      count[im.type] = (count[im.type] || 0) + 1;
      im.label = im.type + count[im.type];
      continue;
    }
    const rec = im._rec || {};
    const m = /第(\d+)页/.exec(String(rec.页码 || ''));
    if (open && ((m && Number(m[1]) >= 2) || rec.续页)) open.push(im);
    else { open = [im]; docs.push(open); }
  }
  // 275：清单页传乱了顺序（0729：第2页在前、第1页在后）就被拆成两份，合计在哪页都对不上整份——
  // 紧挨着的两份，页上印的「共N页」一样、页号不重复，就并成一份，按页号排好
  const mk = (im) => /第(\d+)页\D*共(\d+)页/.exec(String((im._rec || {}).页码 || ''));
  for (let i = 0; i + 1 < docs.length; i++) {
    const a = docs[i], b = docs[i + 1];
    // 315：有的页没读到页码（页脚没拍进）也能并——两份里读到的页码都是同一个「共N页」、页号不重复、两份加起来不超过 N 页
    //（主脑看图：0751 第1页单独一份、[末页(没页码) + 第2页] 一份，原来并不上，第1页标成 ?）
    const ma = a.map(mk).filter(Boolean), mb = b.map(mk).filter(Boolean);
    const all = [...ma, ...mb];
    if (ma.length && mb.length && all.every((m) => m[2] === all[0][2]) && new Set(all.map((m) => m[1])).size === all.length
        && a.length + b.length <= Number(all[0][2]) && images.indexOf(b[0]) === images.indexOf(a[a.length - 1]) + 1) {
      const merged = [...a, ...b];
      const pos = (x) => (mk(x) ? Number(mk(x)[1]) : 99);   // 没页码的排后面（标号时再补空号）
      docs.splice(i, 2, merged.sort((x, y) => pos(x) - pos(y)));
      i--;
    }
  }
  // 315：一份印了「共N页」的清单正好缺一页，紧挨着它有一页没读到页码的清单（页码没拍进/拍糊），就是缺的那页，并进来放到缺的位置
  // （主脑看图：0706 第3页带「总金额」但页脚没拍进，传在最前，被标 1-1，第1、2页标成 1-2、1-3）。缺的是最后一页时，这页得有合计行。
  for (let i = 0; i < docs.length; i++) {
    const d = docs[i], ms = d.map(mk);
    if (!ms.every(Boolean) || !ms.every((m) => m[2] === ms[0][2])) continue;
    const n = Number(ms[0][2]), have = new Set(ms.map((m) => Number(m[1])));
    if (have.size !== d.length || d.length !== n - 1) continue;
    let miss = 1; while (have.has(miss)) miss++;
    for (const j of [i - 1, i + 1]) {
      const o = docs[j];
      if (!o || o.length !== 1 || /第\d+页/.test(String((o[0]._rec || {}).页码 || ''))) continue;
      const adj = j < i ? images.indexOf(o[0]) + 1 === images.indexOf(d[0]) : images.indexOf(d[d.length - 1]) + 1 === images.indexOf(o[0]);
      if (!adj || (miss === n && !(o[0]._rec || {}).有合计行)) continue;
      const merged = [...d];
      merged.splice(miss - 1, 0, o[0]);
      docs.splice(Math.min(i, j), 2, merged);
      i = Math.min(i, j);
      break;
    }
  }
  // 296：没印页码的多页清单按上传顺序排，传反了编号就反（用户批 0740：合计页标成 1-1）——只有一页带「合计」的，它排最后
  for (const doc of docs) {
    if (doc.length < 2 || doc.some((im) => /第\d+页/.test(String((im._rec || {}).页码 || '')))) continue;
    const tot = doc.filter((im) => (im._rec || {}).有合计行);
    if (tot.length === 1 && doc[doc.length - 1] !== tot[0]) doc.push(...doc.splice(doc.indexOf(tot[0]), 1));
    // 351：用户 12-22「第一页表头才有入院、出院时间」——只有一页印着入/出院时间的，它排第一
    const first = doc.filter((im) => (im._rec || {}).清单首页);
    if (first.length === 1 && doc[0] !== first[0]) doc.unshift(...doc.splice(doc.indexOf(first[0]), 1));
  }
  const perKey = {};
  for (const doc of docs) {
    const totals = doc.flatMap((im) => ((im._rec || {}).清单合计 || []).map(Number).filter((x) => x > 0));
    // 279：好多清单没印合计（DSH 273：0727 汇总单没合计行，0729 只有一个个「小计」）——整份的小计加起来、金额那列加起来也拿去对发票
    const subs = doc.flatMap((im) => ((im._rec || {}).小计 || []).map(Number).filter((x) => x > 0));
    if (subs.length >= 2) totals.push(Math.round(subs.reduce((a, b) => a + b, 0) * 100) / 100);
    const cols = doc.map((im) => (im._rec || {}).金额列合计);
    if (cols.length && cols.every((x) => typeof x === 'number' && x > 0)) totals.push(Math.round(cols.reduce((a, b) => a + b, 0) * 100) / 100);
    // 271：清单页上印着票号（电子票据明细页等）就按票号对——票号唯一，比金额准（用户 12-15）
    const tk = doc.map((im) => String((im._rec || {}).关联票号 || '').replace(/\D/g, '')).find((x) => x.length >= 8);
    const byTicket = tk ? invs.find((v) => v.ticket && v.ticket === tk) : null;
    doc.hit = byTicket ? [byTicket.no] : (totals.length ? byAmount(totals) : null);
    doc.nTotals = totals.length;
    doc.top = [...new Set(doc.flatMap((im) => ((im._rec || {}).金额候选 || []).map(Number)))].sort((a, b) => b - a).slice(0, 3);
  }
  // 290：合计、小计、金额列都没对上的（DSH 288：0738 06/07/08），拿页上最大的 3 个金额去对还没配上清单的发票，
  // 只有一张（或几张金额一样的）对得上才算。合计一般是整页最大的数；要「还没配上」是免得明细里某一项碰巧等于别的发票
  for (const doc of docs) {
    if (doc.hit) continue;
    const same = invs.filter((v) => v.amt && !usedInv.has(v.no) && doc.top.some((t) => Math.abs(v.amt - t) <= tol(t)));
    if (same.length && same.every((v) => v.amt === same[0].amt)) { usedInv.add(same[0].no); doc.hit = [same[0].no]; continue; }
    // 297：没配过的都对不上，但页上最大的那个数正好是一张已配过清单的发票（DSH 295：0677 单据-09/10/11 都印着发票3 的金额）
    // ——一张发票几份清单是常事，挂上去；只认最大那个数、只认唯一一张，免得明细里的小数碰巧撞上
    const top1 = doc.top[0];
    const again = top1 ? invs.filter((v) => v.amt && Math.abs(v.amt - top1) <= tol(top1)) : [];
    if (again.length === 1) doc.hit = [again[0].no];
  }
  for (const doc of docs) {
    const hit = doc.hit, totals = { length: doc.nTotals };
    // 268：清单合计读出来了、却对不上任何发票（或连着几张的和）→ 不再按位置硬挂到前一张发票上，标「?」让人一眼看出没对上
    // 274：没读到合计、也没票号时，原来按位置挂到前一张发票——清单都排在发票后面时就全挂到最后一张（用户批 0731：
    // 「发票7总共97块钱，识别的费用清单全是发票7的」）。只有一张发票才这么挂，几张发票又没依据就标「?」
    // 283：只有一张发票，清单只能是它的（0727：一张发票三份汇总单，原来合计对不上就标 ?）
    const cur = hit ? nameOf(hit) : (invs.length === 1 ? '1' : (totals.length && invs.some((v) => v.amt) ? '?' : (invs.length ? '?' : '')));
    // 249：多页清单按页上印的页码标（用户批 0688：第1页、第3页在、缺第2页 → 标 1-1、1-3，看得出缺 1-2）；只有 1 页或没印页码的按顺序往下数
    const used = (perKey[cur] = perKey[cur] || new Set());
    // 315：先给印了页码的页编号，没读到页码的页再补空着的号——带合计的补最大的空号（合计在最后一页）
    //（主脑看图：0751 第1页、第3页(页脚没拍进、带总金额)、第2页 这么传的，原来按先后标成 1、2、3，第3页成了 2-2）
    const mkOf = (im) => /第(\d+)页\D*共(\d+)页/.exec(String((im._rec || {}).页码 || ''));
    const total = Math.max(0, ...doc.map((im) => { const m = mkOf(im); return m ? Number(m[2]) : 0; }));
    const ks = new Map();
    for (const im of doc) {
      const mk = mkOf(im);
      if (mk && Number(mk[2]) >= 2 && !used.has(Number(mk[1]))) { ks.set(im, Number(mk[1])); used.add(Number(mk[1])); }
    }
    const unmarked = doc.filter((im) => !ks.has(im));
    const totPages = unmarked.filter((im) => (im._rec || {}).有合计行);
    for (const im of doc) {
      if (ks.has(im)) continue;
      let k = 0;
      if (totPages.length === 1 && totPages[0] === im && total) { for (let j = total; j >= 1; j--) if (!used.has(j)) { k = j; break; } }
      if (!k) { k = 1; while (used.has(k)) k++; }
      ks.set(im, k); used.add(k);
    }
    for (const im of doc) im.label = cur ? '费用清单' + cur + '-' + ks.get(im) : '费用清单' + ks.get(im);
  }
  return images;
}

// 066：批阅时改图片类型——存 单据类型更正.json（对比台-CLI 读它，以后重跑也认），并马上用本地数据重算这一件（不碰内网）
// 272：类型表和「用户写的名称 → 类型」换算表放在 规则\单据类型别名.json，单据规则.py（doc_type_of）读同一份。
// 原来 JS 里写死一份：266 在行尾加注释把后面几条（病案首页、诊断证明、事故证明、户口本）注释掉了，写「诊断证明书」「户口本1」都换算不出来
const DOC_ALIAS = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, '工作流', '01_自动理赔', '07初审', '规则', '单据类型别名.json'), 'utf8').replace(/^\uFEFF/, '')); } catch (e) { return { 类型: ['发票', '费用清单', '未识别'], 别名: [] }; }
})();
const DOC_TYPES = DOC_ALIAS.类型;
const DOC_TYPE_WORDS = (DOC_ALIAS.别名 || []).map(([k, p]) => [k, new RegExp(p)]);
function docTypeOf(text) {
  const t = String(text || '').trim();
  if (!t || DOC_TYPES.includes(t)) return t;
  const hit = DOC_TYPE_WORDS.find(([, re]) => re.test(t));
  return hit ? hit[0] : t;
}
function chushenLatest(dir, prefix) {
  let best = null;
  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith(prefix) || !f.endsWith('.json')) continue;
      const m = fs.statSync(path.join(dir, f)).mtimeMs;
      if (!best || m > best.m) best = { f: path.join(dir, f), m };
    }
  } catch (e) { /* ignore */ }
  return best && best.f;
}
function chushenRecompute(d) {
  // 和 07初审-一键.ps1 的 Do-Compare 同一套参数，只用案件目录里已有的数据
  const input = chushenLatest(d.dir, 'Ego-07-真实-');
  if (!input) return { ok: false, error: '这件没有本地采集数据，重算不了' };
  const args = [path.join(CHUSHEN_BASE, '对比台-CLI.py'), '--input', input, '--out', d.dir];
  for (const [flag, prefix] of [['--extra', 'Ego-07-补采2-'], ['--policy-occ', 'Ego-07-保单职业-'], ['--images', 'Ego-07-影像-'], ['--ocr', '影像OCR字段-'],
    ['--material', '影像材料识别-'], ['--expense', 'Ego-07-补充证据-'], ['--invoices', '费用发票明细-'], ['--docs', '单据识别-']]) {
    const f = chushenLatest(d.dir, prefix);
    if (f) args.push(flag, f);
  }
  const py = findPythonPath();
  if (!py) return { ok: false, error: '找不到 python' };
  const r = require('child_process').spawnSync(py, args, { cwd: CHUSHEN_BASE, timeout: 90000, windowsHide: true, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  return r.status === 0 ? { ok: true } : { ok: false, error: '重算失败：' + String(r.stderr || r.stdout || r.error || '').trim().slice(-200) };
}
function chushenFixImage(caseNo, file, machine, mine, name) {
  const d = chushenCaseDirs().find((x) => x.caseNo === caseNo);
  if (!d) return { ok: false, error: '找不到这件的案件目录' };
  if (!/^[\w\u4e00-\u9fa5.-]+$/.test(file)) return { ok: false, error: '图片名不对' };
  const fixFile = path.join(d.dir, '单据类型更正.json');
  const fix = readJson(fixFile, {});
  const before = fix[file] || '';
  if (!mine || mine === machine) delete fix[file]; else fix[file] = mine;
  writeJson(fixFile, fix);
  // 记进复核：类型 + 名称（如「门诊清单第1页」）+ 打码后的认字，随复核记录推给 Claude 改识别规则
  const rv = reviewAll()[caseNo] || { verdict: 'wrong', wrong: [], note: '' };
  const old = (rv.images || []).find((x) => x.file === file) || {};
  const images = (rv.images || []).filter((x) => x.file !== file);
  const entry = { file, machine, mine: fix[file] || machine, name: name.slice(0, 40), text: old.text };
  const keep = fix[file] || entry.name;
  if (keep) images.push(entry);
  reviewSave(caseNo, { verdict: rv.verdict || 'wrong', wrong: rv.wrong || [], note: rv.note || '', images });
  const privateTypes = ['身份证', '户口本', '出生证明', '银行卡', '申请声明类', '情况说明'];
  if (keep && !entry.text && !/^身份证明-/.test(file) && ![machine, entry.mine].some((t) => privateTypes.includes(t))) chushenImageText(d, caseNo, file);
  return (fix[file] || '') !== before ? chushenRecompute(d) : { ok: true };   // 只改名称不用重算
}
// 这件的客户/业务员名字（登记字段 + 接口包），打码用
function chushenCaseNames(dir, caseNo) {
  const names = new Set();
  try {
    const lf = readJson(path.join(dir, `Ego-07-登记字段-${caseNo}.json`), {});
    for (const k of ['出险人', '投保人', '业务员']) if (lf.fields && lf.fields[k]) names.add(String(lf.fields[k]).trim());
    const bundle = readJson(path.join(dir, `接口包-${caseNo}.json`), {});
    const reg = (((bundle.registerDetail || {}).data || {}).registerInfoDTO) || {};
    for (const k of ['rgtantname', 'customername', 'insuredname']) if (reg[k]) names.add(String(reg[k]).trim());
  } catch (e) { /* 拿不到名字也照样按标签打码 */ }
  names.delete('');
  return names;
}
// 096：批注原文推到公开仓库前，把这件的人名换成「某某」（088 只洗了立案号；12-03 有条批注写了被保人和父母的名字）。
// 三个字以上的名字连「去掉姓的名」也换（批注里常只写名不写姓）
function reviewScrub(v, caseNo) {
  let names = [];
  try { names = [...chushenCaseNames(path.join(CHUSHEN_BASE, '原始', '案件-' + caseNo), caseNo)]; } catch (e) { /* ignore */ }
  const all = new Set();
  for (const n of names) { all.add(n); if (n.length >= 3) all.add(n.slice(1)); }
  const list = [...all].filter((n) => n.length >= 2).sort((a, b) => b.length - a.length);
  // 266：批注原文里用户会写保单号/立案号全号（12-14 批 0727/0728 写了两个保单号全号进了公开仓库）→ 10 位以上的号码只留尾 4 位
  const nums = (t) => t.replace(/(LA)?\d{6,}(\d{4})(?!\d)/g, (m, la, tail) => (m.length >= 10 ? (la || '') + '…' + tail : m));
  const walk = (x) => typeof x === 'string' ? nums(list.reduce((t, n) => t.split(n).join('某某'), x))
    : Array.isArray(x) ? x.map(walk) : (x && typeof x === 'object') ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)])) : x;
  return walk(v);
}
// 066：后台认这张图的字（本机 RapidOCR），打码后补进复核记录；身份证/户口本/银行卡这类一个字都不留（脚本里定的）
function chushenImageText(d, caseNo, file) {
  const ocrPy = ['C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe'].find((x) => fs.existsSync(x)) || findPythonPath();
  const img = path.join(d.dir, '影像', file);
  if (!ocrPy || !fs.existsSync(img)) return;
  const names = chushenCaseNames(d.dir, caseNo);
  const script = path.join(ROOT, '工作流', '01_自动理赔', '07初审', '脚本', '影像识别.py');
  require('child_process').execFile(ocrPy, [script, '--page-text', img, '--names', [...names].join(',')],
    { timeout: 120000, windowsHide: true, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }, (err, stdout) => {
      let out = null;
      try { out = JSON.parse(String(stdout || '').trim().split(/\r?\n/).pop()); } catch (e) { return; }
      const rv = reviewAll()[caseNo];
      if (!rv || !out) return;
      const images = (rv.images || []).map((x) => (x.file === file ? { ...x, text: out.行 || [], ocrType: out.机器类型 || '' } : x));
      reviewSave(caseNo, { ...rv, images });
    });
}
// 068：重审——用新规则把批过的件再审一遍，看批注改进有没有见效。
// 每件两步：①影像识别.py --redo 用本机已存图片重认（不联网、不碰内网）②本地重算。后台排队一件件来，不卡平台。
const REREVIEW_FILE = path.join(DATA, '批注对照.json');
const rereview = { running: false, queue: [], current: '', done: 0, total: 0, startedAt: '', mode: 'full', errors: [] };
// 152：队列存盘——平台一重启（git 通道见 server.js 更新就重启）内存队列就没了，145 排的 9 件只跑完 1 件。起来 1 分钟后接着跑（正在跑那件从头来）
const REREVIEW_QUEUE_FILE = path.join(DATA, '重审队列.json');
function rereviewPersist() {
  try { writeJson(REREVIEW_QUEUE_FILE, { mode: rereview.mode, cases: rereview.running ? [rereview.current, ...rereview.queue].filter(Boolean) : [] }); } catch (e) {}
}
setTimeout(() => {
  const q = readJson(REREVIEW_QUEUE_FILE, {});
  if (Array.isArray(q.cases) && q.cases.length) rereviewStart(q.cases, q.mode);
}, 60000);
function rereviewStart(cases, mode) {
  const add = cases.filter((c) => c && !rereview.queue.includes(c) && c !== rereview.current);
  rereview.queue.push(...add);
  rereviewPersist();
  if (!rereview.running) {
    Object.assign(rereview, { running: true, done: 0, total: rereview.queue.length, startedAt: nowIso(), mode: (mode === 'quick' || mode === 'rules') ? 'quick' : 'full', errors: [] });
    rereviewLoop();
  } else rereview.total += add.length;
  return add.length;
}
async function rereviewLoop() {
  while (rereview.queue.length) {
    // 354：重认图（full）白天不跑——等到 18:00 再接着排（影像识别.make_engine 白天也会拒绝非一键的认字）
    while (rereview.mode === 'full' && new Date().getHours() >= 8 && new Date().getHours() < 18) {
      rereview.waiting = '白天不重认图，18:00 后接着跑';
      await new Promise((r) => setTimeout(r, 60000));
    }
    rereview.waiting = '';
    const caseNo = rereview.queue.shift();
    rereview.current = caseNo;
    rereviewPersist();
    const d = chushenCaseDirs().find((x) => x.caseNo === caseNo);
    try {
      if (!d) throw new Error('找不到案件目录');
      if (rereview.mode === 'full') {
        const ocrPy = ['C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe'].find((x) => fs.existsSync(x)) || findPythonPath();
        const script = path.join(ROOT, '工作流', '01_自动理赔', '07初审', '脚本', '影像识别.py');
        // 115：从没认过图（没单据识别文件，如影像没下载、下载中途断了）但有接口包的，按接口包里的影像地址重新下载认图（只读 GET 图片，不点内网页面）
        const bundle = chushenLatest(d.dir, '接口包-');
        const fresh = !chushenLatest(d.dir, '单据识别-') && bundle;
        const r = await new Promise((resolve) => require('child_process').execFile(ocrPy, fresh ? [script, '--input', bundle, '--out', d.dir] : [script, '--redo', d.dir],
          { timeout: 30 * 60000, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } },
          (err, out, errOut) => resolve({ ok: !err, text: String(out || '') + String(errOut || '') })));
        if (!r.ok && !/NO_DOC_FILE/.test(r.text)) rereview.errors.push(`尾号${caseNo.slice(-4)} ${fresh ? '补下载认图' : '重认图'}没成：${r.text.trim().slice(-120)}`);
        else if (!fresh && /NO_DOC_FILE/.test(r.text)) rereview.errors.push(`尾号${caseNo.slice(-4)} 没认过图也没接口包，只重算了`);
      }
      const c = chushenRecompute(d);
      if (!c.ok) rereview.errors.push(`尾号${caseNo.slice(-4)} ${c.error}`);
      const all = readJson(REREVIEW_FILE, {});
      all[caseNo] = rereviewCompare(caseNo, d);
      writeJson(REREVIEW_FILE, all);
    } catch (e) { rereview.errors.push(`尾号${caseNo.slice(-4)} ${e.message || e}`); }
    rereview.done++;
    await new Promise((r) => setTimeout(r, 200));   // 187：只重算时每件都是同步跑 Python，件与件之间让一下，网页/接口别整段卡死
  }
  rereview.running = false;
  rereview.current = '';
  rereviewPersist();
  rereviewExport();
  const sum = rereviewSummary();
  feishuToSelf(`🔁 重审完了 ${rereview.done} 件：你标过的规则 ${sum.rulesFixed}/${sum.rules} 条现在对了，你改过的图 ${sum.imgsFixed}/${sum.imgs} 张现在认对了。` + (rereview.errors.length ? `${rereview.errors.length} 件出了问题。` : '') + '详细在工作台「自动初审」→「批注对照」。');
}
// 你当时说的话里带这些字，说明你要它卡严（不该通过）；其余默认你是说「应该通过」
const EXPECT_STRICT = /不行|不能通过|没法证明|无法证明|证明不了|严查|要卡|该命中|该补件|太松/;
function rereviewCompare(caseNo, d) {
  // 113：用户点过「重跑」的件旧批注被挪进存档（chushenRerun），重审时这里就空了、批注对照里这件规则和图全丢（12-06 0547/0554）。
  // 只为对照：现批注没有就拿存档里最后一份比，结果照旧不沿用旧批注
  const cur = reviewAll()[caseNo];
  const rv = cur || (readJson(CHUSHEN_REVIEW_ARCHIVE, {})[caseNo] || []).slice(-1)[0] || {};
  const res = readJson(d.file, {});
  const now = new Map((res.规则 || []).map((r) => [r.编号, r]));
  const rules = (rv.wrong || []).map((w) => {
    const cur = now.get(w.code);
    const strict = EXPECT_STRICT.test(w.mine || '');
    let result;
    if (!cur) result = w.code === 'R2' ? '已按你说的删掉这条' : '这条现在不出了';
    else if (strict ? cur.状态 !== '通过' : cur.状态 === '通过') result = '改对了';
    else if (cur.状态 === w.machine) result = '没变';
    else result = '变了，看一眼';
    return { code: w.code, label: w.label, machine: w.machine, mine: w.mine || '', now: cur ? cur.状态 : '（不出了）', nowNote: cur ? String(cur.说明 || '').slice(0, 120) : '', result };
  });
  const doc = readJson(path.join(d.dir, `单据识别-${caseNo}.json`), {});
  const pageRec = new Map(((doc.逐页) || []).map((p) => [p.图片, p.识别 || {}]));
  const imgs = (rv.images || []).filter((x) => x.mine && x.mine !== x.machine).map((x) => {
    const rec = pageRec.get(x.file);
    const nowType = rec ? (rec.类型 || '未识别') : '（找不到这张）';
    const result = x.mine === '未识别' ? '你标成未识别，不计' : nowType === x.mine ? '现在认对了' : '还认错';   // 072：没有合适类型时你选了未识别，不算机器错
    // 111：带上「怎么认出来的」（标题/正文/续页接第几张）和续页前机器自己的判断，主脑看批注对照就能拆因，不用再下单查；只放类型名和图号，不带原文
    const how = rec ? String(rec.类型来源 || '').replace(/[^\u4e00-\u9fa5\d（）()，、/第页共张图接续标题正文]/g, '').slice(0, 30) : '';
    return { file: x.file, name: x.name || '', machine: x.machine, mine: x.mine, now: nowType, result, how, orig: rec ? (rec.机器原判 || '') : '' };
  });
  return { case: caseNo, at: nowIso(), verdict: rv.verdict || '', level: res.结论级别 || '', rules, imgs, old: !cur && !!rv.verdict };
}
function rereviewSummary() {
  const all = Object.values(readJson(REREVIEW_FILE, {}));
  const rules = all.flatMap((x) => x.rules || []);
  const imgs = all.flatMap((x) => x.imgs || []).filter((x) => !/不计/.test(x.result));
  const fixed = (r) => r.result === '改对了' || /删掉/.test(r.result);
  return { cases: all.length, rules: rules.length, rulesFixed: rules.filter(fixed).length, rulesSame: rules.filter((r) => r.result === '没变').length,
    imgs: imgs.length, imgsFixed: imgs.filter((x) => x.result === '现在认对了').length };
}
function rereviewExport() {
  // 推给 Claude 的版本不带你写的批注原文（可能有人名），只有尾号、规则号、前后状态、改没改对
  try {
    const all = Object.values(readJson(REREVIEW_FILE, {}));
    const day = new Date().toISOString().slice(0, 10);
    writeJson(path.join(REVIEW_SHARE_DIR, `批注对照-${day}.json`), {
      时间: nowIso(), 汇总: rereviewSummary(), 出错: rereview.errors.map((e) => e.replace(/LA\d+/g, 'LA…')),
      逐件: all.map((x) => ({ 尾号: x.case.slice(-4), 结论级别: x.level, ...(x.old ? { 旧批注: true } : {}), 规则: x.rules.map((r) => ({ 编号: r.code, 当时: r.machine, 现在: r.now, 结果: r.result, 要严: EXPECT_STRICT.test(r.mine) })),
        图片: x.imgs.map((i) => ({ 图片: i.file, 当时机器: i.machine, 你改成: i.mine, 现在机器: i.now, 结果: i.result, 怎么认的: i.how || '', 续页前原判: i.orig || '' })) })),
    });
    reviewPushSoon();
  } catch (e) { /* 导出失败不影响 */ }
}
/* 186：每周清空案件库（用户 12-11：周一到周五的案子记着，周六批阅；一到新的一周（北京时间周一）就全清空，不管批没批；
   清空前把所有批注汇总推到 Git）。复核记录/批注对照只归档到 数据\复核归档\（很小，不删）。推不上去就不清，下一轮再试 */
const WEEKLY_FILE = path.join(DATA, '每周清空.json');
function bjMondayKey(ms = Date.now()) {
  const d = new Date(ms + 8 * 3600000);   // 北京时间（UTC+8）当成 UTC 读
  const back = (d.getUTCDay() + 6) % 7;     // 离本周一几天
  const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - back));
  return m.toISOString().slice(0, 10);
}
let weeklyBusy = false;
async function weeklyClearTick() {
  if (weeklyBusy) return;
  const week = bjMondayKey();
  const st = readJson(WEEKLY_FILE, null);
  if (!st || !st.lastWeek) { writeJson(WEEKLY_FILE, { lastWeek: week, note: '第一次运行只记周，不清' }); return; }
  if (st.lastWeek === week) return;
  if (rereview.running) return;   // 后台重审在跑，等它
  const lock = path.join(process.env.TEMP || require('os').tmpdir(), 'chushen-watch.lock');
  try { if ((Date.now() - fs.statSync(lock).mtimeMs) < 90 * 60000) return; } catch (e) { /* 没锁 = 值守没在跑 */ }
  weeklyBusy = true;
  try {
    const dirs = chushenCaseDirs();
    const reviews = reviewAll();
    // ① 汇总上周所有批注（只留尾号；批注原文人名换某某；带上改过的图片类型）推 Git
    const 逐件 = Object.entries(reviews).map(([no, r]) => {
      const d = dirs.find((x) => x.caseNo === no);
      const fix = d ? readJson(path.join(d.dir, '单据类型更正.json'), {}) : {};
      const { case: _c, ...rest } = r;
      return { 尾号: String(no).slice(-4), ...reviewScrub(rest, no), 图片类型更正: Object.entries(fix).map(([图片, 改成]) => ({ 图片, 改成 })) };
    });
    fs.mkdirSync(REVIEW_SHARE_DIR, { recursive: true });
    writeJson(path.join(REVIEW_SHARE_DIR, `批注周汇总-${st.lastWeek}.json`), { 周: st.lastWeek, 清空时间: nowIso(), 案件数: dirs.length, 批过: 逐件.length, 结论不对: 逐件.filter((x) => x.verdict === 'wrong').length, 逐件 });
    const git = findGitPath();
    const run = (args) => new Promise((resolve) => require('child_process').execFile(git, args, { cwd: ROOT, windowsHide: true, timeout: 120000 }, (err, out, errOut) => resolve({ ok: !err, text: String(out || '') + String(errOut || '') })));
    const rel = path.join('与Claude', '复核');
    await run(['add', '--', rel]);
    const c = await run(['commit', '--no-verify', '-m', `批注周汇总 ${st.lastWeek}（每周清空前自动提交）`, '--', rel]);
    if (!c.ok && !/nothing to commit|无文件要提交|nothing added/.test(c.text)) return;
    let p = await run(['push']);
    if (!p.ok) { await run(['pull', '--rebase', '--autostash']); p = await run(['push']); }
    if (!p.ok) return;   // 推不上去不清，10 分钟后再试
    // ② 归档复核记录、批注对照（不删）
    const arch = path.join(DATA, '复核归档');
    fs.mkdirSync(arch, { recursive: true });
    for (const f of [REVIEW_FILE, REREVIEW_FILE]) {
      if (fs.existsSync(f)) fs.renameSync(f, path.join(arch, `${path.basename(f, '.json')}-${st.lastWeek}.json`));
    }
    // ②½ 251：清空前把每件存进回归样本库（本机 私有\回归样本，不进 git）——以后改代码先拿它们新旧对比，改坏了自己拦下
    //（用户 12-14：问题要系统自己查出来、改完自己验证，不靠用户发现）
    try {
      const py = ['C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe'].find((x) => fs.existsSync(x)) || findPythonPath();
      const tool = path.join(ROOT, '工作流', '01_自动理赔', '07初审', '脚本', '回归样本.py');
      for (const d of dirs) {
        const args = [tool, 'save', d.dir];
        const rv = reviews[d.caseNo];
        if (rv) { const f = path.join(d.dir, '_批注.json'); writeJson(f, rv); args.push('--review', f); }
        try { require('child_process').execFileSync(py, args, { timeout: 120000, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } }); } catch (e) { /* 存不上不挡清空 */ }
      }
    } catch (e) { /* ignore */ }
    // ③ 清空案件库
    let gone = 0, failed = 0;
    for (const d of dirs) { try { fs.rmSync(d.dir, { recursive: true, force: true }); gone++; } catch (e) { failed++; } }
    try {
      const root = path.join(CHUSHEN_BASE, '原始');   // 没有对比结果、平台列不出来的半截目录也清掉
      for (const x of fs.readdirSync(root, { withFileTypes: true })) {
        if (x.isDirectory() && x.name.startsWith('案件-')) { try { fs.rmSync(path.join(root, x.name), { recursive: true, force: true }); gone++; } catch (e) { failed++; } }
      }
    } catch (e) { /* ignore */ }
    writeJson(WEEKLY_FILE, { lastWeek: week, lastAt: nowIso(), cleared: gone, failed, reviewed: 逐件.length });
    try { notifyQiaoOnly(`🧹 已清空上周（${st.lastWeek} 那周）案件库：删了 ${gone} 件${failed ? `，${failed} 件没删掉（可能被占用，下周再清）` : ''}；批过的 ${逐件.length} 件批注已汇总推到 Git。`); } catch (e) { /* ignore */ }
  } catch (e) { /* 下一轮再试 */ } finally { weeklyBusy = false; }
}
// 工作台布局：顺序、移出、改名（只是工作台上的入口；流程本身在工作流库里）
const DESK_FILE = path.join(DATA, '工作台.json');
function deskLayout() { const v = readJson(DESK_FILE, {}); return { order: v.order || [], hidden: v.hidden || [], shown: v.shown || [], names: v.names || {} }; }
function deskWorkflows(all) {
  const layout = deskLayout();
  const list = deskWorkflowsRaw().map((w) => ({ ...w, name: (w.kind !== 'flow' && layout.names[w.id]) || w.name, pinned: !layout.hidden.includes(w.id) && (!w.dupOf || layout.shown.includes(w.id)) }));
  const rank = (id) => { const i = layout.order.indexOf(id); return i < 0 ? 9999 : i; };
  list.sort((a, b) => rank(a.id) - rank(b.id));
  return all ? list : list.filter((w) => w.pinned);
}

/* 读台账统计：最近 N 天立案、M 列有备注、还没通知过的行（工作台「补件通知」卡片用） */
const ledgerCache = { file: '', mtime: 0, rows: null };
function readLedgerRows(file) {
  const st = fs.statSync(file);
  if (ledgerCache.file === file && ledgerCache.mtime === st.mtimeMs && ledgerCache.rows) return ledgerCache.rows;
  const XLSX = require('xlsx');
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: false, cellText: true });
  const sheet = wb.Sheets['立案台账'] || wb.Sheets[wb.SheetNames[0]];
  const range = XLSX.utils.decode_range(sheet['!ref'] || 'A1:A1');
  const cell = (c, r) => { const v = sheet[c + r]; return v ? String(v.w != null ? v.w : v.v).trim() : ''; };
  if (!cell('E', 2).includes('被保人') || !cell('M', 2).includes('备注')) throw new Error('台账表头不对（第 2 行 E 应为被保人、M 应为备注）');
  const rows = [];
  for (let r = 3; r <= range.e.r + 1; r++) {
    const remark = cell('M', r);
    if (!remark) continue;
    rows.push({ row: r, org: cell('C', r), insured: cell('E', r), date: cell('H', r), agent: cell('L', r), remark: remark.replace(/\r?\n/g, '；') });
  }
  Object.assign(ledgerCache, { file, mtime: st.mtimeMs, rows });
  return rows;
}
function bujianLedgerStatus() {
  const flow = loadFlows().find((f) => f.id === BUJIAN_FLOW_ID);
  const node = flow && (flow.nodes || []).find((n) => n.type === 'bujian_build');
  const cfg = (node && node.config) || {};
  if (!cfg.ledger) return { error: '台账路径没配' };
  const days = Number(cfg.ledgerDays) > 0 ? Number(cfg.ledgerDays) : 1;   // 用户 2026-12-01：默认只统计当天立案的
  try {
    const sent = bujianSent();
    const today0 = new Date(); today0.setHours(0, 0, 0, 0);
    const since = today0.getTime() - (days - 1) * 86400000;   // 按自然日算：1 = 今天 0 点以后
    const recent = readLedgerRows(cfg.ledger).filter((r) => { const d = bujianDate(r.date); return d && d.getTime() >= since; });
    const pending = recent.filter((r) => !sent[bujianKey(r)]);
    return { pending: pending.length, total: recent.length, days };
  } catch (e) {
    return { error: /EBUSY|EPERM/.test(String(e.code || e.message)) ? '台账被占用，读不了' : '读台账失败：' + String(e.message || e).slice(0, 60) };
  }
}
// 上次检查/跑一轮的时间（2026-12-03 用户要求：卡片时间显示"上次检查"，不是"最新案件时间"）
function chushenLastRun() {
  try {
    const f = path.join(DATA, '自动初审-上次开跑.txt');
    if (fs.existsSync(f)) {
      const s = fs.readFileSync(f, 'utf8').trim();
      const t = Date.parse(s);
      if (Number.isFinite(t)) return new Date(t).toISOString();
    }
  } catch (e) { /* ignore */ }
  try {
    const rec = readJson(CHUSHEN_LOG_FILE, []);
    const last = Array.isArray(rec) && rec.length ? rec[rec.length - 1] : null;
    if (last && last.at) {
      const t = Date.parse(last.at);
      if (Number.isFinite(t)) return new Date(t).toISOString();
    }
  } catch (e) { /* ignore */ }
  return null;
}
function chushenStats() {
  // 初审结果分三类：通过（全绿）/ 待定（有待核、缺项）/ 补件（有命中）
  const st = { 通过: 0, 待定: 0, 补件: 0 };
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);   // 只算今天处理的（用户要求）
  for (const d of chushenCaseDirs().filter((x) => x.mtime >= t0.getTime())) {
    const t = chushenTone(readJson(d.file, {}));
    if (t === 'bad') st.补件++; else if (t === 'warn') st.待定++; else st.通过++;
  }
  return [{ tone: 'ok', label: '今天通过 ' + st.通过 }, { tone: 'warn', label: '待定 ' + st.待定 }, { tone: 'bad', label: '补件 ' + st.补件 }];
}
// 进度：一键脚本每开始一件就写 自动初审-进度.json，每到一步写 step（075）；超过 30 分钟没更新算没在跑
function chushenProgress() {
  const p = readJson(path.join(CHUSHEN_BASE, '自动初审-进度.json'), null);
  const cfg = chushenConfig();
  if (p && p.at && p.running) {
    const stepAt = Date.parse(p.stepAt || p.at);
    const ageMin = (Date.now() - Date.parse(p.at)) / 60000;
    if (ageMin < 30) {
      const sec = Math.max(0, Math.round((Date.now() - stepAt) / 1000));
      const took = sec >= 60 ? `${Math.floor(sec / 60)} 分 ${sec % 60} 秒` : `${sec} 秒`;
      return `正在审 ${p.index}/${p.total}：${p.case_no}` + (p.step ? ` · ${p.step}（${took}）` : '') +
        (p.pendingAll > p.total ? `；列表还有 ${p.pendingAll - p.total} 件下一轮跑` : '');
    }
  }
  if (!cfg.enabled) return '自动初审关着';
  // 空闲：告诉下一轮大概几点（计划任务每分钟醒，离上次开跑满间隔才跑）
  let next = '';
  try {
    const last = fs.statSync(path.join(DATA, '自动初审-上次开跑.txt')).mtimeMs;
    const t = new Date(last + (Number(cfg.intervalMin) || 10) * 60000);
    next = t > new Date() ? `，下一轮约 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}` : '，下一轮马上开始';
  } catch (e) { /* 还没跑过 */ }
  const base = p && p.pendingAll ? `列表还有 ${p.pendingAll} 件待跑` : '列表里的件都跑完了';
  const listAge = chushenListAgeMin();   // 117：列表刷不出来时卡片上直接写出来，别再显示「都跑完了」
  if (listAge > CHUSHEN_LIST_STALE_MIN) return `⚠️ 07 列表 ${Math.round(listAge / 60 * 10) / 10} 小时没刷新（ego lite 浏览器可能挂了或内网掉登录，打开它就好）` + next;
  return base + next;
}

/* 财务查询机器人（2026-12-01）：常驻程序在 工作流\02_财务查询\，平台只管开关、看记录和健康 */
const FINBOT_CFG = path.join(DATA, '财务机器人.json');
const FINBOT_LOG = path.join(DATA, '财务机器人记录.json');
const FINBOT_STATE = path.join(DATA, '财务机器人状态.json');
function finbotInfo() {
  const cfg = { enabled: true, ...readJson(FINBOT_CFG, {}) };
  const st = readJson(FINBOT_STATE, {});
  // 307：活着 = 心跳 2 分钟内（带 pid）；监听在重连不算死。监听连续断 3 分钟以上才算收不到消息
  const beat = Date.now() - Date.parse(st.at || 0) < 120000 && (st.pid || st.ok);
  const lis = st.listen || {};
  const deaf = lis.ok === false && Date.now() - Date.parse(lis.at || 0) > 180000;
  const alive = !!beat && !deaf;
  const log = readJson(FINBOT_LOG, []);
  const day = new Date().toISOString().slice(0, 10);
  const todayN = log.filter((e) => String(e.at || '').slice(0, 10) === day && e.no).length;
  return { cfg, alive, error: st.error || lis.error || '', restarts: lis.restartsLastHour || 0, log, todayN };
}

/* ---------------------------------------------------------------- 飞书机器人模块（2026-12-02）：成员、发消息、模板、同事查补件、出问题提醒 */
const FS_MEMBERS = path.join(DATA, '飞书成员.json');
const FS_TEMPLATES = path.join(DATA, '飞书模板.json');
const FS_SENDLOG = path.join(DATA, '飞书发送记录.json');
function fsMembers() { const v = readJson(FS_MEMBERS, []); return Array.isArray(v) ? v : []; }
function fsSaveMembers(list) {
  const clean = list.map((m) => ({ name: String(m.name || '').trim().slice(0, 20), open_id: String(m.open_id || '').trim(), org: String(m.org || '').trim().slice(0, 20), query: m.query !== false, me: !!m.me }))
    .filter((m) => /^ou_[\w-]+$/.test(m.open_id));
  writeJson(FS_MEMBERS, clean);
  return clean;
}
function fsSendBot(openId, text) {
  const { bin } = feishuSelfConfig();
  if (!bin) return { ok: false, error: '找不到 lark-cli' };
  const args = ['api', 'POST', '/open-apis/im/v1/messages', '--as', 'bot', '--params', JSON.stringify({ receive_id_type: 'open_id' }),
    '--data', JSON.stringify({ receive_id: openId, msg_type: 'text', content: JSON.stringify({ text }) })];
  const r = require('child_process').spawnSync(bin, args, { encoding: 'utf8', timeout: 30000, windowsHide: true });
  const out = String(r.stdout || '') + String(r.stderr || '');
  return r.status === 0 && !/"code"\s*:\s*[1-9]/.test(out) ? { ok: true } : { ok: false, error: out.replace(/\s+/g, ' ').slice(0, 160) };
}
function fsRecentSenders() {
  const known = new Set(fsMembers().map((m) => m.open_id));
  const map = new Map();
  for (const e of readJson(FINBOT_LOG, [])) {
    if (!e.sender || known.has(e.sender)) continue;
    const cur = map.get(e.sender) || { open_id: e.sender, count: 0, lastAt: '', lastText: '' };
    cur.count++; cur.lastAt = e.at; cur.lastText = e.text || '';
    map.set(e.sender, cur);
  }
  return [...map.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))).slice(0, 20);
}
// 同事发「补件」：按他绑定的机构列出今天台账里的问题件（格式同补件通知）
function bujianPendingFor(senderId) {
  const m = fsMembers().find((x) => x.open_id === senderId);
  if (!m) return { ok: false, error: '你还没加进理赔平台的成员名单，请找理赔岗加一下。' };
  const flow = loadFlows().find((f) => f.id === BUJIAN_FLOW_ID);
  const node = flow && (flow.nodes || []).find((n) => n.type === 'bujian_build');
  const cfg = (node && node.config) || {};
  let org = m.org;
  if (!org && m.name) { const hit = bujianContacts(cfg.contacts).find(([, person]) => person === m.name); if (hit) org = hit[0]; }
  if (!org) return { ok: false, error: '你还没绑定机构，请找理赔岗在平台成员页里填上你负责的机构。' };
  if (!cfg.ledger) return { ok: false, error: '理赔岗还没配台账路径，暂时查不了。' };
  const days = Number(cfg.ledgerDays) > 0 ? Number(cfg.ledgerDays) : 1;
  const today0 = new Date(); today0.setHours(0, 0, 0, 0);
  const since = today0.getTime() - (days - 1) * 86400000;
  const dueDays = Number(cfg.days) > 0 ? Number(cfg.days) : 5;
  let rows;
  try { rows = readLedgerRows(cfg.ledger); } catch (e) { return { ok: false, error: '台账读不了：' + String(e.message || e).slice(0, 60) }; }
  const mine = rows.filter((r) => { const d = bujianDate(r.date); return d && d.getTime() >= since && r.org && (r.org.includes(org) || org.includes(r.org)); });
  const span = days === 1 ? '今天' : `近 ${days} 天`;
  if (!mine.length) return { ok: true, count: 0, text: `${span}${org}没有问题件。` };
  const md = (x) => `${x.getMonth() + 1}月${x.getDate()}日`;
  const parts = mine.map((r) => { const d = bujianDate(r.date); const due = new Date(d.getTime() + dueDays * 86400000); return `${md(d)}上传，${md(due)}前处理\n${r.agent || ''}客户${r.insured || ''}，${r.remark}`; });
  return { ok: true, count: mine.length, text: `${span}${org}有 ${mine.length} 件问题件：\n\n${parts.join('\n\n')}` };
}
// 出问题提醒：财务机器人掉线、自动付款计划任务停报（平台停了由机器人那边提醒）
const watchState = { botAlerted: false, payAlerted: false, csAlerted: false, listAlerted: false, startedAt: Date.now() };
function watchTick() {
  const fb = finbotInfo();
  // 307：连续 3 分钟不在线才报（原来一次没心跳就报、30 秒后又报恢复，来回刷屏）；恢复要连续在线 3 分钟才报，免得一会儿掉一会儿好
  if (fb.alive) { watchState.botDownSince = 0; watchState.botUpSince = watchState.botUpSince || Date.now(); }
  else { watchState.botUpSince = 0; watchState.botDownSince = watchState.botDownSince || Date.now(); }
  if (fb.cfg.enabled !== false && !fb.alive && !watchState.botAlerted && Date.now() - watchState.botDownSince > 3 * 60000 && Date.now() - watchState.startedAt > 3 * 60000) {
    watchState.botAlerted = feishuToSelf('⚠️ 财务查询机器人连续 3 分钟不在线：同事发消息不会有回复。' + (fb.error ? '最后的报错：' + String(fb.error).slice(0, 80) + '。' : '') + '计划任务「理赔-财务机器人」会自动拉起，还不恢复就看一下工作电脑。').ok;
  } else if (fb.alive && watchState.botAlerted && Date.now() - watchState.botUpSince > 3 * 60000) { feishuToSelf('✅ 财务查询机器人恢复在线了（已连续在线 3 分钟）。'); watchState.botAlerted = false; }
  const ap = autopayConfig();
  // 321：按平台收到报告的时间算（原来按开跑时间，一轮跑得久就误报）；20 分钟没报才提醒，恢复要连着正常报 15 分钟才说（原来报了马上「恢复」、过会又报，来回刷屏）
  const last = autopayState.lastSeen || Date.parse(autopayState.lastAt || 0) || 0;
  const silentMin = (Date.now() - Math.max(last, watchState.startedAt)) / 60000;
  if (silentMin <= 10) watchState.payUpSince = watchState.payUpSince || Date.now(); else watchState.payUpSince = 0;
  if (ap.enabled && ap.runner !== 'platform' && silentMin > 20 && !watchState.payAlerted) {
    watchState.payAlerted = feishuToSelf('⚠️ 自动付款 20 分钟没报结果：计划任务 claims-autopay-watch 可能没在跑（电脑锁屏/休眠也会停）。没付的件会在恢复后接着付。').ok;
  } else if (watchState.payAlerted && watchState.payUpSince && Date.now() - watchState.payUpSince > 15 * 60000) { feishuToSelf('✅ 自动付款恢复了（已连续正常 15 分钟）。'); watchState.payAlerted = false; }
  const cl = readJson(CHUSHEN_LOG_FILE, []);
  // 322：一轮在跑、每跑完一件都会更新进度文件——进度在动就不算「没报结果」（原来只看一轮跑完的报告，一轮跑久了就误报 40 分钟没结果，随后又报「恢复」）
  let progM = 0; try { progM = fs.statSync(path.join(CHUSHEN_BASE, '自动初审-进度.json')).mtimeMs; } catch (e) { /* 没有 */ }
  const csLast = Math.max(Date.parse((cl[cl.length - 1] || {}).at || 0) || 0, progM, watchState.startedAt);
  const csSilent = (Date.now() - csLast) / 60000;
  if (chushenConfig().enabled && csSilent > 40 && !watchState.csAlerted) {
    watchState.csAlerted = feishuToSelf('⚠️ 自动初审 40 分钟没报结果：计划任务 claims-chushen-watch 可能没在跑，或卡在某一件上（电脑锁屏/休眠也会停）。').ok;
  } else if (csSilent <= 40 && watchState.csAlerted) { feishuToSelf('✅ 自动初审恢复了。'); watchState.csAlerted = false; }
  // 117：值守在跑、07 列表却超过 60 分钟没刷出新的（ego lite 浏览器挂了/内网掉登录），白天提醒一次，恢复了再说一声。只发乔正一
  const listAge = chushenListAgeMin();
  const hr = new Date().getHours();
  // 322：列表只在每轮开头刷。一轮跑得久（认图代码改了、老件重跑）列表自然旧——只有「列表之后又开过一轮、还是没刷出新列表」才是真刷不出来
  let roundAt = 0; try { roundAt = fs.statSync(path.join(DATA, '自动初审-上次开跑.txt')).mtimeMs; } catch (e) { /* 没有 */ }
  const listM = listAge === null ? 0 : Date.now() - listAge * 60000;
  const refreshFailed = roundAt - listM > 5 * 60000 && Date.now() - roundAt > 5 * 60000;
  if (chushenConfig().enabled && csSilent <= 40 && listAge > CHUSHEN_LIST_STALE_MIN && refreshFailed && hr >= 8 && hr < 21 && !watchState.listAlerted &&
      Date.now() - watchState.startedAt > 15 * 60000) {
    watchState.listAlerted = notifyQiaoOnly(`⚠️ 自动初审的 07 列表已经 ${Math.round(listAge / 60 * 10) / 10} 小时没刷新：值守每轮都在跑，但刷不出列表、一直用旧清单，新案不会初审。多半是 ego lite 浏览器挂了或内网掉了登录，请打开 ego lite（需要的话重新登录内网），之后下一轮会自动接着跑。`).ok;
  } else if (listAge !== null && listAge <= CHUSHEN_LIST_STALE_MIN && watchState.listAlerted) { notifyQiaoOnly('✅ 07 列表又能刷新了，自动初审接着跑。'); watchState.listAlerted = false; }
}
/* ---------------------------------------------------------------- 081 理赔月报海报：结案清单 Excel → 海报 PNG + 文案（工具\理赔月报\月报.py） */
const MONTHLY_TOOL = path.join(ROOT, '工具', '理赔月报');
const MONTHLY_OUT = path.join(DATA, '理赔月报');
function monthlyLast() {
  try { const d = fs.readdirSync(MONTHLY_OUT).filter((x) => /^\d{8}-\d{6}$/.test(x)).sort().pop(); return d ? fs.statSync(path.join(MONTHLY_OUT, d)).mtime.toISOString() : null; } catch (e) { return null; }
}
function monthlyDir() {
  const now = new Date(); const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const dir = path.join(MONTHLY_OUT, stamp);
  fs.mkdirSync(dir, { recursive: true });
  return { stamp, dir };
}
/* 398：自动取上个月的结案明细（用户 12-23：提取数据交给本地 agent）。取数脚本涉及内部系统，只在本机 私有\\月报取数\\，不进仓库。
   用法 node 取数.mjs 2026-11 --out 行.json，最后一行 FETCH_OK <说明> / FETCH_FAIL <原因>；件数、金额和全月合计对不上它自己报 FAIL，不出图。 */
const MONTHLY_FETCH = path.join(ROOT, '私有', '月报取数', '取数.mjs');
const MONTHLY_AUTO = path.join(MONTHLY_OUT, '自动.json');
let monthlyBusy = false; let monthlyError = '';   // 399：取一次要近 5 分钟，网页等不了那么久 → 后台取，页面自己来问
/* 403：12 月不单出月报，1 月份直接出上一年全年的（用户 12-23）。全年.mjs 2026 [--to 2026-12-20] --out 行.json：
   各月明细存在 私有\\月报取数\\数据\\ 不删，先核对每个月的件数、金额，变了的和没取过的月份才重新取，再拼成一份 */
const YEARLY_FETCH = path.join(ROOT, '私有', '月报取数', '全年.mjs');
const lastPeriod = () => { const m = lastMonth(); return m.endsWith('-12') ? m.slice(0, 4) : m; };
/* 明细和几张汇总写成 Excel，放在海报旁边 */
function monthlyXlsx(rowsFile, r, dir) {
  const XLSX = require('xlsx');
  const rows = readJson(rowsFile, []); const head = rows[0]; const body = rows.slice(1);
  const col = (rx) => head.findIndex((h) => rx.test(String(h)));
  const amt = col(/金额/); const date = col(/结案/);
  const group = (name, key) => {
    const m = new Map();
    for (const x of body) { const k = String(key(x) || '没写'); const v = m.get(k) || [0, 0]; m.set(k, [v[0] + 1, v[1] + (Number(x[amt]) || 0)]); }
    const list = [...m].sort((a, b) => (name === '月份' ? a[0].localeCompare(b[0]) : b[1][0] - a[1][0])).map(([k, v]) => [k, v[0], Math.round(v[1] * 100) / 100]);
    return [[name, '件数', '赔款金额'], ...list, ['合计', body.length, Math.round(list.reduce((s, x) => s + x[2], 0) * 100) / 100]];
  };
  const book = XLSX.utils.book_new();
  const add = (name, aoa, widths) => { const s = XLSX.utils.aoa_to_sheet(aoa); s['!cols'] = widths.map((wch) => ({ wch })); XLSX.utils.book_append_sheet(book, s, name); };
  add('按月汇总', group('月份', (x) => String(x[date]).slice(0, 7)), [12, 10, 16]);
  if (col(/机构/) >= 0 && !r.org) add('按机构汇总', group('四级机构', (x) => x[col(/机构/)]), [24, 10, 16]);
  if (col(/理赔类型/) >= 0) add('按理赔类型汇总', group('理赔类型', (x) => x[col(/理赔类型/)]), [16, 10, 16]);
  add('病种归类', [['病种', '件数'], ...(r.all || [])], [24, 10]);
  add('明细', rows, head.map((h) => (/立案号/.test(h) ? 26 : /疾病/.test(h) ? 40 : 18)));
  const file = `理赔明细-${r.org || ''}${r.period}.xlsx`;
  XLSX.writeFile(book, path.join(dir, file));
  return file;
}
function lastMonth() { const d = new Date(); d.setDate(0); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; }
async function monthlyFetch(month, to) {
  const yearly = month.length === 4; const script = yearly ? YEARLY_FETCH : MONTHLY_FETCH;
  if (monthlyBusy) return { ok: false, error: '正在取数，等它跑完' };
  if (!fs.existsSync(script)) return { ok: false, error: '这台电脑上没有取数脚本（私有\\月报取数）' };
  monthlyBusy = true;
  try {
    const { stamp, dir } = monthlyDir();
    const rowsFile = path.join(dir, '行.json');
    const line = await new Promise((resolve) => {
      require('child_process').execFile(process.execPath, [script, month, '--out', rowsFile, ...(to ? ['--to', to] : [])], { windowsHide: true, timeout: (yearly ? 120 : 15) * 60000, maxBuffer: 50 * 1048576 }, (error, out, err) =>
        resolve(String(out || '').split(/\r?\n/).reverse().find((l) => /^FETCH_(OK|FAIL)/.test(l)) || 'FETCH_FAIL 没出结果 ' + String(err || (error && error.message) || '').trim().slice(-200)));
    });
    if (!line.startsWith('FETCH_OK') || !fs.existsSync(rowsFile)) return { ok: false, error: '取数没成：' + line.replace(/^FETCH_\w+\s*/, '') };
    const r = await monthlyRun(rowsFile, stamp, dir, yearly);
    if (r.ok && (yearly ? String(r.year) !== month || readJson(rowsFile, []).slice(1).some((x) => !x.some((v) => String(v).startsWith(month + '-')))
      : `${r.year}-${String(r.month).padStart(2, '0')}` !== month || r.monthsMixed)) return { ok: false, error: `取回来的不全是 ${month} 的结案` };
    if (r.ok) r.source = '自动取数 · ' + line.replace('FETCH_OK', '').trim();
    if (r.ok) r.xlsx = `/api/monthly/file?d=${stamp}&f=${encodeURIComponent(monthlyXlsx(rowsFile, r, dir))}`;
    if (r.ok) writeJson(path.join(dir, '结果.json'), r);
    return r;
  } finally { monthlyBusy = false; }
}
/* 422：自己选起止日期、机构出汇总（用户 12-24：别的机构会来要数据）。各月明细早存在 私有\\月报取数\\数据\\<年-月>.json，直接从里面筛，
   几秒就好；只有没存过的月份、或那个月只取到月中不够用的，才去补取。 */
const MONTHLY_DATA = path.join(ROOT, '私有', '月报取数', '数据');
const MONTHLY_HEAD = ['四级机构', '立案号', '赔款总金额', '理赔业务结案时间', '理赔类型', '疾病名称'];
const ymdOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthEnd = (m) => ymdOf(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0));
let monthlyNote = '';
/* 一个月的明细 → {rows（按 MONTHLY_HEAD 排好）, till（数据到哪天）}；没有返回 null */
function monthlySaved(month) {
  const j = readJson(path.join(MONTHLY_DATA, month + '.json'), null);
  if (!j || !Array.isArray(j.行)) return null;
  let head = MONTHLY_HEAD; let body = j.行;
  if (Array.isArray(body[0]) && body[0].some((x) => /立案号/.test(String(x)))) { head = body[0]; body = body.slice(1); }
  const at = MONTHLY_HEAD.map((h) => head.indexOf(h));
  const rows = body.map((x) => MONTHLY_HEAD.map((h, i) => (Array.isArray(x) ? x[at[i]] : x[h]) ?? ''));
  const got = new Date(j.取数时间 || 0); got.setDate(got.getDate() - 1);   // 当天的数不全，只算到取数的前一天
  return { rows, till: [String(j.到 || '').slice(0, 10) || monthEnd(month), monthEnd(month), ...(j.取数时间 && !isNaN(got) ? [ymdOf(got)] : [])].sort()[0], n: Number(j.件数) };
}
/* 「洛阳本部（C）、孟津营销服务部」这种一件挂两家的，两家都算 */
const orgsOf = (v) => { const a = String(v || '').split(/[、,，;；&/]/).map((x) => x.replace(/[（(].*?[）)]/g, '').trim()).filter(Boolean); return a.length ? a : ['未归属']; };
function monthlyOrgs() {
  const m = new Map();
  try { for (const f of fs.readdirSync(MONTHLY_DATA)) { if (!/^\d{4}-\d\d\.json$/.test(f)) continue; for (const x of monthlySaved(f.slice(0, 7)).rows) for (const o of orgsOf(x[0])) m.set(o, (m.get(o) || 0) + 1); } } catch (e) { /* 还没取过数 */ }
  return [...m].sort((a, b) => (a[0] === '未归属') - (b[0] === '未归属') || b[1] - a[1]).map(([k]) => k);
}
async function monthlyRange(from, to, org) {
  if (monthlyBusy) return { ok: false, error: '正在做，等它跑完' };
  const yesterday = new Date(); yesterday.setDate(yesterday.getDate() - 1);
  const end = [to, ymdOf(yesterday)].sort()[0];   // 今天的还没进库，最多到昨天
  if (from > end) return { ok: false, error: `最多只能查到昨天（${ymdOf(yesterday)}）` };
  monthlyBusy = true;
  try {
    const { stamp, dir } = monthlyDir();
    const byNo = new Map(); let fetched = 0;
    for (let m = from.slice(0, 7); m <= end.slice(0, 7); m = ymdOf(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 1)).slice(0, 7)) {
      const need = [end, monthEnd(m)].sort()[0];
      let d = monthlySaved(m);
      if (!d || d.till < need) {
        if (!fs.existsSync(MONTHLY_FETCH)) return { ok: false, error: `没有 ${m} 的明细，这台电脑上也没有取数脚本` };
        monthlyNote = `${m} 的明细${d ? `只有到 ${d.till} 的` : '还没取过'}，正在补取，一个月 5 分钟左右，可以先去忙别的…`;
        // 424：智数云时不时拒答（422 实测第 1 次被拒、第 2 次就成）→ 自己接着试，最多 3 次，不用人再点
        let line = '';
        for (let i = 0; i < 3 && !(line.startsWith('FETCH_OK') && d && d.till >= need); i++) {
          if (i) monthlyNote = `${m} 的明细第 ${i} 次被智数云拒了，正在试第 ${i + 1} 次（最多 3 次），可以先去忙别的…`;
          line = await new Promise((resolve) => {
            require('child_process').execFile(process.execPath, [MONTHLY_FETCH, m, '--out', path.join(dir, `补取-${m}.json`), ...(need < monthEnd(m) ? ['--to', need] : [])], { windowsHide: true, timeout: 20 * 60000, maxBuffer: 50 * 1048576 }, (error, out, err) =>
              resolve(String(out || '').split(/\r?\n/).reverse().find((l) => /^FETCH_(OK|FAIL)/.test(l)) || 'FETCH_FAIL ' + String(err || (error && error.message) || '没出结果').trim().slice(-200)));
          });
          d = monthlySaved(m);
        }
        fetched++;
        if (!line.startsWith('FETCH_OK') || !d || d.till < need) return { ok: false, error: `${m} 的明细没补取成：${line.replace(/^FETCH_\w+\s*/, '')}。试了 3 次，过会儿再点一次` };
      }
      if (d.n && d.n !== d.rows.length) return { ok: false, error: `${m} 存的明细 ${d.rows.length} 行，和记的 ${d.n} 件对不上，先别用` };
      // 同一立案号换月重新结案的，只留日期晚的那条
      for (const x of d.rows) { const day = String(x[3]).slice(0, 10); if (day < from || day > end || (org && !orgsOf(x[0]).includes(org))) continue; const old = byNo.get(x[1]); if (!old || String(old[3]) < String(x[3])) byNo.set(x[1], x); }
    }
    monthlyNote = '';
    const rows = [...byNo.values()].sort((a, b) => String(a[3]).localeCompare(String(b[3])));
    if (!rows.length) return { ok: false, error: `${org || '全洛阳'} ${from} 到 ${end} 没有结案` };
    const rowsFile = path.join(dir, '行.json');
    writeJson(rowsFile, [MONTHLY_HEAD, ...rows]);
    const r = await monthlyRun(rowsFile, stamp, dir, false, ['--from', from, '--to', end, ...(org ? ['--org', org] : [])]);
    if (!r.ok) return r;
    const both = org ? rows.filter((x) => orgsOf(x[0]).length > 1).length : 0;
    r.source = `${org || '全洛阳'} · ${from} 到 ${end} 结案 ${rows.length} 件、${rows.reduce((s, x) => s + (Number(x[2]) || 0), 0).toFixed(2)} 元` + (end < to ? '（今天的还没进库，先算到昨天）' : '') + (both ? `；其中 ${both} 件同时挂着两家机构，两家都算` : '') + (fetched ? `；补取了 ${fetched} 个月` : '');
    r.xlsx = `/api/monthly/file?d=${stamp}&f=${encodeURIComponent(monthlyXlsx(rowsFile, r, dir))}`;
    writeJson(path.join(dir, '结果.json'), r);
    return r;
  } finally { monthlyBusy = false; monthlyNote = ''; }
}
/* 每月 2～7 号 7 点起自动做上个月的（1 月份做上一年全年的）（1 号当天的数可能还没进库）；没成隔一小时再试，最多 12 次（406：智数云问时不时拒答，5 次不够）；做好了、试完还没成，飞书只告诉乔正一 */
async function monthlyTick() {
  const now = new Date(); const month = lastPeriod(); const st = readJson(MONTHLY_AUTO, {});
  if (now.getDate() < 2 || now.getDate() > 7 || now.getHours() < 7 || now.getHours() >= 18 || monthlyBusy || !fs.existsSync(MONTHLY_FETCH)) return;
  const mine = st.month === month ? st : { month, tries: 0, at: 0 };
  if (mine.done || mine.tries >= 12 || Date.now() - mine.at < 3600000) return;
  const r = await monthlyFetch(month);
  const next = { month, tries: mine.tries + 1, at: Date.now(), done: !!r.ok, error: r.ok ? '' : r.error };
  fs.mkdirSync(MONTHLY_OUT, { recursive: true });
  writeJson(MONTHLY_AUTO, next);
  if (r.ok) notifyQiaoOnly(`${month}${month.length === 4 ? ' 年全年' : ''} 理赔月报做好了：${r.cases} 件，${r.wan} 万元。海报、文案和明细 Excel 在平台「理赔月报海报」里。`);
  else if (next.tries >= 12) notifyQiaoOnly(`${month} 理赔月报自动取数试了 12 次没成（${r.error}），这个月请手动导出 Excel 丢进平台。`);
}
/* 最近一次做好的月报，打开页面直接看 */
function monthlyLatest() {
  try {
    for (const x of fs.readdirSync(MONTHLY_OUT).filter((n) => /^\d{8}-\d{6}$/.test(n)).sort().reverse()) {
      const r = readJson(path.join(MONTHLY_OUT, x, '结果.json'), null);
      if (r) return r;
    }
  } catch (e) { /* 还没做过 */ }
  return null;
}
function monthlyMake(name, b64) {
  return new Promise((resolve) => {
    const { stamp, dir } = monthlyDir();
    const xlsxFile = path.join(dir, '原表' + (/\.xls$/i.test(name) ? '.xls' : '.xlsx'));
    fs.writeFileSync(xlsxFile, Buffer.from(String(b64 || ''), 'base64'));
    let rows;
    try {
      const XLSX = require('xlsx');
      const book = XLSX.readFile(xlsxFile, { cellDates: true });
      rows = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '', raw: true });
    } catch (e) { return resolve({ ok: false, error: '读不了这个 Excel：' + e.message }); }
    // 日期格转成本地「年-月-日」（直接转 JSON 会变成 UTC，1 号零点会跑到上个月）
    const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    rows = rows.map((r) => r.map((v) => (v instanceof Date ? ymd(v) : v)));
    const rowsFile = path.join(dir, '行.json');
    writeJson(rowsFile, rows);
    monthlyRun(rowsFile, stamp, dir).then((r) => { if (r.ok) writeJson(path.join(dir, '结果.json'), r); resolve(r); });
  });
}
function monthlyRun(rowsFile, stamp, dir, yearly, extra = []) {
  return new Promise((resolve) => {
    const py = ['C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe'].find((x) => fs.existsSync(x)) || findPythonPath();   // 要有 Pillow，认图那套 python 里有
    const child = spawn(py, [path.join(MONTHLY_TOOL, '月报.py'), '--rows', rowsFile, '--out', dir, ...(yearly ? ['--year'] : []), ...extra], { cwd: MONTHLY_TOOL, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = ''; let err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    const killer = setTimeout(() => { try { child.kill(); } catch (e) { /* ignore */ } }, 120000);
    child.on('error', (e) => { clearTimeout(killer); resolve({ ok: false, error: '启动 python 失败：' + e.message }); });
    child.on('close', () => {
      clearTimeout(killer);
      const line = out.split(/\r?\n/).reverse().find((l) => l.startsWith('RESULT='));
      if (!line) return resolve({ ok: false, error: (err.trim().split(/\r?\n/).slice(-2).join(' ') || '没出结果').slice(0, 400) + (/No module named 'PIL'/.test(err) ? '（这个 python 没装 Pillow：pip install pillow）' : '') });
      try {
        const r = JSON.parse(line.slice(7));
        r.image = `/api/monthly/file?d=${stamp}&f=${encodeURIComponent(path.basename(r.poster))}`;
        r.detail = `/api/monthly/file?d=${stamp}&f=${encodeURIComponent('分类明细.csv')}`;
        delete r.poster;
        resolve(r);
      } catch (e) { resolve({ ok: false, error: '结果解析失败' }); }
    });
  });
}

function deskWorkflowsRaw() {
  const cases = chushenCaseDirs();
  const ap = autopayConfig();
  const apLog = readJson(AUTOPAY_LOG_FILE, []);
  const runs = [...RUNS.values()];
  const list = [
    { id: 'chushen', kind: 'chushen', name: '自动初审 · 保单层/理赔层对比', desc: '打开后每 10 分钟看一次初审列表，新案自动初审、登记台账', icon: 'shield', builtin: true,
      lastAt: chushenLastRun() || (cases[0] ? new Date(cases[0].mtime).toISOString() : null), count: cases.length, badge: cases.length ? '' : '等第一件', stats: chushenStats(),
      currentCase: chushenProgress(),
      on: chushenConfig().enabled, toggle: true },
    { id: 'autopay', kind: 'autopay', name: '资料确认 · 自动付款', desc: `每 ${ap.intervalMin} 分钟查一次，有件就付`, icon: 'clock', builtin: true,
      lastAt: autopayState.lastAt || (apLog.length ? apLog[apLog.length - 1].at : null), badge: ap.enabled ? (autopayState.running ? '正在跑' : '自动中') : '已暂停', on: ap.enabled, toggle: true },
  ];
  const fl = fillerInfo();
  const flMiss = (readJson(CHUSHEN_LOG_FILE, []).slice(-1)[0] || { cases: [] }).cases.filter((c) => /采集漏了|没取到/.test(c.ledger)).length;
  list.push({ id: 'filler', kind: 'filler', name: '自动填表 · 登记台账', desc: '平台开着就在跑：自动初审 7 项齐了自动写进台账；手动办件照旧用插件复制', icon: 'flow', builtin: true,
    lastAt: fl.done[0] ? new Date(fl.done[0].mtime).toISOString() : null,
    stats: [fl.running ? { tone: 'ok', label: '在跑' } : { tone: 'bad', label: fillerState.error ? '找不到程序' : '没在跑' },
      { tone: 'muted', label: `今天登记 ${fl.todayN} 件` },
      ...(fl.pending.length ? [{ tone: 'warn', label: `排队 ${fl.pending.length} 件` }] : []),
      ...(flMiss ? [{ tone: 'bad', label: `${flMiss} 件采集漏项` }] : [])] });
  list.push({ id: 'monthly', kind: 'monthly', name: '理赔月报海报', desc: '每月 2 号起自动取上个月结案明细（1 月取上一年全年的），出海报、文案和 Excel；也可以自己选日期、选机构，或者丢 Excel', icon: 'layers', builtin: true,
    lastAt: monthlyLast() });
  const fb = finbotInfo();
  list.push({ id: 'finbot', kind: 'finbot', name: '飞书机器人', desc: '同事私聊查财务记录、查补件；你可以给指定同事发消息；出问题会提醒你', icon: 'bot', builtin: true,
    lastAt: fb.log.length ? fb.log[fb.log.length - 1].at : null, on: fb.cfg.enabled !== false, toggle: true,
    stats: fb.alive ? [{ tone: 'ok', label: '在线' }, { tone: 'muted', label: `今天查了 ${fb.todayN} 次` }] : [{ tone: 'bad', label: '机器人没在跑' + (fb.error ? '：' + fb.error.slice(0, 20) : '') }] });
  for (const f of loadFlows()) {
    const mine = runs.filter((r) => r.flowId === f.id).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
    const item = { id: f.id, kind: 'flow', name: f.name || '未命名流程', desc: f.desc || '', icon: 'flow', lastAt: mine[0] ? mine[0].startedAt : null, badge: mine.length ? `${mine.length} 次运行` : '' };
    if (f.id === BUJIAN_FLOW_ID) {
      const lg = bujianLedgerStatus();
      item.badge = '';
      item.stats = lg.error ? [{ tone: 'muted', label: lg.error }]
        : [{ tone: lg.pending ? 'bad' : 'ok', label: lg.pending ? `${lg.pending} 件问题件还没通知` : '问题件都通知了' }, { tone: 'muted', label: `${lg.days === 1 ? '今天' : `近 ${lg.days} 天`} ${lg.total} 件有备注` }];
    } else if (/初审/.test(f.name || '') && !String(f.id).startsWith('flow-seed')) {
      item.dupOf = 'chushen';   // 和「自动初审」看的是同一份结果，默认不上工作台（工作流库里还在，可以再加回来）
    }
    list.push(item);
  }
  return list;
}
function chushenCounts(result) {
  const c = { 通过: 0, 命中: 0, 待核: 0, 缺项: 0 };
  for (const r of result.规则 || []) if (c[r.状态] !== undefined) c[r.状态]++;
  return c;
}
// 109：067 用户口径「全部维度只剩医院核对待核，结论是通过」——规则引擎已判 结论级别=通过，卡片/计数也按通过算（说明里仍写待核几条）
function chushenTone(result, c = chushenCounts(result)) {
  if (c.命中) return 'bad';
  if ((c.待核 || c.缺项) && result.结论级别 !== '通过') return 'warn';
  return 'ok';
}
// 054：自动初审结果列表默认只显示「没批阅、没清掉」的件；批一件少一件，也可以一键清空
const CHUSHEN_HIDE_FILE = path.join(DATA, '初审列表已清.json');
// 080：改完规则把案池里的老件整件重跑（重新进内网采集 + 认图 + 判断）。旧结果改名留底；旧批注清掉（存档），重新批
const CHUSHEN_RERUN_FILE = path.join(DATA, '初审重跑.json');
const CHUSHEN_REVIEW_ARCHIVE = path.join(DATA, '复核-重跑前存档.json');   // 清掉的旧批注存这里（本机，不进 git）
function chushenNewestList() {
  const root = path.join(CHUSHEN_BASE, '原始');
  let best = null;
  try { for (const f of fs.readdirSync(root)) if (/^案件清单-07-.*\.json$/.test(f)) { const m = fs.statSync(path.join(root, f)).mtimeMs; if (!best || m > best.m) best = { f: path.join(root, f), m }; } } catch (e) { /* ignore */ }
  return best;
}
// 117：最新一份 07 列表离现在几分钟（没有就 null）。值守每 10 分钟刷一次，超过 60 分钟说明刷不出来了（12-06 本机 116：ego lite 主进程死了 28 小时没人发现）
function chushenListAgeMin() { const b = chushenNewestList(); return b ? (Date.now() - b.m) / 60000 : null; }
function chushenPool() {
  // 值守每轮先刷列表，最新一份 案件清单-07-*.json 就是现在案池里的件
  const best = chushenNewestList();
  const lst = best ? readJson(best.f, {}) : {};
  return new Set((lst.cases || []).map((c) => String(c.case_no || '')).filter(Boolean));
}
function chushenRerun(only) {
  const pool = chushenPool();
  if (!pool.size) return { ok: false, error: '没找到案池清单（初审还没刷过列表），先点「立即跑一轮」' };
  // 117：列表刷不出来时重跑只会把结果改名、又进不了内网补采，还在旧案池里的件会从列表消失——先不动
  const age = chushenListAgeMin();
  if (age > CHUSHEN_LIST_STALE_MIN) return { ok: false, error: `07 列表已经 ${Math.round(age / 60 * 10) / 10} 小时没刷新（多半 ego lite 浏览器挂了或内网掉登录），先把浏览器打开、等列表刷出来再重跑` };
  const rerun = readJson(CHUSHEN_RERUN_FILE, {});
  const hidden = readJson(CHUSHEN_HIDE_FILE, {});
  const reviews = reviewAll();
  const archive = readJson(CHUSHEN_REVIEW_ARCHIVE, {});
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15);
  let n = 0, gone = 0;
  for (const d of chushenCaseDirs()) {
    if (only && !only.includes(d.caseNo)) continue;
    if (!pool.has(d.caseNo)) { gone++; continue; }       // 已经不在案池（办走了）的不动，留着批注对照用
    try { fs.renameSync(d.file, path.join(d.dir, `对比结果-重跑前-${stamp}.json`)); } catch (e) { continue; }
    // 用户要求（12-05）：重跑就当全新的件——旧批注清掉，图片改过的类型也撤掉，免得新结果沿用旧批注看不出规则对不对
    if (reviews[d.caseNo]) { (archive[d.caseNo] = archive[d.caseNo] || []).push({ ...reviews[d.caseNo], 清掉于: nowIso() }); delete reviews[d.caseNo]; }
    const fix = path.join(d.dir, '单据类型更正.json');
    if (fs.existsSync(fix)) { try { fs.renameSync(fix, path.join(d.dir, `单据类型更正-重跑前-${stamp}.json`)); } catch (e) { /* ignore */ } }
    rerun[d.caseNo] = nowIso();
    delete hidden[d.caseNo];
    n++;
  }
  writeJson(CHUSHEN_RERUN_FILE, rerun);
  writeJson(CHUSHEN_HIDE_FILE, hidden);
  writeJson(REVIEW_FILE, reviews);
  writeJson(CHUSHEN_REVIEW_ARCHIVE, archive);
  if (n && chushenConfig().enabled) runNowFlag('初审');
  return { ok: true, n, gone, on: chushenConfig().enabled };
}
// 重跑过的件：重跑之后还没再批阅，就当没批过（重新出现在列表里等你批）
function chushenReviewedNow(caseNo, reviews, rerun) {
  const rv = reviews[caseNo];
  if (!rv) return false;
  return !(rerun[caseNo] && String(rv.at || '') < rerun[caseNo]);
}
// 325：「已登记台账」要以台账收件员真写进去为准（12-16 0764：交给填表后整包立案号是别的件，写进了别人的行，平台却一直显示已登记）。
// 收件员写成功才把整包挪进「已处理」、退回挪进「有问题」——按这两个文件夹里这件最新的包、且包里的立案号就是这件，来判断
function ledgerStates() {
  const inbox = fillerConfig().inbox;
  const out = {};
  const scan = (sub, state) => {
    const dir = sub ? path.join(inbox, sub) : inbox;
    for (const f of fillerFiles(dir)) {
      const m = /(LA\d{10,})/.exec(f.name);
      if (!m) continue;
      let inside = '';
      try { inside = (/立案号=(\S+)/.exec(fs.readFileSync(path.join(dir, f.name), 'utf8')) || [])[1] || ''; } catch (e) { /* 读不了 */ }
      const st = inside && inside !== m[1] ? 'wrong' : state;
      const old = out[m[1]];
      if (!old || f.mtime > old.mtime) out[m[1]] = { state: st, mtime: f.mtime };
    }
  };
  scan('已处理', 'done'); scan('有问题', 'bad'); scan('', 'pending');
  return out;
}
function ledgerLabel(caseNo, sent, states) {
  if (!sent[caseNo]) return '';
  const s = states[caseNo];
  if (!s) return ' · 已交台账登记';
  return { done: ' · 已登记台账', pending: ' · 台账待写入', bad: ' · 台账登记被退回', wrong: ' · ⚠️台账登记串件' }[s.state] || '';
}
function deskResults(id, opts = {}) {
  if (id === 'chushen') {
    const reviews = reviewAll();
    const sent = readJson(LEDGER_SENT_FILE, {});
    const lstates = ledgerStates();
    const hidden = readJson(CHUSHEN_HIDE_FILE, {});
    const rerun = readJson(CHUSHEN_RERUN_FILE, {});
    const dirs = chushenCaseDirs().slice(0, 200);
    const open = (d) => !chushenReviewedNow(d.caseNo, reviews, rerun) && !hidden[d.caseNo];
    const shown = opts.all ? dirs : dirs.filter(open);
    deskResults.lastHiddenN = dirs.length - dirs.filter(open).length;
    return shown.slice(0, 80).map((d) => {
      const r = readJson(d.file, {});
      const c = chushenCounts(r);
      const tone = chushenTone(r, c);
      const rv = reviews[d.caseNo];
      return { key: d.caseNo, title: d.caseNo, at: new Date(d.mtime).toISOString(), tone, level: r.结论级别 || '',
        summary: `命中 ${c.命中} · 待核 ${c.待核} · 通过 ${c.通过}` + ledgerLabel(d.caseNo, sent, lstates), counts: c, reviewed: rv ? rv.verdict : '', cls: r.资料类别 || '' };
    });
  }
  if (id === 'filler') {
    const fl = fillerInfo();
    const miss = [];
    for (const e of readJson(CHUSHEN_LOG_FILE, []).slice(-50).reverse()) for (const c of e.cases || []) if (/采集漏了|没取到/.test(c.ledger)) miss.push({ key: 'm' + e.at + c.case_no, title: c.case_no, at: e.at, tone: 'bad', summary: c.ledger + '（请先手动登记）', level: '采集漏项' });
    return [
      ...fl.pending.map((f) => ({ key: 'p' + f.name, title: f.name.replace(/\.txt$/i, ''), at: new Date(f.mtime).toISOString(), tone: 'warn', summary: '排队等写入（台账要在 WPS 里打开）', level: '排队' })),
      ...miss.slice(0, 30),
      ...fl.done.slice(0, 60).map((f) => ({ key: 'd' + f.name, title: f.name.replace(/^\d{8}-\d{6}-/, '').replace(/\.txt$/i, ''), at: new Date(f.mtime).toISOString(), tone: 'ok', summary: '已写进台账', level: '已登记' })),
    ];
  }
  if (id === 'finbot') {
    return readJson(FINBOT_LOG, []).slice(-60).reverse().map((e) => ({
      key: e.at, title: e.no || '（没认出单号）', at: e.at, tone: e.ok === false ? 'bad' : e.result === '没开通' ? 'warn' : 'ok',
      summary: `${e.result || ''}${e.from ? ' · ' + e.from + (e.to && e.to !== e.from ? ' 至 ' + e.to : '') : ''}`, level: (e.sender || '').slice(-6) }));
  }
  if (id === 'autopay') {
    return readJson(AUTOPAY_LOG_FILE, []).slice(-60).reverse().map((e) => ({
      key: e.at, title: e.paid && e.paid.length ? `付了 ${e.paid.length} 件` : (e.ok ? '没有件' : '出错'), at: e.at,
      tone: e.ok ? 'ok' : 'bad', summary: (e.paid || []).join('、') || e.result, level: e.trigger || '' }));
  }
  return [...RUNS.values()].filter((r) => r.flowId === id).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, 60).map((r) => {
    const tone = { done: 'ok', paused: 'warn', running: 'warn', error: 'bad', blocked: 'bad' }[r.status] || 'muted';
    const label = { done: '完成', paused: '待确认', running: '运行中', error: '出错', blocked: '已暂停' }[r.status] || r.status;
    const last = (r.steps || []).filter((s) => s.summary).slice(-1)[0];
    return { key: r.id, title: (r.case && r.case.caseNo) || label, at: r.startedAt, tone, level: label, summary: last ? last.summary : '' };
  });
}
function deskDetail(id, key) {
  if (id === 'chushen') {
    const d = chushenCaseDirs().find((x) => x.caseNo === key);
    if (!d) return null;
    const r = readJson(d.file, {});
    // 178：按用户看案件的顺序排（用户 12-11）：①保单/理赔信息（一致、完整、有没有有效险种、简易/普通）→ ②既往案件
    // → ③影像：证件 → 关系证明 → 发票 → 费用清单 → 病历等 → 最后「页面读取异常」（只在采集出问题时出现）。组内按下面列的先后，不再按红黄绿重排
    const FLOW = [
      ['保单与理赔信息', ['B-保单层-必填', 'B-理赔层-必填', 'B-覆盖', 'C-事件-单一', 'B-一致-', 'R5', 'R1', 'C-职业-1', 'R3']],
      ['既往案件', ['R7', 'R6']],
      ['证件', ['C-材料-身份', 'C-影像-1', 'C-证件-年龄', 'R4']],
      ['关系证明', ['C-材料-关系']],
      ['发票', ['C-材料-发票', 'C-医院-1', 'C-医院-定点', 'C-发票重复-1', 'C-医保-分割单']],
      ['费用清单', ['C-材料-清单']],
      ['病历及其他材料', ['C-材料-住院病历', 'C-材料-病历', 'C-材料-事故证明', 'C-材料-重疾', 'C-材料-银行卡', 'C-单据-缺页', 'C-单据-清晰']],
      ['页面读取异常', ['S-', 'C-分页']],
    ];
    const place = (code) => {
      for (let i = 0; i < FLOW.length; i++) {
        const j = FLOW[i][1].findIndex((c) => (c.endsWith('-') ? String(code).startsWith(c) : code === c));
        if (j >= 0) return [i, j];
      }
      return [FLOW.length - 1.5, 0];   // 没列到的放「页面读取异常」前面的「其他」
    };
    // 184：用户「这几行没啥用，只会耽误判断速度」——必填、两层有数据、出险人在被保险人里、页面读取这些，通过就不列，出问题才列；
    // 179 删掉的三条，还没重算的老结果里也不再显示
    const QUIET = ['B-保单层-必填', 'B-理赔层-必填', 'B-覆盖', 'B-一致-', 'S-', 'C-分页'];
    const GONE = ['B-日期', 'B-重号', 'C-单据-对应'];
    const hit = (list, code) => list.some((c) => (c.endsWith('-') ? String(code).startsWith(c) : code === c));
    const groups = new Map();
    (r.规则 || []).forEach((rule, n) => {
      if (hit(GONE, rule.编号 || '') || (rule.状态 === '通过' && hit(QUIET, rule.编号 || ''))) return;
      const [gi, ji] = place(rule.编号 || '');
      const name = Number.isInteger(gi) ? FLOW[gi][0] : '其他';
      if (!groups.has(name)) groups.set(name, { rank: gi, items: [] });
      groups.get(name).items.push({ label: rule.规则, value: rule.说明, status: rule.状态, tone: STATUS_TONE[rule.状态] || 'muted', code: rule.编号, _o: ji * 1000 + n });
    });
    const sections = [...groups.entries()].sort((a, b) => a[1].rank - b[1].rank)
      .map(([name, g]) => ({ name, items: g.items.sort((a, b) => a._o - b._o).map(({ _o, ...x }) => x) }));
    let images = [];
    try {
      const doc = readJson(path.join(d.dir, `单据识别-${key}.json`), null);
      const fix = readJson(path.join(d.dir, '单据类型更正.json'), {});
      const delDup = new Set((readJson(path.join(d.dir, '已删重复影像.json'), {}).图片) || []);   // 344：内网已删掉的重复页
      // 349：认出是重复、内网还没删的页（用户 12-22：重复没删时会出来两张「费用清单1-1」，不是用户改错了）——不参与编号，标「重复」
      const dupOf = {};
      ((readJson(path.join(d.dir, '重复影像.json'), {}).重复) || []).forEach((x) => { if (x && x.图片 && x.同于) dupOf[x.图片] = x.同于; });
      images = ((doc && doc.逐页) || []).map((p) => {
        const rec = p.识别 || {};
        const machine = rec.类型 || (p.错误 ? '识别出错' : '未识别');
        const mine = docTypeOf(fix[p.图片 || ''] || '');   // 272：老更正存的是用户原话（「出院证」），按别名表换算
        const note = ((reviewAll()[key] || {}).images || []).find((x) => x.file === (p.图片 || ''));
        const bad = !mine && (p.错误 || !rec.类型 || rec.类型 === '未识别' || rec.清晰 === false);
        // 167：只有真存了转正的图（影像\\转正-原名）才显示它、才标「已转正」；老结果只记了「认字时转过」，图没转，不标（用户：说转正了其实没转正）
        const up = p.图片 ? '转正-' + p.图片 : '';
        const view = up && fs.existsSync(path.join(d.dir, '影像', up)) ? up : '';
        const f0 = p.图片 || '';
        const tag = [rec.续页 ? '续页' : '', view ? '已转正' : '', delDup.has(f0) ? '内网已删（重复）' : (dupOf[f0] ? '重复（同 ' + dupOf[f0].replace(/\.jpg$/i, '') + '，内网还没删）' : '')].filter(Boolean).join('、');   // 069；344；349
        return { n: p.序号, type: mine || machine, machine, fixed: !!mine, tag, name: (note && note.name) || '', clear: !!mine || (rec.清晰 !== false && !p.错误), tone: bad ? 'bad' : 'ok', file: p.图片 || '', view, _rec: rec };
      });
      // 349：重复页（已删的、没删的）不参与编号，编号只给留下的那张；重复页的名字写「重复·<留下那张的名字>」
      const dupFile = (im) => delDup.has(im.file) || !!dupOf[im.file];
      labelImages(images.filter((im) => !dupFile(im)));
      const labelOfFile = Object.fromEntries(images.filter((im) => !dupFile(im)).map((im) => [im.file, im.label]));
      images.filter(dupFile).forEach((im) => { const k = dupOf[im.file]; im.label = '重复·' + ((k && labelOfFile[k]) || im.type); });
      // 266：用户批 0727「出院记录1、2名字改不了」——输入框里写的名字只拿去换算类型、显示的还是自动编号。写的不是光秃秃的类型名就照写的显示
      images.forEach((im) => { im.autoLabel = im.label; if (im.name && !DOC_TYPES.includes(im.name)) im.label = im.name; delete im._rec; });   // 290：autoLabel = 机器标号，DSH 对答案用
    } catch (e) { /* 没有逐页识别 */ }
    return { title: key, kind: 'chushen', level: r.结论级别 || '', conclusion: r.结论 || '', counts: chushenCounts(r), sections, images, docTypes: DOC_TYPES, review: reviewAll()[key] || null };
  }
  if (id === 'finbot') {
    const e = readJson(FINBOT_LOG, []).find((x) => x.at === key);
    if (!e) return null;
    const rows = e.rows || [];
    return { title: e.no || '查询', level: e.result || '', conclusion: `查询人 ${e.sender || ''}：「${e.text || ''}」`,
      sections: rows.length ? rows.map((r, i) => ({ name: `第 ${i + 1} 条`, items: (e.headers || []).map((h, j) => ({ label: h, value: r[j] || '（空）', status: '', tone: /失败|退票/.test(r[j] || '') ? 'bad' : 'muted' })) }))
        : [{ name: '结果', items: [{ label: e.result || '没有记录', value: '', status: '', tone: e.ok === false ? 'bad' : 'muted' }] }], images: [] };
  }
  if (id === 'autopay') {
    const e = readJson(AUTOPAY_LOG_FILE, []).find((x) => x.at === key);
    if (!e) return null;
    return { title: e.paid && e.paid.length ? `付了 ${e.paid.length} 件` : '这一轮', level: e.ok ? '正常' : '出错', conclusion: e.result,
      sections: [{ name: '付款的件', items: (e.paid || []).map((c) => ({ label: c, value: '已点「原件与微信申请一致」并确认', status: '通过', tone: 'ok' })) }], images: [] };
  }
  const run = RUNS.get(key);
  if (!run) return null;
  return { title: (run.case && run.case.caseNo) || run.flowName || '运行', level: run.status, conclusion: '',
    sections: (run.steps || []).map((s) => ({ name: s.title || s.nodeId, items: [{ label: s.summary || s.status, value: '', status: s.status, tone: { done: 'ok', warning: 'warn', error: 'bad', waiting: 'warn' }[s.status] || 'muted' }]
      .concat((s.fields || []).map((f) => ({ label: f.label, value: String(f.value == null ? '' : f.value), status: '', tone: 'muted' }))) })), images: [] };
}



/* ---------------------------------------------------------------- 本地 Agent → DSH（2026-12-08：停掉 VS Code/本机CC 链路，平台消息全部改由 DSH headless 执行；最近对话 + 记忆本） */
const RELAY_MEMORY_FILE = path.join(DATA, '本机CC记忆.md');        // 长期记忆本：用户说「记住…」就记这里，每次都带上
const relayState = { busy: false, current: '', lastError: '' };
function relayPending() {
  let files = [];
  try { files = fs.readdirSync(DSH_INBOX).filter((f) => /^P\d+\.json$/.test(f)).sort(); } catch (e) { return []; }
  return files.map((f) => f.replace(/\.json$/, '')).filter((id) => !fs.existsSync(path.join(DSH_INBOX, id + '-回复.json')) && !fs.existsSync(path.join(DSH_INBOX, id + '-接单.json')));
}
function relayHistory(beforeId, limit = 20) {
  // 备份记忆：平台上之前的对话（会话丢了也能接上）
  return dshInboxList().filter((m) => m.id < beforeId && m.reply).slice(0, limit).reverse()
    .map((m) => `用户：${m.text}\n你：${m.reply}`).join('\n\n');
}
function relayMemory() {
  try { return fs.readFileSync(RELAY_MEMORY_FILE, 'utf8').slice(-6000).trim(); } catch (e) { return ''; }
}
// 082：「记住…」由平台直接写进记忆本，不靠模型调工具（079 实测模型写文件会卡住）
function relayRemember(textValue) {
  const m = String(textValue || '').trim().match(/^(?:请|帮我)?(?:记住|记一下|记下来)[：:，,\s]*([\s\S]+)$/);
  if (!m) return false;
  const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  try { fs.mkdirSync(path.dirname(RELAY_MEMORY_FILE), { recursive: true }); fs.appendFileSync(RELAY_MEMORY_FILE, `- ${day} ${m[1].replace(/\s+/g, ' ').trim()}\n`, 'utf8'); return true; } catch (e) { return false; }
}
function relayPrompt(id, textValue, withHistory, msgView) {
  const history = withHistory ? relayHistory(id) : '';
  const memory = relayMemory();
  return [
    '你是本机助手（跑在用户电脑上），这是平台「本地 Agent」页上和用户的独立对话。这个入口专门用来随手问问题、小修平台、加小需求。先按仓库 CLAUDE.md、AGENTS.md 办事。',
    '平台代码地图：页面结构 页面/index.html；页面逻辑 页面/app.js；样式 页面/主题.css、页面/工作台.css；后台接口与流程节点 server.js；运行数据 数据\\（flows.json 工作流、工作台.json 卡片顺序/名字、settings.json 接口设置）。',
    '改完要在回复里说清怎么生效：只动了 页面\\ 下的文件 → 「刷新页面就行」；动了 server.js → 「要重启平台」。不要自己重启平台（会把正在干活的你也关掉）。',
    '初审业务规则（规则引擎.py、单据规则.py 的判断口径）以主脑补丁为准，你不改，用户要改就记进反馈单交给主脑；活太大（新做一整块功能、动付款逻辑）先说打算怎么改、问用户要不要做。',
    '平台小修：先 git pull --rebase，改完自测、commit、push。付款、给同事发消息这类撤不回的事先问用户，不要直接做；内网只读。不要自己写 与Claude\\平台消息 里的回复文件，平台会把你最后一段话当回复显示。',
    '记忆：记忆本由平台自己写（用户说「记住…」时平台已经记好了），你不要动记忆本文件，回复里确认一句「记下了」就行。',
    '硬规则（104）：你是一次性进程，回复完就退出，没有任何「后台跑完/监视器」会再叫醒你。不要说「挂好监视器」「等跑完我接着做」；要等的命令就在这次里同步等它跑完，等不了就如实写做到哪、卡在哪。',
    '长活规则（110）：重认图（影像识别.py --redo）、多件重扫重算这类一次要几分钟以上的活，你绝不自己跑（会被超时连进程一起杀）。交给平台后台队列：POST http://127.0.0.1:' + PORT + '/api/chushen/rereview，body 写 {"cases":["立案号",...],"mode":"full"}（批过的全部件用 {"allReviewed":true,"mode":"full"}），再 GET 同一地址看 state 确认排上了，就写反馈单收工。平台一件件跑，跑完自动导出 与Claude\\复核\\批注对照-<日期>.json 推 Git，并飞书告诉乔正一；后续比对主脑会再下单。',
    '最后用中文大白话回复，开头先说结论，三句以内。',
    msgView === 'git通道' ? '这是主脑经 Git 下发的任务单：做完后平台会自动把你的最后一段话用机器人发给乔正一。你自己绝不能用 lark-cli 或任何办法发飞书消息给任何人。' +
      '这张单最多 30 分钟、150 轮，长的扫描/认图要么在这次里同步跑完，要么只跑一部分；做不完就把已完成部分和卡点写进反馈单、commit、push，主脑会再下单。' : '',
    memory ? '\n【记忆本（用户让你长期记住的）】\n' + memory : '',
    history ? '\n【之前在平台上的对话】\n' + history : '',
    msgView ? '\n【用户发消息时正在看的页面】' + msgView : '',
    '\n【这次的消息】\n' + textValue,
  ].join('\n');
}
const RELAY_LOG = path.join(DATA, '本机CC日志.txt');
function relayLogLine(msg) {
  try {
    fs.appendFileSync(RELAY_LOG, `[${nowIso()}] ${msg}\n`, 'utf8');
    const st = fs.statSync(RELAY_LOG);
    if (st.size > 2 * 1024 * 1024) fs.writeFileSync(RELAY_LOG, fs.readFileSync(RELAY_LOG, 'utf8').slice(-512 * 1024), 'utf8');
  } catch (e) { /* 日志写不了不影响 */ }
}
function killTree(child) {
  // CC 会再起子进程（命令、MCP）；只杀父进程的话，子进程攥着输出管道，平台永远等不到结束
  try {
    if (process.platform === 'win32') require('child_process').spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    else child.kill('SIGKILL');
  } catch (e) { /* 已结束 */ }
}
// 108：git 通道任务单是否已有反馈单（与Claude\反馈单\<号>-*.json）；没有且只发过一次 → 重发一次
function gitTaskHasFeedback(taskName) {
  const num = String(taskName || '').split('-')[0];
  if (!/^\d+$/.test(num)) return true;   // 认不出单号就不管
  try { return fs.readdirSync(path.join(ROOT, '与Claude', '反馈单')).some((f) => f.startsWith(num + '-') && f.endsWith('.json')); } catch (e) { return true; }
}
function gitTaskResend(taskName, text) {
  if (!taskName || gitTaskHasFeedback(taskName)) return 'ok';
  let sent = 0;
  try {
    for (const f of fs.readdirSync(DSH_INBOX).filter((x) => /^P\d+\.json$/.test(x))) {
      const m = readJson(path.join(DSH_INBOX, f), {});
      if (m.view === 'git通道' && String(m.text || '').includes(`任务单\\${taskName}.json`)) sent++;
    }
  } catch (e) { return 'gaveup'; }
  if (sent >= 2) return 'gaveup';
  const id = 'P' + Date.now();
  writeJson(path.join(DSH_INBOX, id + '.json'), { id, at: nowIso(), from: '平台（git 通道任务单自动重发）', view: 'git通道', 要求: '本机助手会立刻处理这条消息',
    text: (String(text || '') + '\n【自动重发】上次这张单回复了却没写反馈单。这次不管做没做完，最后都必须写 与Claude\\反馈单\\' + taskName.split('-')[0] + '-<名称>.json（做到哪、卡在哪）并 commit + push。').slice(0, 4000) });
  return 'resent';
}
function relayRunOne(id) {
  return new Promise((resolve) => {
    const msg = readJson(path.join(DSH_INBOX, id + '.json'), {});
    writeJson(path.join(DSH_INBOX, id + '-接单.json'), { at: nowIso(), by: 'DSH' });
    // 083：git 通道转来的任务单是独立活，不续平台聊天会话、不带聊天记录（免得互相串），给足时间
    const isGit = msg.view === 'git通道';
    const taskName = ((String(msg.text || '').match(/任务单\\([^\s。，]+?\.json)/) || [])[1] || '').replace(/\.json$/, '');
    if (!isGit && relayRemember(msg.text)) relayLogLine(`${id} 已写进记忆本`);
    const done = (reply, failed) => {
      // 104：DeepSeek 会幻觉「挂监视器/等后台跑完再继续」然后退出，实际没人叫它回来 → 当成没做完，通知里写明
      if (isGit && !failed && /监视器|(跑完|做完)(后)?我(就)?(会)?(自动)?(接着|继续)|跑完(后)?(会)?(自动)?通知我/.test(String(reply))) { failed = true; reply = '只说了要等后台跑完再继续，进程已经退出、没人接着做：' + reply; }
      relayLogLine(`${id} 回复${failed ? '（失败）' : ''}：${String(reply).slice(0, 200)}`);
      writeJson(path.join(DSH_INBOX, id + '-回复.json'), { reply: (failed ? '⚠️ ' : '') + reply, at: nowIso(), by: 'DSH' });
      if (failed) relayState.lastError = reply;
      if (isGit) {
        // 108：回完了却没写反馈单（超时/幻觉/中途退出，095 就这样丢了）→ 自动重发一次；重发过还没有才要人看
        const resend = gitTaskResend(taskName, msg.text);
        const tail = resend === 'resent' ? '\n（没写反馈单，平台已自动重发这张单一次）' : resend === 'gaveup' ? '\n（重发过一次仍没写反馈单，需要人看一下）' : '';
        if (resend !== 'ok') relayLogLine(`${id} ${taskName} 没写反馈单：${resend === 'resent' ? '已自动重发' : '重发过仍没有，不再重发'}`);
        // 143：用户要求飞书别写一大堆，只说哪张单、干了什么——取回复第一句（最多 60 字），全文看反馈单
        const brief = (String(reply).replace(/^[⚠️\s]+/, '').replace(/\s+/g, ' ').split(/[。！？\n]/)
          .map((x) => x.trim()).find((x) => x && !/git pull|pull --rebase|Already up to date|已是最新/i.test(x)) || '').slice(0, 60);
        const n = notifyQiaoOnly(`【本机】${taskName || '任务单'}：${failed || resend !== 'ok' ? '没做完' : '做完了'}${brief ? '，' + brief : ''}${tail.replace(/^\n/, ' ')}`);
        relayLogLine(`${id} 飞书通知乔正一${n.ok ? '已发' : '没发出：' + n.error}`);
      }
      resolve();
    };

    // 2026-12-08 用户要求：停掉 VS Code/本机CC 链路，平台消息（含 git 通道任务单）全部改由 DSH 执行
    const dsh = findDshCommand();
    const settings = readSettings();
    if (!dsh || !ensureDshHome()) return done('找不到 DSH 安装或 headless 配置；请确认 DeepSeek Harness 装好。', true);
    if (!settings.key || !settings.enabled) return done('DSH 大脑没启用或没配 key（数据\\settings.json）。', true);
    let child;
    try { child = spawnDshChild('', settings); } catch (e) { return done('启动 DSH 失败：' + (e.message || e), true); }
    if (!child) return done('启动 DSH 失败。', true);
    relayLogLine(`${id} DSH 已启动 pid=${child.pid}`);
    let buffer = ''; let stderr = ''; let finalText = ''; const texts = []; let ended = false;
    const limitMin = isGit ? 30 : 5;
    const killer = setTimeout(() => { stderr += `\n超过 ${limitMin} 分钟没完成，已停止`; relayLogLine(`${id} DSH 超时，杀进程树`); killTree(child); }, limitMin * 60000);
    const handle = (line) => {
      let ev; try { ev = JSON.parse(line); } catch (e) { return; }
      if (ev.type === 'tool_call') relayLogLine(`${id} DSH 调用 ${ev.tool} ${JSON.stringify(ev.input || {}).slice(0, 200)}`);
      if (ev.type === 'tool_result') relayLogLine(`${id} DSH 工具结果 ${ev.status || ''} ${String(ev.result || '').slice(0, 200)}`);
      if (ev.type === 'text' && ev.text) texts.push(ev.text);
      if (ev.type === 'final' && ev.text) finalText = ev.text;
      if (ev.type === 'error' && ev.message) stderr += '\n' + ev.message;
    };
    const finish = (code) => {
      if (ended) return;
      ended = true;
      clearTimeout(killer);
      const answer = cleanModelText(finalText || texts.join('') || '');
      if (answer) return done(answer, false);
      return done(`DSH 没有回复（退出码 ${code}）：${stderr.trim().slice(0, 300)}`, true);
    };
    child.stdout.on('data', (c) => { buffer += c.toString(); const lines = buffer.split(/\r?\n/); buffer = lines.pop() || ''; lines.forEach(handle); });
    child.stderr.on('data', (c) => { const t = c.toString(); stderr = (stderr + t).slice(-3000); relayLogLine(`${id} DSH stderr ${t.trim().slice(0, 300)}`); });
    child.on('error', (e) => { stderr += '\n' + String(e.message || e); relayLogLine(`${id} DSH 启动出错 ${e.message || e}`); finish(-1); });
    child.on('close', (code) => { relayLogLine(`${id} DSH 进程退出 code=${code}`); if (buffer.trim()) handle(buffer); finish(code); });
    child.stdin.write(relayPrompt(id, msg.text || '', !isGit, msg.view || ''));
    child.stdin.end();
  });
}
async function relayDrain() {
  if (relayState.busy) return;
  relayState.busy = true;
  try {
    let next;
    while ((next = relayPending()[0])) {   // 一次只处理一条，免得两个 DSH 同时改同一处
      relayState.current = next;
      await relayRunOne(next);
    }
  } finally {
    relayState.busy = false;
    relayState.current = '';
  }
}
function relayWatch() {
  try { fs.mkdirSync(DSH_INBOX, { recursive: true }); } catch (e) { /* ignore */ }
  try { fs.watch(DSH_INBOX, () => setTimeout(relayDrain, 500)); } catch (e) { /* 不支持就靠下面的兜底 */ }
  setInterval(relayDrain, 60000);   // 兜底：万一漏了文件事件，每分钟扫一次（只看文件，不调大模型）
  setTimeout(relayDrain, 5000);
}

/* ---------------------------------------------------------------- 本地 Agent → DSH 收件箱（2026-12-01：平台不另起 AI，只把话转给 DSH） */
// 约定：平台写 与Claude/平台消息/<id>.json；DSH 巡检看到没有 <id>-回复.json 的就接活，开工先写 <id>-接单.json（可选），做完写 <id>-回复.json {reply}
const DSH_INBOX = path.join(ROOT, '与Claude', '平台消息');
function dshInboxList() {
  let files = [];
  try { files = fs.readdirSync(DSH_INBOX).filter((f) => /^P\d+\.json$/.test(f)); } catch (e) { return []; }
  return files.sort().reverse().slice(0, 40).map((f) => {
    const id = f.replace(/\.json$/, '');
    const msg = readJson(path.join(DSH_INBOX, f), {});
    const reply = readJson(path.join(DSH_INBOX, id + '-回复.json'), null);
    return { id, at: msg.at, text: msg.text, taken: fs.existsSync(path.join(DSH_INBOX, id + '-接单.json')), reply: reply && (reply.reply || reply.回复 || ''), replyAt: reply && (reply.at || reply.时间) };
  });
}

/* ---------------------------------------------------------------- AI 生成流程 */

function extractJson(raw) {
  const match = String(raw || '').match(/\{[\s\S]*\}/);
  if (!match) throw new Error('模型没有返回 JSON');
  return JSON.parse(match[0]);
}

function validateDraftGraph(data) {
  if (!Array.isArray(data?.nodes) || !Array.isArray(data.edges)) throw new Error('草稿缺少节点或连线列表');
  const links = new Map();
  for (const node of data.nodes) {
    if (!node || typeof node.id !== 'string' || !node.id.trim() || node.id.trim() !== node.id || links.has(node.id)) throw new Error('节点编号为空、含首尾空格或重复');
    if (!Object.hasOwn(NODE_TYPES, node.type)) throw new Error('草稿使用了未知节点类型');
    links.set(node.id, { incoming: 0, outgoing: new Set() });
  }
  for (const type of ['start', 'end']) {
    if (data.nodes.filter(node => node.type === type).length !== 1) throw new Error('草稿需要一个起点和一个终点');
  }
  for (const edge of data.edges) {
    const source = links.get(edge?.from);
    const target = links.get(edge?.to);
    if (!source || !target || source === target || source.outgoing.has(edge.to)) throw new Error('连线端点无效、自连或重复');
    source.outgoing.add(edge.to);
    target.incoming++;
  }
  for (const node of data.nodes) {
    const { incoming, outgoing } = links.get(node.id);
    if ((incoming === 0) !== (node.type === 'start') || (outgoing.size === 0) !== (node.type === 'end')) throw new Error('草稿存在未接通的节点或错误的起止连线');
  }
  orderNodes(data);
}

async function generateFlow(idea, settings) {
  const catalog = CATALOG.map((item) => `- ${item.type}（${item.name}）：${item.desc}`).join('\n');
  const system = `你是「自动理赔搭建平台」的流程设计助手。根据老板的一句话需求，设计一条可执行的理赔自动化流程。
可用节点类型如下（type 必须完全一致）：
${catalog}

输出要求：
1. 只输出一个 JSON 对象，不要 markdown 代码块，不要解释。
2. 结构：{"name":"流程名","desc":"一句话说明","nodes":[{"id":"n1","type":"start","title":"...", "x":80,"y":80,"config":{}}],"edges":[{"from":"n1","to":"n2"}]}
3. 必须从 start 开始、以 end 结束，按依赖连接；独立检查可分支，到汇总节点合流。每个节点都必须位于起点到终点的路径上，不得有环。
4. 节点坐标按从左到右、从上到下排成每行 4 个，间距 x+300、y+150。
5. config 只填节点需要的字段；不确定就用默认值或空对象。
6. 流程要符合真实理赔初审：读取案件和保单 → 核对 → 判断 → 人工确认 → 生成台账/通知。`;
  const answer = await callModel(settings, [
    { role: 'system', content: system },
    { role: 'user', content: `老板的需求：${idea}` },
  ], 0.2);
  const data = extractJson(answer);
  validateDraftGraph(data);
  const flow = normalizeFlow({ nodes: data.nodes, edges: data.edges.map(({from, to}) => ({from, to})) });
  if (!flow.nodes.length) throw new Error('模型生成的流程里没有可用节点');
  return { name: data.name || 'AI 生成的流程', desc: data.desc || '', tag: 'AI 生成', nodes: flow.nodes, edges: flow.edges };
}

/* ---------------------------------------------------------------- 路由 */

function mcpToolList() {
  return COORDINATOR_TOOLS.map((item) => ({
    name: item.function.name,
    description: item.function.description || '',
    inputSchema: item.function.parameters || { type: 'object', properties: {} },
  }));
}

async function handleMcp(req, res) {
  if (req.method === 'DELETE') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.method === 'GET') {
    res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'POST' });
    res.end('MCP streamable HTTP server: POST JSON-RPC');
    return;
  }
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'text/plain', Allow: 'POST' });
    res.end('POST only');
    return;
  }
  let body;
  try {
    body = await readBody(req);
    if (typeof body === 'string') body = JSON.parse(body || '{}');
    if (!body || typeof body !== 'object') body = {};
  } catch (error) {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32700, message: 'Parse error' }, id: null }));
    return;
  }
  const id = body.id === undefined ? null : body.id;
  const method = String(body.method || '');
  const session = text(req.headers['mcp-session-id']) || uid('mcp');
  const respond = (payload) => {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Mcp-Session-Id': session, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(payload));
  };
  const error = (code, message) => respond({ jsonrpc: '2.0', id, error: { code, message } });
  if (method === 'initialize') {
    return respond({
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'local-agent', version: '1.0.0' },
        instructions: '本地优先：能用 mcp__local_agent__* 工具就用本地工具，包括文件、命令、浏览器、桌面、Office/PDF、理赔、记忆、体检；本地没有合适工具时再用 DSH 自带的工具或子代理。真实操作本机，覆盖/删除会备份。',
      },
    });
  }
  if (method === 'notifications/initialized') {
    res.writeHead(202, { 'Mcp-Session-Id': session });
    res.end();
    return;
  }
  if (method === 'ping') return respond({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return respond({ jsonrpc: '2.0', id, result: { tools: mcpToolList() } });
  if (method === 'tools/call') {
    const name = text(body.params && body.params.name);
    const definition = COORDINATOR_TOOLS.find((item) => item.function.name === name);
    if (!definition) return error(-32602, '没有这个工具：' + name);
    const args = body.params && body.params.arguments && typeof body.params.arguments === 'object' ? body.params.arguments : {};
    try {
      const result = await executeCoordinatorTool(name, args, { task: null });
      return respond({
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result) }],
          structuredContent: result,
          isError: Boolean(result && result.ok === false),
        },
      });
    } catch (callError) {
      return respond({
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: String(callError.message || callError) }], isError: true },
      });
    }
  }
  return error(-32601, 'Method not found: ' + method);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = url.pathname;
  try {
    if (pathname === '/api/health') return sendJson(res, 200, { ok: true, port: PORT, pid: process.pid, startedAt: SERVER_STARTED_AT });
    if (pathname === '/mcp') return handleMcp(req, res);

    const SKILL_FILE = path.join(DATA, '技能清单.json');
  const readSkills = () => { try { return JSON.parse(fs.readFileSync(SKILL_FILE, 'utf8')); } catch (e) { return []; } };
  const writeSkills = (list) => { try { fs.writeFileSync(SKILL_FILE, JSON.stringify(list, null, 2), 'utf8'); } catch (e) { /* ignore */ } };
  const skillUsage = (id) => {
    const type = 'skill-' + id;
    const used = [];
    for (const flow of loadFlows()) {
      const hit = (flow.nodes || []).some((n) => n && n.type === type);
      if (hit) used.push({ id: flow.id, name: flow.name });
    }
    return used;
  };
  const skillMatch = pathname.match(/^\/api\/skills\/([^/]+)$/);
  if (skillMatch && (req.method === 'PUT' || req.method === 'DELETE')) {
    const id = decodeURIComponent(skillMatch[1]);
    const list = readSkills();
    const index = list.findIndex((x) => x && x.id === id);
    if (index < 0) return sendJson(res, 404, { ok: false, error: '没有这个技能' });
    const used = skillUsage(id);
    if (req.method === 'PUT') {
      const body = await readBody(req);
      const oldName = list[index].name;
      if (body.name) list[index].name = String(body.name).trim();
      if (body.detail !== undefined) list[index].detail = String(body.detail);
      writeSkills(list);
      if (body.name && list[index].name !== oldName) {
        const flows = loadFlows();
        let changed = false;
        for (const flow of flows) {
          for (const node of flow.nodes || []) {
            if (node && node.type === 'skill-' + id && node.title === oldName) { node.title = list[index].name; changed = true; }
          }
        }
        if (changed) saveFlows(flows);
      }
      return sendJson(res, 200, { ok: true, skill: list[index], used });
    }
    const body = await readBody(req);
    const force = body && (body.force === true || body.force === '1');
    if (used.length && !force) {
      return sendJson(res, 409, { ok: false, error: '本技能在被工作流使用', used });
    }
    const removed = list.splice(index, 1)[0];
    writeSkills(list);
    if (used.length) {
      const flows = loadFlows();
      for (const flow of flows) {
        const nodes = flow.nodes || [];
        const bad = new Set(nodes.filter((n) => n && n.type === 'skill-' + id).map((n) => n.id));
        if (!bad.size) continue;
        flow.nodes = nodes.filter((n) => !bad.has(n.id));
        flow.edges = (flow.edges || []).filter((e) => !bad.has(e.from) && !bad.has(e.to));
      }
      saveFlows(flows);
    }
    return sendJson(res, 200, { ok: true, removed: { id, name: removed.name }, used });
  }

  if (pathname === '/api/bootstrap' && req.method === 'GET') {
      return sendJson(res, 200, {
        flows: loadFlows().map((flow) => ({ ...flow, nodeCount: flow.nodes.length })),
        templates: loadTemplates(),
        cases: loadCases().map((c) => ({ id: c.id, name: c.name, tag: c.tag, brief: c.brief, selfPay: c.selfPay, expectedType: c.expectedType })),
        modules: loadModules(),
        settings: readSettings(),
        catalog: CATALOG,
        capabilities: capabilities(),
        recentRuns: recentRuns(),
      });
    }

  if (pathname === '/api/modules' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, modules: loadModules() });
  }

  if (pathname === '/api/flows' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, flows: loadFlows().map((flow) => ({ ...flow, nodeCount: (flow.nodes || []).length })) });
  }

  if (pathname === '/api/cases' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, cases: loadCases() });
  }

    const flowDelMatch = pathname.match(/^\/api\/flows\/([^/]+)$/);
    if (flowDelMatch && req.method === 'DELETE') {
      const id = decodeURIComponent(flowDelMatch[1]);
      const flows = loadFlows();
      const index = flows.findIndex((f) => f.id === id);
      if (index < 0) return sendJson(res, 404, { ok: false, error: '没有这个流程' });
      const removed = flows.splice(index, 1)[0];
      saveFlows(flows);
      return sendJson(res, 200, { ok: true, removed: { id: removed.id, name: removed.name } });
    }

    if (pathname === '/api/flows' && req.method === 'POST') {
      const body = await readBody(req);
      const flows = loadFlows();
      const flow = normalizeFlow(body);
      const record = { id: uid('flow'), versions: [], activeVersion: null, name: text(body.name) || '未命名流程', desc: text(body.desc), tag: text(body.tag), ...flow, createdAt: nowIso(), updatedAt: nowIso() };
      flows.push(record);
      saveFlows(flows);
      return sendJson(res, 200, { ok: true, flow: record });
    }

    const release = pathname.match(/^\/api\/flows\/([^/]+)\/versions$/);
    if (release && req.method === 'POST') {
      const body = await readBody(req);
      const flows = loadFlows();
      const flow = flows.find(item => item.id === release[1]);
      if (!flow) return sendJson(res, 404, {error:'找不到流程'});
      if (body.expected !== flow.updatedAt) return sendJson(res, 409, {error:'版本已变更，请重新打开流程'});
      if (!flow.versions) {
        flow.versions = [{number:1, flow:snapshotFlow(flow)}];
        flow.activeVersion = 1;
      }
      if (body.version != null) {
        if (!flow.versions.some(v => v.number === body.version)) return sendJson(res, 400, {error:'找不到历史版本'});
        flow.activeVersion = body.version;
      } else {
        if (!flow.nodes.length) return sendJson(res, 400, {error:'空流程不能启用'});
        orderNodes(flow);
        const number = flow.versions.length + 1;
        flow.versions.push({number, flow:snapshotFlow(flow)});
        flow.activeVersion = number;
      }
      flow.updatedAt = nowIso();
      saveFlows(flows);
      return sendJson(res, 200, {ok:true, flow});
    }

    const flowMatch = pathname.match(/^\/api\/flows\/([^/]+)$/);
    if (flowMatch) {
      const body = req.method === 'PUT' ? await readBody(req) : null;
      const flows = loadFlows();
      const index = flows.findIndex((f) => f.id === flowMatch[1]);
      if (index < 0) return sendJson(res, 404, { ok: false, error: '没有这个流程' });
      if (req.method === 'PUT') {
        const old = flows[index];
        if (body.expected && old.updatedAt !== body.expected) return sendJson(res, 409, {error:'草稿已变更，请重新打开流程'});
        if (!old.versions) {
          old.versions = [{number:1, flow:snapshotFlow(old)}];
          old.activeVersion = 1;
        }
        try { require('fs').appendFileSync(require('path').join(__dirname, '数据/_put_debug.log'), JSON.stringify({ at: new Date().toISOString(), isArray: Array.isArray(body.nodes), count: (body.nodes || []).length, types: (body.nodes || []).map((n) => n && n.type), normalized: normalizeFlow(body).nodes.length, bodyKeys: Object.keys(body) }) + '\n'); } catch (e) {}
        const normalized = normalizeFlow(body);
        flows[index] = { ...flows[index], name: text(body.name) || flows[index].name, desc: body.desc == null ? flows[index].desc : text(body.desc), ...normalized, updatedAt: nowIso() };
        saveFlows(flows);
        return sendJson(res, 200, { ok: true, flow: flows[index] });
      }
      if (req.method === 'DELETE') {
        flows.splice(index, 1);
        saveFlows(flows);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 200, { ok: true, flow: flows[index] });
    }

    if (pathname === '/api/agent/memory') {
      if (req.method === 'GET') return sendJson(res, 200, { ok: true, text: readAgentMemory() });
      if (req.method === 'PUT' || req.method === 'POST') {
        const body = await readBody(req);
        const memory = String(body.text || '').slice(0, 20000);
        if (memory.trim()) fs.writeFileSync(AGENT_MEMORY_FILE, memory, 'utf8');
        else fs.rmSync(AGENT_MEMORY_FILE, { force: true });
        return sendJson(res, 200, { ok: true, text: memory });
      }
      if (req.method === 'DELETE') {
        fs.rmSync(AGENT_MEMORY_FILE, { force: true });
        return sendJson(res, 200, { ok: true, text: '' });
      }
    }

    if (pathname === '/api/agent/brain/reset' && req.method === 'POST') {
      stopDshWarm();
      clearSharedDshSession();
      if (readBrainConfig().mode === 'dsh') setTimeout(() => { try { startDshWarmWorker(); } catch (error) { /* ignore */ } }, 100);
      return sendJson(res, 200, { ok: true, reset: true });
    }

    if (pathname === '/api/agent/brain/warm' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, warm: Boolean(DSH_WARM && DSH_WARM.child.exitCode === null), session: DSH_WARM ? DSH_WARM.sessionId || '' : '' });
    }

    if (pathname === '/api/agent/brain') {
      const current = { ...DEFAULT_BRAIN_CONFIG, ...readJson(BRAIN_CONFIG_FILE, {}) };
      if (req.method === 'GET') return sendJson(res, 200, { ok: true, brain: current, file: BRAIN_CONFIG_FILE });
      if (req.method === 'PUT' || req.method === 'POST') {
        const body = await readBody(req);
        const next = { ...current };
        if (body.mode !== undefined) next.mode = body.mode === 'dsh' ? 'dsh' : 'local';
        if (body.name !== undefined) next.name = text(body.name).slice(0, 80) || next.name;
        if (body.endpoint !== undefined) next.endpoint = text(body.endpoint).slice(0, 500);
        if (body.note !== undefined) next.note = text(body.note).slice(0, 500);
        writeJson(BRAIN_CONFIG_FILE, next);
        if (next.mode === 'dsh') setTimeout(() => { try { startDshWarmWorker(); } catch (error) { /* ignore */ } }, 100);
        else stopDshWarm();
        return sendJson(res, 200, { ok: true, brain: next, file: BRAIN_CONFIG_FILE });
      }
    }

    if (pathname === '/api/agent/tools' && req.method === 'GET') {
      return sendJson(res, 200, {
        ok: true,
        count: COORDINATOR_TOOLS.length,
        tools: COORDINATOR_TOOLS.map((item) => ({ name: item.function.name, description: item.function.description })),
      });
    }

    const toolGatewayMatch = pathname.match(/^\/api\/agent\/tools\/([^/]+)$/);
    if (toolGatewayMatch && req.method === 'POST') {
      const name = decodeURIComponent(toolGatewayMatch[1]);
      const definition = COORDINATOR_TOOLS.find((item) => item.function.name === name);
      if (!definition) return sendJson(res, 404, { ok: false, error: '没有这个工具：' + name });
      const body = await readBody(req);
      const task = body.taskId ? AGENT_TASKS.get(text(body.taskId)) : null;
      if (body.taskId && !task) return sendJson(res, 404, { ok: false, error: '没有这个任务：' + body.taskId });
      const result = await executeCoordinatorTool(name, body.args && typeof body.args === 'object' ? body.args : {}, { task }, { timeoutMs: Number(body.timeoutMs) || undefined });
      return sendJson(res, 200, { ok: Boolean(result && result.ok !== false), result });
    }

    if (pathname === '/api/agent/capabilities' && req.method === 'GET') {
      const counts = CAPABILITY_ROUTES.reduce((acc, item) => {
        acc[item.owner] = (acc[item.owner] || 0) + 1;
        return acc;
      }, {});
      return sendJson(res, 200, { ok: true, count: CAPABILITY_ROUTES.length, counts, routes: CAPABILITY_ROUTES });
    }

    if (pathname === '/api/agent/product' && req.method === 'GET') {
      const tasks = recentAgentTasks();
      const last = tasks[0] || null;
      const brain = { ...DEFAULT_BRAIN_CONFIG, ...readJson(BRAIN_CONFIG_FILE, {}) };
      brain.hasSession = Boolean(readSharedDshSession());
      brain.warm = Boolean(DSH_WARM && DSH_WARM.child.exitCode === null);
      const capabilityCounts = CAPABILITY_ROUTES.reduce((acc, item) => {
        acc[item.owner] = (acc[item.owner] || 0) + 1;
        return acc;
      }, {});
      return sendJson(res, 200, {
        ok: true,
        product: {
          name: '本地通用 Agent',
          entry: 'local-app',
          brain,
          toolCount: COORDINATOR_TOOLS.length,
          taskCount: tasks.length,
          capabilities: { count: CAPABILITY_ROUTES.length, counts: capabilityCounts },
          metrics: agentMetrics(),
          lastTask: last ? { id: last.id, goal: last.goal, status: last.status, updatedAt: last.updatedAt } : null,
          claims: { connected: false, dryRun: true },
        },
      });
    }

    if (pathname === '/api/agent/tasks' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, tasks: recentAgentTasks() });
    }

    if (pathname === '/api/agent/tasks' && req.method === 'POST') {
      const body = await readBody(req);
      const goal = text(body.goal);
      if (!goal) return sendJson(res, 400, { ok: false, error: '先写一个任务目标' });
      const runAt = text(body.runAt);
      const images = (Array.isArray(body.images) ? body.images : [])
        .filter((item) => item && typeof item.url === 'string' && item.url.startsWith('/api/chat-image/'))
        .slice(0, 3)
        .map((item) => ({ url: item.url, name: text(item.name) || path.basename(item.url) }));
      const task = createAgentTask(goal, { runAt: runAt || null, images, autoContinueOnLimit: Boolean(body.autoContinueOnLimit), roundLimit: Number(body.roundLimit) || 40 });
      return sendJson(res, 200, { ok: true, task });
    }

    const agentExportDiffMatch = pathname.match(/^\/api\/agent\/tasks\/([^/]+)\/export-diff$/);
    if (agentExportDiffMatch && req.method === 'GET') {
      const task = AGENT_TASKS.get(decodeURIComponent(agentExportDiffMatch[1]));
      if (!task) return sendJson(res, 404, { ok: false, error: '没有这个任务' });
      return sendJson(res, 200, { ok: true, markdown: buildTaskDiffMarkdown(task) });
    }

    const agentExportMatch = pathname.match(/^\/api\/agent\/tasks\/([^/]+)\/export$/);
    if (agentExportMatch && req.method === 'GET') {
      const task = AGENT_TASKS.get(decodeURIComponent(agentExportMatch[1]));
      if (!task) return sendJson(res, 404, { ok: false, error: '没有这个任务' });
      const lines = [
        `# Agent 任务：${task.goal}`,
        '',
        `- 状态：${task.status}`,
        `- 创建：${task.createdAt || ''}`,
        `- 更新：${task.updatedAt || ''}`,
        `- 父子：${task.parentId || '无'}`,
        '',
        '## 结果',
        '',
        task.answer || '（暂无结果）',
        '',
        '## 步骤',
        '',
      ];
      (task.steps || []).forEach((step, index) => {
        const time = step.time || '';
        if (step.type === 'tool') {
          lines.push(`${index + 1}. [${time}] 工具 ${step.name || ''}：${step.label || ''}`);
          if (step.args && Object.keys(step.args).length) lines.push('   `' + JSON.stringify(step.args).slice(0, 800) + '`');
        } else {
          lines.push(`${index + 1}. [${time}] ${step.type || '记录'}：${step.text || ''}`);
        }
      });
      return sendJson(res, 200, { ok: true, markdown: lines.join('\n') });
    }

    if (pathname === '/api/agent/metrics' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, metrics: agentMetrics() });
    }

    if (pathname === '/api/agent/tasks/compare' && req.method === 'GET') {
      const ids = text(url.searchParams.get('ids')).split(',').map((item) => item.trim()).filter(Boolean).slice(0, 2);
      if (ids.length !== 2) return sendJson(res, 400, { ok: false, error: '需要两个任务 id' });
      const tasks = ids.map((id) => AGENT_TASKS.get(id)).filter(Boolean);
      if (tasks.length !== 2) return sendJson(res, 404, { ok: false, error: '有任务找不到' });
      return sendJson(res, 200, { ok: true, markdown: buildTasksCompareMarkdown(tasks) });
    }

    if (pathname === '/api/agent/tasks/archive' && req.method === 'GET') {
      const q = text(url.searchParams.get('q')).toLowerCase();
      const from = text(url.searchParams.get('from'));
      const to = text(url.searchParams.get('to'));
      const rows = readArchivedTasks()
        .filter((task) => {
          const day = String(task.createdAt || task.updatedAt || '').slice(0, 10);
          return (!q || String(task.goal || '').toLowerCase().includes(q) || String(task.id || '').toLowerCase().includes(q))
            && (!from || day >= from)
            && (!to || day <= to);
        })
        .slice(-60)
        .map((task) => ({ id: task.id, goal: task.goal, status: task.status, createdAt: task.createdAt, updatedAt: task.updatedAt, archiveFile: task.archiveFile }));
      return sendJson(res, 200, { ok: true, count: rows.length, tasks: rows, from, to });
    }

    const archiveRestoreMatch = pathname.match(/^\/api\/agent\/tasks\/archive\/([^/]+)\/restore$/);
    if (archiveRestoreMatch && req.method === 'POST') {
      const result = toolTaskArchive({ action: 'restore', id: decodeURIComponent(archiveRestoreMatch[1]) });
      return sendJson(res, result.ok ? 200 : 400, result);
    }

    const agentArchiveMatch = pathname.match(/^\/api\/agent\/tasks\/([^/]+)\/archive$/);
    if (agentArchiveMatch && req.method === 'POST') {
      const task = AGENT_TASKS.get(decodeURIComponent(agentArchiveMatch[1]));
      if (!task) return sendJson(res, 404, { ok: false, error: '没有这个任务' });
      if (['queued', 'running'].includes(task.status)) return sendJson(res, 400, { ok: false, error: '任务还在执行，不能归档' });
      const file = archiveOneTask(task);
      return sendJson(res, 200, { ok: true, archived: task.id, file });
    }

    const agentTaskMatch = pathname.match(/^\/api\/agent\/tasks\/([^/]+)$/);
    if (agentTaskMatch && ['GET', 'DELETE'].includes(req.method)) {
      const task = AGENT_TASKS.get(decodeURIComponent(agentTaskMatch[1]));
      if (!task) return sendJson(res, 404, { ok: false, error: '没有这个任务' });
      if (req.method === 'DELETE') {
        if (['queued', 'running'].includes(task.status)) return sendJson(res, 400, { ok: false, error: '任务还在执行，不能删' });
        AGENT_TASKS.delete(task.id);
        saveAgentTasks();
        return sendJson(res, 200, { ok: true, deleted: task.id });
      }
      return sendJson(res, 200, { ok: true, task });
    }

    const agentContinueMatch = pathname.match(/^\/api\/agent\/tasks\/([^/]+)\/continue$/);
    if (agentContinueMatch && req.method === 'POST') {
      const task = AGENT_TASKS.get(decodeURIComponent(agentContinueMatch[1]));
      if (!task) return sendJson(res, 404, { ok: false, error: '没有这个任务' });
      if (['queued', 'running'].includes(task.status)) return sendJson(res, 400, { ok: false, error: '任务还在执行，不能继续' });
      const previous = task.answer || '（上一阶段没有输出）';
      rememberAnswerHistory(task);
      task.status = 'queued';
      task.cancelRequested = false;
      task.updatedAt = nowIso();
      saveAgentTasks();
      enqueueAgentTask(task, { continueFrom: previous, resumeCheckpoint: Boolean(task.checkpoint && Array.isArray(task.checkpoint.messages) && task.checkpoint.messages.length), resumeDsh: task.brain === 'dsh' && Boolean(task.dshSessionId) });
      return sendJson(res, 200, { ok: true, task });
    }

    const agentCancelMatch = pathname.match(/^\/api\/agent\/tasks\/([^/]+)\/cancel$/);
    if (agentCancelMatch && req.method === 'POST') {
      const task = AGENT_TASKS.get(decodeURIComponent(agentCancelMatch[1]));
      if (!task) return sendJson(res, 404, { ok: false, error: '没有这个任务' });
      const timer = AGENT_TIMERS.get(task.id);
      if (timer) { clearTimeout(timer); AGENT_TIMERS.delete(task.id); }
      task.cancelRequested = true;
      if (['queued', 'scheduled'].includes(task.status)) {
        task.status = 'cancelled';
        task.answer = '已停止。';
        task.updatedAt = nowIso();
        saveAgentTasks();
      }
      return sendJson(res, 200, { ok: true, task });
    }

    if (pathname === '/api/chat/upload' && req.method === 'POST') {
      const body = await readBody(req);
      try {
        const saved = saveChatImage(body.dataUrl);
        return sendJson(res, 200, { ok: true, ...saved });
      } catch (error) {
        return sendJson(res, 400, { ok: false, error: error.message });
      }
    }

    if (pathname === '/api/modules/order' && req.method === 'PUT') {
      const body = await readBody(req);
      const ids = Array.isArray(body.ids) ? body.ids : [];
      const modules = loadModules();
      const map = new Map(modules.map((item) => [item.id, item]));
      const ordered = [];
      for (const id of ids) {
        const mod = map.get(id);
        if (mod) { ordered.push(mod); map.delete(id); }
      }
      for (const mod of modules) if (!ordered.includes(mod)) ordered.push(mod);
      saveModules(ordered);
      return sendJson(res, 200, { ok: true, modules: ordered });
    }

    const moduleChatMatch = pathname.match(/^\/api\/modules\/([^/]+)\/chat$/);
    if (moduleChatMatch && req.method === 'POST') {
      const mod = loadModules().find((item) => item.id === decodeURIComponent(moduleChatMatch[1]));
      if (!mod) return sendJson(res, 404, { ok: false, error: '没有这个模块' });
      const body = await readBody(req);
      const history = (Array.isArray(body.messages) ? body.messages : [])
        .filter((item) => item && ['user', 'assistant', 'me', 'emp'].includes(item.role))
        .slice(-10)
        .map((item) => ({ role: item.role === 'me' ? 'user' : item.role === 'emp' ? 'assistant' : item.role, content: text(item.content || item.text) }))
        .filter((item) => item.content);
      const question = text(body.question) || (history.filter((item) => item.role === 'user').slice(-1)[0] || {}).content || '';
      if (!question) return sendJson(res, 400, { ok: false, error: '先写一句要问的' });
      const settings = readSettings();
      const imageItems = (Array.isArray(body.images) ? body.images : [])
        .slice(0, 3)
        .map((item) => ({ url: text(item.url), name: text(item.name) }))
        .filter((item) => item.url.startsWith('/api/chat-image/'));
      const imageData = [];
      for (const image of imageItems) {
        const file = path.join(CHAT_IMAGE_DIR, path.basename(image.url));
        if (!fs.existsSync(file)) continue;
        const ext = path.extname(file).toLowerCase();
        const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        imageData.push({ name: image.name, url: `data:${mime};base64,${fs.readFileSync(file).toString('base64')}` });
      }

      const isCoordinator = COORDINATOR_RE.test(mod.name || '');
      if (isCoordinator) {
        const modules = loadModules();
        const flows = loadFlows();
        const system = coordinatorSystem(mod, modules, flows);
        if (settings.key && settings.enabled) {
          try {
            const result = await coordinatorChat(settings, system, history, imageData);
            if (result.answer && result.answer !== '模型没有返回内容') {
              return sendJson(res, 200, {
                ok: true,
                answer: result.answer,
                local: false,
                coordinator: true,
                actions: result.actions,
              });
            }
          } catch (error) {
            try {
              const fallbackMessages = [{ role: 'system', content: system }, ...history.map((item) => ({ ...item }))];
              if (imageData.length) {
                const last = fallbackMessages[fallbackMessages.length - 1];
                if (last && last.role === 'user') {
                  fallbackMessages[fallbackMessages.length - 1] = {
                    role: 'user',
                    content: [
                      { type: 'text', text: String(last.content || '') },
                      ...imageData.map((image) => ({ type: 'image_url', image_url: { url: image.url } })),
                    ],
                  };
                }
              }
              const answer = await callModel(settings, fallbackMessages, 0.4, settings.imageModel || settings.textModel);
              return sendJson(res, 200, {
                ok: true,
                answer,
                local: false,
                coordinator: true,
                actions: [],
                note: `工具调用失败：${error.message}。先按平台汇总回答。`,
              });
            } catch (fallbackError) {
              return sendJson(res, 200, {
                ok: true,
                answer: localCoordinatorAnswer(question, modules, flows),
                local: true,
                coordinator: true,
                actions: [],
                note: `工具调用失败：${error.message}。先用本地汇总回答。`,
              });
            }
          }
        }
        return sendJson(res, 200, {
          ok: true,
          answer: localCoordinatorAnswer(question, modules, flows),
          local: true,
          coordinator: true,
          actions: [],
          note: '还没有启用云端模型，先本地汇总。',
        });
      }

      const context = {
        name: mod.name, summary: mod.summary, status: mod.status,
        current: mod.current, done: mod.done, issues: mod.issues, directions: mod.directions,
      };
      const platformLine = loadModules().map((item) => `${item.name}（${item.status}）`).join('；');
      const baseSystem = `你是「自动理赔搭建平台」里的模块调试助手，正在帮助一位理赔业务人员调试「${mod.name}」模块。用户不懂代码。
平台模块：${platformLine}
模块资料：${JSON.stringify(context, null, 2)}
回答要求：中文口语，简短；先给结论，最多 2 条建议，总字数不超过 120 字。不要用 Markdown，不要加粗，不要写标题，不要长篇解释。不要编造已经接好的能力；不确定就直说。`;

      let visionError = '';
      if (settings.key && settings.enabled && imageData.length) {
        const userContent = [
          { type: 'text', text: question },
          ...imageData.map((image) => ({ type: 'image_url', image_url: { url: image.url } })),
        ];
        const visionHistory = history.map((item) => ({ ...item }));
        if (visionHistory.length && visionHistory[visionHistory.length - 1].role === 'user') {
          visionHistory[visionHistory.length - 1] = { role: 'user', content: userContent };
        } else {
          visionHistory.push({ role: 'user', content: userContent });
        }
        try {
          const answer = await callModel(
            settings,
            [{ role: 'system', content: `${baseSystem}\n用户会直接发图片，请先看图片再回答，不要假设有 OCR 文字。` }, ...visionHistory],
            0.4,
            settings.imageModel || settings.textModel
          );
          if (answer && answer !== '模型没有返回内容') {
            return sendJson(res, 200, { ok: true, answer, local: false, vision: true });
          }
          visionError = '模型没有返回内容';
        } catch (error) {
          visionError = error.message || String(error);
        }
      }

      const ocrTexts = [];
      let imageError = '';
      for (const image of imageItems) {
        const file = path.join(CHAT_IMAGE_DIR, path.basename(image.url));
        if (!fs.existsSync(file)) { imageError = '图片文件不存在'; continue; }
        const ocr = await runOcr(file);
        if (ocr.ok && ocr.text) ocrTexts.push(ocr.text);
        else if (ocr.error) imageError = ocr.error;
      }
      let answerLocal = localModuleAnswer(mod, question, settings);
      if (ocrTexts.length) answerLocal += `\n\n图片里读到：${ocrTexts.join(' / ').slice(0, 300)}`;
      if (!settings.key || !settings.enabled) {
        return sendJson(res, 200, {
          ok: true,
          answer: answerLocal,
          local: true,
          note: imageItems.length && !ocrTexts.length ? '图片收到，但本地没读出文字；可以把关键内容打字发我。' : undefined,
        });
      }
      const imageContext = imageItems.length
        ? `用户发来 ${imageItems.length} 张图片。${ocrTexts.length ? '本地识别到的文字：\n' + ocrTexts.join('\n---\n').slice(0, 4000) : '本地没有读出文字。'}`
        : '';
      const system = imageContext ? `${baseSystem}\n${imageContext}` : baseSystem;
      try {
        const answer = await callModel(settings, [{ role: 'system', content: system }, ...history], 0.4);
        return sendJson(res, 200, {
          ok: true,
          answer,
          local: false,
          note: imageItems.length ? `图片直读失败${visionError ? `（${visionError}）` : ''}，已改用本地识别文字回答。` : undefined,
        });
      } catch (error) {
        return sendJson(res, 200, {
          ok: true,
          answer: answerLocal,
          local: true,
          note: `模型调用失败：${error.message}。先用本地说明回答。`,
        });
      }
    }

    if (pathname === '/api/modules' && req.method === 'POST') {
      const body = await readBody(req);
      const name = text(body.name);
      if (!name) return sendJson(res, 400, { ok: false, error: '先填模块名称' });
      const modules = loadModules();
      const mod = {
        id: 'module-' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex'),
        name,
        icon: 'grid',
        status: ['待接入', '进行中', '已接入'].includes(body.status) ? body.status : '待接入',
        summary: text(body.summary),
        current: text(body.current) || '刚添加，还没有填写当前情况。',
        done: [],
        issues: [],
        directions: [],
        actions: [],
        createdAt: nowIso(),
      };
      modules.push(mod);
      saveModules(modules);
      return sendJson(res, 200, { ok: true, module: mod, modules });
    }

    const moduleMatch = pathname.match(/^\/api\/modules\/([^/]+)$/);
    if (moduleMatch && req.method === 'DELETE') {
      const modules = loadModules();
      const index = modules.findIndex((item) => item.id === decodeURIComponent(moduleMatch[1]));
      if (index < 0) return sendJson(res, 404, { ok: false, error: '没有这个模块' });
      const removed = modules.splice(index, 1)[0];
      saveModules(modules);
      return sendJson(res, 200, { ok: true, removed: removed.id, modules });
    }
    if (moduleMatch && req.method === 'PUT') {
      const modules = loadModules();
      const mod = modules.find((item) => item.id === decodeURIComponent(moduleMatch[1]));
      if (!mod) return sendJson(res, 404, { ok: false, error: '没有这个模块' });
      const body = await readBody(req);
      if (['待接入', '进行中', '已接入'].includes(body.status)) mod.status = body.status;
      if (body.current != null) mod.current = text(body.current);
      mod.updatedAt = nowIso();
      saveModules(modules);
      return sendJson(res, 200, { ok: true, module: mod });
    }

    if (pathname === '/api/cases' && req.method === 'POST') {
      const body = await readBody(req);
      const name = text(body.name);
      if (!name) return sendJson(res, 400, { ok: false, error: '先填案例名称' });
      const id = 'case-' + Date.now().toString(36);
      const policyIn = body.policy && typeof body.policy === 'object' ? body.policy : {};
      const invoices = (Array.isArray(body.invoices) ? body.invoices : [])
        .map((item) => ({
          no: text(item.no),
          date: text(item.date),
          item: text(item.item),
          amount: toNumber(item.amount),
        }))
        .filter((item) => item.no || item.item || item.amount);
      const caseData = {
        caseNo: text(body.caseNo) || id,
        insured: text(body.insured),
        applicant: text(body.applicant),
        agent: text(body.agent),
        caseType: text(body.caseType) || '简易案件',
        claimType: text(body.claimType) || '意外医疗',
        hospital: text(body.hospital),
        occupation: text(body.occupation),
        occupationCode: text(body.occupationCode),
        workUnit: text(body.workUnit),
        address: text(body.address),
        gender: text(body.gender),
        birthDate: text(body.birthDate),
        accidentDate: text(body.accidentDate),
        selfPay: toNumber(body.selfPay),
        policy: {
          policyNo: text(policyIn.policyNo),
          holder: text(policyIn.holder),
          insured: text(policyIn.insured) || text(body.insured),
          agent: text(policyIn.agent),
          occupation: text(policyIn.occupation),
          workUnit: text(policyIn.workUnit),
          address: text(policyIn.address),
          riderName: text(policyIn.riderName) || '意外伤害医疗',
          status: text(policyIn.status) || '有效',
          startDate: text(policyIn.startDate),
          endDate: text(policyIn.endDate),
        },
        invoices,
        images: { count: toNumber(body.imageCount), unreadable: toNumber(body.unreadable) },
      };
      const record = {
        id,
        name,
        tag: text(body.tag) || '自定义',
        brief: text(body.brief),
        expectedType: text(body.expectedType),
        data: caseData,
      };
      fs.writeFileSync(path.join(CASE_DIR, `${Date.now()}-${id}.json`), JSON.stringify(record, null, 2), 'utf8');
      return sendJson(res, 200, {
        ok: true,
        case: { id, name, tag: record.tag, brief: record.brief, selfPay: caseData.selfPay, expectedType: record.expectedType },
      });
    }

    const caseMatch = pathname.match(/^\/api\/cases\/([^/]+)$/);
    if (caseMatch && req.method === 'DELETE') {
      const targetId = decodeURIComponent(caseMatch[1]);
      for (const file of fs.readdirSync(CASE_DIR)) {
        if (!file.toLowerCase().endsWith('.json')) continue;
        const item = readJson(path.join(CASE_DIR, file), null);
        if (item && item.id === targetId) {
          fs.unlinkSync(path.join(CASE_DIR, file));
          return sendJson(res, 200, { ok: true });
        }
      }
      return sendJson(res, 404, { ok: false, error: '没有这个案例' });
    }

    // —— 151：git 通道（命令行 DSH）做完一张任务单 → 飞书一句话，只发乔正一（收件人锁死在 notifyQiaoOnly）——
    if (pathname === '/api/git-channel/notify' && req.method === 'POST') {
      const ip = String((req.socket && req.socket.remoteAddress) || '');
      if (!/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(ip)) return sendJson(res, 403, { ok: false, error: '只收本机请求' });
      const body = await readBody(req);
      const task = String(body.task || '').replace(/\.json$/i, '').slice(0, 60) || '任务单';
      const brief = (String(body.reply || '').replace(/^[⚠️\s]+/, '').replace(/\s+/g, ' ').split(/[。！？\n]/)
        .map((x) => x.trim()).find((x) => x && !/git pull|pull --rebase|Already up to date|已是最新/i.test(x)) || '').slice(0, 60);
      const n = notifyQiaoOnly(`【本机】${task}：${body.ok ? '做完了' : '没做完'}${brief ? '，' + brief : ''}`);
      return sendJson(res, 200, { ok: Boolean(n && n.ok), error: n && n.error });
    }
    // —— 本地 Agent → DSH 收件箱 ——
    if (pathname === '/api/dsh/inbox' && req.method === 'GET') return sendJson(res, 200, { ok: true, items: dshInboxList() });
    if (pathname === '/api/dsh/inbox' && req.method === 'POST') {
      const body = await readBody(req);
      const textValue = String(body.text || '').trim();
      if (!textValue) return sendJson(res, 400, { ok: false, error: '内容是空的' });
      fs.mkdirSync(DSH_INBOX, { recursive: true });
      const id = 'P' + Date.now();
      writeJson(path.join(DSH_INBOX, id + '.json'), { id, at: nowIso(), from: '用户（平台本地 Agent 页）', text: textValue.slice(0, 4000), view: String(body.view || '').slice(0, 80),
        要求: '本机助手会立刻处理这条消息' });
      setTimeout(relayDrain, 300);
      return sendJson(res, 200, { ok: true, id });
    }

    // —— 工作台 ——
    if (pathname === '/api/desk' && req.method === 'GET') return sendJson(res, 200, { ok: true, workflows: deskWorkflows(url.searchParams.get('all') === '1') });

    if (pathname === '/api/review' && req.method === 'POST') {
      const body = await readBody(req);
      const caseNo = String(body.case || '').trim();
      if (!caseNo) return sendJson(res, 400, { ok: false, error: '缺立案号' });
      reviewSave(caseNo, { verdict: body.verdict === 'wrong' ? 'wrong' : 'right', wrong: Array.isArray(body.wrong) ? body.wrong.slice(0, 50) : [], note: String(body.note || '').slice(0, 2000),
        images: (reviewAll()[caseNo] || {}).images || [] });   // 066：图片类型更正另存，别被整件批阅覆盖掉
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/chushen/live' && req.method === 'GET') {
      // 075：工作台每几秒问一次，卡片上实时显示正在审哪件、到哪一步
      return sendJson(res, 200, { ok: true, currentCase: chushenProgress(), stats: chushenStats(), lastAt: chushenLastRun() || null, on: chushenConfig().enabled });
    }
    if (pathname === '/api/chushen/rereview' && req.method === 'GET') {
      const all = readJson(REREVIEW_FILE, {});
      return sendJson(res, 200, { ok: true, state: { ...rereview, queue: rereview.queue.length }, summary: rereviewSummary(),
        cases: Object.values(all).sort((a, b) => String(b.case).localeCompare(String(a.case))) });
    }
    if (pathname === '/api/chushen/rereview' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.cancel) { const n = rereview.queue.length; rereview.queue = []; rereview.total = rereview.done + (rereview.current ? 1 : 0); rereviewPersist(); return sendJson(res, 200, { ok: true, cancelled: n, msg: `已清掉排队的 ${n} 件，正在跑的这件跑完就停` }); }
      let cases = Array.isArray(body.cases) ? body.cases.map(String) : [];
      if (body.allReviewed) cases = Object.keys(reviewAll()).filter((c) => chushenCaseDirs().some((d) => d.caseNo === c));
      if (!cases.length) return sendJson(res, 400, { ok: false, error: '没有批过的件可以重审' });
      const n = rereviewStart(cases, body.mode);
      return sendJson(res, 200, { ok: true, added: n, msg: `已排上 ${n} 件重审` + (rereview.mode === 'full' ? '（重认图，一件几分钟，跑完飞书告诉你）' : '（只重算，很快）') });
    }
    if (pathname === '/api/clause/search' && req.method === 'GET') {
      const idx = clauseIndex();
      let prog = null; try { prog = readJson(path.join(CLAUSE_DIR, '_建索引进度.json'), null); } catch (e) { /* ignore */ }
      return sendJson(res, 200, { ok: true, total: (idx.文件 || []).length, builtAt: idx.建于 || '', running: clauseState.running, progress: clauseState.running ? prog : null, last: clauseState.last || '', items: clauseSearch(url.searchParams.get('q') || '') });
    }
    if (pathname === '/api/clause/doc' && req.method === 'GET') {
      const f = (clauseIndex().文件 || []).find((x) => x.id === String(url.searchParams.get('id') || ''));
      if (!f) return sendJson(res, 404, { ok: false, error: '找不到这份条款，可能要重新建索引' });
      return sendJson(res, 200, { ok: true, doc: { id: f.id, name: f.name, rel: f.rel, ext: f.ext, pages: f.pages || [], noText: !!f.无文字, error: f.错误 || '' } });
    }
    if (pathname === '/api/clause/file' && req.method === 'GET') {
      const f = (clauseIndex().文件 || []).find((x) => x.id === String(url.searchParams.get('id') || ''));
      const file = f && path.resolve(CLAUSE_DIR, f.rel);
      if (!file || !file.startsWith(path.resolve(CLAUSE_DIR) + path.sep) || !fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: '原文件不在了' });
      return serveFile(res, file);
    }
    if (pathname === '/api/clause/reindex' && req.method === 'POST') {
      const r = clauseReindex();
      return sendJson(res, r.ok ? 200 : 409, r);
    }
    if (pathname === '/api/review/image' && req.method === 'POST') {
      const body = await readBody(req);
      // 168：用户 12-10 改成输入框随便写（下拉里好多类型没有）：写的能对上已有类型就按那个类型重判，对不上就按写的原样存（规则不认这一类 = 当它不是发票/清单等）
      const said = String(body.mine || '').trim().slice(0, 40);
      const mine = docTypeOf(said);
      const r = chushenFixImage(String(body.case || '').trim(), String(body.file || ''), String(body.machine || ''), mine, said);
      return r.ok ? sendJson(res, 200, { ok: true }) : sendJson(res, 500, { ok: false, error: r.error });
    }
    if (pathname === '/api/desk/layout' && req.method === 'POST') {
      const body = await readBody(req);
      const layout = deskLayout();
      if (Array.isArray(body.order)) layout.order = body.order.map(String);
      if (body.hide) { layout.hidden = [...new Set([...layout.hidden, String(body.hide)])]; layout.shown = layout.shown.filter((x) => x !== String(body.hide)); }
      if (body.show) {
        layout.hidden = layout.hidden.filter((x) => x !== String(body.show));
        layout.shown = [...new Set([...layout.shown, String(body.show)])];
        layout.order = layout.order.filter((x) => x !== String(body.show)).concat(String(body.show));   // 加回来放最后
      }
      if (body.rename && body.rename.id) {
        const nm = String(body.rename.name || '').trim();
        if (nm) layout.names[String(body.rename.id)] = nm.slice(0, 40); else delete layout.names[String(body.rename.id)];
      }
      writeJson(DESK_FILE, layout);
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/desk/results' && req.method === 'GET') {
      deskResults.lastHiddenN = 0;
      const items = deskResults(String(url.searchParams.get('id') || ''), { all: url.searchParams.get('all') === '1' });
      return sendJson(res, 200, { ok: true, items, hiddenN: deskResults.lastHiddenN || 0 });
    }
    if (pathname === '/api/monthly/make' && req.method === 'POST') {
      const body = await readBody(req);
      if (!body.data) return sendJson(res, 400, { ok: false, error: '没收到文件' });
      const r = await monthlyMake(String(body.name || ''), body.data);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (pathname === '/api/monthly/fetch' && req.method === 'POST') {
      const body = await readBody(req);
      const month = String(body.month || lastPeriod()); const to = String(body.to || '');
      if (!/^20\d\d(-(0[1-9]|1[0-2]))?$/.test(month) || (to && !/^20\d\d-\d\d-\d\d$/.test(to))) return sendJson(res, 400, { ok: false, error: '月份写成 2026-11、全年写成 2026 这样' });
      if (!monthlyBusy) {
        monthlyError = '';
        monthlyFetch(month, to).then((r) => { monthlyError = r.ok ? '' : r.error; }).catch((e) => { monthlyError = e.message; });
      }
      return sendJson(res, 200, { ok: true, busy: monthlyBusy });
    }
    if (pathname === '/api/monthly/range' && req.method === 'POST') {
      const { from = '', to = '', org = '' } = await readBody(req);
      if (![from, to].every((x) => /^20\d\d-\d\d-\d\d$/.test(x) && ymdOf(new Date(x + 'T00:00:00')) === x) || from > to) return sendJson(res, 400, { ok: false, error: '起止日期不对' });
      if (to > `${Number(from.slice(0, 4)) + 1}${from.slice(4)}`) return sendJson(res, 400, { ok: false, error: '一次最多选一年' });
      if (org && !monthlyOrgs().includes(org)) return sendJson(res, 400, { ok: false, error: '没有这家机构' });
      if (!monthlyBusy) {
        monthlyError = '';
        monthlyRange(from, to, org).then((r) => { monthlyError = r.ok ? '' : r.error; }).catch((e) => { monthlyError = e.message; });
      }
      return sendJson(res, 200, { ok: true, busy: monthlyBusy });
    }
    if (pathname === '/api/monthly/last' && req.method === 'GET') return sendJson(res, 200, { ok: true, busy: monthlyBusy, note: monthlyNote, fetchError: monthlyError, last: monthlyLatest(), month: lastPeriod(), orgs: monthlyOrgs() });
    if (pathname === '/api/monthly/file' && req.method === 'GET') {
      const d = String(url.searchParams.get('d') || ''); const f = path.basename(String(url.searchParams.get('f') || ''));
      const file = path.join(MONTHLY_OUT, d, f);
      if (!/^\d{8}-\d{6}$/.test(d) || !/\.(png|csv|xlsx)$/i.test(f) || !fs.existsSync(file)) return sendJson(res, 404, { ok: false, error: '找不到文件' });
      res.writeHead(200, { 'Content-Type': /\.png$/i.test(f) ? 'image/png' : /\.xlsx$/i.test(f) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv; charset=utf-8', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(f)}` });
      return fs.createReadStream(file).pipe(res);
    }
    if (pathname === '/api/chushen/rerun' && req.method === 'POST') {
      const body = await readBody(req);
      const r = chushenRerun(Array.isArray(body.cases) && body.cases.length ? body.cases.map(String) : null);
      return sendJson(res, r.ok ? 200 : 400, r);
    }
    if (pathname === '/api/chushen/hide' && req.method === 'POST') {
      const body = await readBody(req);
      const hidden = readJson(CHUSHEN_HIDE_FILE, {});
      const list = body.restore ? [] : (Array.isArray(body.cases) ? body.cases.map(String) : []);
      if (body.restore) { writeJson(CHUSHEN_HIDE_FILE, {}); return sendJson(res, 200, { ok: true }); }
      for (const c of list) hidden[c] = nowIso();
      writeJson(CHUSHEN_HIDE_FILE, hidden);
      return sendJson(res, 200, { ok: true, n: list.length });
    }
    if (pathname === '/api/desk/detail' && req.method === 'GET') {
      const detail = deskDetail(String(url.searchParams.get('id') || ''), String(url.searchParams.get('key') || ''));
      return detail ? sendJson(res, 200, { ok: true, detail }) : sendJson(res, 404, { ok: false, error: '找不到这条结果' });
    }
    if (pathname === '/api/desk/image' && req.method === 'GET') {
      const caseNo = String(url.searchParams.get('case') || '');
      const name = String(url.searchParams.get('file') || '');
      const d = chushenCaseDirs().find((x) => x.caseNo === caseNo);
      // 只许取案件目录里的图片文件本身（不许带路径）
      if (!d || name !== path.basename(name) || !/\.(jpg|jpeg|png)$/i.test(name)) return sendJson(res, 404, { ok: false });
      // 影像识别.py 把逐页图片存在 案件目录\影像\ 下；老结果可能直接在案件目录
      const inSub = path.join(d.dir, '影像', name);
      return serveFile(res, fs.existsSync(inSub) ? inSub : path.join(d.dir, name));
    }

    // —— 资料确认 · 自动付款 ——
    if (pathname === '/api/autopay' && req.method === 'GET') {
      const cfg = autopayConfig();
      return sendJson(res, 200, { ok: true, enabled: cfg.enabled, intervalMin: cfg.intervalMin, running: autopayState.running, lastAt: autopayState.lastAt, lastResult: autopayState.lastResult, records: readJson(AUTOPAY_LOG_FILE, []).slice(-50).reverse() });
    }
    if (pathname === '/api/autopay' && req.method === 'POST') {
      const body = await readBody(req);
      const cfg = { ...readJson(AUTOPAY_CFG_FILE, {}) };
      if (body.enabled !== undefined) cfg.enabled = !!body.enabled;
      writeJson(AUTOPAY_CFG_FILE, cfg);
      return sendJson(res, 200, { ok: true, enabled: autopayConfig().enabled });
    }
    if (pathname === '/api/autopay/run' && req.method === 'POST') {
      if (autopayConfig().runner === 'platform') { autopayRunOnce('手动'); return sendJson(res, 200, { ok: true }); }
      if (autopayConfig().enabled === false) return sendJson(res, 400, { ok: false, error: '自动付款开关是关的，先打开再点' });
      runNowFlag('付款');   // 计划任务每分钟醒一次，见到标记就跑
      return sendJson(res, 200, { ok: true, msg: '已排上，1 分钟内开跑，付了会飞书告诉你' });
    }

    // —— 飞书机器人模块 ——
    if (pathname === '/api/feishu/members' && req.method === 'GET') return sendJson(res, 200, { ok: true, members: fsMembers(), recent: fsRecentSenders() });
    if (pathname === '/api/feishu/members' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, { ok: true, members: fsSaveMembers(Array.isArray(body.members) ? body.members : []) });
    }
    if (pathname === '/api/feishu/templates' && req.method === 'GET') return sendJson(res, 200, { ok: true, templates: readJson(FS_TEMPLATES, ['请尽快补件，谢谢！', '这件已经付款，请留意到账。', '材料已收到，正在审核。']) });
    if (pathname === '/api/feishu/templates' && req.method === 'POST') {
      const body = await readBody(req);
      const list = (Array.isArray(body.templates) ? body.templates : []).map((t) => String(t).trim()).filter(Boolean).slice(0, 30);
      writeJson(FS_TEMPLATES, list);
      return sendJson(res, 200, { ok: true, templates: list });
    }
    if (pathname === '/api/feishu/send' && req.method === 'POST') {
      const body = await readBody(req);
      const textValue = String(body.text || '').trim();
      const to = (Array.isArray(body.to) ? body.to : []).map(String).filter((x) => /^ou_/.test(x));
      if (!textValue || !to.length) return sendJson(res, 400, { ok: false, error: '要选收件人、写内容' });
      const names = new Map(fsMembers().map((m) => [m.open_id, m.name]));
      const results = to.map((id) => ({ to: names.get(id) || id, ...fsSendBot(id, textValue.slice(0, 4000)) }));
      const logList = readJson(FS_SENDLOG, []);
      logList.push({ at: nowIso(), text: textValue.slice(0, 500), results });
      writeJson(FS_SENDLOG, logList.slice(-500));
      const failed = results.filter((r) => !r.ok);
      return sendJson(res, 200, { ok: !failed.length, sent: results.length - failed.length, failed });
    }
    if (pathname === '/api/bujian/pending' && req.method === 'GET') return sendJson(res, 200, bujianPendingFor(String(url.searchParams.get('sender') || '')));
    if (pathname === '/api/finbot' && req.method === 'POST') {
      const body = await readBody(req);
      const cfg = readJson(FINBOT_CFG, {});
      if (body.enabled !== undefined) cfg.enabled = !!body.enabled;
      writeJson(FINBOT_CFG, cfg);
      return sendJson(res, 200, { ok: true, enabled: cfg.enabled !== false });
    }
    if (pathname === '/api/chushen/auto' && req.method === 'POST') {
      const body = await readBody(req);
      const cfg = { ...readJson(CHUSHEN_CFG_FILE, {}) };
      if (body.enabled !== undefined) cfg.enabled = !!body.enabled;
      writeJson(CHUSHEN_CFG_FILE, cfg);
      return sendJson(res, 200, { ok: true, enabled: chushenConfig().enabled });
    }
    if (pathname === '/api/chushen/run' && req.method === 'POST') {
      if (!chushenConfig().enabled) return sendJson(res, 400, { ok: false, error: '自动初审开关是关的，先打开再点' });
      runNowFlag('初审');   // 计划任务每分钟醒一次，见到标记就跑
      return sendJson(res, 200, { ok: true, msg: '已排上，1 分钟内开跑，跑完飞书告诉你' });
    }
    if (pathname === '/api/chushen/report' && req.method === 'POST') {
      chushenHandleReport(await readBody(req));
      return sendJson(res, 200, { ok: true });
    }
    if (pathname === '/api/autopay/report' && req.method === 'POST') {
      const body = await readBody(req);
      autopayHandleResult({ at: String(body.at || nowIso()), trigger: String(body.trigger || '计划任务'), ok: !!body.ok, result: String(body.result || '').slice(0, 300), detail: String(body.detail || '').slice(-600), paid: Array.isArray(body.paid) ? body.paid.map(String) : [], stuck: Array.isArray(body.stuck) ? body.stuck.map(String) : [] });
      return sendJson(res, 200, { ok: true });
    }

    // —— 补件通知：桌面小狗调用 ——
    if (pathname === '/api/bujian/start' && req.method === 'POST') {
      const body = await readBody(req);
      const rows = Array.isArray(body.rows) ? body.rows : [];
      if (!rows.length) return sendJson(res, 400, { ok: false, error: '没收到台账行' });
      const run = await startRun({ flow: bujianFlow(), caseData: { caseNo: '补件通知', rows } });
      const live = RUNS.get(run.id);
      const plan = (live && live.context.vars.bujian) || { messages: [], problems: [] };
      if (run.status !== 'paused' && plan.messages.length) return sendJson(res, 500, { ok: false, error: '流程没停在确认步骤（流程被改过？）：' + run.status });
      return sendJson(res, 200, { ok: true, runId: run.id, messages: plan.messages.map((m) => ({ to: m.to, text: m.text })), problems: plan.problems });
    }
    if (pathname === '/api/bujian/confirm' && req.method === 'POST') {
      const body = await readBody(req);
      const run = RUNS.get(String(body.runId || ''));
      if (!run) return sendJson(res, 404, { ok: false, error: '这次预览已经过期（平台重启过），请重新双击小狗' });
      if (run.status !== 'paused') return sendJson(res, 400, { ok: false, error: '这次已经发过或取消了' });
      const waiting = run.steps.find((s) => s.nodeId === run.pausedStep);
      if (waiting) { waiting.status = 'done'; waiting.summary = '小狗卡片已确认'; }
      run.pausedStep = null;
      run.status = 'running';
      await advance(run, readSettings());
      const result = run.context.vars.bujianResult || { ok: [], failed: [] };
      return sendJson(res, 200, { ok: true, summary: `发成功 ${result.ok.length} 人` + (result.failed.length ? `，失败 ${result.failed.length} 人` : ''), failed: result.failed });
    }

    if (pathname === '/api/runs' && req.method === 'POST') {
      const body = await readBody(req);
      let flow = body.flow;
      if (!flow && body.flowId) flow = publishedFlow(loadFlows().find((f) => f.id === body.flowId));
      if (!flow) return sendJson(res, 400, { ok: false, error: '没有找到要运行的流程' });
      const run = await startRun({ flow, caseId: body.caseId, caseData: body.case });
      return sendJson(res, 200, { ok: true, run });
    }

    const runMatch = pathname.match(/^\/api\/runs\/([^/]+)\/continue$/);
    if (runMatch && req.method === 'POST') {
      const run = RUNS.get(runMatch[1]);
      if (!run) return sendJson(res, 404, { ok: false, error: '这次运行已经结束或服务重启过' });
      if (run.status !== 'paused') return sendJson(res, 400, { ok: false, error: '流程现在不在等待确认状态' });
      const body = await readBody(req);
      const action = body.action === 'skip' ? 'skip' : 'continue';
      const waiting = run.steps.find((s) => s.nodeId === run.pausedStep);
      if (waiting) {
        waiting.status = action === 'skip' ? 'skipped' : 'done';
        waiting.summary = action === 'skip' ? '人工跳过确认' : '人工已确认，继续执行';
        waiting.ms = Date.now();
      }
      run.pausedStep = null;
      run.status = 'running';
      await advance(run, readSettings());
      return sendJson(res, 200, { ok: true, run: publicRun(run) });
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
      const body = await readBody(req);
      return sendJson(res, 200, { ok: true, settings: writeSettings(body) });
    }
    if (pathname === '/api/settings/test' && req.method === 'POST') {
      const body = await readBody(req);
      const settings = { ...readSettings(), ...body };
      const endpoint = String(settings.endpoint || '').replace(/\/+$/, '');
      const model = normalizeModel(settings.textModel, 'deepseek-flash');
      if (!settings.key) return sendJson(res, 200, { ok: false, detail: '还没有填写密钥' });
      try {
        const response = await fetch(endpoint + '/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.key}` },
          body: JSON.stringify({
            model,
            messages: [{ role: 'user', content: 'ping' }],
            max_tokens: 8,
            stream: false,
          }),
          signal: AbortSignal.timeout(20000),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) {
          return sendJson(res, 200, {
            ok: false,
            httpStatus: response.status,
            model,
            detail: data.error?.message || data.message || `HTTP ${response.status}`,
          });
        }
        if (!Array.isArray(data.choices) || !data.choices.length) {
          return sendJson(res, 200, {
            ok: false,
            httpStatus: response.status,
            model,
            detail: data.error?.message || '接口返回格式不对，没有 choices',
          });
        }
        return sendJson(res, 200, { ok: true, model, detail: `模型 ${model} 可用` });
      } catch (error) {
        const message = error.name === 'TimeoutError' ? '连接超时（20 秒）' : (error.message || String(error));
        return sendJson(res, 200, { ok: false, model, detail: message });
      }
    }

    if (pathname === '/api/ai/flow' && req.method === 'POST') {
      const body = await readBody(req);
      const idea = text(body.idea);
      if (!idea) return sendJson(res, 400, { ok: false, error: '请先写一句需求' });
      const settings = readSettings();
      if (!settings.key || !settings.enabled) return sendJson(res, 400, { ok: false, error: '请先在设置里填写 API 密钥并启用云端模型' });
      const flow = await generateFlow(idea, settings);
      return sendJson(res, 200, { ok: true, flow });
    }

    if (pathname === '/api/runs/recent' && req.method === 'GET') {
      return sendJson(res, 200, { runs: recentRuns() });
    }

    if (pathname === '/api/export/flow' && req.method === 'GET') {
      const id = url.searchParams.get('id') || '';
      const flow = loadFlows().find((f) => f.id === id);
      if (!flow) return sendJson(res, 404, { ok: false, error: '没有这个流程' });
      const body = JSON.stringify(flow, null, 2);
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="flow-${id}.json"` });
      return res.end(body);
    }

    if (pathname.startsWith('/api/chat-image/')) {
      const name = path.basename(decodeURIComponent(pathname));
      return serveFile(res, path.join(CHAT_IMAGE_DIR, name));
    }

    if (pathname === '/' || pathname === '/index.html') return serveFile(res, path.join(WEB, 'index.html'));
    const file = safeJoin(WEB, pathname);
    if (!file) return sendJson(res, 404, { ok: false, error: 'not found' });
    return serveFile(res, file);
  } catch (error) {
    return sendJson(res, 500, { ok: false, error: error.message || String(error) });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`CLAIMS STUDIO running at http://127.0.0.1:${PORT}`);
  loadFlows();
  loadAgentTasks();
  if (readBrainConfig().mode === 'dsh') setTimeout(() => { try { startDshWarmWorker(); } catch (error) { /* ignore */ } }, 500);
  scheduleClaimsPlan();
  // 资料确认自动付款：开机 30 秒后先跑一轮，之后每分钟看一次是否到 5 分钟
  setTimeout(() => { try { autopayTick(); } catch (error) { /* ignore */ } }, 30000);
  // 本地 Agent：消息文件夹一有新文件就叫起后台 DSH
  try { relayWatch(); } catch (error) { /* ignore */ }
  // 出问题提醒（财务机器人掉线、自动付款停报）
  setInterval(() => { try { watchTick(); } catch (error) { /* ignore */ } }, 60000);
  // 自动填表：平台一开就拉起填表 exe，之后每分钟看一次（挂了再拉、收件夹卡住提醒）
  setTimeout(() => { try { fillerWatch(); } catch (error) { /* ignore */ } }, 3000);
  setInterval(() => { try { fillerWatch(); } catch (error) { /* ignore */ } }, 60000);
  setInterval(() => { try { autopayTick(); } catch (error) { /* ignore */ } }, 60000);
  // 186：每周一（北京时间）清空上周案件库，10 分钟看一次
  setTimeout(() => { weeklyClearTick().catch(() => {}); }, 60000);
  setInterval(() => { weeklyClearTick().catch(() => {}); }, 10 * 60000);
  setInterval(() => { monthlyTick().catch(() => {}); }, 10 * 60000);   // 398
});
process.on('exit', () => { try { stopDshWarm(); } catch (error) { /* ignore */ } });
