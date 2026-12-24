/* 自动理赔搭建平台 · 前端 */
(() => {
  'use strict';

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const CANVAS_W = 1500;
  const CANVAS_H = 820;
  const NODE_W = 236;
  const NODE_H = 96;

  const ICONS = {
    play: '<polygon points="6 3 20 12 6 21 6 3"/>',
    file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    columns: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/>',
    'check-circle': '<circle cx="12" cy="12" r="9"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
    briefcase: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
    'map-pin': '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
    scan: '<path d="M3 7V5a2 2 0 0 1 2-2h2"/><path d="M17 3h2a2 2 0 0 1 2 2v2"/><path d="M21 17v2a2 2 0 0 1-2 2h-2"/><path d="M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 12h10"/>',
    receipt: '<path d="M4 2v20l2-1.5L8 22l2-1.5L12 22l2-1.5L16 22l2-1.5L20 22V2l-2 1.5L16 2l-2 1.5L12 2l-2 1.5L8 2 6 3.5 4 2z"/><path d="M8 7h8"/><path d="M8 11h8"/><path d="M8 15h5"/>',
    scale: '<path d="m16 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="m2 16 3-8 3 8c-.87.65-1.92 1-3 1s-2.13-.35-3-1Z"/><path d="M7 21h10"/><path d="M12 3v18"/><path d="M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/>',
    'user-check': '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="m16 11 2 2 4-4"/>',
    table: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-4.5-4.5L6 21"/>',
    sparkles: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 3v4"/><path d="M21 5h-4"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    flag: '<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><path d="M4 22v-7"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1.5 1.5"/><path d="M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1.5-1.5"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M10 11v6"/><path d="M14 11v6"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
    'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    bot: '<rect x="3" y="11" width="18" height="10" rx="2"/><circle cx="12" cy="5" r="2"/><path d="M12 7v4"/><path d="M8 16h.01"/><path d="M16 16h.01"/>',
    layers: '<path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    check: '<path d="m20 6-11 11-5-5"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    brief: '<path d="M4 4h16v16H4z"/><path d="M8 8h8"/><path d="M8 12h8"/><path d="M8 16h5"/>',
  };

  function icon(name, size = 18, stroke = 2) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.grid}</svg>`;
  }

  const STATUS_TEXT = { done: '完成', warning: '有问题', error: '出错', skipped: '跳过', waiting: '待确认', running: '进行中' };
  const RUN_DOT = { running: 'running', paused: 'paused', done: 'done', blocked: 'blocked', error: 'error' };
  const TAG_COLOR = { 标准: '#17675e', 快速: '#2f6fb3', 影像: '#a86f1a', 风险: '#b84e63', 普通: '#17675e', 简易: '#1f8a68' };


  const state = {
    catalog: [],
    byType: {},
    flows: [],
    templates: [],
    cases: [],
    agentTasks: [],
    agentHistoryQuery: '',
    agentHistoryStatus: '',
    agentTask: null,
    agentPolling: null,
    agentImages: [],
    settings: {},
    capabilities: [],
    recentRuns: [],
    flow: null,
    view: 'desk',
    selectedNodeId: null,
    selectedEdgeId: null,
    dirty: false,
    scale: 1,
    run: null,
    activeStepIndex: 0,
    drag: null,
    connect: null,
    pan: null,
    seq: 0,
  };


  /* ------------------------------------------------------------ 通用 */

  async function api(path, options) {
    const response = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...(options || {}) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }
  function escapeHtml(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[ch]));
  }
  function cleanChatText(value) {
    return String(value == null ? '' : value)
      .replace(/\*\*/g, '')
      .replace(/^#{1,6}\s*/gm, '')
      .replace(/`{1,3}/g, '')
      .trim();
  }
  function toast(message) {
    const el = $('#toast');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), 2200);
  }
  function relTime(iso) {
    if (!iso) return '—';
    const diff = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(diff)) return '—';
    if (diff < 60 * 1000) return '刚刚';
    if (diff < 3600 * 1000) return Math.floor(diff / 60000) + ' 分钟前';
    if (diff < 86400 * 1000) return Math.floor(diff / 3600000) + ' 小时前';
    const d = new Date(iso);
    return `${d.getMonth() + 1} 月 ${d.getDate()} 日`;
  }
  function statusClass(status) {
    return ['done', 'warning', 'error', 'skipped', 'waiting', 'running'].includes(status) ? status : '';
  }
  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  /* ------------------------------------------------------------ 图片压缩 */

  function compressChatImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => {
          const max = 1600;
          const scale = Math.min(1, max / Math.max(image.width || 1, image.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((image.width || 1) * scale));
          canvas.height = Math.max(1, Math.round((image.height || 1) * scale));
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
          resolve({ dataUrl: canvas.toDataURL('image/jpeg', 0.9), name: file.name || '粘贴图片.jpg' });
        };
        image.onerror = () => reject(new Error('图片读取失败'));
        image.src = reader.result;
      };
      reader.onerror = () => reject(new Error('图片读取失败'));
      reader.readAsDataURL(file);
    });
  }
  async function reloadBootstrap() {
    const data = await api('/api/bootstrap');
    state.catalog = data.catalog;
    state.byType = Object.fromEntries(data.catalog.map((item) => [item.type, item]));
    state.flows = data.flows || [];
    state.templates = data.templates || [];
    state.cases = data.cases || [];
    state.capabilities = data.capabilities || [];
    state.recentRuns = data.recentRuns || [];
  }

  async function renameSkill(skillId, oldName) {
    const name = prompt('新的技能名称：', oldName);
    if (!name || !name.trim() || name.trim() === oldName) return;
    try {
      await api('/api/skills/' + encodeURIComponent(skillId), { method: 'PUT', body: JSON.stringify({ name: name.trim() }) });
      await reloadBootstrap();
      renderPalette();
      if (state.view === 'tools') renderCapabilities($('#directoryPage'));
      if (state.view === 'builder') renderNodes();
      toast('已改名：' + name.trim());
    } catch (error) { toast('改名失败：' + error.message); }
  }

  async function deleteSkill(skillId, name) {
    try {
      await api('/api/skills/' + encodeURIComponent(skillId), { method: 'DELETE', body: JSON.stringify({}) });
    } catch (error) {
      let used = [];
      try { used = JSON.parse(error.message).used || []; } catch (e) { used = []; }
      const flows = used.map((f) => '「' + f.name + '」').join('、');
      const ok = confirm('本技能在' + (flows || '若干') + '工作流里面使用了，是否确认删除？\n删除后这些流程里的该节点也会一起移除。');
      if (!ok) return;
      try {
        await api('/api/skills/' + encodeURIComponent(skillId), { method: 'DELETE', body: JSON.stringify({ force: true }) });
      } catch (error2) { toast('删除失败：' + error2.message); return; }
    }
    await reloadBootstrap();
    renderPalette();
    if (state.view === 'tools') renderCapabilities($('#directoryPage'));
    if (state.view === 'flows') renderFlowLibrary($('#directoryPage'));
    toast('已删除技能：' + name);
  }

  let ctxMenuEl = null;
  function showContextMenu(event, title, items) {
    event.preventDefault();
    if (ctxMenuEl) { ctxMenuEl.remove(); ctxMenuEl = null; }
    const menu = document.createElement('div');
    menu.className = 'skill-menu';
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';
    menu.innerHTML = `<div class="skill-menu-title">${escapeHtml(title)}</div>` +
      items.map((it, i) => `<button data-i="${i}" class="${it.danger ? 'danger' : ''}">${escapeHtml(it.label)}</button>`).join('');
    document.body.appendChild(menu);
    ctxMenuEl = menu;
    items.forEach((it, i) => { menu.querySelector(`[data-i="${i}"]`).onclick = () => { menu.remove(); ctxMenuEl = null; it.onClick(); }; });
    setTimeout(() => {
      const close = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); ctxMenuEl = null; document.removeEventListener('mousedown', close); } };
      document.addEventListener('mousedown', close);
    }, 0);
  }

  async function renameFlow(flowId, oldName) {
    const name = prompt('新的流程名称：', oldName);
    if (!name || !name.trim() || name.trim() === oldName) return;
    try {
      await api('/api/flows/' + encodeURIComponent(flowId), { method: 'PUT', body: JSON.stringify({ name: name.trim() }) });
      await reloadBootstrap();
      if (state.view === 'flows') renderFlowLibrary($('#directoryPage'));
      toast('已改名：' + name.trim());
    } catch (error) { toast('改名失败：' + error.message); }
  }

  async function removeFlow(flowId, name) {
    if (!confirm('删除流程「' + name + '」？删除后不可恢复。')) return;
    try {
      await api('/api/flows/' + encodeURIComponent(flowId), { method: 'DELETE' });
      await reloadBootstrap();
      if (state.flow && state.flow.id === flowId) state.flow = null;
      if (state.view === 'flows') renderFlowLibrary($('#directoryPage'));
      toast('已删除流程：' + name);
    } catch (error) { toast('删除失败：' + error.message); }
  }

  let skillMenuEl = null;
  function skillMenu(event, skillId, name) {
    event.preventDefault();
    if (skillMenuEl) { skillMenuEl.remove(); skillMenuEl = null; }
    const menu = document.createElement('div');
    menu.className = 'skill-menu';
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';
    menu.innerHTML = `<div class="skill-menu-title">${escapeHtml(name)}</div>
      <button data-act="rename">改名</button>
      <button data-act="delete" class="danger">删除</button>`;
    document.body.appendChild(menu);
    skillMenuEl = menu;
    menu.querySelector('[data-act="rename"]').onclick = () => { menu.remove(); skillMenuEl = null; renameSkill(skillId, name); };
    menu.querySelector('[data-act="delete"]').onclick = () => { menu.remove(); skillMenuEl = null; deleteSkill(skillId, name); };
    setTimeout(() => {
      const close = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); skillMenuEl = null; document.removeEventListener('mousedown', close); } };
      document.addEventListener('mousedown', close);
    }, 0);
  }

  function openFlowLibrary() {
    if (state.view === 'builder' && state.dirty && !confirm('当前流程有未保存的修改，确定离开吗？')) return;
    location.hash = '#/flows';
  }

  async function renderFlowLibrary(box) {
    const flows = state.flows || [];
    let desk = [];
    try { desk = (await api('/api/desk?all=1')).workflows || []; } catch (e) { desk = []; }
    const pinned = (id) => { const w = desk.find((x) => x.id === id); return w ? w.pinned : true; };
    const modules = desk.filter((w) => w.kind !== 'flow');
    const pin = (id) => pinned(id) ? '<span class="tag pin">在工作台</span>' : '';
    box.innerHTML = `<header class="page-heading"><h1>工作流库</h1><div class="directory-actions">
        <button class="button small" id="flowPickTemplates">从模板开始</button>
        <button class="button primary small" id="flowPickNew">＋ 新建流程</button>
      </div></header>
      <p class="lib-tip">右键一个工作流：添加到工作台 / 从工作台移出 / 改名 / 删除</p>
      <h2 class="lib-sub">内置模块</h2>
      <div class="flow-picker">${modules.map((m) => `<button class="flow-pick" data-module="${escapeHtml(m.id)}">
          <span class="flow-pick-icon">${icon(m.kind === 'chushen' ? 'shield' : m.kind === 'finbot' ? 'bot' : 'clock', 16)}</span>
          <span class="flow-pick-main"><strong>${escapeHtml(m.name)}${pin(m.id)}</strong><span>${escapeHtml(m.desc || '')}</span></span>
          <span class="flow-pick-meta">${escapeHtml(m.badge || '')}</span></button>`).join('')}</div>
      <h2 class="lib-sub">搭建的流程</h2>
      <div class="flow-picker">
        ${flows.length ? flows.map((flow) => `<button class="flow-pick" data-open-flow="${escapeHtml(flow.id)}">
          <span class="flow-pick-icon">${icon('layers', 16)}</span>
          <span class="flow-pick-main"><strong>${escapeHtml(flow.name)}${flow.tag ? `<span class="tag">${escapeHtml(flow.tag)}</span>` : ''}${pin(flow.id)}</strong>${flow.desc ? `<span>${escapeHtml(flow.desc)}</span>` : ''}</span>
          <span class="flow-pick-meta">${flow.nodes.length} 节点</span>
        </button>`).join('') : '<div class="recent-empty">还没有流程，新建一条开始。</div>'}
      </div>
`;
    const deskToggle = (wf) => ({ label: wf.pinned ? '从工作台移出' : '添加到工作台', onClick: () => setDeskPinned(wf, !wf.pinned) });
    $$('[data-module]', box).forEach((btn) => {
      const wf = modules.find((m) => m.id === btn.dataset.module);
      btn.onclick = () => { location.hash = '#/'; setTimeout(() => openDeskResults(wf), 300); };
      btn.addEventListener('contextmenu', (event) => showContextMenu(event, wf.name, [
        deskToggle(wf),
        { label: '改名', onClick: () => renameDeskItem(wf) },
      ]));
    });
    $$('[data-open-flow]', box).forEach(btn => {
      btn.onclick = () => openFlow(btn.dataset.openFlow);
      btn.addEventListener('contextmenu', (event) => {
        const flow = (state.flows || []).find((f) => f.id === btn.dataset.openFlow);
        if (!flow) return;
        const wf = desk.find((x) => x.id === flow.id) || { id: flow.id, name: flow.name, kind: 'flow', pinned: true };
        showContextMenu(event, flow.name, [
          { label: '编辑', onClick: () => openFlow(flow.id) },
          deskToggle(wf),
          { label: '改名', onClick: () => renameFlow(flow.id, flow.name) },
          { label: '删除流程', danger: true, onClick: () => removeFlow(flow.id, flow.name) },
        ]);
      });
    });
    $('#flowPickTemplates').onclick = openTemplates;
    $('#flowPickNew').onclick = openNewFlow;
  }

  /* ------------------------------------------------------------ 通用 Agent */

  const AGENT_STATUS_TEXT = {
    queued: '排队中',
    scheduled: '已排期',
    running: '执行中',
    done: '完成',
    error: '失败',
    cancelled: '已停止',
    stopped: '到步数上限',
    interrupted: '已中断',
  };
  function agentStatusText(status) {
    return AGENT_STATUS_TEXT[status] || status || '未知';
  }
  function agentStatusClass(status) {
    return ['queued', 'scheduled', 'running', 'done', 'error', 'cancelled', 'stopped', 'interrupted'].includes(status) ? status : '';
  }
  async function loadAgentProduct() {
    try {
      const data = await api('/api/agent/product');
      const product = data.product || {};
      const brain = product.brain || {};
      const brainEl = $('#agentProductBrain');
      const tools = $('#agentProductTools');
      if (brainEl) {
        brainEl.textContent = brain.mode === 'dsh'
          ? `DSH · ${brain.hasSession ? '复用会话' : '新会话'}${brain.warm ? ' · 已预热' : ''}`
          : '本地模型';
        brainEl.title = brain.note || '';
      }
      if (tools) tools.textContent = `${product.toolCount || 0} 个工具 · ${product.capabilities?.count || 0} 条能力路由`;
      const statsEl = $('#agentStatsBar');
      if (statsEl) {
        const metrics = product.metrics || {};
        const counts = metrics.counts || {};
        statsEl.textContent = `任务 ${metrics.total || 0} · 完成 ${counts.done || 0} · 失败 ${counts.error || 0} · 成功率 ${metrics.successRate || 0}% · 平均 ${metrics.avgSeconds || 0} 秒 · 工具错误 ${metrics.toolErrors || 0} · 产物 ${metrics.artifacts || 0}`;
      }
    } catch (error) {
      const brainEl = $('#agentProductBrain');
      if (brainEl) brainEl.textContent = '模型状态读取失败';
    }
  }
  async function toggleAgentBrain() {
    try {
      const data = await api('/api/agent/product');
      const current = data.product && data.product.brain ? data.product.brain.mode : 'local';
      const next = current === 'dsh' ? 'local' : 'dsh';
      await api('/api/agent/brain', { method: 'POST', body: JSON.stringify({ mode: next }) });
      toast(next === 'dsh' ? '已切到 DSH 大脑' : '已切回本地模型');
      await loadAgentProduct();
    } catch (error) {
      toast('切换失败：' + error.message);
    }
  }
  async function resetAgentBrainSession() {
    try {
      await api('/api/agent/brain/reset', { method: 'POST' });
      toast('DSH 会话已清，下一次用新会话');
      await loadAgentProduct();
    } catch (error) {
      toast('清会话失败：' + error.message);
    }
  }
  /* 本地 Agent（2026-12-01 改）：不在平台里另起 AI，而是把话写成消息投进 DSH 的收件箱，DSH 巡检时接活、回复写回来 */
  let relayTimer = null;
  let lastViewLabel = '';
  const VIEW_LABEL = { desk: '工作台', flows: '工作流库', tools: '工具与能力', builder: '流程编辑器', agent: '本地 Agent' };
  window.addEventListener('hashchange', (event) => {
    // 记下离开前的页面，用户说「这个按钮」时 DSH 知道指哪
    const from = String(event.oldURL || '').split('#')[1] || '/';
    const key = from.startsWith('/flows') ? 'flows' : from.startsWith('/tools') ? 'tools' : from.startsWith('/flow/') ? 'builder' : from.startsWith('/agent') ? 'agent' : 'desk';
    if (key !== 'agent') lastViewLabel = (VIEW_LABEL[key] || key) + (from.startsWith('/flow/') ? '（' + decodeURIComponent(from.slice(6)) + '）' : '');
  });
  function renderAgent() {
    const box = $('#dshRelay');
    if (!box.dataset.ready) {
      box.dataset.ready = '1';
      box.innerHTML = `<p class="relay-tip">在这里说要改哪个模块、哪个工作流，消息会交给本机助手。这是它和你单独的对话，记得这里聊过的内容；想让它长期记住什么，就说「记住……」。</p>
        <div class="relay-list" id="relayList"></div>
        <form class="relay-form" id="relayForm">
          <textarea id="relayText" rows="3" placeholder="随手说平台哪里要改：例如工作台卡片字太小；初审详情里把影像放到最上面；补件通知末尾加一句“请尽快处理”…"></textarea>
          <button class="button primary" type="submit">发送 ${icon('send', 15)}</button>
        </form>`;
      $('#relayForm').onsubmit = async (event) => {
        event.preventDefault();
        const text = $('#relayText').value.trim();
        if (!text) return;
        try { await api('/api/dsh/inbox', { method: 'POST', body: JSON.stringify({ text, view: lastViewLabel }) }); $('#relayText').value = ''; toast('已发送'); loadRelay(); }
        catch (error) { toast(error.message); }
      };
    }
    loadRelay();
    clearInterval(relayTimer);
    relayTimer = setInterval(() => { if (state.view === 'agent') loadRelay(); else clearInterval(relayTimer); }, 20000);
  }
  async function loadRelay() {
    let items = [];
    try { items = (await api('/api/dsh/inbox')).items || []; } catch (error) { items = []; }
    const list = $('#relayList');
    if (!list) return;
    list.innerHTML = items.length ? items.map((m) => `<article class="relay-item">
        <div class="relay-me"><span>${escapeHtml(relTime(m.at))}</span><p>${escapeHtml(m.text)}</p></div>
        ${m.reply ? `<div class="relay-dsh"><span>本机助手 · ${escapeHtml(relTime(m.replyAt))}</span><p>${escapeHtml(m.reply)}</p></div>`
          : `<div class="relay-wait">${m.taken ? '本机助手 正在处理…' : '本机助手 马上接活…'}</div>`}
      </article>`).join('') : '<div class="desk-empty">还没发过消息</div>';
  }
  async function loadAgentHistory() {
    try {
      const data = await api('/api/agent/tasks');
      state.agentTasks = data.tasks || [];
      renderAgentHistory();
      if (!state.agentTask) {
        const active = state.agentTasks.find((item) => ['queued', 'running'].includes(item.status));
        if (active) loadAgentTask(active.id);
      }
    } catch (error) {
      state.agentTasks = [];
      renderAgentHistory();
    }
  }
  function renderAgentHistory() {
    const box = $('#agentHistory');
    if (!box) return;
    const all = state.agentTasks || [];
    const query = String(state.agentHistoryQuery || '').trim().toLowerCase();
    const status = String(state.agentHistoryStatus || '');
    const tasks = all.filter((task) => {
      if (status && task.status !== status) return false;
      if (!query) return true;
      return [task.goal, task.id, task.answer].some((value) => String(value || '').toLowerCase().includes(query));
    });
    $('#agentHistoryCount').textContent = query || status ? `${tasks.length} / ${all.length}` : String(all.length);
    box.innerHTML = tasks.length ? tasks.map((task) => `
      <button class="agent-history-row" data-agent-id="${escapeHtml(task.id)}">
        <span class="agent-status ${agentStatusClass(task.status)}">${escapeHtml(agentStatusText(task.status))}</span>
        ${task.parentId ? '<span class="agent-child-badge">子</span>' : ''}
        ${task.resumeAvailable ? '<span class="agent-child-badge">断点</span>' : ''}
        <span class="agent-history-goal">${escapeHtml(task.goal)}</span>
        <span class="agent-history-meta">${task.stepCount || 0} 步 · ${relTime(task.createdAt)}</span>
      </button>`).join('') : `<div class="agent-empty">${all.length ? '没有匹配的任务' : '暂无任务记录'}</div>`;
  }
  function taskCompareCard(task) {
    const artifacts = Array.isArray(task.artifacts) ? task.artifacts : [];
    return `<div class="task-compare-card">
      <h3>${escapeHtml(task.goal || task.id)}</h3>
      <div class="task-compare-meta">${escapeHtml(agentStatusText(task.status))} · ${task.steps ? task.steps.length : 0} 步 · ${artifacts.length} 个产物</div>
      <div class="task-compare-label">结果</div>
      <pre>${escapeHtml(String(task.answer || '（暂无结果）').slice(0, 4000))}</pre>
      <div class="task-compare-label">产物</div>
      <div class="task-compare-artifacts">${artifacts.length ? artifacts.map((item) => `<code>${escapeHtml(item.path)}</code>`).join('') : '无'}</div>
    </div>`;
  }
  async function openTaskCompare() {
    try {
      const data = await api('/api/agent/tasks');
      const rows = data.tasks || [];
      if (rows.length < 2) { toast('至少要有两个任务才能对比'); return; }
      const options = rows.map((task) => `<option value="${escapeHtml(task.id)}">${escapeHtml(String(task.goal || task.id).slice(0, 60))} · ${escapeHtml(agentStatusText(task.status))}</option>`).join('');
      const box = openModal(`
        <div class="modal-head"><div><h2>任务对比</h2></div><button class="modal-close" data-close>×</button></div>
        <p class="modal-desc">选两个任务，并排看结果、步数和产物。</p>
        <div class="task-compare-tools">
          <select id="compareA">${options}</select>
          <span>对比</span>
          <select id="compareB">${options}</select>
          <button class="button small" id="compareRunBtn">开始对比</button>
          <button class="button small" id="compareExportBtn">导出对比</button>
        </div>
        <div id="compareResult"></div>`);
      const selectB = $('#compareB', box);
      if (selectB && selectB.options.length > 1) selectB.selectedIndex = 1;
      $('#compareRunBtn', box).addEventListener('click', async () => {
        const a = $('#compareA', box).value;
        const b = $('#compareB', box).value;
        if (a === b) { toast('选两个不同的任务'); return; }
        try {
          const [left, right] = await Promise.all([
            api('/api/agent/tasks/' + encodeURIComponent(a)),
            api('/api/agent/tasks/' + encodeURIComponent(b)),
          ]);
          $('#compareResult', box).innerHTML = `<div class="task-compare-grid">${taskCompareCard(left.task)}${taskCompareCard(right.task)}</div>`;
        } catch (error) {
          toast('对比失败：' + error.message);
        }
      });
      $('#compareExportBtn', box).addEventListener('click', async () => {
        const a = $('#compareA', box).value;
        const b = $('#compareB', box).value;
        if (a === b) { toast('选两个不同的任务'); return; }
        try {
          const data = await api(`/api/agent/tasks/compare?ids=${encodeURIComponent(a)},${encodeURIComponent(b)}`);
          const blob = new Blob([data.markdown || ''], { type: 'text/markdown;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = 'agent-compare.md';
          document.body.appendChild(link);
          link.click();
          link.remove();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
        } catch (error) {
          toast('导出对比失败：' + error.message);
        }
      });
    } catch (error) {
      toast('读取任务失败：' + error.message);
    }
  }
  function simpleLineDiff(oldText, newText) {
    const a = String(oldText || '').split(/\r?\n/);
    const b = String(newText || '').split(/\r?\n/);
    if (a.length * b.length > 20000) {
      return [{ type: 'del', text: a.join('\n') }, { type: 'add', text: b.join('\n') }];
    }
    const dp = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i -= 1) {
      for (let j = b.length - 1; j >= 0; j -= 1) {
        dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const rows = [];
    let i = 0;
    let j = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { rows.push({ type: 'same', text: a[i] }); i += 1; j += 1; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) { rows.push({ type: 'del', text: a[i] }); i += 1; }
      else { rows.push({ type: 'add', text: b[j] }); j += 1; }
    }
    while (i < a.length) { rows.push({ type: 'del', text: a[i] }); i += 1; }
    while (j < b.length) { rows.push({ type: 'add', text: b[j] }); j += 1; }
    return rows;
  }
  function openAnswerDiff(oldText, newText) {
    const rows = simpleLineDiff(oldText, newText);
    const body = rows.map((row) => `<div class="agent-diff-line ${row.type}">${row.type === 'add' ? '+' : row.type === 'del' ? '-' : ' '} ${escapeHtml(row.text)}</div>`).join('');
    openModal(`
      <div class="modal-head"><div><h2>旧结果 / 当前结果</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">红色是旧版有、当前没有；绿色是当前新增。</p>
      <div class="agent-diff">${body || '<div class="agent-diff-line same">两边没有文字差异。</div>'}</div>`);
  }
  async function refreshArchiveRows(box) {
    const query = $('#archiveQuery', box) ? $('#archiveQuery', box).value : '';
    const from = $('#archiveFrom', box) ? $('#archiveFrom', box).value : '';
    const to = $('#archiveTo', box) ? $('#archiveTo', box).value : '';
    const params = new URLSearchParams();
    if (query) params.set('q', query);
    if (from) params.set('from', from);
    if (to) params.set('to', to);
    const data = await api('/api/agent/tasks/archive' + (params.toString() ? '?' + params.toString() : ''));
    const rows = data.tasks || [];
    const list = $('#archiveList', box);
    if (!list) return;
    list.innerHTML = rows.length ? rows.map((task) => `
      <div class="archive-row">
        <div class="archive-main"><strong>${escapeHtml(task.goal || task.id)}</strong><span>${escapeHtml(agentStatusText(task.status))} · ${task.createdAt ? relTime(task.createdAt) : ''} · ${escapeHtml(task.archiveFile || '')}</span></div>
        <button class="button small" data-restore-id="${escapeHtml(task.id)}">恢复</button>
      </div>`).join('') : '<div class="agent-empty">没有匹配的归档任务。</div>';
    list.querySelectorAll('[data-restore-id]').forEach((button) => {
      button.addEventListener('click', async () => {
        try {
          await api(`/api/agent/tasks/archive/${encodeURIComponent(button.getAttribute('data-restore-id'))}/restore`, { method: 'POST' });
          toast('任务已恢复');
          closeModal();
          loadAgentHistory();
        } catch (error) {
          toast('恢复失败：' + error.message);
        }
      });
    });
    const count = $('#archiveCount', box);
    if (count) count.textContent = `${rows.length} 条`;
  }
  async function openAgentArchive() {
    try {
      const box = openModal(`
        <div class="modal-head"><div><h2>任务归档</h2></div><button class="modal-close" data-close>×</button></div>
        <p class="modal-desc">已归档的任务不会出现在最近任务里；恢复后会回到列表。</p>
        <div class="archive-tools">
          <input id="archiveQuery" type="search" placeholder="搜目标或编号" />
          <input id="archiveFrom" type="date" title="开始日期" />
          <input id="archiveTo" type="date" title="结束日期" />
          <button class="button small" id="archiveFilterBtn">筛选</button>
          <span id="archiveCount"></span>
        </div>
        <div class="archive-list" id="archiveList"></div>`);
      const apply = () => refreshArchiveRows(box).catch((error) => toast('筛选失败：' + error.message));
      const filter = $('#archiveFilterBtn', box);
      if (filter) filter.addEventListener('click', apply);
      const query = $('#archiveQuery', box);
      if (query) {
        let timer = null;
        query.addEventListener('input', () => {
          clearTimeout(timer);
          timer = setTimeout(apply, 250);
        });
      }
      await refreshArchiveRows(box);
    } catch (error) {
      toast('读取归档失败：' + error.message);
    }
  }
  async function archiveAgentTask() {
    const task = state.agentTask;
    if (!task) return;
    try {
      await api(`/api/agent/tasks/${encodeURIComponent(task.id)}/archive`, { method: 'POST' });
      state.agentTask = null;
      toast('任务已归档');
      renderAgentCurrent();
      loadAgentHistory();
    } catch (error) {
      toast('归档失败：' + error.message);
    }
  }
  function renderAgentCurrent() {
    const box = $('#agentCurrent');
    if (!box) return;
    const task = state.agentTask;
    if (!task) {
      box.replaceChildren();
      setAgentBusy(false);
      return;
    }
    const running = ['queued', 'scheduled', 'running'].includes(task.status);
    const stateInfo = task.state || {};
    const round = Number(stateInfo.round) || 0;
    const resumeCount = Number(stateInfo.resumeCount) || 0;
    const checkpoint = stateInfo.checkpointAt || task.updatedAt;
    const plan = Array.isArray(task.plan) ? task.plan : [];
    const planDone = plan.filter((item) => item.status === 'done' || item.status === 'skipped').length;
    const planText = plan.length ? `计划 ${planDone}/${plan.length}` : '';
    const autoText = task.autoContinueOnLimit ? `自动续跑 ${Number(task.limitContinueCount) || 0}/2` : '';
    const progress = plan.length ? Math.round((planDone / plan.length) * 100) : 0;
    const stateHtml = `<div class="agent-state"><span>第 ${round + 1} 轮</span>${resumeCount ? `<span>恢复 ${resumeCount} 次</span>` : ''}${planText ? `<span>${planText}</span>` : ''}${autoText ? `<span>${autoText}</span>` : ''}${checkpoint ? `<span>检查点 ${relTime(checkpoint)}</span>` : ''}</div>${plan.length ? `<div class="agent-progress"><span style="width:${progress}%"></span></div>` : ''}`;
    const steps = (task.steps || []).map((step) => {
      if (step.type === 'thought') {
        return `<div class="agent-step thought"><span class="step-dot"></span><div class="step-main">${escapeHtml(step.text || '')}</div></div>`;
      }
      if (step.type === 'error') {
        return `<div class="agent-step error"><span class="step-dot"></span><div class="step-main">${escapeHtml(step.text || '')}</div></div>`;
      }
      const args = step.args && Object.keys(step.args).length ? JSON.stringify(step.args, null, 2) : '';
      const detail = step.detail ? String(step.detail) : '';
      return `<details class="agent-step tool"><summary><span class="step-dot"></span><span class="step-main">${escapeHtml(step.label || step.name || '调用工具')}</span></summary>${args ? `<pre class="agent-step-detail">${escapeHtml(args)}</pre>` : ''}${detail ? `<pre class="agent-step-detail result">${escapeHtml(detail)}</pre>` : ''}</details>`;
    }).join('');
    const canContinue = ['stopped', 'error', 'cancelled', 'interrupted'].includes(task.status);
    const answer = !running && task.answer ? `<div class="agent-answer">${escapeHtml(task.answer)}</div>` : '';
    const artifacts = Array.isArray(task.artifacts) ? task.artifacts : [];
    const artifactHtml = artifacts.length
      ? `<div class="agent-artifacts"><div class="agent-artifacts-title">产物 ${artifacts.length} 个（点路径复制）</div>${artifacts.map((item) => `<button type="button" class="agent-artifact" data-copy-path="${escapeHtml(item.path)}">${escapeHtml(item.path)}</button>`).join('')}</div>`
      : '';
    const failureHtml = task.lastFailureEvidence && ['error', 'stopped'].includes(task.status)
      ? `<div class="agent-error">最近失败：${escapeHtml(String(task.lastFailureEvidence).slice(0, 500))}</div>`
      : '';
    const answerHistory = Array.isArray(task.answerHistory) ? task.answerHistory : [];
    const historyHtml = answerHistory.length
      ? `<details class="agent-answer-history"><summary>历史结果 ${answerHistory.length} 条</summary>${answerHistory.map((item, index) => `<div class="agent-answer-history-item"><span>${escapeHtml(item.status || '')} · ${item.at ? relTime(item.at) : ''}</span><button class="button small" data-diff-index="${index}">对比当前</button><pre>${escapeHtml(String(item.answer || '').slice(0, 2000))}</pre></div>`).join('')}</details>`
      : '';
    box.innerHTML = `
      <div class="agent-task">
        <div class="agent-task-head">
          <span class="agent-status ${agentStatusClass(task.status)}">${escapeHtml(agentStatusText(task.status))}</span>
          <span class="agent-time">${relTime(task.createdAt)}${task.updatedAt ? ' · 更新 ' + relTime(task.updatedAt) : ''}</span>
        </div>
        <h3 class="agent-goal">${escapeHtml(task.goal)}</h3>
        ${stateHtml}
        ${failureHtml}
        ${answer}
        ${artifactHtml}
        ${running ? `<div class="agent-steps">${steps || '等待执行…'}</div>` : steps ? `<details class="agent-step-log"><summary>执行记录（${task.steps.length} 步）</summary><div class="agent-steps">${steps}</div></details>` : ''}
        ${historyHtml}
        <div class="agent-actions">${running ? '<button class="button danger small" id="agentCancelBtn">停止</button>' : ''}${canContinue ? '<button class="button small" id="agentContinueBtn">继续</button>' : ''}${(task.steps || []).length ? '<button class="button small" id="agentReplayBtn">回放</button>' : ''}<button class="button small" id="agentExportBtn">导出</button>${answerHistory.length ? '<button class="button small" id="agentExportDiffBtn">导出对比</button>' : ''}${!running ? '<button class="button small" id="agentArchiveBtn">归档</button>' : ''}</div>
      </div>`;
    setAgentBusy(running);
    box.querySelectorAll('[data-copy-path]').forEach((item) => {
      item.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(item.getAttribute('data-copy-path') || '');
          toast('路径已复制');
        } catch (error) {
          toast('复制失败');
        }
      });
    });
    box.querySelectorAll('[data-diff-index]').forEach((button) => {
      button.addEventListener('click', () => {
        const index = Number(button.getAttribute('data-diff-index'));
        const item = answerHistory[index];
        if (item) openAnswerDiff(item.answer, task.answer || '');
      });
    });
    const cancel = $('#agentCancelBtn');
    if (cancel) cancel.addEventListener('click', cancelAgentTask);
    const again = $('#agentContinueBtn');
    if (again) again.addEventListener('click', continueAgentTask);
    const replay = $('#agentReplayBtn');
    if (replay) replay.addEventListener('click', openAgentReplay);
    const exportBtn = $('#agentExportBtn');
    if (exportBtn) exportBtn.addEventListener('click', exportAgentTask);
    const archiveBtn = $('#agentArchiveBtn');
    if (archiveBtn) archiveBtn.addEventListener('click', archiveAgentTask);
    const exportDiffBtn = $('#agentExportDiffBtn');
    if (exportDiffBtn) exportDiffBtn.addEventListener('click', exportAgentDiff);
  }
  async function loadAgentTask(id) {
    try {
      const data = await api('/api/agent/tasks/' + encodeURIComponent(id));
      state.agentTask = data.task;
      renderAgentCurrent();
      if (['queued', 'running'].includes(data.task.status)) pollAgent(id);
    } catch (error) {
      toast('加载任务失败：' + error.message);
    }
  }
  function renderAgentImages() {
    const box = $('#agentImagePreview');
    if (!box) return;
    box.innerHTML = state.agentImages.map((image, index) => `
      <div class="agent-image-thumb">
        <img src="${image.dataUrl}" alt="待发送图片" />
        <button type="button" data-agent-remove-image="${index}" title="移除">×</button>
      </div>`).join('');
    $$('[data-agent-remove-image]').forEach((button) => button.addEventListener('click', () => {
      state.agentImages.splice(Number(button.dataset.agentRemoveImage), 1);
      renderAgentImages();
    }));
  }
  async function addAgentImages(files) {
    const list = Array.from(files || []).filter((file) => file && /^image\//.test(file.type));
    if (!list.length) return;
    const room = 3 - state.agentImages.length;
    if (room <= 0) { toast('一次最多发 3 张图片'); return; }
    try {
      const images = await Promise.all(list.slice(0, room).map(compressChatImage));
      state.agentImages.push(...images);
      renderAgentImages();
    } catch (error) { toast('图片读取失败：' + error.message); }
  }
  async function startAgentTask(runAt) {
    const input = $('#agentGoal');
    const typed = input ? input.value.trim() : '';
    const images = state.agentImages.slice();
    const goal = typed || (images.length ? '请看这些图片，告诉我里面的内容或问题。' : '');
    if (!goal) { toast('先写一个任务目标'); return; }
    if (state.agentTask && ['queued', 'running'].includes(state.agentTask.status)) { toast('先等当前任务结束或停止'); return; }
    setAgentBusy(true);
    let uploaded = [];
    try {
      if (images.length) {
        for (const image of images) {
          const data = await api('/api/chat/upload', {
            method: 'POST',
            body: JSON.stringify({ dataUrl: image.dataUrl, name: image.name }),
          });
          uploaded.push({ url: data.url, name: image.name });
        }
      }
      const body = { goal, images: uploaded };
      const longTask = $('#agentLongTask');
      if (longTask && longTask.checked) body.autoContinueOnLimit = true;
      if (runAt) body.runAt = runAt;
      const data = await api('/api/agent/tasks', { method: 'POST', body: JSON.stringify(body) });
      state.agentTask = data.task;
      state.agentImages = [];
      renderAgentImages();
      if (input) input.value = '';
      renderAgentCurrent();
      loadAgentHistory();
      if (data.task.status === 'scheduled') {
        setAgentBusy(false);
        toast('已排期');
        return;
      }
      pollAgent(data.task.id);
    } catch (error) {
      setAgentBusy(false);
      toast('启动失败：' + error.message);
    }
  }
  function pollAgent(id) {
    if (state.agentPolling) clearInterval(state.agentPolling);
    state.agentPolling = setInterval(async () => {
      try {
        const data = await api('/api/agent/tasks/' + encodeURIComponent(id));
        if (!state.agentTask || state.agentTask.id !== id) return;
        state.agentTask = data.task;
        renderAgentCurrent();
        if (!['queued', 'running'].includes(data.task.status)) {
          clearInterval(state.agentPolling);
          state.agentPolling = null;
          loadAgentHistory();
        }
      } catch (error) { /* ignore polling errors */ }
    }, 1200);
  }
  async function cancelAgentTask() {
    if (!state.agentTask) return;
    try {
      const data = await api('/api/agent/tasks/' + encodeURIComponent(state.agentTask.id) + '/cancel', { method: 'POST', body: '{}' });
      state.agentTask = data.task || state.agentTask;
      renderAgentCurrent();
    } catch (error) { toast('停止失败：' + error.message); }
  }
  async function continueAgentTask() {
    if (!state.agentTask) return;
    try {
      const data = await api('/api/agent/tasks/' + encodeURIComponent(state.agentTask.id) + '/continue', { method: 'POST', body: '{}' });
      state.agentTask = data.task || state.agentTask;
      renderAgentCurrent();
      pollAgent(state.agentTask.id);
    } catch (error) { toast('继续失败：' + error.message); }
  }
  async function exportAgentDiff() {
    if (!state.agentTask) return;
    try {
      const data = await api('/api/agent/tasks/' + encodeURIComponent(state.agentTask.id) + '/export-diff');
      const blob = new Blob([data.markdown || ''], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'agent-diff-' + state.agentTask.id + '.md';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (error) { toast('导出对比失败：' + error.message); }
  }
  async function exportAgentTask() {
    if (!state.agentTask) return;
    try {
      const data = await api('/api/agent/tasks/' + encodeURIComponent(state.agentTask.id) + '/export');
      const blob = new Blob([data.markdown || ''], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'agent-task-' + state.agentTask.id + '.md';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (error) { toast('导出失败：' + error.message); }
  }
  async function openAgentMemory() {
    let current = '';
    try {
      const data = await api('/api/agent/memory');
      current = data.text || '';
    } catch (error) { /* ignore */ }
    const box = openModal(`
      <div class="modal-head"><div><h2>本地 Agent 记忆</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">这里写的偏好和规则，会在每次 Agent 任务开始时加载。只保存在本机。</p>
      <div class="field"><textarea id="agentMemoryText" rows="10" placeholder="例如：回答先给结论；文件默认放到工作区；不要动某个目录。">${escapeHtml(current)}</textarea></div>
      <div class="modal-actions"><button class="button small" id="agentMemoryClear">清空</button><button class="button primary" id="agentMemorySave">保存</button></div>`, 'narrow');
    box.querySelector('#agentMemorySave').addEventListener('click', async () => {
      try {
        const text = box.querySelector('#agentMemoryText').value;
        await api('/api/agent/memory', { method: 'PUT', body: JSON.stringify({ text }) });
        closeModal();
        toast('记忆已保存');
      } catch (error) { toast('保存失败：' + error.message); }
    });
    box.querySelector('#agentMemoryClear').addEventListener('click', async () => {
      try {
        await api('/api/agent/memory', { method: 'DELETE' });
        closeModal();
        toast('记忆已清空');
      } catch (error) { toast('清空失败：' + error.message); }
    });
  }

  function openAgentReplay() {
    const task = state.agentTask;    if (!task) return;
    const steps = (task.steps || []).filter((step) => step.type !== 'thought' || step.text);
    if (!steps.length) { toast('这个任务还没有步骤'); return; }
    let index = 0;
    let timer = null;
    const box = openModal(`
      <div class="modal-head"><div><h2>任务回放</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">${escapeHtml(task.goal)}</p>
      <div class="replay-list" id="replayList"></div>
      <div class="replay-controls">
        <button class="button small" id="replayPrev">上一步</button>
        <button class="button small" id="replayPlay">播放</button>
        <button class="button small" id="replayNext">下一步</button>
        <span class="replay-count" id="replayCount"></span>
      </div>`, 'replay');
    const list = box.querySelector('#replayList');
    const count = box.querySelector('#replayCount');
    const play = box.querySelector('#replayPlay');
    const render = () => {
      list.innerHTML = steps.map((step, stepIndex) => {
        const label = step.type === 'tool'
          ? `${step.label || step.name || '工具'}`
          : String(step.text || step.type || '').slice(0, 240);
        const time = step.time ? new Date(step.time).toLocaleTimeString('zh-CN', { hour12: false }) : '';
        return `<button class="replay-step ${stepIndex === index ? 'active' : ''}" data-replay-index="${stepIndex}">
          <span class="replay-index">${stepIndex + 1}</span>
          <span class="replay-text">${escapeHtml(label)}</span>
          <span class="replay-time">${escapeHtml(time)}</span>
        </button>`;
      }).join('');
      count.textContent = `${index + 1} / ${steps.length}`;
      const active = list.querySelector('.replay-step.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = null;
      if (play) play.textContent = '播放';
    };
    const move = (delta) => {
      index = Math.max(0, Math.min(steps.length - 1, index + delta));
      render();
    };
    list.addEventListener('click', (event) => {
      const row = event.target.closest('[data-replay-index]');
      if (row) { index = Number(row.dataset.replayIndex); render(); }
    });
    box.querySelector('#replayPrev').addEventListener('click', () => move(-1));
    box.querySelector('#replayNext').addEventListener('click', () => move(1));
    play.addEventListener('click', () => {
      if (timer) { stop(); return; }
      if (index >= steps.length - 1) index = 0;
      play.textContent = '停止';
      render();
      timer = setInterval(() => {
        if (index >= steps.length - 1) { stop(); return; }
        index += 1;
        render();
      }, 900);
    });
    box.querySelector('.modal-close').addEventListener('click', stop);
    render();
  }
  function setAgentBusy(busy) {
    const button = $('#agentRunBtn');
    if (!button) return;
    button.disabled = busy;
    button.textContent = busy ? '执行中…' : '开始执行';
  }
  function bindAgent() {
    const run = $('#agentRunBtn');
    if (run) run.addEventListener('click', () => startAgentTask());
    const productRefresh = $('#agentProductRefresh');
    if (productRefresh) productRefresh.addEventListener('click', loadAgentProduct);
    const brainToggle = $('#agentBrainToggle');
    if (brainToggle) brainToggle.addEventListener('click', toggleAgentBrain);
    const brainReset = $('#agentBrainReset');
    if (brainReset) brainReset.addEventListener('click', resetAgentBrainSession);
    const historySearch = $('#agentHistorySearch');
    if (historySearch) historySearch.addEventListener('input', () => {
      state.agentHistoryQuery = historySearch.value;
      renderAgentHistory();
    });
    const historyStatus = $('#agentHistoryStatus');
    if (historyStatus) historyStatus.addEventListener('change', () => {
      state.agentHistoryStatus = historyStatus.value;
      renderAgentHistory();
    });
    const archiveView = $('#agentArchiveViewBtn');
    if (archiveView) archiveView.addEventListener('click', openAgentArchive);
    const compareView = $('#agentCompareBtn');
    if (compareView) compareView.addEventListener('click', openTaskCompare);
    const scheduleBtn = $('#agentScheduleBtn');
    const scheduleInput = $('#agentScheduleAt');
    if (scheduleBtn && scheduleInput) {
      scheduleBtn.addEventListener('click', () => {
        if (!scheduleInput.value) { toast('先选一个时间'); return; }
        const when = new Date(scheduleInput.value);
        if (Number.isNaN(when.getTime())) { toast('时间格式不对'); return; }
        if (when.getTime() <= Date.now() + 1000) { toast('排期时间要晚于现在'); return; }
        startAgentTask(when.toISOString());
      });
    }
    const input = $('#agentGoal');
    if (input) {
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          startAgentTask();
        }
      });
      input.addEventListener('paste', (event) => {
        const files = event.clipboardData && event.clipboardData.files;
        if (files && files.length) addAgentImages(files);
      });
      input.addEventListener('dragover', (event) => event.preventDefault());
      input.addEventListener('drop', (event) => {
        event.preventDefault();
        if (event.dataTransfer && event.dataTransfer.files) addAgentImages(event.dataTransfer.files);
      });
    }
    const addImageBtn = $('#agentAddImageBtn');
    const imageInput = $('#agentImageInput');
    if (addImageBtn && imageInput) {
      addImageBtn.addEventListener('click', () => imageInput.click());
      imageInput.addEventListener('change', () => {
        addAgentImages(imageInput.files);
        imageInput.value = '';
      });
    }
    renderAgentImages();
    $$('[data-agent-example]').forEach((button) => button.addEventListener('click', () => {
      if (input) {
        input.value = button.dataset.agentExample;
        input.focus();
      }
    }));
    const history = $('#agentHistory');
    if (history) {
      history.addEventListener('click', (event) => {
        const row = event.target.closest('[data-agent-id]');
        if (row) loadAgentTask(row.dataset.agentId);
      });
    }
  }

  /* ------------------------------------------------------------ 顶栏 */

  function settingsButton() {
    const settings = state.settings || {};
    const label = !settings.key ? 'API 未配置' : !settings.enabled ? 'API 未启用' : 'API 已配置';
    return `<button class="button connection-button" id="settingsBtn" title="${label}" aria-label="接口设置，${label}">${icon('settings', 16)} 接口设置<span class="connection-dot ${settings.key && settings.enabled ? 'ready' : ''}" aria-hidden="true"></span></button>`;
  }

  function renderTopbar() {
    const center = $('#topbarCenter');
    const actions = $('#topbarActions');
    const builder = state.view === 'builder' && state.flow;
    const page = ({ desk: '工作台', flows: '工作流库', tools: '工具与能力', agent: '本地 Agent' })[state.view] || '';
    center.innerHTML = builder
      ? `<nav class="crumbs" aria-label="当前位置"><button class="crumb-link" id="crumbLibrary">工作流库</button><span class="sep">/</span><span class="current" aria-current="page">${escapeHtml(state.flow.name || '未命名流程')}</span></nav>`
      : `<nav class="crumbs" aria-label="当前位置"><span class="crumb-root">工作区</span><span class="sep">/</span><span class="current" aria-current="page">${page}</span></nav>`;
    if ($('#crumbLibrary')) $('#crumbLibrary').onclick = openFlowLibrary;
    if (builder) {
      actions.innerHTML = `
        <button class="button small" id="templateBtn">模板</button>
        <button class="button small" id="saveBtn">${icon('save', 14)} 保存</button>
        <button class="button small" id="versionsBtn">版本</button>
        <button class="button primary small" id="runBtn">▶ 试跑</button>`;
      $('#versionsBtn').addEventListener('click', openVersions);
      $('#templateBtn').addEventListener('click', openTemplates);
      $('#saveBtn').addEventListener('click', saveFlow);
      $('#runBtn').addEventListener('click', () => openRunPicker());
      return;
    }
    if (state.view === 'agent') {

      actions.innerHTML = '';
      return;
    }
    if (['desk','flows','tools'].includes(state.view)) {
      actions.innerHTML = settingsButton();
      $('#settingsBtn').onclick = openSettings;
      return;
    }
  }

  /* ------------------------------------------------------------ 路由 */

  function goHome() {
    if (state.dirty && !confirm('当前流程还有未保存的修改，确定离开吗？')) return;
    state.flow = null;
    state.run = null;
    state.dirty = false;
    state.selectedNodeId = null;
    state.selectedEdgeId = null;
    state.view = 'desk';
    if (state.agentPolling) { clearInterval(state.agentPolling); state.agentPolling = null; }
    if (location.hash === '#/') route();
    else location.hash = '#/';
  }

  function flowPreview(flow) {
    const nodes = flow.nodes || [];
    if (!nodes.length) return '';
    const w = 176, h = 100;
    const positions = new Map(nodes.map((node, i) => [node.id, {
      x: Number.isFinite(node.x) ? node.x : i * NODE_W,
      y: Number.isFinite(node.y) ? node.y : 0,
    }]));
    const points = Array.from(positions.values());
    const xs = points.map(p => p.x), ys = points.map(p => p.y);
    const left = Math.min(...xs), top = Math.min(...ys);
    const width = Math.max(...xs) - left + w + 20, height = Math.max(...ys) - top + h + 20;
    const edges = (flow.edges || []).map(edge => {
      const a = positions.get(edge.from), b = positions.get(edge.to);
      if (!a || !b) return '';
      const start = a.x + w, end = b.x, bend = Math.max(24, Math.abs(end - start) / 2);
      return `<path class="preview-edge" d="M ${start} ${a.y+h/2} C ${start+bend} ${a.y+h/2} ${end-bend} ${b.y+h/2} ${end} ${b.y+h/2}"/>`;
    }).join('');
    const blocks = nodes.map(node => {
      const p = positions.get(node.id), spec = state.byType[node.type] || {};
      const name = node.title || spec.name || node.type || '节点';
      const short = Array.from(name);
      return `<g transform="translate(${p.x} ${p.y})"><title>${escapeHtml(name)}</title>
        <rect class="preview-node" width="${w}" height="${h}" rx="16"/>
        <g transform="translate(72 14)">${icon(spec.icon, 32, 1.6)}</g>
        <text x="88" y="78" text-anchor="middle">${escapeHtml(short.length > 7 ? short.slice(0, 6).join('') + '…' : name)}</text>
      </g>`;
    }).join('');
    return `<svg class="flow-preview" role="img" aria-label="流程结构预览，${nodes.length} 个节点" viewBox="${left-10} ${top-10} ${width} ${height}">${edges}${blocks}</svg>`;
  }

  /* 工作台（2026-12-01 改版）：所有工作流铺开 → 单击看最近结果（再点标题收起）→ 结果双击看详情 */
  const TONE_LABEL = { ok: '正常', bad: '有问题', warn: '待核', muted: '—' };
  let deskOpen = null;
  let deskTimer = null;

  let deskSortable = null;
  async function renderDesk() {
    $('#deskCreate').classList.add('hidden');   // 新建流程统一在工作流库里做，工作台只放入口
    const grid = $('#deskFlows');
    let data;
    try { data = await api('/api/desk'); } catch (error) {
      grid.innerHTML = `<div class="recent-empty" role="alert">加载失败：${escapeHtml(error.message)}。请确认本地服务在运行。</div>`;
      return;
    }
    const list = data.workflows || [];
    grid.innerHTML = list.map((wf) => `<button class="wf-card wf-${wf.kind}" data-wf="${escapeHtml(wf.id)}">
        <span class="wf-icon">${icon(wf.kind === 'chushen' ? 'shield' : wf.kind === 'autopay' ? 'clock' : wf.kind === 'finbot' ? 'bot' : 'layers', 20)}</span>
        <span class="wf-name">${escapeHtml(wf.name)}</span>
        <span class="wf-desc">${escapeHtml(wf.desc || '')}</span>
        <span class="wf-foot">${deskFoot(wf)}${wf.lastAt ? `<span class="wf-time">${escapeHtml(relTime(wf.lastAt))}</span>` : ''}</span>
      </button>`).join('') || `<div class="desk-empty">${icon('layers', 22, 1.5)}<span>工作台是空的：到「工作流库」里右键一个工作流 →「添加到工作台」</span></div>`;
    $$('.wf-switch', grid).forEach((sw) => {
      sw.onclick = async (event) => {
        event.stopPropagation();
        const on = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', String(on));   // 先动起来，再保存
        sw.querySelector('.wf-switch-text').textContent = on ? '开' : '关';
        const wfId = sw.closest('.wf-card').dataset.wf;
        const url = { finbot: '/api/finbot', chushen: '/api/chushen/auto' }[wfId] || '/api/autopay';
        const tip = {
          finbot: on ? '财务查询已打开' : '财务查询已关闭（同事发来会收到“暂时关了”）',
          chushen: on ? '自动初审已打开：每 10 分钟看一次初审列表，新案自动跑、7 项齐了自动登记台账' : '自动初审已关闭',
        }[wfId] || (on ? '值守已打开：每 5 分钟查一次' : '值守已关闭');
        try { await api(url, { method: 'POST', body: JSON.stringify({ enabled: on }) }); toast(tip); }
        catch (error) { toast(error.message); sw.setAttribute('aria-checked', String(!on)); }
      };
    });
    $$('.wf-card', grid).forEach((btn) => {
      const wf = list.find((w) => w.id === btn.dataset.wf);
      btn.onclick = () => openDeskResults(wf);
      btn.addEventListener('contextmenu', (event) => showContextMenu(event, wf.name, deskMenuItems(wf)));
    });
    // 拖动排序（SortableJS，网格自动对齐）；松手即保存顺序
    if (deskSortable) { deskSortable.destroy(); deskSortable = null; }
    if (window.Sortable && list.length > 1) {
      deskSortable = window.Sortable.create(grid, {
        animation: 160, draggable: '.wf-card', filter: '.wf-switch', preventOnFilter: false, ghostClass: 'wf-ghost', chosenClass: 'wf-chosen', forceFallback: true, fallbackTolerance: 6,
        onEnd: async () => {
          const order = $$('.wf-card', grid).map((el) => el.dataset.wf);
          try { await api('/api/desk/layout', { method: 'POST', body: JSON.stringify({ order }) }); } catch (error) { toast(error.message); }
        },
      });
    }
    startChushenLive();
    if (deskOpen) {
      const again = list.find((w) => w.id === deskOpen.id);
      if (again) openDeskResults(again); else closeDeskResults();
    }
  }

  // 075：自动初审卡片实时刷新——每 5 秒问一次，只改「正在审哪件/到哪一步」、计数和时间，不重画整张卡（不打断拖动、开关）
  let chushenLiveTimer = null;
  function startChushenLive() {
    clearInterval(chushenLiveTimer);
    const tick = async () => {
      const card = document.querySelector('.wf-card[data-wf="chushen"]');
      if (!card || !card.isConnected || card.closest('.hidden') || document.hidden) return;
      let r;
      try { r = await api('/api/chushen/live'); } catch (e) { return; }
      const line = card.querySelector('.wf-current-case');
      if (line) { line.textContent = r.currentCase || ''; line.classList.toggle('is-running', /^正在审/.test(r.currentCase || '')); }
      const chips = card.querySelector('.wf-stats');
      if (chips && r.stats) chips.innerHTML = r.stats.map((x) => `<span class="wf-chip tone-${x.tone}">${escapeHtml(x.label)}</span>`).join('');
      const tm = card.querySelector('.wf-time');
      if (tm && r.lastAt) tm.textContent = relTime(r.lastAt);
    };
    chushenLiveTimer = setInterval(tick, 5000);
  }

  // 卡片左下角：值守类是开关；有统计的显示彩色计数；其余显示简短状态（没有就空着）
  function deskFoot(wf) {
    // 「通过 N」下面补一行当前处理的案件号；整体字号调小（2026-12-02 用户要求）
    const caseLine = wf.currentCase || wf.kind === 'chushen' ? `<span class="wf-current-case${/^正在审/.test(wf.currentCase || '') ? ' is-running' : ''}">${escapeHtml(wf.currentCase || '')}</span>` : '';
    if (wf.toggle) {
      // 值守类：开关 + 状态小标签（比如财务机器人在不在线）
      const extra = wf.stats && wf.stats.length ? `<span class="wf-stats wf-stats-sm">${wf.stats.map((x) => `<span class="wf-chip tone-${x.tone}">${escapeHtml(x.label)}</span>`).join('')}</span>` : '';
      return `<span class="wf-foot-left"><span class="wf-switch" role="switch" tabindex="0" aria-checked="${wf.on ? 'true' : 'false'}" title="值守开关"><span class="wf-switch-text">${wf.on ? '开' : '关'}</span><span class="wf-switch-knob"></span></span>${extra}${caseLine}</span>`;
    }
    if (wf.stats && wf.stats.length) return `<span class="wf-stats wf-stats-sm">${wf.stats.map((x) => `<span class="wf-chip tone-${x.tone}">${escapeHtml(x.label)}</span>`).join('')}</span>${caseLine}`;
    return wf.badge ? `<span class="wf-badge">${escapeHtml(wf.badge)}</span>` : '<span></span>';
  }

  // 工作台卡片右键：只放跟这张卡有关的操作
  function deskMenuItems(wf) {
    const items = [{ label: '查看结果', onClick: () => openDeskResults(wf) }];
    if (wf.kind === 'autopay') {
      items.push({ label: '立即跑一次', onClick: async () => { try { const r = await api('/api/autopay/run', { method: 'POST', body: '{}' }); toast(r.msg || '已排上'); } catch (e) { toast(e.message); } } });
      items.push({ label: wf.on ? '暂停自动' : '开启自动', onClick: async () => { try { await api('/api/autopay', { method: 'POST', body: JSON.stringify({ enabled: !wf.on }) }); renderDesk(); } catch (e) { toast(e.message); } } });
    }
    if (wf.kind === 'chushen') {
      items.push({ label: '立即跑一轮', onClick: async () => { try { const r = await api('/api/chushen/run', { method: 'POST', body: '{}' }); toast(r.msg || '已排上'); } catch (e) { toast(e.message); } } });
    }
    if (wf.kind === 'flow') items.push({ label: '编辑流程', onClick: () => openFlow(wf.id) });
    items.push({ label: '改名', onClick: () => renameDeskItem(wf) });
    items.push({ label: '从工作台移出', danger: true, onClick: () => setDeskPinned(wf, false) });
    return items;
  }
  async function renameDeskItem(wf) {
    const name = prompt('新的名字：', wf.name);
    if (!name || !name.trim() || name.trim() === wf.name) return;
    try {
      if (wf.kind === 'flow') await api('/api/flows/' + encodeURIComponent(wf.id), { method: 'PUT', body: JSON.stringify({ name: name.trim() }) });
      else await api('/api/desk/layout', { method: 'POST', body: JSON.stringify({ rename: { id: wf.id, name: name.trim() } }) });
      await reloadBootstrap();
      if (state.view === 'flows') renderFlowLibrary($('#directoryPage')); else renderDesk();
      toast('已改名');
    } catch (e) { toast(e.message); }
  }
  async function setDeskPinned(wf, pinned) {
    try {
      await api('/api/desk/layout', { method: 'POST', body: JSON.stringify(pinned ? { show: wf.id } : { hide: wf.id }) });
      toast(pinned ? `「${wf.name}」已添加到工作台` : `「${wf.name}」已从工作台移出（工作流库里还在，右键可加回）`);
      if (state.view === 'flows') renderFlowLibrary($('#directoryPage')); else { if (deskOpen && deskOpen.id === wf.id) closeDeskResults(); renderDesk(); }
    } catch (e) { toast(e.message); }
  }

  function closeDeskResults() {
    deskOpen = null;
    clearInterval(deskTimer);
    $('#deskResults').classList.add('hidden');
    $('#deskFlows').classList.remove('hidden');
  }

  async function openDeskResults(wf) {
    if (!wf) return;
    deskOpen = wf;
    const box = $('#deskResults');
    $('#deskFlows').classList.add('hidden');
    box.classList.remove('hidden');
    if (wf.kind === 'monthly') return renderMonthly(box, wf);
    const actions = wf.kind === 'autopay'
      ? `<button class="button primary" data-act="run">立即跑一次</button>`
      : wf.kind === 'chushen' ? `<button class="button primary" data-act="csrun">立即跑一轮</button><button class="button" data-act="csclear" title="把列表里现在这些件都清掉（不删结果，点「显示已批阅/已清」还能看到）">清空列表</button><button class="button ghost" data-act="csall"></button><button class="button" data-act="cscmp" title="把你批过的件用新规则再审一遍，看你标的问题改好没有">批注对照</button><button class="button" data-act="csrerun" title="改完规则后，把案池里还在的件整件重跑一遍（重新采集、认图、判断）">案池重跑</button>`
      : wf.kind === 'flow' ? `<button class="button" data-act="edit">打开流程</button>` : '';
    box.innerHTML = `<header class="wf-head" title="再点一下收起，回到工作流列表">
        <span class="wf-back">${icon('arrow-right', 16)}</span>
        <div><h2>${escapeHtml(wf.name)}</h2><p>${escapeHtml(wf.desc || '')}</p></div>
        ${wf.badge ? `<span class="wf-badge ${wf.on === false ? 'off' : ''}">${escapeHtml(wf.badge)}</span>` : ''}
      </header>
      ${wf.kind === 'finbot' ? `<div class="fs-tabs"><button class="fs-tab on" data-tab="log">查询记录</button><button class="fs-tab" data-tab="send">发消息</button><button class="fs-tab" data-tab="members">成员</button></div>` : ''}
      <div class="wf-actions">${actions}<span class="wf-hint">双击一条结果看详情</span></div>
      ${wf.kind === 'chushen' ? '<div class="fs-tabs" id="csCls" title="332：按用户定的五类资料审查标准分的类"></div>' : ''}
      <div class="wf-list" id="deskResultList"><div class="desk-empty">加载中…</div></div>
      <div class="fs-pane hidden" id="fsPane"></div>`;
    $$('.fs-tab', box).forEach((tab) => {
      tab.onclick = (event) => {
        event.stopPropagation();
        $$('.fs-tab', box).forEach((t) => t.classList.toggle('on', t === tab));
        const isLog = tab.dataset.tab === 'log';
        $('#deskResultList').classList.toggle('hidden', !isLog);
        $('.wf-actions', box).classList.toggle('hidden', !isLog);
        $('#fsPane').classList.toggle('hidden', isLog);
        if (tab.dataset.tab === 'send') renderFsSend($('#fsPane'));
        if (tab.dataset.tab === 'members') renderFsMembers($('#fsPane'));
      };
    });
    $('.wf-head', box).onclick = closeDeskResults;
    $$('[data-act]', box).forEach((b) => {
      b.onclick = async (event) => {
        event.stopPropagation();
        const act = b.dataset.act;
        try {
          if (act === 'toggle') { await api('/api/autopay', { method: 'POST', body: JSON.stringify({ enabled: !wf.on }) }); toast(wf.on ? '自动付款已暂停' : '自动付款已开启'); renderDesk(); }
          if (act === 'run') { const r = await api('/api/autopay/run', { method: 'POST', body: '{}' }); toast(r.msg || '已排上'); }
          if (act === 'csrun') { const r = await api('/api/chushen/run', { method: 'POST', body: '{}' }); toast(r.msg || '已排上'); }
          if (act === 'csclear') {
            const keys = $$('#deskResultList .wf-row').map((r) => r.dataset.key);
            if (!keys.length) return toast('列表已经是空的');
            if (!confirm(`把列表里这 ${keys.length} 件清掉？没批阅的也会清掉（结果文件不删，点「显示已批阅/已清」还能找回）`)) return;
            await api('/api/chushen/hide', { method: 'POST', body: JSON.stringify({ cases: keys }) });
            toast(`已清掉 ${keys.length} 件`); await load();
          }
          if (act === 'csrerun') {
            if (!confirm('把案池里还在的件全部重新跑一遍？\n· 会重新进内网采集、认图、判断，一件几分钟，按每轮的件数慢慢跑完\n· 这些件的旧批注（对错、规则批注、图片改过的类型）全部清掉，当新件重新审，跑完重新出现在列表里等你批\n· 旧结果和旧批注都存了一份在本机，不会真丢\n· 已经不在案池（办走了）的件不动')) return;
            const r = await api('/api/chushen/rerun', { method: 'POST', body: '{}' });
            toast(r.n ? `已排上重跑 ${r.n} 件${r.gone ? `（${r.gone} 件已不在案池，没动）` : ''}${r.on ? '，1 分钟内开跑' : '；自动初审开关是关的，打开后才会跑'}` : '案池里没有能重跑的件');
            await load();
          }
          if (act === 'csall') { showAll = !showAll; await load(); }
          if (act === 'cscmp') openRereview();
          if (act === 'edit') openFlow(wf.id);
        } catch (error) { toast(error.message); }
      };
    });
    let showAll = false;
    let clsFilter = '';   // 332：只看某一类（简易意外医疗/普通意外医疗/简易住院医疗/普通住院医疗/重疾/未分类）
    const load = async () => {
      let items = [], hiddenN = 0;
      try { const r = await api('/api/desk/results?id=' + encodeURIComponent(wf.id) + (showAll ? '&all=1' : '')); items = r.items || []; hiddenN = r.hiddenN || 0; } catch (error) { items = []; }
      const listBox = $('#deskResultList');
      if (!listBox || deskOpen !== wf) return;
      const clsBox = $('#csCls', box);
      if (clsBox) {
        const order = ['简易意外医疗', '普通意外医疗', '简易住院医疗', '普通住院医疗', '重疾', '未分类'];
        const n = {}; items.forEach((it) => { if (it.cls) n[it.cls] = (n[it.cls] || 0) + 1; });
        if (clsFilter && !n[clsFilter]) clsFilter = '';
        clsBox.innerHTML = `<button class="fs-tab ${clsFilter ? '' : 'on'}" data-cls="">全部 ${items.length}</button>` +
          order.filter((k) => n[k]).map((k) => `<button class="fs-tab ${clsFilter === k ? 'on' : ''}" data-cls="${k}">${k} ${n[k]}</button>`).join('');
        clsBox.classList.toggle('hidden', !Object.keys(n).length);
        $$('[data-cls]', clsBox).forEach((t) => { t.onclick = (e) => { e.stopPropagation(); clsFilter = t.dataset.cls; load(); }; });
        if (clsFilter) items = items.filter((it) => it.cls === clsFilter);
      }
      const allBtn = $('[data-act="csall"]', box);
      if (allBtn) { allBtn.textContent = showAll ? '只看没批阅的' : `显示已批阅/已清（${hiddenN}）`; allBtn.classList.toggle('hidden', !showAll && !hiddenN); }
      const clrBtn = $('[data-act="csclear"]', box);
      if (clrBtn) clrBtn.classList.toggle('hidden', showAll);
      listBox.innerHTML = items.length ? items.map((it) => `<div class="wf-row tone-${it.tone}" data-key="${escapeHtml(it.key)}" tabindex="0">
          <span class="wf-dot"></span>
          <span class="wf-row-title">${escapeHtml(it.title)}</span>
          <span class="wf-row-sum">${escapeHtml(it.summary || '')}</span>
          ${it.cls ? `<span class="wf-chip">${escapeHtml(it.cls)}</span>` : ''}
          ${it.reviewed ? `<span class="wf-chip tone-ok" title="${it.reviewed === 'wrong' ? '你批的是：结论不对' : '你批的是：结论对'}">✓ 已批阅</span>` : it.level ? `<span class="wf-chip tone-${it.tone}">${escapeHtml(it.level)}</span>` : ''}
          <span class="wf-row-time">${escapeHtml(relTime(it.at))}</span>
        </div>`).join('') : `<div class="desk-empty">${icon('clock', 22, 1.5)}<span>${wf.kind === 'autopay' ? '还没付过件（没件的轮次不记）' : wf.kind === 'chushen' && !showAll ? '都批完了 👍 新跑的件会出现在这里' : '还没有结果'}</span></div>`;
      $$('.wf-row', listBox).forEach((row) => {
        row.ondblclick = () => openDeskDetail(wf, row.dataset.key);
        row.onkeydown = (e) => { if (e.key === 'Enter') openDeskDetail(wf, row.dataset.key); };
      });
    };
    await load();
    clearInterval(deskTimer);
    if (wf.kind === 'autopay') deskTimer = setInterval(load, 30000);
  }

  /* 081 理赔月报海报：选 Excel → 出图 + 文案 */
  function renderMonthly(box, wf) {
    box.innerHTML = `<header class="wf-head">
        <span class="wf-back">${icon('arrow-right', 16)}</span>
        <div><h2>${escapeHtml(wf.name)}</h2><p>${escapeHtml(wf.desc || '')}</p></div>
      </header>
      <div class="wf-actions" style="flex-wrap:wrap">
        <span>结案日期</span><input type="date" id="mrFrom" class="mr-in"><span>到</span><input type="date" id="mrTo" class="mr-in">
        <button class="link-btn" data-mr="last">上个月</button><button class="link-btn" data-mr="this">本月</button><button class="link-btn" data-mr="year">今年</button>
        <select id="mrOrg" class="mr-in"><option value="">全洛阳</option></select>
        <button class="button primary" id="mrGo">出汇总</button>
        <label class="button" style="cursor:pointer">选结案清单 Excel<input type="file" id="mrFile" accept=".xlsx,.xls" hidden></label>
        <span class="wf-hint">取过的月份几秒就好，没取过的一个月 5 分钟左右。自己丢 Excel 的，表里要有：立案号、赔款总金额、理赔业务结案时间、疾病名称</span></div>
      <div id="mrOut"><div class="desk-empty">${icon('layers', 22, 1.5)}<span>每月 2 号起自动做上个月的（1 月做上一年全年的），做好了飞书告诉你</span></div></div>`;
    $('.wf-head', box).onclick = closeDeskResults;
    const out = $('#mrOut');
    const span = (kind) => {   // 422：上个月 / 本月 / 今年 → 填好起止日期
      const now = new Date(); const y = now.getFullYear(); const m = now.getMonth();
      const f = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const [a, b] = kind === 'last' ? [new Date(y, m - 1, 1), new Date(y, m, 0)] : kind === 'this' ? [new Date(y, m, 1), now] : [new Date(y, 0, 1), now];
      $('#mrFrom').value = f(a); $('#mrTo').value = f(b);
    };
    $$('[data-mr]', box).forEach((b) => { b.onclick = () => span(b.dataset.mr); });
    span('last');
    const show = (r) => {
      const name = `${r.org || ''}${r.period || `${r.year}年${r.month ? r.month + '月' : ''}`}`;
      const rows = (r.all || []).map(([k, v], i) => `<tr${i < 3 ? ' style="font-weight:600"' : ''}><td style="padding:2px 12px 2px 0">${escapeHtml(k)}</td><td style="text-align:right">${v} 件</td></tr>`).join('');
      out.innerHTML = `<div style="display:flex;gap:20px;align-items:flex-start;flex-wrap:wrap;padding:12px 4px">
          <div><img src="${r.image}&t=${Date.now()}" style="width:360px;border-radius:8px;box-shadow:0 2px 12px rgba(0,0,0,.25)" alt="海报">
            <div style="margin-top:8px;display:flex;gap:8px"><a class="button primary" href="${r.image}" download="理赔海报-${escapeHtml(name)}.png">下载图片</a><a class="button" href="${r.detail}" download="分类明细-${escapeHtml(name)}.csv">下载分类明细</a>${r.xlsx ? `<a class="button" href="${r.xlsx}" download>明细 Excel</a>` : ''}</div></div>
          <div style="flex:1;min-width:300px">
            <h3 style="margin:0 0 6px">文案</h3>
            <textarea id="mrText" style="width:100%;height:270px;font:inherit;padding:8px" readonly>${escapeHtml(r.text)}</textarea>
            <button class="button" id="mrCopy">复制文案</button>
            ${r.source ? `<p class="wf-hint">${escapeHtml(r.source)}</p>` : ''}
          ${r.monthsMixed ? '<p style="color:#c77">注意：表里有不止一个月的结案，标题按件数最多的那个月写</p>' : ''}
            <h3 style="margin:14px 0 6px">病种归类（按主诊断）</h3>
            <table style="border-collapse:collapse;min-width:260px">${rows}</table>
            ${(r.other || []).length ? `<p class="wf-hint">归不上类的 ${r.other.length} 件：${escapeHtml(r.other.slice(0, 20).join('、'))}</p>` : ''}
          </div></div>`;
      $('#mrCopy').onclick = async () => { try { await navigator.clipboard.writeText(r.text); } catch (e) { $('#mrText').select(); document.execCommand('copy'); } toast('文案已复制'); };
    };
    const poll = async () => {   // 在取就每 5 秒问一次，取完了显示；离开这个页面就停
      while ($('#mrOut') === out) {
        const d = await api('/api/monthly/last');
        const pick = $('#mrOrg');
        if (pick.options.length === 1) (d.orgs || []).forEach((o) => pick.add(new Option(o, o)));
        $('#mrGo').disabled = d.busy;
        if (!d.busy) { if (d.fetchError) out.innerHTML = `<div class="desk-empty">${escapeHtml(d.fetchError)}</div>`; else if (d.last) show(d.last); return; }
        out.innerHTML = `<div class="desk-empty">${escapeHtml(d.note || '正在做…')}</div>`;
        await new Promise((ok) => setTimeout(ok, d.note ? 5000 : 1500));
      }
    };
    const fail = (e) => { out.innerHTML = `<div class="desk-empty">${escapeHtml(e.message)}</div>`; };
    poll().catch(() => {});
    $('#mrGo').onclick = async () => {
      $('#mrGo').disabled = true;
      try { await api('/api/monthly/range', { method: 'POST', body: JSON.stringify({ from: $('#mrFrom').value, to: $('#mrTo').value, org: $('#mrOrg').value }) }); await poll(); } catch (e) { fail(e); $('#mrGo').disabled = false; }
    };
    $('#mrFile').onchange = async (event) => {
      const file = event.target.files[0];
      if (!file) return;
      out.innerHTML = '<div class="desk-empty">正在做…</div>';
      try {
        const data = await new Promise((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result).split(',')[1]); fr.onerror = bad; fr.readAsDataURL(file); });
        const r = await api('/api/monthly/make', { method: 'POST', body: JSON.stringify({ name: file.name, data }) });
        show(r);
      } catch (e) { out.innerHTML = `<div class="desk-empty">${escapeHtml(e.message)}</div>`; }
      event.target.value = '';
    };
  }

  /* 飞书机器人 → 发消息：勾成员、选模板或直接写，用机器人发 */
  async function renderFsSend(pane) {
    pane.innerHTML = '<div class="desk-empty">加载中…</div>';
    let members = [], templates = [];
    try { members = (await api('/api/feishu/members')).members || []; templates = (await api('/api/feishu/templates')).templates || []; } catch (e) { pane.innerHTML = `<div class="desk-empty">${escapeHtml(e.message)}</div>`; return; }
    pane.innerHTML = `<div class="fs-send">
        <div class="fs-col"><div class="fs-label">发给谁 <button class="link-btn" id="fsAll">全选</button></div>
          <div class="fs-people">${members.length ? members.map((m) => `<label class="fs-person"><input type="checkbox" value="${escapeHtml(m.open_id)}"><span>${escapeHtml(m.name || m.open_id.slice(-6))}</span>${m.org ? `<em>${escapeHtml(m.org)}</em>` : ''}</label>`).join('') : '<p class="fs-none">还没有成员，先到「成员」页加人</p>'}</div></div>
        <div class="fs-col grow"><div class="fs-label">常用话 <button class="link-btn" id="fsEditTpl">编辑</button></div>
          <div class="fs-tpls">${templates.map((t, i) => `<button class="fs-tpl" data-i="${i}">${escapeHtml(t)}</button>`).join('')}</div>
          <textarea id="fsText" rows="5" placeholder="要发的内容…"></textarea>
          <div class="fs-row"><button class="button primary" id="fsSend">用机器人发</button><span id="fsResult" class="fs-result"></span></div></div>
      </div>`;
    $('#fsAll', pane).onclick = () => { const boxes = $$('.fs-person input', pane); const all = boxes.every((b) => b.checked); boxes.forEach((b) => { b.checked = !all; }); };
    $$('.fs-tpl', pane).forEach((b) => { b.onclick = () => { $('#fsText', pane).value = templates[Number(b.dataset.i)]; }; });
    $('#fsEditTpl', pane).onclick = async () => {
      const v = prompt('常用话，一行一条：', templates.join('\n'));
      if (v === null) return;
      try { await api('/api/feishu/templates', { method: 'POST', body: JSON.stringify({ templates: v.split(/\r?\n/) }) }); renderFsSend(pane); } catch (e) { toast(e.message); }
    };
    $('#fsSend', pane).onclick = async () => {
      const to = $$('.fs-person input', pane).filter((b) => b.checked).map((b) => b.value);
      const text = $('#fsText', pane).value.trim();
      if (!to.length || !text) { toast('先勾收件人、写内容'); return; }
      if (!confirm(`用机器人发给 ${to.length} 个人？`)) return;
      $('#fsSend', pane).disabled = true;
      try {
        const r = await api('/api/feishu/send', { method: 'POST', body: JSON.stringify({ to, text }) });
        $('#fsResult', pane).textContent = r.failed && r.failed.length ? `发成功 ${r.sent} 人；失败：${r.failed.map((f) => f.to + '（' + f.error + '）').join('、')}` : `发成功 ${r.sent} 人`;
        if (!r.failed || !r.failed.length) $('#fsText', pane).value = '';
      } catch (e) { $('#fsResult', pane).textContent = e.message; }
      $('#fsSend', pane).disabled = false;
    };
  }

  /* 飞书机器人 → 成员：名字、绑定机构（查补件用）、能不能查财务；最近找过机器人的人一键加 */
  async function renderFsMembers(pane) {
    pane.innerHTML = '<div class="desk-empty">加载中…</div>';
    let data;
    try { data = await api('/api/feishu/members'); } catch (e) { pane.innerHTML = `<div class="desk-empty">${escapeHtml(e.message)}</div>`; return; }
    const list = (data.members || []).map((m) => ({ ...m }));
    const draw = () => {
      pane.innerHTML = `<p class="fs-tip">「机构」填台账 C 列里的机构名（写一部分也行），同事发「补件」就按它列问题件；「能查财务」关掉的人发保单号会收到“没开通”。</p>
        <table class="fs-table"><thead><tr><th>名字</th><th>机构</th><th>能查财务</th><th>是我</th><th>open_id</th><th></th></tr></thead><tbody>
        ${list.map((m, i) => `<tr data-i="${i}"><td><input data-k="name" value="${escapeHtml(m.name || '')}" placeholder="名字"></td><td><input data-k="org" value="${escapeHtml(m.org || '')}" placeholder="如 孟津"></td>
          <td><input type="checkbox" data-k="query" ${m.query !== false ? 'checked' : ''}></td><td><input type="radio" name="fsMe" data-k="me" ${m.me ? 'checked' : ''}></td>
          <td class="fs-id">${escapeHtml(m.open_id)}</td><td><button class="link-btn danger" data-del="${i}">删</button></td></tr>`).join('') || '<tr><td colspan="6" class="fs-none">还没有成员</td></tr>'}
        </tbody></table>
        <div class="fs-row"><button class="button" id="fsAdd">手动加一个（填 open_id）</button><button class="button primary" id="fsSave">保存</button><span id="fsSaved" class="fs-result"></span></div>
        ${(data.recent || []).length ? `<h3 class="fs-sub">最近找过机器人、还不在名单里的人</h3>
          ${data.recent.map((r) => `<div class="fs-recent"><span class="fs-id">${escapeHtml(r.open_id)}</span><span>发过 ${r.count} 次，最近：「${escapeHtml((r.lastText || '').slice(0, 30))}」${escapeHtml(relTime(r.lastAt))}</span><button class="button small" data-add="${escapeHtml(r.open_id)}">加进名单</button></div>`).join('')}` : ''}`;
      $$('tbody tr[data-i]', pane).forEach((tr) => {
        const m = list[Number(tr.dataset.i)];
        $$('input', tr).forEach((inp) => { inp.onchange = () => { const k = inp.dataset.k; if (k === 'me') list.forEach((x) => { x.me = false; }); m[k] = inp.type === 'checkbox' || inp.type === 'radio' ? inp.checked : inp.value; }; });
      });
      $$('[data-del]', pane).forEach((b) => { b.onclick = () => { list.splice(Number(b.dataset.del), 1); draw(); }; });
      $$('[data-add]', pane).forEach((b) => { b.onclick = () => { const name = prompt('这个人叫什么？', '') || ''; list.push({ name, open_id: b.dataset.add, org: '', query: true }); draw(); }; });
      $('#fsAdd', pane).onclick = () => { const id = (prompt('open_id（ou_ 开头）：', '') || '').trim(); if (!id) return; const name = prompt('名字：', '') || ''; list.push({ name, open_id: id, org: '', query: true }); draw(); };
      $('#fsSave', pane).onclick = async () => {
        try { const r = await api('/api/feishu/members', { method: 'POST', body: JSON.stringify({ members: list }) }); $('#fsSaved', pane).textContent = `已保存 ${r.members.length} 人，机器人下一条消息就按新名单`; data = await api('/api/feishu/members'); }
        catch (e) { $('#fsSaved', pane).textContent = e.message; }
      };
    };
    draw();
  }

  // 068：批注对照——你批过的件用新规则再审一遍，对着你当时的批注看改好没有
  let rereviewTimer = null;
  async function openRereview() {
    clearTimeout(rereviewTimer);
    let r;
    try { r = await api('/api/chushen/rereview'); } catch (e) { toast(e.message); return; }
    const st = r.state, sm = r.summary;
    const tone = (res) => (/改对了|删掉|认对了/.test(res) ? 'ok' : res === '没变' || res === '还认错' ? 'bad' : 'warn');
    const rows = (r.cases || []).map((c) => `<section class="dt-sec">
        <h3>${escapeHtml(c.case)}<span>${escapeHtml(c.level || '')} · ${c.verdict === 'wrong' ? '你当时批：结论不对' : c.verdict === 'right' ? '你当时批：结论对' : ''}</span></h3>
        ${(c.rules || []).map((x) => `<div class="dt-row tone-${tone(x.result)}"><span class="wf-dot"></span>
          <div><strong>${escapeHtml(x.label || x.code)}</strong><p>当时机器：${escapeHtml(x.machine || '')} → 现在：${escapeHtml(x.now)}　你说：${escapeHtml(x.mine)}</p>${x.nowNote ? `<p class="dt-sub">${escapeHtml(x.nowNote)}</p>` : ''}</div>
          <span class="wf-chip tone-${tone(x.result)}">${escapeHtml(x.result)}</span></div>`).join('')}
        ${(c.imgs || []).map((x) => `<div class="dt-row tone-${tone(x.result)}"><span class="wf-dot"></span>
          <div><strong>图 ${escapeHtml(x.file)}${x.name ? '（' + escapeHtml(x.name) + '）' : ''}</strong><p>当时机器认成 ${escapeHtml(x.machine)}，你改成 ${escapeHtml(x.mine)}，现在机器认成 ${escapeHtml(x.now)}</p></div>
          <span class="wf-chip tone-${tone(x.result)}">${escapeHtml(x.result)}</span></div>`).join('')}
        ${!(c.rules || []).length && !(c.imgs || []).length ? '<p class="dt-none">这件你没标判错的规则、也没改图</p>' : ''}
      </section>`).join('');
    openModal(`<div class="modal-head"><h2>批注对照</h2><button class="modal-close" data-close>×</button></div>
      <div class="dt">
        <div class="rv-bar">
          ${st.running ? `<span>正在重审 ${st.done}/${st.total}：${escapeHtml(st.current || '')}（${st.mode === 'full' ? '重认图，一件几分钟' : '只重算'}）</span>`
            : `<button class="button small primary" id="rrFull" title="用本机存的图片按新规则重认、再重算；不碰内网；一件几分钟，跑完飞书告诉你">重审全部批过的件</button>
               <button class="button small" id="rrQuick" title="不重认图，只按新规则重算，几秒一件">只重算（快）</button>`}
          <span class="rv-tip">你标过的规则：${sm.rulesFixed}/${sm.rules} 条现在对了，${sm.rulesSame} 条没变；你改过的图：${sm.imgsFixed}/${sm.imgs} 张现在认对了</span>
        </div>
        ${(st.errors || []).length ? `<p class="dt-conc">出问题的：${escapeHtml(st.errors.join('；'))}</p>` : ''}
        ${rows || '<p class="dt-none">还没重审过。点上面的按钮开始。</p>'}
      </div>`, 'modal-wide');
    const go = async (mode) => {
      try { const x = await api('/api/chushen/rereview', { method: 'POST', body: JSON.stringify({ allReviewed: true, mode }) }); toast(x.msg); openRereview(); }
      catch (e) { toast(e.message); }
    };
    const f = $('#rrFull'), q = $('#rrQuick');
    if (f) f.onclick = () => go('full');
    if (q) q.onclick = () => go('quick');
    if (st.running) rereviewTimer = setTimeout(() => { if ($('#modalBox') && $('#modalBox').textContent.includes('批注对照')) openRereview(); }, 8000);
  }

  async function openDeskDetail(wf, key) {
    let d;
    try { d = (await api(`/api/desk/detail?id=${encodeURIComponent(wf.id)}&key=${encodeURIComponent(key)}`)).detail; } catch (error) { toast(error.message); return; }
    const counts = d.counts ? Object.entries(d.counts).map(([k, v]) => `<span class="wf-chip tone-${{ 通过: 'ok', 命中: 'bad', 待核: 'warn', 缺项: 'muted' }[k]}">${escapeHtml(k)} ${v}</span>`).join('') : '';
    const sections = (d.sections || []).map((sec) => {
      const bad = sec.items.filter((i) => i.tone === 'bad').length;
      const warn = sec.items.filter((i) => i.tone === 'warn').length;
      return `<section class="dt-sec ${bad ? 'has-bad' : warn ? 'has-warn' : 'all-ok'}">
        <h3>${escapeHtml(sec.name)}<span>${bad ? `${bad} 项有问题` : warn ? `${warn} 项待核` : '全部正常'}</span></h3>
        ${sec.items.map((i) => `<div class="dt-row tone-${i.tone}" data-code="${escapeHtml(i.code || '')}" data-label="${escapeHtml(i.label || '')}" data-status="${escapeHtml(i.status || '')}"><span class="wf-dot"></span>
          <div><strong>${escapeHtml(i.label || '')}</strong>${i.value ? `<p>${escapeHtml(i.value)}</p>` : ''}</div>
          ${i.status ? `<span class="wf-chip tone-${i.tone}">${escapeHtml(i.status)}</span>` : ''}</div>`).join('') || '<p class="dt-none">无</p>'}
      </section>`;
    }).join('');
    const images = (d.images || []).length ? `<section class="dt-sec ${d.images.some((i) => i.tone === 'bad') ? 'has-bad' : 'all-ok'}">
        <h3>影像逐页<span>${d.images.filter((i) => i.tone === 'bad').length ? d.images.filter((i) => i.tone === 'bad').length + ' 页认不出或不清晰' : '全部认出且清晰'}</span></h3>
        ${d.kind === 'chushen' ? '<p class="rv-tip">图片认错了：在图下面写它到底是什么文件（如 门诊清单、出院记录，写完按回车，这一件马上重判；清空回车 = 改回机器认的），会推去改识别</p>' : ''}
        <div class="dt-imgs">${d.images.map((im) => `<div class="dt-img-box"><a class="dt-img tone-${im.tone}${im.fixed ? ' img-fixed' : ''}" href="/api/desk/image?case=${encodeURIComponent(d.title)}&file=${encodeURIComponent(im.view || im.file)}" target="_blank" rel="noopener">
          ${im.file ? `<img loading="lazy" src="/api/desk/image?case=${encodeURIComponent(d.title)}&file=${encodeURIComponent(im.view || im.file)}" alt="">` : ''}
          <span title="第 ${im.n} 页">${escapeHtml(im.label || ('第 ' + im.n + ' 页'))}${d.kind === 'chushen' && im.file && d.docTypes ? '' : ' · ' + escapeHtml(im.type)}${im.tag && !im.fixed ? '（' + escapeHtml(im.tag) + '）' : ''}${im.fixed ? '（你改的，机器认成' + escapeHtml(im.machine) + '）' : ''}${im.clear ? '' : ' · 不清晰'}</span></a>
          ${d.kind === 'chushen' && im.file && d.docTypes ? `<input class="dt-img-type" data-file="${escapeHtml(im.file)}" data-machine="${escapeHtml(im.machine || im.type)}" list="dtTypes" maxlength="40"
            placeholder="机器认的：${escapeHtml(im.machine || im.type)}" value="${escapeHtml(im.fixed ? (im.name || im.type) : (im.name || ''))}">` : ''}</div>`).join('')}</div>
        ${d.kind === 'chushen' && d.docTypes ? `<datalist id="dtTypes">${d.docTypes.map((t) => `<option value="${escapeHtml(t)}">`).join('')}</datalist>` : ''}
      </section>` : '';
    openModal(`<div class="modal-head"><h2>${escapeHtml(d.title)}</h2><button class="modal-close" data-close>×</button></div>
      <div class="dt">
        ${d.kind === 'chushen' ? `<div class="rv-bar" id="rvBar">
          <span>你的复核：</span>
          <button class="button small ${d.review && d.review.verdict === 'right' ? 'primary' : ''}" data-rv="right">结论对</button>
          <button class="button small ${d.review && d.review.verdict === 'wrong' ? 'danger-btn' : ''}" data-rv="wrong">结论不对</button>
          <span class="rv-tip">先点判错的规则、改认错的图，最后点「结论对 / 结论不对」，这件就关掉回列表</span>
          <textarea id="rvNote" rows="1" placeholder="补充一句（可不填）">${escapeHtml((d.review && d.review.note) || '')}</textarea>
          <button class="button small" id="rvRedo" title="用本机存的图片按新规则重认、重判这一件（不碰内网），几分钟">用新规则重审</button>
        </div>` : ''}
        <div class="dt-top"><span class="wf-chip big">${escapeHtml(d.level || '')}</span>${counts}</div>
        ${d.conclusion ? `<p class="dt-conc">${escapeHtml(d.conclusion)}</p>` : ''}
        ${sections}${images}
      </div>`, 'modal-wide');
    if (d.kind === 'chushen') bindReview(d, wf);
  }

  // 复核：整件对/不对 + 点规则标“这条判错了”，存到平台并按天导出给 Claude
  function bindReview(d, wf) {
    const box = document.querySelector('.modal .dt');
    if (!box) return;
    const wrong = new Map(((d.review && d.review.wrong) || []).map((w) => [w.code || w.label, w]));
    const paint = () => $$('.dt-row', box).forEach((row) => {
      const w = wrong.get(row.dataset.code || row.dataset.label);
      row.classList.toggle('rv-wrong', !!w);
      let tag = row.querySelector('.rv-mine');
      if (w && !tag) { tag = document.createElement('p'); tag.className = 'rv-mine'; row.children[1].appendChild(tag); }
      if (tag) { if (w) tag.textContent = '你的判断：' + (w.mine || '这条判错了'); else tag.remove(); }
    });
    paint();
    const save = async (verdict, close) => {
      try {
        await api('/api/review', { method: 'POST', body: JSON.stringify({ case: d.title, verdict, wrong: [...wrong.values()], note: $('#rvNote').value.trim() }) });
        $$('[data-rv]', box).forEach((b) => b.classList.remove('primary', 'danger-btn'));
        const btn = box.querySelector(`[data-rv="${verdict}"]`);
        if (btn) btn.classList.add(verdict === 'wrong' ? 'danger-btn' : 'primary');
        toast(verdict === 'wrong' ? '已记下：结论不对' : '已记下：结论对');
        if (close) closeModal();   // 067：点了「结论对 / 结论不对」就关掉这件，回列表批下一件（点规则标判错不关）
        if (deskOpen) openDeskResults(deskOpen);
      } catch (e) { toast(e.message); }
    };
    $$('[data-rv]', box).forEach((b) => { b.onclick = () => save(b.dataset.rv, true); });
    const redoBtn = $('#rvRedo', box);
    if (redoBtn) redoBtn.onclick = async () => {
      try { const r = await api('/api/chushen/rereview', { method: 'POST', body: JSON.stringify({ cases: [d.title], mode: 'full' }) }); toast(r.msg + '；好了在「批注对照」里看'); }
      catch (e) { toast(e.message); }
    };
    // 066：图片类型认错了，下拉改成对的 → 存更正、按本地数据重判这一件、刷新详情
    // 167：每张图只留一个下拉（这张图到底是什么文件），名称那行去掉（用户 12-10）；改了就重判这一件
    const sendImg = async (inp) => {
      const said = inp.value.trim();
      inp.disabled = true;
      try {
        await api('/api/review/image', { method: 'POST', body: JSON.stringify({ case: d.title, file: inp.dataset.file, machine: inp.dataset.machine, mine: said === inp.dataset.machine ? '' : said }) });
        toast(said && said !== inp.dataset.machine ? `已改成「${said}」，这一件已按你写的重新判过` : '已改回机器认的，这一件已重新判过');
        openDeskDetail(wf, d.title);
        if (deskOpen) openDeskResults(deskOpen);
      } catch (e) { toast(e.message); inp.disabled = false; }
    };
    $$('.dt-img-type', box).forEach((inp) => {
      let last = inp.value.trim();
      const commit = () => { if (inp.value.trim() !== last) { last = inp.value.trim(); sendImg(inp); } };
      inp.onchange = commit;
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
    });
    // 点规则行标「这条判错了」（176：168 改图片输入框时误删了这段，补回）
    $$('.dt-row', box).forEach((row) => {
      row.title = '点一下：标记这条判错了';
      row.onclick = () => {
        const key = row.dataset.code || row.dataset.label;
        if (wrong.has(key)) { wrong.delete(key); paint(); save('wrong'); return; }
        const mine = prompt(`「${row.dataset.label}」机器判的是「${row.dataset.status}」。你的判断是？`, '');
        if (mine === null) return;
        wrong.set(key, { code: row.dataset.code, label: row.dataset.label, machine: row.dataset.status, mine: mine.trim() || '这条判错了' });
        paint();
        save('wrong');
      };
    });
  }

  function showView(name) {
    const directory = name === 'flows' || name === 'tools';
    $('#deskView').classList.toggle('hidden', name !== 'desk' && !directory);
    $('#deskStart').classList.toggle('hidden', name !== 'desk');
    $('#directoryPage').classList.toggle('hidden', !directory);
    for (const [id, view] of [['deskTask','desk'], ['deskLibrary','flows'], ['deskTools','tools'], ['deskAgent','agent']].filter(([id]) => document.getElementById(id))) {
      const btn = document.getElementById(id);
      if (name === view) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current');
    }

    $('#builderView').classList.toggle('hidden', name !== 'builder');
    $('#agentView').classList.toggle('hidden', name !== 'agent');
  }

  function openAgent() {
    if (location.hash === '#/agent') route();
    else location.hash = '#/agent';
  }

  function route() {
    const hash = location.hash || '#/';
    if (hash === '#/agent' || hash === '#/agent/history') {
      state.flow = null;
      state.run = null;
      state.view = 'agent';
      showView('agent');
      renderAgent();
      renderTopbar();
      if (hash === '#/agent/history') $('#agentHistorySearch').focus();
      return;
    }
    const flowMatch = hash.match(/^#\/flow\/(.+)$/);
    if (flowMatch) {
      const flow = state.flows.find((f) => f.id === decodeURIComponent(flowMatch[1]));
      if (flow) { openFlow(flow.id, true); return; }
    }
    state.flow = null;
    state.run = null;
    state.dirty = false;
    state.view = ({'#/flows':'flows','#/tools':'tools'})[hash] || 'desk';
    showView(state.view);
    if (state.view === 'flows') renderFlowLibrary($('#directoryPage'));
    else if (state.view === 'tools') renderCapabilities($('#directoryPage'));

    else renderDesk();
    $('.desk-scroll').scrollTop = 0;
    renderTopbar();
  }

  /* ------------------------------------------------------------ 打开流程 */

  function openFlow(id, fromRoute) {
    if (!fromRoute) {
      const target = '#/flow/' + encodeURIComponent(id);
      if (location.hash === target) route();
      else location.hash = target;
      return;
    }
    const found = state.flows.find((f) => f.id === id);
    if (!found) { toast('没有找到这个流程'); goHome(); return; }
    state.view = 'builder';
    state.flow = clone(found);
    state.selectedNodeId = (state.flow.nodes.find((n) => n.type === 'start') || state.flow.nodes[0] || {}).id || null;
    state.selectedEdgeId = null;
    state.run = null;
    state.dirty = false;
    state.scale = 1;
    state.seq = 0;
    if (!fromRoute) location.hash = '#/flow/' + encodeURIComponent(id);
    showView('builder');
    selectBuilderPanel('canvas');
    renderTopbar();
    $('#flowNameInput').value = state.flow.name || '';
    $('#dirtyBadge').classList.add('hidden');
    $('#runDock').classList.add('hidden');
    renderPalette();
    renderNodes();
    renderEdges();
    renderInspector();
    setScale(1);
    setTimeout(fitView, 60);
  }

  /* ------------------------------------------------------------ 节点库 */

  function renderPalette() {
    const groups = [];
    for (const item of state.catalog) {
      if (item.type === 'start') continue;
      let group = groups.find((g) => g.name === item.group);
      if (!group) { group = { name: item.group, items: [] }; groups.push(group); }
      group.items.push(item);
    }
    const order = ['流程', '读取', '核对', '判断', '影像票据', '落地'];
    groups.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
    const previous = new Map($$('#palette details').map((group) => [group.dataset.group, group.open]));
    $('#palette').innerHTML = groups.map((group, index) => `
      <details class="palette-group" data-group="${escapeHtml(group.name)}" ${(previous.get(group.name) ?? index < 2) ? 'open' : ''}>
      <summary class="palette-group-title">${escapeHtml(group.name)} <small>${group.items.length}</small></summary>
      ${group.items.map((item) => `
        <button class="palette-item" data-type="${item.type}" title="${escapeHtml(item.desc)}">
          <span class="palette-item-icon" style="background:${item.color}16;color:${item.color}">${icon(item.icon, 15)}</span>
          <span class="palette-item-main"><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.desc)}</span></span>
        </button>`).join('')}
      </details>
    `).join('');
    $$('#palette .palette-item').forEach((btn) => {
      btn.draggable = true;
      btn.addEventListener('click', () => {
        selectBuilderPanel('canvas');
        addNode(btn.dataset.type);
      });
      btn.addEventListener('dragstart', (event) => {
        event.dataTransfer.setData('application/x-workflow-node', btn.dataset.type);
        event.dataTransfer.effectAllowed = 'copy';
      });
    });
      bindSkillContextMenus();
}

  function bindSkillContextMenus() {
    document.querySelectorAll('#palette .palette-item').forEach((el) => {
      const type = el.dataset.type || '';
      if (type.indexOf('skill-') !== 0) return;
      const item = (state.catalog || []).find((c) => c.type === type);
      if (!item || !item.skillId) return;
      el.addEventListener('contextmenu', (event) => skillMenu(event, item.skillId, item.name));
    });
  }

  function defaultConfig(type) {
    const def = state.byType[type];
    const config = {};
    for (const field of def.fields || []) {
      if (field.default !== undefined) config[field.key] = clone(field.default);
    }
    return config;
  }

  function isSpotFree(x, y) {
    return !state.flow.nodes.some((n) => Math.abs(n.x - x) < NODE_W * 0.85 && Math.abs(n.y - y) < NODE_H * 0.85);
  }
  function nextNodePosition(selected) {
    const last = state.flow.nodes[state.flow.nodes.length - 1];
    const base = selected || last || { x: 80, y: 60 };
    const candidates = [
      { x: base.x + 320, y: base.y },
      { x: base.x, y: base.y + 150 },
      { x: base.x - 320, y: base.y },
      { x: base.x, y: base.y - 150 },
      { x: 80, y: base.y + 300 },
      { x: 400, y: base.y + 300 },
    ];
    for (const spot of candidates) {
      const x = Math.max(0, Math.min(CANVAS_W - NODE_W, spot.x));
      const y = Math.max(0, Math.min(CANVAS_H - NODE_H, spot.y));
      if (isSpotFree(x, y)) return { x, y };
    }
    return { x: 80 + Math.floor(state.flow.nodes.length / 4) * 320, y: 60 + Math.floor(state.flow.nodes.length / 4) * 150 };
  }
  function ensureNodeVisible(node) {
    const scroll = $('#canvasScroll');
    if (!scroll) return;
    const left = node.x * state.scale;
    const top = node.y * state.scale;
    const right = left + NODE_W * state.scale;
    const bottom = top + NODE_H * state.scale;
    const pad = 30;
    if (right > scroll.scrollLeft + scroll.clientWidth - pad) scroll.scrollLeft = right - scroll.clientWidth + pad;
    if (left < scroll.scrollLeft + pad) scroll.scrollLeft = Math.max(0, left - pad);
    if (bottom > scroll.scrollTop + scroll.clientHeight - pad) scroll.scrollTop = bottom - scroll.clientHeight + pad;
    if (top < scroll.scrollTop + pad) scroll.scrollTop = Math.max(0, top - pad);
  }

  function addNode(type, position) {
    const def = state.byType[type];
    if (!def) return;
    state.seq += 1;
    const id = 'n' + Date.now().toString(36) + state.seq;
    const selected = state.flow.nodes.find((n) => n.id === state.selectedNodeId);
    const spot = position || nextNodePosition(selected);
    const node = { id, type, title: def.name, x: spot.x, y: spot.y, config: defaultConfig(type) };
    state.flow.nodes.push(node);
    if (!position && selected && selected.type !== 'end') {
      const outgoing = state.flow.edges.filter((e) => e.from === selected.id);
      outgoing.forEach((e) => { e.from = id; });
      state.flow.edges.push({ id: 'e' + Date.now().toString(36), from: selected.id, to: id });
    }
    state.selectedNodeId = id;
    state.selectedEdgeId = null;
    markDirty();
    renderNodes();
    renderEdges();
    renderInspector();
    ensureNodeVisible(node);
    toast(`已添加「${def.name}」${!position && selected ? '，接在「' + selected.title + '」之后' : ''}`);
  }

  /* ------------------------------------------------------------ 画布 */

  function nodeSubtitle(node) {
    const def = state.byType[node.type] || {};
    const cfg = node.config || {};
    if (node.type === 'classify') return `自付 ≥ ${cfg.threshold == null ? 4500 : cfg.threshold} 元 → ${cfg.highLabel || '普通案件'}`;
    if (node.type === 'compare') {
      const map = { name: '姓名', agent: '业务员', occupation: '职业', workUnit: '工作单位', address: '联系地址' };
      const list = (cfg.compareFields || ['name', 'agent', 'occupation']).map((k) => map[k]).filter(Boolean);
      return list.length ? '比对 ' + list.join('、') : '选择比对字段';
    }
    if (node.type === 'policy_check') return `关键字「${cfg.riderKeyword || '意外伤害医疗'}」`;
    if (node.type === 'invoice_check') return `允许差额 ${cfg.tolerance == null ? 0.01 : cfg.tolerance} 元`;
    if (node.type === 'ledger') return `${(cfg.columns || []).length} 列，复制给自动填表`;
    if (node.type === 'notify') return cfg.send ? '直接发送到飞书' : '只生成文案，不发送';
    if (node.type === 'human_confirm') return cfg.title || '流程在这里暂停';
    if (node.type === 'read_case' || node.type === 'read_policy' || node.type === 'invoice_ocr') return cfg.source === 'live' || cfg.source === 'local' || cfg.source === 'cloud' ? '实时通道（待接入）' : '案例数据演练';
    if (node.type === 'address_check') return `最短 ${cfg.minLength || 6} 个字`;
    if (node.type === 'image_fix') return `${cfg.format || 'JPG'} · 转正${cfg.rotate === false ? '关' : '开'} · 拆页${cfg.split === false ? '关' : '开'}`;
    return def.desc || '';
  }

  state.selectedNodeIds = [];
  state.anchorNodeId = null;
  state.dockExpanded = null;

  function nodeRectHit(nodeEl, rect) {
    const r = nodeEl.getBoundingClientRect();
    return !(r.right < rect.left || r.left > rect.right || r.bottom < rect.top || r.top > rect.bottom);
  }

  function selectedIds() { return state.selectedNodeIds || (state.selectedNodeIds = []); }

  function setSelection(ids) {
    state.selectedNodeIds = ids;
    state.selectedEdgeId = null;
    if (ids.length) state.selectedNodeId = ids[ids.length - 1]; else state.selectedNodeId = null;
    renderNodes();
    renderInspector();
    renderMultiBar();
  }

  function clearMarquees() {
    document.querySelectorAll('.marquee').forEach((el) => el.remove());
  }

  function initMarquee() {
    const canvas = document.getElementById('canvas');
    if (!canvas || canvas.dataset.marqueeBound) return;
    canvas.dataset.marqueeBound = '1';
    let start = null;
    let box = null;
    let movedFar = false;
    const finish = (event) => {
      if (!start || !box) return;
      const rect = box.getBoundingClientRect();
      const addMode = event && (event.ctrlKey || event.metaKey || event.shiftKey);
      box.remove();
      box = null;
      start = null;
      if (rect.width < 5 && rect.height < 5) return;
      const picked = [];
      document.querySelectorAll('#nodeLayer .node').forEach((el) => {
        if (nodeRectHit(el, rect)) picked.push(el.dataset.id);
      });
      const ids = addMode ? Array.from(new Set(selectedIds().concat(picked))) : picked;
      setSelection(ids);
    };
    canvas.addEventListener('contextmenu', (event) => {
      if (event.target.closest('.node')) return;
      const ids = selectedIds();
      if (!ids.length) return;
      event.preventDefault();
      showContextMenu(event, '已选 ' + ids.length + ' 个节点', [
        { label: '删除选中（' + ids.length + ' 个）', danger: true, onClick: () => deleteSelectedNodes() },
        { label: '取消选择', onClick: () => setSelection([]) },
      ]);
    });
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (event.target.closest('.node')) return;
      clearMarquees();
      start = { x: event.clientX, y: event.clientY };
      movedFar = false;
      box = document.createElement('div');
      box.className = 'marquee';
      document.body.appendChild(box);
    });
    window.addEventListener('pointermove', (event) => {
      if (!start || !box) return;
      const left = Math.min(start.x, event.clientX);
      const top = Math.min(start.y, event.clientY);
      const w = Math.abs(event.clientX - start.x);
      const h = Math.abs(event.clientY - start.y);
      if (w > 4 || h > 4) movedFar = true;
      box.style.left = left + 'px';
      box.style.top = top + 'px';
      box.style.width = w + 'px';
      box.style.height = h + 'px';
    });
    window.addEventListener('pointerup', (event) => finish(event));
    window.addEventListener('pointercancel', () => finish(null));
    window.addEventListener('blur', () => finish(null));
  }

  function renderMultiBar() {
    let bar = document.getElementById('multiBar');
    const count = selectedIds().length;
    if (!count) { if (bar) bar.remove(); return; }
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'multiBar';
      bar.className = 'multi-bar';
      document.querySelector('.canvas-shell').appendChild(bar);
    }
    bar.innerHTML = `<span>已选 ${count} 个节点</span><button class="button small" id="multiDelete">删除选中</button><button class="button small" id="multiClear">取消选择</button>`;
    bar.querySelector('#multiDelete').onclick = () => deleteSelectedNodes();
    bar.querySelector('#multiClear').onclick = () => setSelection([]);
  }

  function deleteSelectedNodes() {
    const ids = new Set(selectedIds());
    if (!ids.size) return;
    state.flow.nodes = state.flow.nodes.filter((n) => !ids.has(n.id));
    state.flow.edges = (state.flow.edges || []).filter((e) => !ids.has(e.from) && !ids.has(e.to));
    state.selectedNodeIds = [];
    state.selectedNodeId = null;
    state.dirty = true;
    renderNodes();
    renderEdges();
    renderInspector();
    renderMultiBar();
    markDirty();
  }

  function nodeContextMenu(event, node) {
    event.preventDefault();
    event.stopPropagation();
    let ids = selectedIds();
    if (!ids.includes(node.id)) ids = [node.id];
    const items = [];
    items.push({ label: '删除选中（' + ids.length + ' 个）', danger: true, onClick: () => { setSelection(ids); deleteSelectedNodes(); } });
    if (ids.length > 1) items.push({ label: '取消选择', onClick: () => setSelection([]) });
    showContextMenu(event, node.title || '节点', items);
  }

  function renderNodes() {
    const layer = $('#nodeLayer');
    layer.innerHTML = '';
    const order = orderedNodes();
    (state.flow.nodes || []).forEach((node) => {
      const def = state.byType[node.type] || { name: node.type, icon: 'grid', color: '#6558e8', desc: '' };
      const step = state.run ? state.run.steps.find((s) => s.nodeId === node.id) : null;
      const index = Math.max(0, order.findIndex((n) => n.id === node.id));
      const el = document.createElement('div');
      el.className = 'node' + (node.id === state.selectedNodeId && !state.selectedEdgeId ? ' selected' : '') + ((state.selectedNodeIds || []).includes(node.id) ? ' multi-selected' : '') + (step ? ' ' + statusClass(step.status) : '');
      el.style.left = node.x + 'px';
      el.style.top = node.y + 'px';
      el.dataset.id = node.id;
      el.innerHTML = `
        <div class="node-head">
          <span class="node-icon" style="background:${def.color}16;color:${def.color}">${icon(def.icon, 16)}</span>
          <span class="node-title">${escapeHtml(node.title || def.name)}</span>
          <span class="node-order">${String(index + 1).padStart(2, '0')}</span>
        </div>
        <div class="node-desc">${escapeHtml(step ? (step.summary || nodeSubtitle(node)) : nodeSubtitle(node))}</div>
        <div class="node-foot">
          <span class="node-chip ${step ? statusClass(step.status) : ''}">${step ? (STATUS_TEXT[step.status] || step.status) : def.group}</span>
          ${step && step.issues && step.issues.length ? `<span class="node-chip warn">${step.issues.length} 项问题</span>` : ''}
        </div>
        ${step && step.status === 'running' ? '<span class="node-issue-dot" style="background:#6558e8"></span>' : ''}
        ${step && step.issues && step.issues.length && step.status !== 'warning' ? '<span class="node-issue-dot"></span>' : ''}
        <span class="port in" title="输入"></span>
        <span class="port out" title="从拖到另一个节点可连线"></span>`;
      layer.appendChild(el);
      bindNode(el, node);
    });
  }

  function bindNode(el, node) {
    el.addEventListener('contextmenu', (event) => nodeContextMenu(event, node));
    el.addEventListener('pointerdown', (event) => {
      if (event.target.closest('.port')) return;
      if (event.button !== 0) return;
      event.stopPropagation();
      const order = orderedNodes();
      if (event.shiftKey && (state.anchorNodeId || state.selectedNodeId)) {
        const a = order.findIndex((n) => n.id === (state.anchorNodeId || state.selectedNodeId));
        const b = order.findIndex((n) => n.id === node.id);
        if (a >= 0 && b >= 0) {
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          setSelection(order.slice(lo, hi + 1).map((n) => n.id));
        }
      } else if (event.ctrlKey || event.metaKey) {
        const ids = selectedIds().slice();
        const i = ids.indexOf(node.id);
        if (i >= 0) ids.splice(i, 1); else ids.push(node.id);
        state.anchorNodeId = node.id;
        setSelection(ids);
      } else {
        state.anchorNodeId = node.id;
        const already = selectedIds().includes(node.id) && selectedIds().length > 1;
        if (!already) setSelection([node.id]);
        else { state.selectedNodeId = node.id; state.selectedEdgeId = null; renderNodes(); renderMultiBar(); renderInspector(); }
      }
      const startX = event.clientX;
      const startY = event.clientY;
      const originX = node.x;
      const originY = node.y;
      let moved = false;
      const target = el;
      const dragIds = selectedIds().slice();
      const origins = {};
      for (const id of dragIds) { const n = state.flow.nodes.find((x) => x.id === id); if (n) origins[id] = { x: n.x, y: n.y }; }
      const onMove = (ev) => {
        const dx = (ev.clientX - startX) / state.scale;
        const dy = (ev.clientY - startY) / state.scale;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
        if (!moved) return;
        for (const id of dragIds) {
          const n = state.flow.nodes.find((x) => x.id === id);
          const o = origins[id];
          if (!n || !o) continue;
          n.x = Math.max(0, Math.min(CANVAS_W - NODE_W, o.x + dx));
          n.y = Math.max(0, Math.min(CANVAS_H - NODE_H, o.y + dy));
          const elx = document.querySelector(`.node[data-id="${id}"]`);
          if (elx) { elx.style.left = n.x + 'px'; elx.style.top = n.y + 'px'; }
        }
        renderEdges();
      };
      const onUp = () => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        if (moved) markDirty();
        renderEdges();
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });

    const out = el.querySelector('.port.out');
    out.addEventListener('pointerdown', (event) => {
      event.stopPropagation();
      event.preventDefault();
      const rect = $('#canvas').getBoundingClientRect();
      state.connect = {
        from: node.id,
        x1: node.x + NODE_W,
        y1: node.y + NODE_H / 2,
        x2: (event.clientX - rect.left) / state.scale,
        y2: (event.clientY - rect.top) / state.scale,
      };
      renderEdges(true);
      const onMove = (ev) => {
        if (!state.connect) return;
        state.connect.x2 = (ev.clientX - rect.left) / state.scale;
        state.connect.y2 = (ev.clientY - rect.top) / state.scale;
        renderEdges(true);
      };
      const onUp = (ev) => {
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
        const hit = document.elementFromPoint(ev.clientX, ev.clientY);
        const nodeEl = hit && hit.closest('.node');
        if (nodeEl && state.connect && nodeEl.dataset.id !== state.connect.from) {
          const to = nodeEl.dataset.id;
          if (!state.flow.edges.some((e) => e.from === state.connect.from && e.to === to)) {
            state.flow.edges.push({ id: 'e' + Date.now().toString(36), from: state.connect.from, to });
            markDirty();
          }
        }
        state.connect = null;
        renderEdges();
        renderNodes();
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });
  }

  function edgeAnchors(a, b) {
    const ac = { x: a.x + NODE_W / 2, y: a.y + NODE_H / 2 };
    const bc = { x: b.x + NODE_W / 2, y: b.y + NODE_H / 2 };
    const dx = bc.x - ac.x;
    const dy = bc.y - ac.y;
    if (Math.abs(dy) > Math.abs(dx) * 1.15) {
      if (dy >= 0) return { x1: ac.x, y1: a.y + NODE_H, x2: bc.x, y2: b.y, c1: [ac.x, a.y + NODE_H + 70], c2: [bc.x, b.y - 70] };
      return { x1: ac.x, y1: a.y, x2: bc.x, y2: b.y + NODE_H, c1: [ac.x, a.y - 70], c2: [bc.x, b.y + NODE_H + 70] };
    }
    if (dx >= 0) return { x1: a.x + NODE_W, y1: ac.y, x2: b.x, y2: bc.y, c1: [a.x + NODE_W + 70, ac.y], c2: [b.x - 70, bc.y] };
    return { x1: a.x, y1: ac.y, x2: b.x + NODE_W, y2: bc.y, c1: [a.x - 70, ac.y], c2: [b.x + NODE_W + 70, bc.y] };
  }

  function renderEdges(withTemp) {
    const svg = $('#edgeLayer');
    const flow = state.flow;
    if (!flow) return;
    const byId = new Map(flow.nodes.map((n) => [n.id, n]));
    const parts = ['<defs><marker id="edgeArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#b7b8d6"/></marker></defs>'];
    for (const edge of flow.edges) {
      const a = byId.get(edge.from);
      const b = byId.get(edge.to);
      if (!a || !b) continue;
      const p = edgeAnchors(a, b);
      const d = `M ${p.x1} ${p.y1} C ${p.c1[0]} ${p.c1[1]}, ${p.c2[0]} ${p.c2[1]}, ${p.x2} ${p.y2}`;
      const selected = edge.id === state.selectedEdgeId ? ' selected' : '';
      parts.push(`<g class="edge-group${selected}" data-edge-id="${edge.id}">
        <path class="edge-hit" d="${d}"></path>
        <path class="edge-path" d="${d}" marker-end="url(#edgeArrow)"></path>
      </g>`);
    }
    if (withTemp && state.connect) {
      const c = state.connect;
      const curve = Math.max(50, Math.abs(c.x2 - c.x1) / 2);
      parts.push(`<path class="temp-edge" d="M ${c.x1} ${c.y1} C ${c.x1 + curve} ${c.y1}, ${c.x2 - curve} ${c.y2}, ${c.x2} ${c.y2}"></path>`);
    }
    svg.innerHTML = parts.join('');
    $$('#edgeLayer .edge-group').forEach((group) => {
      group.addEventListener('click', (event) => {
        event.stopPropagation();
        state.selectedEdgeId = group.dataset.edgeId;
        state.selectedNodeId = null;
        renderNodes();
        renderEdges();
        renderInspector();
      });
    });
  }

  function setScale(next) {
    state.scale = Math.max(0.5, Math.min(1.35, Math.round(next * 100) / 100));
    $('#canvas').style.transform = `scale(${state.scale})`;
    $('#canvasSpace').style.width = CANVAS_W * state.scale + 'px';
    $('#canvasSpace').style.height = CANVAS_H * state.scale + 'px';
    $('#zoomText').textContent = Math.round(state.scale * 100) + '%';
  }

  function fitView() {
    const scroll = $('#canvasScroll');
    if (!scroll || !state.flow) return;
    const nodes = state.flow.nodes;
    if (!nodes.length) { setScale(1); return; }
    const minX = Math.min(...nodes.map((n) => n.x));
    const maxX = Math.max(...nodes.map((n) => n.x + NODE_W));
    const minY = Math.min(...nodes.map((n) => n.y));
    const maxY = Math.max(...nodes.map((n) => n.y + NODE_H));
    const pad = 50;
    const scale = Math.min((scroll.clientWidth - pad * 2) / Math.max(1, maxX - minX), (scroll.clientHeight - pad * 2) / Math.max(1, maxY - minY), 1.05);
    setScale(Math.max(0.5, scale));
    scroll.scrollLeft = Math.max(0, minX * state.scale - pad);
    scroll.scrollTop = Math.max(0, minY * state.scale - pad);
  }

  function autoLayout() {
    if (!state.flow || !state.flow.nodes.length) return;
    const ordered = orderedNodes();
    const startX = 80;
    const startY = 60;
    ordered.forEach((node, index) => {
      node.x = startX + (index % 4) * 320;
      node.y = startY + Math.floor(index / 4) * 160;
    });
    markDirty();
    renderNodes();
    renderEdges();
    fitView();
    toast('已按连线顺序排列');
  }

  function orderedNodes() {
    const nodes = state.flow.nodes;
    const map = new Map(nodes.map((n) => [n.id, n]));
    const next = new Map(nodes.map((n) => [n.id, []]));
    const indeg = new Map(nodes.map((n) => [n.id, 0]));
    for (const e of state.flow.edges) {
      if (map.has(e.from) && map.has(e.to)) { next.get(e.from).push(e.to); indeg.set(e.to, (indeg.get(e.to) || 0) + 1); }
    }
    const start = nodes.find((n) => n.type === 'start') || nodes.find((n) => indeg.get(n.id) === 0) || nodes[0];
    const seen = new Set();
    const result = [];
    const queue = start ? [start] : [];
    while (queue.length) {
      const node = queue.shift();
      if (!node || seen.has(node.id)) continue;
      seen.add(node.id);
      result.push(node);
      for (const id of next.get(node.id) || []) { if (!seen.has(id)) queue.push(map.get(id)); }
    }
    nodes.forEach((n) => { if (!seen.has(n.id)) result.push(n); });
    return result;
  }

  /* ------------------------------------------------------------ 属性面板 */

  function renderInspector() {
    const box = $('#inspector');
    if (!state.flow) return;
    if (state.selectedEdgeId) {
      const edge = state.flow.edges.find((e) => e.id === state.selectedEdgeId);
      if (!edge) { box.innerHTML = ''; return; }
      const from = state.flow.nodes.find((n) => n.id === edge.from);
      const to = state.flow.nodes.find((n) => n.id === edge.to);
      box.innerHTML = `
        <div class="insp-head"><span class="insp-icon" style="background:#f1f1fb;color:#74768f">${icon('link', 17)}</span><div><h3>连线</h3><p>${escapeHtml(from ? from.title : '?')} → ${escapeHtml(to ? to.title : '?')}</p></div></div>
        <div class="insp-body">
          <p class="help">执行时按连线顺序推进。删除连线不会删除节点。</p>
          <div class="insp-actions"><button class="button danger" id="deleteEdgeBtn">删除连线</button></div>
        </div>`;
      $('#deleteEdgeBtn').addEventListener('click', () => {
        state.flow.edges = state.flow.edges.filter((e) => e.id !== state.selectedEdgeId);
        state.selectedEdgeId = null;
        markDirty(); renderEdges(); renderInspector();
      });
      return;
    }
    const node = state.flow.nodes.find((n) => n.id === state.selectedNodeId);
    if (!node) {
      box.innerHTML = `<div class="inspector-empty">
        <div class="big-icon">${icon('grid', 24)}</div>
        <strong>${state.flow.nodes.length} 个节点 · ${state.flow.edges.length} 条连线</strong>
        <p>选择节点或连线以编辑属性。</p>
        <details><summary>画布操作</summary><p>从节点右侧圆点拖至另一节点即可连线。在空白处拖动可平移画布，Ctrl + 滚轮可缩放。</p></details>
      </div>`;
      return;
    }
    const def = state.byType[node.type];
    const step = state.run ? state.run.steps.find((s) => s.nodeId === node.id) : null;
    const fieldsHtml = (def.fields || []).map((field) => renderField(field, node)).join('');
    box.innerHTML = `
      <div class="insp-head">
        <span class="insp-icon" style="background:${def.color}16;color:${def.color}">${icon(def.icon, 18)}</span>
        <div style="min-width:0"><h3>${escapeHtml(def.name)}</h3><p>${escapeHtml(def.group)} · ${escapeHtml(def.desc)}</p></div>
      </div>
      <div class="insp-body">
        <div class="field"><label>节点名称</label><input type="text" id="nodeTitleInput" value="${escapeHtml(node.title || def.name)}" /></div>
        ${fieldsHtml}
        <div class="insp-actions">
          <button class="button small" id="dupNodeBtn">复制节点</button>
          <button class="button danger small" id="deleteNodeBtn">删除节点</button>
        </div>
        ${step ? `<div class="insp-section-title">运行结果</div><div id="nodeResult" class="result-card">${renderNodeResult(def, step)}</div>` : ''}
      </div>`;
    $('#nodeTitleInput').addEventListener('input', (event) => {
      node.title = event.target.value;
      markDirty();
      renderNodes();
      renderEdges();
    });
    bindFieldEvents(box, node);
    $('#deleteNodeBtn').addEventListener('click', () => deleteNode(node.id));
    $('#dupNodeBtn').addEventListener('click', () => duplicateNode(node));
    const copyBtn = box.querySelector('[data-copy-clipboard]');
    if (copyBtn) copyBtn.addEventListener('click', () => copyText(decodeURIComponent(copyBtn.dataset.copyClipboard)));
  }

  function renderNodeResult(def, step) {
    if (!step) return `<span style="color:var(--muted)">还没有运行到这个节点。</span>`;
    const issues = (step.issues || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('');
    const fields = (step.fields || []).map((f) => `<dt>${escapeHtml(f.label)}</dt><dd class="${f.state || ''}">${escapeHtml(f.value == null ? '' : f.value)}</dd>`).join('');
    const clipboard = step.output && step.output.clipboard
      ? `<button class="button small" style="margin-top:8px" data-copy-clipboard="${encodeURIComponent(step.output.clipboard)}">${icon('copy', 13)} 复制台账行</button>` : '';
    return `
      <div class="status-line" style="color:${step.status === 'done' ? 'var(--green)' : step.status === 'warning' ? 'var(--amber)' : step.status === 'error' ? 'var(--red)' : 'var(--muted)'}">${icon(step.status === 'done' ? 'check-circle' : 'alert', 14)} ${escapeHtml(step.summary || STATUS_TEXT[step.status] || step.status)}</div>
      ${fields ? `<dl class="kv-list" style="grid-template-columns:84px 1fr">${fields}</dl>` : ''}
      ${issues ? `<ul>${issues}</ul>` : ''}
      ${step.note ? `<div style="color:var(--muted-2);font-size:10.5px;margin-top:6px;line-height:1.6">${escapeHtml(step.note)}</div>` : ''}
      ${clipboard}`;
  }

  function renderField(field, node) {
    const value = node.config && node.config[field.key] !== undefined ? node.config[field.key] : field.default;
    const help = field.help ? `<div class="help">${escapeHtml(field.help)}</div>` : '';
    if (field.type === 'select') {
      return `<div class="field"><label>${escapeHtml(field.label)}</label><select data-field="${field.key}">${(field.options || []).map((opt) => `<option value="${escapeHtml(opt.value)}" ${String(opt.value) === String(value) ? 'selected' : ''}>${escapeHtml(opt.label)}</option>`).join('')}</select>${help}</div>`;
    }
    if (field.type === 'textarea') {
      return `<div class="field"><label>${escapeHtml(field.label)}</label><textarea data-field="${field.key}" rows="3">${escapeHtml(value == null ? '' : value)}</textarea>${help}</div>`;
    }
    if (field.type === 'number') {
      return `<div class="field"><label>${escapeHtml(field.label)}</label><input type="number" data-field="${field.key}" value="${escapeHtml(value == null ? '' : value)}" />${help}</div>`;
    }
    if (field.type === 'checkbox') {
      return `<div class="field"><label class="check-row"><input type="checkbox" data-field="${field.key}" ${value ? 'checked' : ''}/> ${escapeHtml(field.label)}</label>${help}</div>`;
    }
    if (field.type === 'multiselect') {
      const values = Array.isArray(value) ? value : [];
      return `<div class="field"><label>${escapeHtml(field.label)}</label><div class="chip-options" data-multiselect="${field.key}">${(field.options || []).map((opt) => `<button type="button" class="chip-option ${values.includes(opt.value) ? 'on' : ''}" data-value="${escapeHtml(opt.value)}">${escapeHtml(opt.label)}</button>`).join('')}</div>${help}</div>`;
    }
    return `<div class="field"><label>${escapeHtml(field.label)}</label><input type="text" data-field="${field.key}" value="${escapeHtml(value == null ? '' : value)}" />${help}</div>`;
  }

  function bindFieldEvents(box, node) {
    $$('[data-field]', box).forEach((input) => {
      const key = input.dataset.field;
      if (!node.config) node.config = {};
      if (input.type === 'checkbox') {
        input.addEventListener('change', () => { node.config[key] = input.checked; markDirty(); renderNodes(); });
      } else if (input.tagName === 'SELECT') {
        input.addEventListener('change', () => { node.config[key] = input.value; markDirty(); renderNodes(); });
      } else {
        input.addEventListener('input', () => {
          node.config[key] = input.type === 'number' ? (input.value === '' ? '' : Number(input.value)) : input.value;
          markDirty();
        });
      }
    });
    $$('[data-multiselect]', box).forEach((wrap) => {
      const key = wrap.dataset.multiselect;
      $$('.chip-option', wrap).forEach((chip) => {
        chip.addEventListener('click', () => {
          if (!node.config) node.config = {};
          const current = Array.isArray(node.config[key]) ? node.config[key].slice() : [];
          const value = chip.dataset.value;
          const index = current.indexOf(value);
          if (index >= 0) current.splice(index, 1); else current.push(value);
          node.config[key] = current;
          chip.classList.toggle('on');
          markDirty();
          renderNodes();
        });
      });
    });
  }

  function deleteNode(id) {
    state.flow.nodes = state.flow.nodes.filter((n) => n.id !== id);
    state.flow.edges = state.flow.edges.filter((e) => e.from !== id && e.to !== id);
    state.selectedNodeId = null;
    markDirty(); renderNodes(); renderEdges(); renderInspector();
  }

  function duplicateNode(node) {
    const copy = clone(node);
    copy.id = 'n' + Date.now().toString(36);
    copy.x = Math.min(1240, node.x + 40);
    copy.y = Math.min(700, node.y + 130);
    copy.title = node.title + ' 副本';
    state.flow.nodes.push(copy);
    state.selectedNodeId = copy.id;
    markDirty(); renderNodes(); renderEdges(); renderInspector();
  }

  /* ------------------------------------------------------------ 保存 */

  function markDirty() {
    state.dirty = true;
    $('#dirtyBadge').classList.remove('hidden');
  }

  function openVersions() {
    const flow = state.flow;
    if (state.dirty || !flow.id) { toast('请先保存当前草稿'); return; }
    const versions = flow.versions || [{number:1}];
    const active = flow.versions ? flow.activeVersion : 1;
    openModal(`<div class="modal-head"><h2>流程版本</h2><button class="modal-close" data-close>×</button></div>
      <p>当前启用：${active ? '版本 ' + active : '尚未启用'}。试跑使用草稿。</p>
      <button class="button primary" id="publishDraft">启用已保存的草稿</button>
      ${versions.filter(v => v.number !== active).map(v => `<button class="button" data-version="${v.number}">切回版本 ${v.number}</button>`).join('')}`);
    async function activate(version) {
      try {
        const data = await api('/api/flows/' + encodeURIComponent(flow.id) + '/versions', {
          method:'POST', body:JSON.stringify({expected:flow.updatedAt, version}),
        });
        const index = state.flows.findIndex(item => item.id === flow.id);
        state.flows[index] = data.flow;
        state.flow = clone(data.flow);
        closeModal(); renderTopbar(); toast('已启用版本 ' + data.flow.activeVersion);
      } catch (error) { toast(error.message); }
    }
    $('#publishDraft').onclick = () => activate(null);
    $$('[data-version]').forEach(btn => { btn.onclick = () => activate(Number(btn.dataset.version)); });
  }

  async function saveFlow() {
    if (!state.flow) return;
    try {
      const payload = {
        expected: state.flow.updatedAt,
        name: $('#flowNameInput').value.trim() || '未命名流程',
        desc: state.flow.desc || '',
        tag: state.flow.tag || '',
        nodes: state.flow.nodes,
        edges: state.flow.edges,
      };
      let flow;
      if (state.flow.id && state.flows.some((f) => f.id === state.flow.id)) {
        const data = await api('/api/flows/' + encodeURIComponent(state.flow.id), { method: 'PUT', body: JSON.stringify(payload) });
        flow = data.flow;
      } else {
        const data = await api('/api/flows', { method: 'POST', body: JSON.stringify(payload) });
        flow = data.flow;
      }
      state.flow = clone(flow);
      const index = state.flows.findIndex((f) => f.id === flow.id);
      if (index >= 0) state.flows[index] = flow; else state.flows.unshift(flow);
      state.dirty = false;
      $('#dirtyBadge').classList.add('hidden');
      $('#flowNameInput').value = state.flow.name;
      if (!location.hash.includes(state.flow.id)) location.hash = '#/flow/' + encodeURIComponent(state.flow.id);
      renderTopbar();
      toast('流程已保存');
    } catch (error) {
      toast('保存失败：' + error.message);
    }
  }

  /* ------------------------------------------------------------ 运行 */

  function openRunPicker(flow) {
    if (flow && (!state.flow || state.flow.id !== flow.id)) openFlow(flow.id);
    const targetFlow = flow || state.flow;
    if (!targetFlow) return;
    const cases = state.cases || [];
    if (!cases.length) {
      // 不用案例库：直接拿一条临时空案例试跑（真实操作类技能没有案件号会跳过，不会误跑）
      closeModal();
      executeRun(targetFlow, null, { caseNo: '试跑-临时案例', insured: '', place: '', claimType: '', caseType: '', holder: '', agent: '', policy: {}, invoices: [] });
      return;
    }
    openModal(`
      <div class="modal-head">
        <div><h2>选择一个案例运行</h2></div>
        <button class="modal-close" data-close>×</button>
      </div>
      <p class="modal-desc">用案例跑一遍流程，看看每一步的判断和结论。不会写入任何真实系统。</p>
      ${cases.length ? '<button class="button" id="batchTrial">试跑全部案例</button>' : ''}
      <div class="run-picker">
        ${cases.map((c) => `<button class="run-case" data-case-id="${escapeHtml(c.id)}">
          <span class="case-main"><strong>${escapeHtml(c.name)}</strong><span>${escapeHtml(c.brief || '')}</span></span>
          <span class="case-tag tag" style="background:${(TAG_COLOR[c.tag] || '#74768f')}14;color:${TAG_COLOR[c.tag] || '#74768f'}">${escapeHtml(c.tag || '案例')}</span>
        </button>`).join('') || '<div class="recent-empty">案例库是空的</div>'}
      </div>`);
    const batch = $('#batchTrial');
    if (batch) batch.onclick = () => runTrialBatch(clone(targetFlow), cases.slice());
    $$('.run-case').forEach((btn) => btn.addEventListener('click', () => {
      closeModal();
      executeRun(targetFlow, btn.dataset.caseId);
    }));
  }

  async function runTrialBatch(flow, cases) {
    const box = openModal('<div class="modal-head"><h2>批量试跑</h2><button class="modal-close" data-close>×</button></div><p id="batchProgress" role="status"></p><ol id="batchResults"></ol>');
    const progress = box.querySelector('#batchProgress');
    const results = box.querySelector('#batchResults');
    let attention = 0;
    for (const [index, sample] of cases.entries()) {
      progress.textContent = `正在处理 ${index + 1}/${cases.length} · ${sample.name}`;
      const row = document.createElement('li');
      try {
        const {run} = await api('/api/runs', {method:'POST', body:JSON.stringify({flow, caseId:sample.id})});
        const issues = (run.issues || []).map(issue => issue.text);
        const review = run.status !== 'done' || issues.length > 0;
        if (review) attention++;
        const status = run.status === 'paused' ? '待确认' : run.verdict?.title || run.status;
        row.textContent = [sample.name, status, ...issues].join(' · ');
      } catch (error) {
        attention++;
        row.textContent = sample.name + ' · 试跑失败 · ' + error.message;
      }
      results.append(row);
    }
    progress.textContent = `已处理 ${cases.length} 个案例，${attention} 个需要关注`;
    refreshRecent();
  }

  async function executeRun(flow, caseId, caseData) {
    if (!flow.nodes.length) { toast('流程里还没有节点'); return; }
    state.run = null;
    $('#runDock').classList.remove('hidden');
    $('#runDock').innerHTML = `<div class="run-head"><span class="run-state-dot running"></span><span class="run-title">正在运行…</span><span class="run-sub">${escapeHtml(flow.name)}</span></div><div class="run-body"><div class="run-steps"><div class="run-empty">准备中…</div></div><div class="run-detail"><div class="run-empty">正在执行节点</div></div></div>`;
    try {
      const data = await api('/api/runs', { method: 'POST', body: JSON.stringify({ flow, caseId, case: caseData || undefined }) });
      state.run = data.run;
      state.activeStepIndex = Math.max(0, data.run.steps.length - 1);
      renderRunDock();
      renderNodes();
      renderInspector();
      if (data.run.status === 'paused') toast('流程已暂停，等待你确认');
      refreshRecent();
    } catch (error) {
      $('#runDock').classList.remove('hidden');
      $('#runDock').innerHTML = `<div class="run-head"><span class="run-state-dot error"></span><span class="run-title">运行失败</span><span class="run-sub">${escapeHtml(error.message)}</span><span class="run-head-actions"><button class="button small" id="closeRunBtn">关闭</button></span></div>`;
      $('#closeRunBtn').addEventListener('click', closeRun);
      toast('运行失败：' + error.message);
    }
  }

  async function continueRun(action) {
    if (!state.run) return;
    try {
      const data = await api('/api/runs/' + encodeURIComponent(state.run.id) + '/continue', { method: 'POST', body: JSON.stringify({ action }) });
      state.run = data.run;
      state.activeStepIndex = Math.max(0, data.run.steps.length - 1);
      renderRunDock();
      renderNodes();
      renderInspector();
      refreshRecent();
    } catch (error) {
      toast('继续失败：' + error.message);
    }
  }

  function closeRun() {
    state.run = null;
    state.activeStepIndex = 0;
    $('#runDock').classList.add('hidden');
    renderNodes();
    renderInspector();
  }

  function buildSkillDetail(step) {
    const fields = step.fields || [];
    const get = (label) => { const f = fields.find((x) => x.label === label); return f && f.value != null ? String(f.value) : ''; };
    const splitJob = (raw) => { const s = String(raw || ''); const i = s.indexOf('工作单位'); if (i >= 0) return [s.slice(0, i).replace(/[　\s]+$/, ''), s.slice(i).replace(/^工作单位[：:]?/, '')]; return [s, '']; };
    const jobClaim = splitJob(get('职业（理赔层）'))[0];
    const [jobPolicy, unitPolicy] = splitJob(get('保单层-职业'));
    const mismatch = String(get('职业是否一致')).indexOf('否') === 0;
    const norm = (v) => String(v || '').replace(/\s/g, '').replace(/^\d+--?/, '').replace(/（[^）]*）/g, '');
    const rows = [
      ['姓名', get('被保人姓名') || get('保单层-被保人'), get('保单层-被保人'), false],
      ['身份证号', get('身份证号'), get('保单层-证件号'), false],
      ['证件有效期', get('证件有效期'), get('保单层-证件有效期'), false],
      ['职业', jobClaim, jobPolicy, mismatch],
      ['工作单位', '—', unitPolicy, false],
      ['联系地址', get('联系地址'), '—', false],
    ];
    const cmpRows = rows.map(([name, left, right, bad]) => {
      const bothHave = left && right && left !== '—' && right !== '—';
      const diff = bad || (bothHave && norm(left) !== norm(right) && name !== '工作单位');
      return `<tr class="${diff ? 'bad' : ''}"><td class="k">${escapeHtml(name)}</td><td>${escapeHtml(left || '—')}</td><td>${escapeHtml(right || '—')}</td></tr>`;
    }).join('');
    const blockImage = (text) => /自付金额|出生证明|户口本|孩子本人页|情况说明|影像/.test(String(text || ''));
    const problems = fields.filter((f) => /^问题\d+$/.test(f.label)).map((f) => String(f.value).replace(/^[A-Za-z0-9\-]+[：:]\s*/, '')).filter((v) => !blockImage(v));
    const pendings = fields.filter((f) => /^待核\d+$/.test(f.label)).map((f) => String(f.value).replace(/^[A-Za-z0-9\-]+[：:]\s*/, '')).filter((v) => !blockImage(v));
    const stats = get('统计');
    let html = `<table class="skill-compare"><thead><tr><th>字段</th><th>理赔层</th><th>保单层</th></tr></thead><tbody>${cmpRows}</tbody></table>`;
    if (problems.length) {
      html += '<div class="skill-problems"><h5>发现的问题</h5>' + problems.map((p, i) => `<p class="bad-line">问题${i + 1}：${escapeHtml(p)}</p>`).join('') + '</div>';
    } else {
      html += '<div class="skill-problems"><h5>发现的问题</h5><p>未发现问题</p></div>';
    }
    if (pendings.length) {
      html += '<div class="skill-problems"><h5>待人工确认</h5>' + pendings.map((p, i) => `<p>待确认${i + 1}：${escapeHtml(p)}</p>`).join('') + '</div>';
    }
    if (stats) html += `<p class="detail-summary">${escapeHtml(stats)}</p>`;
    return html;
  }

  function renderRunDock() {
    const run = state.run;
    if (!run) return;
    const dock = $('#runDock');
    dock.classList.remove('hidden');
    const statusText = { running: '正在运行', paused: '等待人工确认', done: '运行完成', blocked: '已暂停', error: '运行中断' }[run.status] || run.status;
    const stepsHtml = run.steps.map((step, index) => `
      <div class="run-step ${index === state.activeStepIndex ? 'active' : ''}" data-step="${index}">
        <span class="step-index ${statusClass(step.status)}">${index + 1}</span>
        <span class="step-body"><strong>${escapeHtml(step.title)}</strong><span>${escapeHtml(step.summary || STATUS_TEXT[step.status] || '')}</span></span>
      </div>`).join('') || '<div class="run-empty">还没有执行的节点</div>';
    const step = run.steps[state.activeStepIndex];
    let detail = '<div class="run-empty">点左边任意一步查看详细结果</div>';
    if (step) {
      const isSkill = (step.fields || []).some((f) => /^问题\d+$/.test(f.label) || f.label === '职业是否一致' || f.label === '立案号');
      const skillHtml = isSkill ? buildSkillDetail(step) : '';
      const fields = (step.fields || []).filter((f) => !isSkill).map((f) => `<dt>${escapeHtml(f.label)}</dt><dd class="${f.state || ''}">${escapeHtml(f.value == null ? '' : f.value)}</dd>`).join('');
      const issues = (step.issues || []).map((x) => `<li>${escapeHtml(x)}</li>`).join('');
      const checklist = step.output && Array.isArray(step.output.checklist) && step.output.checklist.length
        ? `<div class="note-box"><strong>确认清单</strong><br/>${step.output.checklist.map((x) => '· ' + escapeHtml(x)).join('<br/>')}</div>` : '';
      const clipboard = step.output && step.output.clipboard
        ? `<button class="button small" style="margin-top:10px" data-copy-run="${encodeURIComponent(step.output.clipboard)}">${icon('copy', 13)} 复制台账行</button>` : '';
      detail = `
        <h4>${escapeHtml(step.title)} <span class="node-chip ${statusClass(step.status)}">${escapeHtml(STATUS_TEXT[step.status] || step.status)}</span></h4>
        <p class="detail-summary">${escapeHtml(step.summary || '')}</p>
        ${skillHtml}
        ${fields ? `<dl class="kv-list">${fields}</dl>` : ''}
        ${issues ? `<div class="issue-box"><h5>发现的问题</h5><ul>${issues}</ul></div>` : ''}
        ${step.note ? `<div class="note-box">${escapeHtml(step.note)}</div>` : ''}
        ${checklist}
        ${clipboard}`;
    }
    const doneSteps = run.steps.filter((s) => s.status === 'done');
    const keyStep = run.steps.filter((s) => (s.title || '').indexOf('信息对比') >= 0).pop();
    const keyFields = keyStep ? (keyStep.fields || []).filter((f) => f.label !== '原始输出') : [];
    const summaryCard = `<div class="note-box" style="margin-bottom:12px">
      <strong>本次试跑结果</strong><br/>
      案件：${escapeHtml(run.caseName || '未指定')}　状态：${escapeHtml(statusText)}　完成 ${doneSteps.length}/${run.steps.length} 步${run.issues.length ? '　问题 ' + run.issues.length + ' 项' : ''}
      ${keyFields.length ? '<br/>' + keyFields.map((f) => escapeHtml(f.label) + '：' + escapeHtml(f.value == null ? '' : f.value)).join('　') : ''}
      ${run.verdict && run.verdict.text ? '<br/>建议：' + escapeHtml(run.verdict.text) : ''}
    </div>`;
    const verdict = run.verdict ? `<div class="verdict ${run.verdict.level}"><strong>${escapeHtml(run.verdict.title)}</strong>${escapeHtml(run.verdict.text)}</div>` : '';
    const expanded = run.status === 'paused' && state.dockExpanded !== false;
    dock.classList.toggle('dock-expanded', expanded);
    dock.innerHTML = `
      <div class="run-head">
        <span class="run-state-dot ${RUN_DOT[run.status] || ''}"></span>
        <span class="run-title">${statusText}</span>
        <span class="run-sub">${escapeHtml(run.flowName)} · ${escapeHtml(run.caseName)}${run.issues.length ? ' · ' + run.issues.length + ' 项问题' : ''}</span>
        <button class="dock-toggle" id="runDockToggle" title="收起/展开">${expanded ? '▼' : '▲'}</button>
        <span class="run-head-actions">
          ${run.status === 'paused' ? `<button class="button primary small" id="runContinueBtn">继续执行</button><button class="button small" id="runSkipBtn">跳过确认</button>` : ''}
          <button class="button small" id="closeRunBtn">关闭</button>
        </span>
      </div>
      <div class="run-body">
        <div class="run-steps">${stepsHtml}</div>
        <div class="run-detail">${summaryCard}${detail}${verdict}</div>
      </div>`;
    $$('.run-step').forEach((el) => el.addEventListener('click', () => {
      state.activeStepIndex = Number(el.dataset.step);
      renderRunDock();
    }));
    const dockToggle = $('#runDockToggle');
    if (dockToggle) dockToggle.addEventListener('click', () => {
      state.dockExpanded = !(run.status === 'paused' && state.dockExpanded !== false);
      renderRunDock();
    });
    const closeBtn = $('#closeRunBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeRun);
    const cont = $('#runContinueBtn');
    if (cont) cont.addEventListener('click', () => continueRun('continue'));
    const skip = $('#runSkipBtn');
    if (skip) skip.addEventListener('click', () => continueRun('skip'));
    const copyBtn = dock.querySelector('[data-copy-run]');
    if (copyBtn) copyBtn.addEventListener('click', () => copyText(decodeURIComponent(copyBtn.dataset.copyRun)));
  }

  async function refreshRecent() {
    try {
      const data = await api('/api/runs/recent');
      state.recentRuns = data.runs || [];
    } catch (error) { /* ignore */ }
  }

  /* ------------------------------------------------------------ 弹窗通用 */

  let modalCloser = null;
  function openModal(html, className) {
    const backdrop = $('#modalBackdrop');
    const box = $('#modalBox');
    box.className = 'modal' + (className ? ' ' + className : '');
    box.innerHTML = html;
    backdrop.classList.remove('hidden');
    $$('[data-close]', box).forEach((btn) => btn.addEventListener('click', closeModal));
    backdrop.onclick = (event) => { if (event.target === backdrop) closeModal(); };
    modalCloser = () => { backdrop.classList.add('hidden'); box.innerHTML = ''; };
    return box;
  }
  function closeModal() {
    if (modalCloser) modalCloser();
    modalCloser = null;
  }

  function openCases() {
    const cases = state.cases || [];
    const box = openModal(`
      <div class="modal-head"><div><h2>案例库</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">案例库只保存你手动新增的本地案例，系统不会自动生成。先用真实案例的结构把流程跑顺，再接实时读取。</p>
      <div class="cap-list">
        ${cases.map((c) => `<div class="cap-item">
          <span class="cap-status on" style="background:${TAG_COLOR[c.tag] || '#74768f'}"></span>
          <div class="cap-main"><strong>${escapeHtml(c.name)} <span class="tag" style="background:${(TAG_COLOR[c.tag] || '#74768f')}14;color:${TAG_COLOR[c.tag] || '#74768f'}">${escapeHtml(c.tag || '案例')}</span></strong><span>${escapeHtml(c.brief || '')}</span></div>
          <span style="font-size:11px;color:var(--muted);flex:none">自付 ${Number(c.selfPay || 0).toFixed(2)} 元</span>
          <button class="icon-button" style="width:30px;height:30px" data-del-case="${escapeHtml(c.id)}" title="删除案例">${icon('trash', 13)}</button>
        </div>`).join('') || '<div class="recent-empty">案例库是空的，先新增一个。</div>'}
      </div>
      <div class="modal-actions"><button class="button primary" id="newCaseBtn">＋ 新增案例</button><button class="button" data-close>关闭</button></div>`, 'wide');
    box.querySelector('#newCaseBtn').addEventListener('click', openCaseForm);
    $$('[data-del-case]', box).forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirm('删除这个案例？')) return;
      try {
        await api('/api/cases/' + encodeURIComponent(btn.dataset.delCase), { method: 'DELETE' });
        state.cases = state.cases.filter((c) => c.id !== btn.dataset.delCase);
        openCases();
        toast('案例已删除');
      } catch (error) { toast('删除失败：' + error.message); }
    }));
  }

  function openCaseForm() {
    const input = (id, label, placeholder, value, type) => `<div class="field"><label>${label}</label><input id="${id}" type="${type || 'text'}" placeholder="${escapeHtml(placeholder || '')}" value="${escapeHtml(value || '')}" /></div>`;
    const box = openModal(`
      <div class="modal-head"><div><h2>新增案例</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">照着真实案件的字段填一份。不需要审核真实数据，只用来检查流程判断得对不对。</p>
      <div class="form-section">
        <h4>案例说明</h4>
        <div class="form-grid">
          ${input('cfName', '案例名称 *', '例如：骨折门诊 · 普通案件')}
          <div class="field"><label>标签</label><select id="cfTag"><option>普通</option><option>简易</option><option>风险</option><option selected>自定义</option></select></div>
        </div>
        ${input('cfBrief', '一句话说明', '例如：自付 6820 元，资料一致，应改普通案件')}
      </div>
      <div class="form-section">
        <h4>理赔层</h4>
        <div class="form-grid">
          ${input('cfCaseNo', '立案号', 'LA...')}
          ${input('cfInsured', '出险人', '')}
          ${input('cfApplicant', '申请人', '')}
          ${input('cfAgent', '业务员', '')}
          <div class="field"><label>当前案件类型</label><select id="cfCaseType"><option>简易案件</option><option>普通案件</option></select></div>
          ${input('cfClaimType', '理赔类型', '意外医疗', '意外医疗')}
          ${input('cfHospital', '医院', '')}
          <div class="field"><label>性别</label><select id="cfGender"><option>男</option><option>女</option></select></div>
          ${input('cfBirthDate', '出生日期', '', '', 'date')}
          ${input('cfAccidentDate', '事故日期', '', '', 'date')}
          ${input('cfOccupation', '职业', '')}
          ${input('cfOccupationCode', '职业代码', '例如 6230201')}
          ${input('cfWorkUnit', '工作单位', '')}
          ${input('cfAddress', '联系地址', '')}
          ${input('cfSelfPay', '自付金额（元）', '0.00', '', 'number')}
          ${input('cfImageCount', '影像张数', '0', '', 'number')}
        </div>
      </div>
      <div class="form-section">
        <h4>保单层</h4>
        <div class="form-grid">
          ${input('cfPolicyNo', '保单号', '')}
          ${input('cfHolder', '投保人', '')}
          ${input('cfPolicyInsured', '被保人', '')}
          ${input('cfPolicyAgent', '签单代理人', '')}
          ${input('cfPolicyOccupation', '职业', '')}
          ${input('cfPolicyWorkUnit', '工作单位', '')}
          ${input('cfPolicyAddress', '联系地址', '')}
          ${input('cfRider', '险种名称', '意外伤害医疗', '意外伤害医疗')}
          ${input('cfStatus', '状态', '有效', '有效')}
          ${input('cfStart', '保险起期', '', '', 'date')}
          ${input('cfEnd', '保险止期', '', '', 'date')}
        </div>
      </div>
      <div class="form-section">
        <h4>票据</h4>
        <div class="field"><label>票据明细（一行一张）</label><textarea id="cfInvoices" rows="4" placeholder="FP001 | 2026-10-12 | 门诊诊查费 | 80&#10;FP002 | 2026-10-12 | 药品费 | 1200"></textarea><div class="help">格式：票号 | 日期 | 项目 | 金额。没有票号也可以写「项目 | 金额」。</div></div>
      </div>
      <div class="modal-actions"><button class="button" data-close>取消</button><button class="button primary" id="saveCaseBtn">保存案例</button></div>`, 'wide');

    box.querySelector('#saveCaseBtn').addEventListener('click', async () => {
      const val = (id) => box.querySelector('#' + id)?.value.trim() || '';
      const name = val('cfName');
      if (!name) { toast('先填案例名称'); return; }
      const invoices = val('cfInvoices').split(/\n+/).map((line) => line.trim()).filter(Boolean).map((line) => {
        const parts = line.split(/[|｜\t,，]/).map((x) => x.trim()).filter(Boolean);
        let no = ''; let date = ''; let item = ''; let amount = 0;
        if (parts.length >= 4) { no = parts[0]; date = parts[1]; item = parts[2]; amount = Number(parts[3]); }
        else if (parts.length === 3) { no = parts[0]; item = parts[1]; amount = Number(parts[2]); }
        else if (parts.length === 2) { item = parts[0]; amount = Number(parts[1]); }
        else { amount = Number(parts[0]); }
        return { no, date, item, amount: Number.isFinite(amount) ? amount : 0 };
      });
      const body = {
        name, tag: val('cfTag'), brief: val('cfBrief'), expectedType: val('cfCaseType'),
        caseNo: val('cfCaseNo'), insured: val('cfInsured'), applicant: val('cfApplicant'), agent: val('cfAgent'),
        caseType: val('cfCaseType'), claimType: val('cfClaimType'), hospital: val('cfHospital'),
        occupation: val('cfOccupation'), occupationCode: val('cfOccupationCode'), workUnit: val('cfWorkUnit'), address: val('cfAddress'),
        gender: val('cfGender'), birthDate: val('cfBirthDate'), accidentDate: val('cfAccidentDate'),
        selfPay: val('cfSelfPay'), imageCount: val('cfImageCount'),
        policy: {
          policyNo: val('cfPolicyNo'), holder: val('cfHolder'), insured: val('cfPolicyInsured'), agent: val('cfPolicyAgent'),
          occupation: val('cfPolicyOccupation'), workUnit: val('cfPolicyWorkUnit'), address: val('cfPolicyAddress'),
          riderName: val('cfRider'), status: val('cfStatus'), startDate: val('cfStart'), endDate: val('cfEnd'),
        },
        invoices,
      };
      try {
        const data = await api('/api/cases', { method: 'POST', body: JSON.stringify(body) });
        state.cases.push(data.case);
        closeModal();
        toast('案例已保存，可以运行流程了');
      } catch (error) { toast('保存失败：' + error.message); }
    });
  }

  function explainApiError(detail) {
    const message = String(detail || '').trim();
    if (!message) return '未知错误';
    if (/authentication|invalid.*key|api key/i.test(message)) return `密钥无效或已过期（${message}）`;
    if (/model/i.test(message)) return `模型名不对（${message}）`;
    if (/insufficient|balance/i.test(message)) return `账户余额不足（${message}）`;
    if (/timeout/i.test(message)) return `连接超时（${message}）`;
    if (/ENOTFOUND|ECONNREFUSED|fetch failed/i.test(message)) return `地址连不上（${message}）`;
    return message;
  }

  const MODEL_OPTIONS = [
    { value: 'deepseek-flash', label: 'deepseek-flash（V4.1 Flash）' },
    { value: 'deepseek-v4-pro', label: 'deepseek-v4-pro' },
  ];
  function modelOptions(current) {
    const value = current === 'deepseek-v4-pro' ? 'deepseek-v4-pro' : 'deepseek-flash';
    return MODEL_OPTIONS.map((item) => `<option value="${item.value}" ${item.value === value ? 'selected' : ''}>${item.label}</option>`).join('');
  }

  function openSettings() {
    const s = state.settings || {};
    const box = openModal(`
      <div class="modal-head"><div><h2>接口设置</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">「AI 复核」「AI 帮我搭」和 Agent 对话会用到模型。密钥只保存在本机。</p>
      <div class="field"><label>接口地址</label><input id="setEndpoint" type="text" value="${escapeHtml(s.endpoint || 'https://api.deepseek.com')}" /></div>
      <div class="field"><label>API 密钥</label><input id="setKey" type="password" value="${escapeHtml(s.key || '')}" placeholder="sk-..." /></div>
      <div class="two-col">
        <div class="field">
          <label>文字模型</label>
          <select id="setTextModel">${modelOptions(s.textModel || 'deepseek-flash')}</select>
        </div>
        <div class="field">
          <label>图片模型</label>
          <select id="setImageModel">${modelOptions(s.imageModel || 'deepseek-flash')}</select>
        </div>
      </div>
      <div class="help" style="margin-top:-6px">文字和图片都用 deepseek-flash（V4.1 Flash）；以后想换更强的文字模型，可以选 deepseek-v4-pro。</div>
      <div class="field"><label>飞书机器人 Webhook（可选）</label><input id="setFeishu" type="text" value="${escapeHtml(s.feishuWebhook || '')}" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..." /></div>
      <label class="check-row"><input type="checkbox" id="setEnabled" ${s.enabled ? 'checked' : ''}/> 启用云端模型</label>
      <div class="test-result" id="settingsTest" style="margin-top:14px">可以先点「测试连接」，成功后再保存。</div>
      <div class="modal-actions"><button class="button small" id="testSettingsBtn">测试连接</button><button class="button primary" id="saveSettingsBtn">保存</button></div>`, 'narrow');

    box.querySelector('#testSettingsBtn').addEventListener('click', async () => {
      const result = box.querySelector('#settingsTest');
      result.className = 'test-result';
      result.textContent = '正在连接…';
      try {
        const response = await fetch('/api/settings/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            endpoint: box.querySelector('#setEndpoint').value.trim(),
            key: box.querySelector('#setKey').value.trim(),
            textModel: box.querySelector('#setTextModel').value.trim(),
          }),
        });
        const data = await response.json().catch(() => ({}));
        let message = data.ok ? `连接成功：${data.detail || ''}` : `连接失败：${explainApiError(data.detail || data.error || `HTTP ${response.status}`)}`;
        if (!data.ok && /model|模型/i.test(data.detail || '')) message += '。模型名要精确填 deepseek-flash，不要带中文说明。';
        result.textContent = message;
        result.className = 'test-result ' + (data.ok ? 'ok' : 'bad');
      } catch (error) {
        result.textContent = '连接失败：' + error.message;
        result.className = 'test-result bad';
      }
    });

    box.querySelector('#saveSettingsBtn').addEventListener('click', async () => {
      const textModel = box.querySelector('#setTextModel').value.trim() || 'deepseek-flash';
      const imageModel = box.querySelector('#setImageModel').value.trim() || 'deepseek-flash';
      try {
        const data = await api('/api/settings', { method: 'POST', body: JSON.stringify({
          endpoint: box.querySelector('#setEndpoint').value.trim(),
          key: box.querySelector('#setKey').value.trim(),
          textModel,
          imageModel,
          feishuWebhook: box.querySelector('#setFeishu').value.trim(),
          enabled: box.querySelector('#setEnabled').checked,
        }) });
        state.settings = data.settings;
        closeModal();
        renderTopbar();

        toast('设置已保存');
      } catch (error) { toast('保存失败：' + error.message); }
    });
  }

  function openTemplates() {
    const box = openModal(`
      <div class="modal-head"><div><h2>用模板新建流程</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">模板会复制成一条新流程，原来的流程不会被改动。</p>
      <div class="template-cards">
        ${state.templates.map((tpl) => `<div class="template-card">
          <span class="template-icon">${icon('layers', 18)}</span>
          <div style="flex:1;min-width:0"><h4>${escapeHtml(tpl.name)}${tpl.tag ? `<span class="tag">${escapeHtml(tpl.tag)}</span>` : ''}</h4><p>${tpl.desc ? escapeHtml(tpl.desc) + ' · ' : ''}${tpl.nodes.length} 个节点</p></div>
          <button class="button primary small" data-use="${escapeHtml(tpl.id)}">使用</button>
        </div>`).join('') || '<div class="recent-empty">暂无流程模板</div>'}
      </div>`);
    $$('[data-use]', box).forEach((btn) => btn.addEventListener('click', async () => {
      const tpl = state.templates.find((t) => t.id === btn.dataset.use);
      if (!tpl) return;
      try {
        const data = await api('/api/flows', { method: 'POST', body: JSON.stringify({ name: tpl.name, desc: tpl.desc, tag: tpl.tag, nodes: tpl.nodes, edges: tpl.edges }) });
        state.flows.unshift(data.flow);
        closeModal();
        toast('已从模板新建流程');
        openFlow(data.flow.id);
      } catch (error) { toast('新建失败：' + error.message); }
    }));
  }

  function openNewFlow() {
    const box = openModal(`
      <div class="modal-head"><div><h2>新建流程</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">先起个名字；建好后从左边节点库拖节点，或者点节点添加。</p>
      <div class="field"><label>流程名称</label><input id="newFlowName" type="text" placeholder="例如：意外医疗理赔 · 我的流程" /></div>
      <div class="field"><label>说明（可选）</label><textarea id="newFlowDesc" rows="3" placeholder="这条流程解决什么问题"></textarea></div>
      <div class="modal-actions"><button class="button" data-close>取消</button><button class="button primary" id="createFlowBtn">创建并搭建</button></div>`);
    setTimeout(() => box.querySelector('#newFlowName').focus(), 30);
    box.querySelector('#createFlowBtn').addEventListener('click', async () => {
      const name = box.querySelector('#newFlowName').value.trim();
      if (!name) { toast('先填流程名称'); return; }
      try {
        const data = await api('/api/flows', { method: 'POST', body: JSON.stringify({
          name,
          desc: box.querySelector('#newFlowDesc').value.trim(),
          nodes: [{ id: 'n1', type: 'start', title: '新案件进入', x: 80, y: 60, config: { note: '新案件进入' } }],
          edges: [],
        }) });
        state.flows.unshift(data.flow);
        closeModal();
        openFlow(data.flow.id);
        toast('流程已创建，开始加节点吧');
      } catch (error) { toast('创建失败：' + error.message); }
    });
  }

  function openAi() {
    const box = openModal(`
      <div class="modal-head"><div><h2>一句话，搭一条流程</h2></div><button class="modal-close" data-close>×</button></div>
      <p class="modal-desc">描述你想怎么处理案件，模型会选节点、排顺序，生成一条可以继续改的流程。</p>
      <div class="field"><label>你的想法</label><textarea id="aiIdea" rows="4" placeholder="例如：先读案件和保单，对比职业和业务员，核对意外医疗险种和票据金额，4500 以上按普通案件，最后人工确认并生成台账。"></textarea></div>
      <div class="test-result" id="aiResult">还没有生成。</div>
      <div class="modal-actions"><button class="button" data-close>取消</button><button class="button primary" id="generateFlowBtn">${icon('sparkles', 14)} 生成流程</button></div>`);
    box.querySelector('#generateFlowBtn').addEventListener('click', async () => {
      const idea = box.querySelector('#aiIdea').value.trim();
      const result = box.querySelector('#aiResult');
      if (!idea) { toast('先写一句想法'); return; }
      result.className = 'test-result';
      result.textContent = '正在生成…';
      try {
        const data = await api('/api/ai/flow', { method: 'POST', body: JSON.stringify({ idea }) });
        const created = await api('/api/flows', { method: 'POST', body: JSON.stringify(data.flow) });
        state.flows.unshift(created.flow);
        closeModal();
        openFlow(created.flow.id);
        toast('AI 流程已生成，可以继续改');
      } catch (error) {
        result.className = 'test-result bad';
        result.textContent = '生成失败：' + error.message;
      }
    });
  }

  function openCapabilities() {
    location.hash = '#/tools';
  }

  function renderCapabilities(box) {
    const caps = state.capabilities || [];
    box.innerHTML = `<h1>工具与能力</h1>
      <div class="cap-list">
        ${caps.map((cap) => {
          const ready = cap.exists;
          return `<div class="cap-item" data-cap-name="${escapeHtml(cap.name)}">
            <div class="cap-main"><strong>${escapeHtml(cap.name)}</strong>${cap.detail ? `<span>${escapeHtml(cap.detail)}</span>` : ''}
              ${cap.file ? `<details class="cap-location"><summary>文件位置</summary><code>${escapeHtml(cap.file)}</code></details>` : ''}</div>
            <span class="cap-tag ${ready ? '' : 'miss'}">${ready ? '可用' : '没找到'}</span>
          </div>`;
        }).join('') || '<p>暂无工具与能力。</p>'}
      </div>
`;
      bindCapabilityMenus(box);
}

  /* ------------------------------------------------------------ 首页交互 */

  function bindCapabilityMenus(box) {
    $$('.cap-item', box).forEach((el) => {
      const name = el.dataset.capName || '';
      const cap = (state.capabilities || []).find((c) => c.name === name && c.skillId);
      if (!cap) return;
      el.addEventListener('contextmenu', (event) => skillMenu(event, cap.skillId, cap.name));
    });
  }

  function bindHomeView() {
    $('#deskTask').onclick = goHome;
    $('#deskLibrary').onclick = openFlowLibrary;
    $('#deskTools').onclick = openCapabilities;
    $('#deskAgent').onclick = openAgent;
    if ($('#deskClause')) $('#deskClause').onclick = () => window.open('/clause.html', '_blank');   // 171 条款查询

    $('#deskCreate').onclick = openNewFlow;
    $('#brandBtn').addEventListener('click', () => { if (state.view !== 'desk') goHome(); });
  }

  /* ------------------------------------------------------------ 搭建器交互 */

  function selectBuilderPanel(panel) {
    $('#builderView').dataset.panel = panel;
    $$('.builder-panels button').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.panel === panel));
    });
  }

  function bindBuilder() {
    $$('.builder-panels button').forEach((button) => {
      button.addEventListener('click', () => selectBuilderPanel(button.dataset.panel));
    });
    $('#flowNameInput').addEventListener('input', (event) => {
      if (!state.flow) return;
      state.flow.name = event.target.value;
      markDirty();
      const current = $('.crumbs .current');
      if (current) current.textContent = state.flow.name || '未命名流程';
    });
    $('#zoomInBtn').addEventListener('click', () => setScale(state.scale + 0.1));
    $('#zoomOutBtn').addEventListener('click', () => setScale(state.scale - 0.1));
    $('#fitBtn').addEventListener('click', fitView);
    $('#autoLayoutBtn').addEventListener('click', autoLayout);

    const scroll = $('#canvasScroll');
    scroll.addEventListener('dragover', (event) => {
      if (!event.dataTransfer.types.includes('application/x-workflow-node')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    });
    scroll.addEventListener('drop', (event) => {
      const type = event.dataTransfer.getData('application/x-workflow-node');
      if (!Object.hasOwn(state.byType, type)) return;
      event.preventDefault();
      const bounds = $('#canvas').getBoundingClientRect();
      const x = (event.clientX - bounds.left) / state.scale - NODE_W / 2;
      const y = (event.clientY - bounds.top) / state.scale - NODE_H / 2;
      addNode(type, {
        x: Math.round(Math.max(0, Math.min(CANVAS_W - NODE_W, x))),
        y: Math.round(Math.max(0, Math.min(CANVAS_H - NODE_H, y))),
      });
    });
    scroll.addEventListener('pointerdown', (event) => {
      if (event.target.closest('.node') || event.target.closest('.edge-group')) return;
      if (event.button !== 0) return;
      state.pan = { x: event.clientX, y: event.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
      scroll.classList.add('panning');
      const onMove = (ev) => {
        if (!state.pan) return;
        scroll.scrollLeft = state.pan.left - (ev.clientX - state.pan.x);
        scroll.scrollTop = state.pan.top - (ev.clientY - state.pan.y);
      };
      const onUp = () => {
        state.pan = null;
        scroll.classList.remove('panning');
        document.removeEventListener('pointermove', onMove);
        document.removeEventListener('pointerup', onUp);
      };
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
    });

    scroll.addEventListener('wheel', (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      setScale(state.scale + (event.deltaY < 0 ? 0.08 : -0.08));
    }, { passive: false });

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { closeModal(); return; }
      const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
      if (!state.flow || typing) return;
      if ((event.key === 'Delete' || event.key === 'Backspace') && !event.ctrlKey) {
        if (state.selectedNodeId) { event.preventDefault(); deleteNode(state.selectedNodeId); }
        else if (state.selectedEdgeId) {
          event.preventDefault();
          state.flow.edges = state.flow.edges.filter((e) => e.id !== state.selectedEdgeId);
          state.selectedEdgeId = null;
          markDirty(); renderEdges(); renderInspector();
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); saveFlow(); }
    });

    window.addEventListener('beforeunload', (event) => {
      if (state.dirty) { event.preventDefault(); event.returnValue = ''; }
    });
  }

  /* ------------------------------------------------------------ 复制 */

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
    } catch (error) {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      toast('已复制到剪贴板');
    }
  }

  /* ------------------------------------------------------------ 启动 */

  async function boot() {
    initMarquee();
    bindHomeView();
    bindBuilder();
    bindAgent();
    try {
      const data = await api('/api/bootstrap');
      state.catalog = data.catalog;
      state.byType = Object.fromEntries(data.catalog.map((item) => [item.type, item]));
      state.flows = data.flows || [];
      state.templates = data.templates || [];
      state.cases = data.cases || [];
      state.settings = data.settings || {};
      state.capabilities = data.capabilities || [];
      state.recentRuns = data.recentRuns || [];
    } catch (error) {
      $('#deskView').classList.remove('hidden');
      $('#deskStart').classList.remove('hidden');
      $('#workspaceNav').classList.add('hidden');
      $('#deskCreate').classList.add('hidden');
      $('.desk-panels').classList.add('hidden');
      $('#deskFlows').innerHTML = `<div class="recent-empty" role="alert">加载失败：${escapeHtml(error.message)}。请确认本地服务在运行。
        <button class="button load-retry" id="retryLoad">重新加载</button></div>`;
      $('#retryLoad').onclick = () => location.reload();
      return;
    }
    route();
  }

  window.addEventListener('hashchange', route);
  boot();
})();
