# -*- coding: utf-8 -*-
import json
import os
import re
import time
from datetime import date as calendar_date
from pathlib import Path

RESULT_PATH = Path(os.environ["CLAIM_RESULT_PATH"])
OPENED = []


def clean(value):
    return " ".join(str(value or "").split())


def save(payload):
    RESULT_PATH.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


def click_element(js_find, delay=1.5):
    value = js(js_find)
    if not value:
        raise RuntimeError("页面上没有找到要点击的位置")
    point = json.loads(value)
    click_at_xy(point["x"], point["y"])
    time.sleep(delay)


def find_tab(fragment, excluded, timeout=5.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        for tab in list_tabs():
            if fragment in tab.get("url", "") and tab["target_id"] not in excluded:
                return tab
        time.sleep(0.3)
    return None


TABLE_JS = r"""(function(field, action, wanted) {
  const plain = s => (s || '').replace(/[\s\u00a0]+/g, '').trim();
  const SPEC = {
    '保单号': {
      label: '保单表',
      required: ['保单号', '投保人', '被保人', '保单状态'],
      aliases: {
        '保单号': ['保单号/投保单号', '保单号'],
        '投保人': ['投保人'],
        '被保人': ['被保人', '被保人姓名', '被保险人'],
        '保单状态': ['保单状态']
      }
    },
    '险种编码': {
      label: '险种明细表',
      required: ['险种编码', '险种名称', '被保人', '险种状态', '生效日期', '保险止期'],
      aliases: {
        '险种编码': ['险种编码'],
        '险种名称': ['险种名称'],
        '被保人': ['被保人姓名', '被保人', '被保险人'],
        '险种状态': ['险种状态'],
        '生效日期': ['生效日期'],
        '保险止期': ['保险止期']
      }
    }
  };
  const spec = SPEC[field];
  if (!spec) return JSON.stringify({ok: false, found: 0, error: '未知表类型：' + field});

  const rect = el => (el && el.getBoundingClientRect ? el.getBoundingClientRect() : {height: 0});
  const visible = el => rect(el).height > 0;
  const before = (a, b) => (a.compareDocumentPosition(b) & 4) !== 0;

  const tables = [...document.querySelectorAll('.el-table,table')].filter(el =>
    visible(el) && (el.matches('.el-table') || !el.closest('.el-table')));

  function headersOf(root) {
    const head = root.querySelector('.el-table__header-wrapper thead') || root.querySelector('thead');
    if (!head) return null;
    const trs = [...head.querySelectorAll('tr')];
    if (!trs.length) return null;
    const grid = trs.map(function (tr) {
      const row = [];
      [...tr.querySelectorAll('th,td')].forEach(function (cell) {
        if (cell.classList && cell.classList.contains('gutter')) return;
        const span = Math.max(1, parseInt(cell.getAttribute('colspan') || '1', 10) || 1);
        for (let k = 0; k < span; k++) row.push(cell);
      });
      return row;
    });
    const width = grid.reduce(function (n, row) { return Math.max(n, row.length); }, 0);
    if (!width) return null;
    const cols = [];
    for (let i = 0; i < width; i++) {
      const parts = [];
      for (const row of grid) {
        const cell = row[i];
        const text = plain(cell && (cell.getAttribute('title') || cell.textContent));
        if (text && parts.indexOf(text) < 0) parts.push(text);
      }
      cols.push({parts: parts, name: parts.length ? parts[parts.length - 1] : ''});
    }
    return cols;
  }

  function resolve(cols) {
    const map = {};
    for (const canon of spec.required) {
      const aliases = spec.aliases[canon] || [canon];
      let index = -1;
      for (let i = 0; i < cols.length && index < 0; i++) {
        for (const alias of aliases) {
          if (cols[i].parts.indexOf(alias) >= 0) { index = i; break; }
        }
      }
      if (index < 0) return null;
      map[canon] = {index: index, header: cols[index].name};
    }
    return map;
  }

  const matches = [];
  tables.forEach(function (root, index) {
    const cols = headersOf(root);
    const map = cols && resolve(cols);
    if (map) matches.push({root: root, index: index, cols: cols, map: map});
  });

  if (!matches.length) {
    return JSON.stringify({ok: false, found: 0, tables: tables.length, error: '未找到唯一「' + spec.label + '」：匹配 0 张（缺列或未加载）'});
  }
  if (matches.length > 1) {
    return JSON.stringify({ok: false, found: matches.length, tables: tables.length, error: '「' + spec.label + '」不唯一：匹配 ' + matches.length + ' 张'});
  }

  const hit = matches[0];
  const root = hit.root;
  const map = hit.map;
  const body = root.querySelector('.el-table__body-wrapper tbody') || root.querySelector('tbody');
  if (!body) return JSON.stringify({ok: false, found: 1, error: '「' + spec.label + '」缺少表体'});

  const records = [];
  for (const tr of [...body.querySelectorAll('tr')]) {
    const cells = [...tr.querySelectorAll('td')];
    if (!cells.length) continue;
    if (tr.classList && (tr.classList.contains('el-table__empty-row') || tr.classList.contains('el-table__row--placeholder'))) continue;
    if (tr.querySelector('.el-table__empty-text, .el-table__empty-block')) continue;
    if (cells.length === 1) {
      const span = parseInt(cells[0].getAttribute('colspan') || '1', 10) || 1;
      if (span > 1) continue;
    }
    const row = {};
    let filled = false;
    for (let i = 0; i < hit.cols.length; i++) {
      const cell = cells[i];
      const value = cell ? (cell.getAttribute('title') || (cell.querySelector('[title]') && cell.querySelector('[title]').title) || cell.textContent || '').trim() : '';
      row[hit.cols[i].name] = value;
      if (value) filled = true;
    }
    if (filled) records.push({tr: tr, row: row});
  }
  const rows = records.map(function (x) { return x.row; });

  const pagers = [...document.querySelectorAll('.el-pagination')].filter(visible);

  function pagerOf(table) {
    const block = table.closest('.card-layout');
    if (block) {
      const blockTables = tables.filter(function (t) { return block.contains(t); });
      const inner = [...block.querySelectorAll('.el-pagination')].filter(visible);
      if (blockTables.length === 1 && inner.length === 1) return inner[0];
    }
    const i = tables.indexOf(table);
    const nextTable = tables[i + 1];
    return pagers.find(function (p) {
      return before(table, p) && (!nextTable || before(p, nextTable));
    }) || null;
  }

  function totalOf(pager) {
    if (!pager) return null;
    const text = pager.textContent || '';
    const m = text.match(/共\s*(\d+)\s*条/);
    if (m) return parseInt(m[1], 10);
    const el = pager.querySelector('.el-pagination__total');
    if (el) {
      const m2 = (el.textContent || '').match(/(\d+)/);
      if (m2) return parseInt(m2[1], 10);
    }
    return null;
  }

  function activePage(pager) {
    if (!pager) return '';
    const el = pager.querySelector('.el-pager li.active,.el-pager li.is-active');
    if (el) return plain(el.textContent);
    const input = pager.querySelector('.el-input__inner');
    if (input && input.value) return plain(input.value);
    return '';
  }

  const pager = pagerOf(root);
  const hasPager = !!pager;
  const total = totalOf(pager);
  const page = activePage(pager);
  let pageCount = null;
  if (pager) {
    const nums = [...pager.querySelectorAll('.el-pager li')]
      .map(function (li) { return plain(li.textContent); })
      .filter(function (t) { return /^\d+$/.test(t); })
      .map(Number);
    if (nums.length) pageCount = Math.max.apply(null, nums);
    const sizeEl = pager.querySelector('.el-pagination__sizes .el-input__inner') || pager.querySelector('.el-select .el-input__inner');
    const size = sizeEl ? parseInt(String(sizeEl.value || '').replace(/\D/g, ''), 10) : NaN;
    if (total !== null && size > 0) pageCount = Math.ceil(total / size);
  }
  const next = pager ? pager.querySelector('button.btn-next,.btn-next') : null;
  const more = !!next && next.disabled !== true && next.getAttribute('aria-disabled') !== 'true' &&
    !(next.classList && next.classList.contains('disabled'));
  const masks = [...document.querySelectorAll('.el-loading-mask')].filter(visible);
  let loading = false;
  if (masks.length) {
    const blockNow = root.closest('.card-layout') || root.parentElement;
    const rr = root.getBoundingClientRect();
    loading = masks.some(function (m) {
      if (root.contains(m) || (blockNow && blockNow.contains(m))) return true;
      const mr = m.getBoundingClientRect();
      return mr.width > 0 && mr.height > 0 &&
        !(mr.right < rr.left || mr.left > rr.right || mr.bottom < rr.top || mr.top > rr.bottom);
    });
  }
  const emptyEl = root.querySelector('.el-table__empty-text');
  const emptyText = emptyEl ? (emptyEl.textContent || '') : '';
  const empty = !loading && !rows.length && (/暂无数据|没有数据|无数据|空空如也/.test(emptyText) || total === 0);

  if (action === 'select') {
    const key = map['保单号'].header;
    const i = records.findIndex(function (x) { return x.row[key] === wanted; });
    if (i < 0) return '';
    const cell = records[i].tr.querySelectorAll('td')[map['保单号'].index];
    if (cell && cell.scrollIntoView) cell.scrollIntoView({block: 'center'});
    const r = cell ? cell.getBoundingClientRect() : {x: 0, y: 0, width: 0, height: 0};
    return JSON.stringify({x: r.x + r.width / 2, y: r.y + r.height / 2});
  }
  if (action === 'next') {
    if (!more) return '';
    next.click();
    return 'ok';
  }
  if (action === 'first') {
    const first = pager ? [...pager.querySelectorAll('.el-pager li')].find(function (li) { return plain(li.textContent) === '1'; }) : null;
    if (!first) return '';
    first.click();
    return 'ok';
  }

  const assigned = new Set(tables.map(pagerOf).filter(Boolean));
  const orphanPager = pagers.some(function (p) { return !assigned.has(p); });
  const block = root.closest('.card-layout');
  return JSON.stringify({
    ok: true, rows: rows, headers: hit.cols.map(function (c) { return c.name; }), tableIndex: hit.index, tables: tables.length,
    hasPager: hasPager, total: total, page: page, pageCount: pageCount, more: more,
    empty: empty, loading: loading, pagerAmbiguous: (!hasPager && orphanPager), block: block ? (block.className || 'card-layout') : ''
  });
})"""


def inspect_table(field, action="read", wanted=""):
    script = TABLE_JS + "(" + ",".join(json.dumps(x, ensure_ascii=False) for x in (field, action, wanted)) + ")"
    return js(script)


def table_payload(field):
    raw = inspect_table(field)
    return json.loads(raw) if raw else None


def wait_table(field):
    deadline = time.monotonic() + 10
    last = None
    while time.monotonic() < deadline:
        data = table_payload(field)
        if data:
            last = data
            if not data.get("ok"):
                if data.get("found", 0) > 1:
                    raise RuntimeError(data.get("error") or field + "表不唯一")
            else:
                rows = data.get("rows") or []
                if not data.get("loading") and (rows or data.get("empty")):
                    return data
        time.sleep(0.25)
    if last and not last.get("ok") and last.get("found", 0) == 0:
        raise RuntimeError(last.get("error") or field + "表未加载或缺少必需列")
    raise RuntimeError(field + "表未加载或没有可采信的数据")


def next_page(field, previous_page, previous_rows):
    deadline = time.monotonic() + 10
    grace = None
    while time.monotonic() < deadline:
        data = table_payload(field)
        if data and data.get("ok") and not data.get("loading"):
            page = data.get("page") or ""
            rows = data.get("rows") or []
            if page == (previous_page or ""):
                if rows != previous_rows:
                    if grace is None:
                        grace = time.monotonic() + 1.5
                    elif time.monotonic() >= grace:
                        raise RuntimeError(field + "表页码未变化但表体已变化，无法确认翻页，按未采全处理")
            elif rows != previous_rows:
                return data
            else:
                grace = None
        time.sleep(0.25)
    raise RuntimeError(field + "表翻页后表体未就绪或页码未变化，按未采全处理")


def to_first_page(field, data):
    if not data.get("hasPager") or data.get("page") in ("", "1"):
        return data
    if not inspect_table(field, "first"):
        raise RuntimeError(field + "表分页控件没有可用的第一页")
    first = next_page(field, data.get("page"), data.get("rows") or [])
    if first.get("page") != "1":
        raise RuntimeError(field + "表未能返回第一页")
    return first


def scan_table(field, select=None, evidence=None):
    page = to_first_page(field, wait_table(field))
    result, seen, pages = [], set(), 0
    while True:
        rows = page.get("rows") or []
        signature = json.dumps(rows, sort_keys=True)
        if signature in seen:
            raise RuntimeError("分页重复，采集未完成")
        seen.add(signature)
        pages += 1
        if select is not None:
            point = inspect_table(field, "select", select)
            if point:
                return json.loads(point)
        else:
            result.extend(rows)
        if not page.get("hasPager"):
            if page.get("pagerAmbiguous"):
                raise RuntimeError(field + "表存在未归属的分页控件，无法确认已采全")
            total = page.get("total")
            if total is not None and total != len(result):
                raise RuntimeError(field + "表无分页控件但条数与总数不一致，按未采全处理")
            break
        if not page.get("more"):
            break
        if not inspect_table(field, "next"):
            raise RuntimeError(field + "表仍显示下一页但翻页控件不可用")
        page = next_page(field, page.get("page"), rows)
    if select is not None:
        raise RuntimeError("未定位到所选保单")
    if page.get("hasPager"):
        total = page.get("total")
        if total is not None and total != len(result):
            raise RuntimeError(field + "表采集条数与总数不一致，按未采全处理")
        count = page.get("pageCount")
        if count is not None and page.get("page") and str(count) != str(page.get("page")):
            raise RuntimeError(field + "表未到达末页，按未采全处理")
        if page.get("more"):
            raise RuntimeError(field + "表在末页仍显示下一页，按未采全处理")
    if evidence is not None:
        evidence.update({"hasPager": bool(page.get("hasPager")), "total": page.get("total"),
                         "pageCount": page.get("pageCount"), "pagesRead": pages,
                         "lastPage": page.get("page"), "reachedLast": not page.get("more")})
    return result


def open_section(source, caption, route):
    switch_tab(source)
    before = {tab["target_id"] for tab in list_tabs()}
    label = json.dumps(caption, ensure_ascii=False)
    click_element("""(() => {
      const label = """ + label + """;
      const match = [...document.querySelectorAll('[role=tab],.el-tabs__item,a,span,button,li,div')]
        .filter(e => e.getBoundingClientRect().height && e.innerText.trim() === label &&
          !e.closest('.el-breadcrumb,nav[aria-label=breadcrumb]'));
      const e = match.find(x => x.matches('[role=tab],.el-tabs__item')) ||
        match.find(x => ![...x.children].some(c => c.innerText?.trim() === label));
      if (!e) return '';
      e.scrollIntoView({block:'center'});
      const r=e.getBoundingClientRect();
      return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2});
    })()""", .2)
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        matches = [t for t in list_tabs() if route in t.get("url","") and
                   (t["target_id"] == source["target_id"] or t["target_id"] not in before)]
        if len(matches) == 1:
            tab = matches[0]
            if tab["target_id"] not in before:
                OPENED.append(tab)
            switch_tab(tab)
            return tab
        time.sleep(.2)
    raise RuntimeError(caption + "未在当前保单打开")


CUSTOMER_JS = r"""(async()=>JSON.stringify(await (async function readPolicyCustomerPage() {
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const root = () => [...document.querySelectorAll('.policyToContractor .card-layout')].find(e => e.getClientRects().length);
  for (let n = 0; n < 40 && !root()?.querySelector('form .el-form-item'); n++) await delay(200);
  const card = root();
  if (!card) throw Error('客户详情表单尚未加载');
  let area = card;
  while (area && !(area.clientHeight && area.scrollHeight > area.clientHeight + 2 &&
    /auto|scroll/.test(getComputedStyle(area).overflowY))) area = area.parentElement;
  area ||= document.scrollingElement;
  const sections = {}, tables = {};
  const clean = s => (s || '').trim();
  function scan() {
    let title = '';
    for (const block of card.children) {
      if (block.matches('.el-divider')) { title = clean(block.innerText); continue; }
      if (!title || !block.getClientRects().length) continue;
      const row = sections[title] ||= {};
      for (const item of block.querySelectorAll('.el-form-item')) {
        const label = clean(item.querySelector('label')?.textContent).replace(/[\s：:]+$/,'');
        const content = item.querySelector('.el-form-item__content');
        if (!label || !content || !item.getClientRects().length) continue;
        const value = clean(content.querySelector('input,textarea')?.value || content.innerText);
        if (value || !(label in row)) row[label] = value;
      }
      const number = block.querySelector('.client_num_layout input');
      if (number) row['客户号码'] = number.value.trim();
      if (block.matches('.el-table')) {
        const headers = [...block.querySelectorAll('.el-table__header-wrapper th:not(.gutter)')].map(c=>clean(c.innerText));
        tables[title] = [...block.querySelectorAll('.el-table__body-wrapper tbody tr')].map(tr=>
          Object.fromEntries([...tr.cells].map((c,i)=>[headers[i],clean(c.innerText)]).filter(([k])=>k)));
      }
    }
  }
  area.scrollTop = 0;
  for (let step = 0; step < 80; step++) {
    await delay(150);
    scan();
    if (area.scrollTop + area.clientHeight >= area.scrollHeight - 2) {
      await delay(700);
      scan();
      if (area.scrollTop + area.clientHeight >= area.scrollHeight - 2) return {sections,tables};
    }
    area.scrollTop += Math.max(1,area.clientHeight * .8);
  }
  throw Error('客户详情未滚动到页底，请重新读取');
})()))()"""


CASE_JS = r"""(() => {
  const items = [...document.querySelectorAll('.el-form-item')];
  const label = item => item.querySelector('.el-form-item__label')?.textContent.trim().replace(/[：:]$/,'');
  const value = item => item?.querySelector('input,textarea')?.value.trim() || '';
  const first = key => items.find(i=>label(i)===key);
  const customer = first('客户姓名');
  const formField = (form,key) => [...(form?.querySelectorAll('.el-form-item')||[])].find(i=>label(i)===key);
  const applicantForms = [];
  for (const item of items) {
    if (label(item) !== '与出险人关系' || !item.getClientRects().length) continue;
    const form = item.closest('form');
    if (form && !applicantForms.includes(form)) applicantForms.push(form);
  }
  const applicantNames = [];
  for (const form of applicantForms) {
    const nameItems = [...form.querySelectorAll('.el-form-item')].filter(i=>label(i)==='姓名');
    if (nameItems.length !== 1) continue;
    const name = value(nameItems[0]);
    if (name) applicantNames.push(name);
  }
  const applicant = applicantNames.length === 1 ? applicantNames[0] : '';
  const applicantWarning = applicant ? '' : '申请人未唯一定位，请人工核对。';
  const request = first('理赔类型');
  const checked = [...(request?.querySelectorAll('input:checked')||[])].map(e=>e.closest('label')?.innerText.trim());
  return JSON.stringify({caseNo:value(first('立案号')),insured:value(customer),applicant,
    id:value(formField(customer?.closest('form'),'证件号码')),cause:value(first('出险原因')),checked,applicantWarning});
})()"""

def person_name(raw):
    import re
    return re.sub(r"^\d+\s*[-－]\s*|\s*[-－]\s*\d+$","",clean(raw))

def requested(ctx):
    checked = ctx["checked"]
    result = []
    if "疾病" in checked or "重大疾病" in checked:
        result.append("重大疾病")
    if "医疗" in checked:
        cause = str(ctx.get("cause") or "")
        accident = bool(re.search(r"(^|[^非])意外", cause))   # 「9--非意外-自杀/自伤」不算意外
        result.append("意外伤害医疗" if accident else "住院医疗")
    return result

def match_riders(rows, insured, needs, date):
    keywords = {"重大疾病":("重大疾病",),"意外伤害医疗":("意外伤害医疗",),"住院医疗":("住院医疗","费用补偿医疗","费用补偿型医疗")}
    selected = []
    try:
        accident = calendar_date.fromisoformat(str(date or "")[:10])
    except ValueError:
        return selected
    for row in rows:
        if row.get("险种状态") != "有效" or person_name(row.get("被保人姓名") or row.get("被保人")) != insured:
            continue
        for kind in needs:
            if not any(word in row.get("险种名称","") for word in keywords[kind]):
                continue
            try:
                start = calendar_date.fromisoformat(str(row.get("生效日期") or "")[:10])
                end = calendar_date.fromisoformat(str(row.get("保险止期") or "")[:10])
            except ValueError:
                continue
            if not start <= accident <= end:
                continue
            selected.append(dict(row,责任=kind))
    return selected

def review_inactive_riders(rows, insured, needs, date):
    """当前非有效但在完整保险期间内的同人相关责任，列为状态待核；不改原记录。"""
    probes = []
    for index, row in enumerate(rows):
        if row.get("险种状态") == "有效":
            continue
        probe = dict(row)
        probe["险种状态"] = "有效"
        probe["__review_index"] = index
        probes.append(probe)
    review, seen = [], set()
    for item in match_riders(probes, insured, needs, date):
        index = item.get("__review_index")
        if index is None or index in seen:
            continue
        seen.add(index)
        review.append(dict(rows[index]))
    return review

def responsibility_warnings(needs, policy_riders, incomplete_policies, has_candidates):
    if incomplete_policies:
        return ["保单或险种未采全，暂不判定是否缺责任，请重读或人工核对。"]
    if not has_candidates:
        return ["未找到可核对的有效保单，请人工核对。"]
    notes = []
    for kind in needs:
        matching = [r for r in policy_riders if r["责任"] == kind]
        if matching and not any(r.get("生效日期") and r.get("保险止期") for r in matching):
            notes.append(kind + "保险期间未读全，请核对。")
        if not matching:
            notes.append("本次申请的" + kind + "尚未匹配，请核对。")
    return notes


def main():

    tabs = list_tabs()
    detail = [t for t in tabs if "firstApproveDetail" in t.get("url", "")]
    if not detail:
        raise RuntimeError("没有找到初审详细页面")
    expected=os.environ.get("REVIEW_CASE_NO","")
    if not expected: raise RuntimeError("未确认当前立案号")
    matches=[]
    for tab in detail:
        switch_tab(tab)
        context=json.loads(js(CASE_JS))
        if context["caseNo"]==expected: matches.append((tab,context))
    if len(matches)!=1: raise RuntimeError("未能唯一定位本案的初审页")
    detail,ctx=matches[0]
    switch_tab(detail)
    insured=person_name(ctx["insured"])
    needs=requested(ctx)
    if not insured or not needs: raise RuntimeError("未读取到本案出险人或可识别的申请责任")
    accident_date = js("""(() => {
      const labels=[...document.querySelectorAll('.el-form-item__label,label')].filter(x=>x.innerText.trim()==='事故日期');
      for (const label of labels) {
        const box=label.closest('.el-form-item')||label.parentElement;
        const input=box && box.querySelector('input');
        if (input && input.value) return input.value;
      }
      return '';
    })()""")

    prior_home_ids = {t["target_id"] for t in tabs}
    click_element("""(() => {
      const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='保单信息及保全信息');
      if(!b) return '';
      b.scrollIntoView({block:'center'});
      const r=b.getBoundingClientRect();
      return JSON.stringify({x:r.x+r.width/2,y:r.y+r.height/2});
    })()""", 2.0)

    policy_tab = find_tab("PolicyPreservationInfoHome", prior_home_ids)
    if not policy_tab:
        raise RuntimeError("保单信息页面没有打开")
    OPENED.append(policy_tab)
    switch_tab(policy_tab)
    time.sleep(1.2)

    wait_for_load()
    time.sleep(1.5)
    policy_page_evidence = {}
    records = scan_table("保单号", evidence=policy_page_evidence)
    candidates = []
    for row in records:
        number = next((v for k,v in row.items() if k.startswith("保单号")), "")
        if row.get("保单状态") == "有效" and number and person_name(row.get("被保人") or row.get("被保险人")) == insured:
            candidates.append({"保单号":number, "投保人":row.get("投保人",""), "被保人":row.get("被保人") or row.get("被保险人",""), "生效日期":row.get("生效日期",""), "状态":"有效"})
    
    policy_riders, warnings, details = [], [], []
    status_review_riders = []
    policy_customers = []
    all_riders, incomplete_policies = [], []
    pagination_evidence = [{"表": "保单号", "证据": policy_page_evidence}]
    if ctx.get("applicantWarning"):
        warnings.append(ctx["applicantWarning"])
    for candidate in candidates:
        try:
            switch_tab(policy_tab)
            point = scan_table("保单号", candidate["保单号"])
            before = {t["target_id"] for t in list_tabs()}
            click_at_xy(point["x"], point["y"])
            deadline = time.monotonic()+8
            target = None
            while time.monotonic()<deadline:
                target = next((t for t in list_tabs() if "policyToInsurance" in t.get("url","") and t["target_id"] not in before), None)
                if target: break
                time.sleep(.25)
            if not target: raise RuntimeError("未确认新打开的保单详情页")
            OPENED.append(target)
            switch_tab(target)
            wait_for_load()
            rider_page = {}
            riders = scan_table("险种编码", evidence=rider_page)
            pagination_evidence.append({"保单号": candidate["保单号"], "险种": rider_page})
            for r in riders:
                r["保单号"] = candidate["保单号"]
            all_riders.extend(dict(r) for r in riders)
            if any(not r.get("生效日期") or not r.get("保险止期") for r in riders if r.get("险种状态") == "有效"):
                warnings.append("保单尾号"+candidate["保单号"][-4:]+"的有效险种期间未读全，缺期间的险种暂不列为有效责任。")
            selected=match_riders(riders,insured,needs,clean(accident_date)[:10])
            details.append((candidate,target))
            if selected:
                policy_riders.extend(selected)
            status_review = review_inactive_riders(riders, insured, needs, clean(accident_date)[:10])
            if status_review:
                status_review_riders.extend(status_review)
        except Exception as exc:
            incomplete_policies.append(candidate["保单号"])
            warnings.append("保单尾号 "+candidate["保单号"][-4:]+"："+str(exc))
    if status_review_riders:
        warnings.append("出险时点相关险种当前为非有效，需核查历史状态及终止原因")
    warnings.extend(responsibility_warnings(needs, policy_riders, incomplete_policies, bool(details)))
    partial.update(ok=True,active_riders=policy_riders,status_review_riders=status_review_riders,policy_customers=policy_customers,warnings=warnings,needs=needs,
                   all_riders=all_riders,candidate_policies=candidates,pagination_evidence=pagination_evidence,
                   incomplete_policies=incomplete_policies,enumeration_complete=not incomplete_policies,
                   identity_verified=False,verified_policy_numbers=[],
                   policies=[{k: p[k] for k in ("保单号","被保人","状态")} for p, _ in details],
                   insured=insured,applicant=ctx["applicant"],caseNo=expected,accident_date=accident_date)
    if not accident_date: warnings.append("出险日期未读取，保险期间待核。")
    if not details:
        save(partial)
        return
    primary_customer_tab = None
    verified_numbers = []
    for policy, detail_tab in details:
        try:
            customer_tab=open_section(detail_tab,"客户信息详情","policyToContractor")
            page=json.loads(js(CUSTOMER_JS))
            people={role:dict(page["sections"].get(role+"信息",{})) for role in ("投保人","被保人")}
            person=people["被保人"]
            identity_ok = bool(ctx["id"]) and person_name(person.get("姓名"))==insured and clean(person.get("证件号码")).upper()==clean(ctx["id"]).upper()
            policy_customers.append({
                "保单号": policy["保单号"],
                "customers": {role: dict(info) for role, info in people.items()},
                "identity_verified": identity_ok,
            })
            if not identity_ok:
                warnings.append("保单尾号"+policy["保单号"][-4:]+"的客户详情身份未通过核对，已跳过。")
                continue
            person["联系电话"]=person.get("手机") or person.get("联系电话","")
            verified_numbers.append(policy["保单号"])
            if primary_customer_tab is None:
                partial.update(policy=policy,customers=people,identity_verified=True)
                primary_customer_tab = customer_tab
        except Exception as exc:
            warnings.append("匹配保单客户资料未读全："+str(exc))
    partial["verified_policy_numbers"] = verified_numbers
    partial["active_riders"] = [r for r in policy_riders if r.get("保单号") in verified_numbers]
    if len(verified_numbers) != len(details):
        warnings.append("存在身份未核实的相关保单，已移出有效责任展示，串人及漏险种仍待核。")
    if not ctx["id"]:
        warnings.append("理赔层完整证件未读取，无法确认保单客户身份。")
    if primary_customer_tab is None:
        save(partial)
        return
    open_section(primary_customer_tab, "合同及续期交费信息", "contractRenewInfo")
    wait_for_load()
    agent = ""
    contract_tables = json.loads(js("""JSON.stringify([...document.querySelectorAll('table')].map(t=>[...t.querySelectorAll('tr')].map(tr=>[...tr.querySelectorAll('th,td')].map(td=>td.innerText.trim()).filter(Boolean))))"""))
    for table in contract_tables:
        for row in table:
            if len(row) >= 5 and row[0].isdigit() and row[3].isdigit() and 2 <= len(row[4]) <= 4:
                agent = row[4]
                break
        if agent:
            break
    if not agent:
        text = js("document.body.innerText")
        match = __import__('re').search(r"签单代理人[\s\S]{0,300}?\n([\u4e00-\u9fa5]{2,4})\n", text)
        if match:
            agent = match.group(1)
    partial["agent"] = agent
    save(partial)


partial = {}
try:
    main()
except Exception as exc:
    if partial:
        partial["warnings"].append("客户或代理人资料读取未完成："+str(exc))
        save(partial)
    else:
        save({"ok": False, "error": str(exc)})
finally:
    try:
        for tab in OPENED:
            if "firstApproveDetail" not in tab.get("url", ""):
                cdp("Target.closeTarget", targetId=tab["target_id"])
        tabs = list_tabs()
        detail = [t for t in tabs if "firstApproveDetail" in t.get("url", "")]
        if detail:
            switch_tab(detail[-1])
    except Exception:
        pass

