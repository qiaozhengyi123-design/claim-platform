# -*- coding: utf-8 -*-
"""保单层与理赔层信息对比 · 命令行入口。

只做三件事：
1. 读结构映射（列名只存在映射 JSON 里）；
2. 把 EgoLite 原始快照的 listSnapshot / detailSnapshot 转成标准 payload；
3. 调用 规则引擎.compare(payload)，把结果写成 对比结果.json 与 对比摘要.md。

不接浏览器、不登录、不写业务系统、不提交。
用法：
    python 对比台-CLI.py --input <原始快照.json> --out <输出目录>
        [--extra <补采.json>] [--images <影像盘点.json>]
"""
import argparse
import json
import re
import sys
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

import 规则引擎  # noqa: E402
import 单据规则  # noqa: E402


def _norm(text):
    """表头归一化：去掉所有空白（含全角空格），便于原文/别名匹配。"""
    return re.sub(r"\s+", "", str(text or "").replace("\ufeff", ""))


def _load_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def _get_node(snapshot, spec):
    """按 快照键 取节点，取不到再走 回退路径。返回 (节点, 实际路径, 说明)。"""
    key = spec.get("快照键")
    node = snapshot.get(key)
    if isinstance(node, dict):
        return node, key, ""
    cur = snapshot
    walked = []
    for part in spec.get("回退路径") or []:
        walked.append(str(part))
        if not isinstance(cur, dict):
            cur = None
            break
        cur = cur.get(part)
    if isinstance(cur, dict):
        return cur, ".".join(walked), "主键 %s 不存在，改用回退路径 %s" % (key, ".".join(walked))
    return None, None, "主键 %s 与回退路径都取不到" % key


def _candidate_indices(headers, column):
    """返回该映射列可能对应的表头下标：先精确，后长别名前缀。"""
    names = [_norm(column.get("列名原文"))]
    names += [_norm(x) for x in (column.get("别名") or [])]
    names = [n for n in names if n]
    exact = [i for i, h in enumerate(headers) if _norm(h) in names]
    prefix = []
    for i, h in enumerate(headers):
        if i in exact:
            continue
        nh = _norm(h)
        if any(len(n) >= 4 and nh.startswith(n) for n in names):
            prefix.append(i)
    return exact + prefix


def _locate_table(tables, spec):
    """按 key 定位；key 对不上时按特征列找。返回 (表, 说明)。"""
    key = (spec.get("表定位") or {}).get("key")
    features = (spec.get("表定位") or {}).get("特征列") or []

    def matches(table):
        headers = [_norm(h) for h in (table.get("headers") or [])]
        for feature in features:
            nf = _norm(feature)
            if not any(nh == nf or nf in nh for nh in headers):
                return False
        return True

    by_key = None
    for table in tables:
        if table.get("k") == key:
            by_key = table
            break
    if by_key is not None and (not features or matches(by_key)):
        return by_key, ""
    if by_key is not None:
        for table in tables:
            if table is not by_key and matches(table):
                return table, "key %s 的表头与特征列对不上，按特征列改用 %s" % (key, table.get("k"))
        return by_key, "key %s 的表头与特征列对不上" % key
    for table in tables:
        if matches(table):
            return table, "没找到 key %s，按特征列改用 %s" % (key, table.get("k"))
    return None, "没找到表（key=%s，特征列=%s）" % (key, "、".join(features))


def _map_columns(headers, spec, label, gaps):
    """把映射列与表头对齐。返回 (列条目, 下标->字段, 归一化表头->字段)。"""
    columns = spec.get("列") or []
    used = set()
    entries = []
    index_field = {}
    for column in columns:
        target = None
        for idx in _candidate_indices(headers, column):
            if idx not in used:
                target = idx
                break
        exists = target is not None
        if exists:
            used.add(target)
            index_field[target] = column["字段名"]
        entries.append({
            "列名原文": column["列名原文"],
            "字段名": column["字段名"],
            "中文含义": column.get("中文含义", ""),
            "所属层": column.get("所属层", ""),
            "存在": exists,
        })
        if not exists:
            gaps.append({
                "位置": label + ".表头",
                "类型": "缺列",
                "说明": "未找到列「%s」（字段 %s），相关判断不做，不猜值" % (column["列名原文"], column["字段名"]),
            })
    extra = [h for i, h in enumerate(headers) if i not in used]
    for header in extra:
        gaps.append({
            "位置": label + ".表头",
            "类型": "未映射列",
            "说明": "列「%s」不在映射文件里，未参与对比" % header,
        })
    header_field = {_norm(headers[i]): field for i, field in index_field.items()}
    return entries, index_field, header_field


def _parse_rows(table, headers, entries, index_field, header_field, label, gaps):
    """解析 rows。既支持 [[...]] / [{...}] 明细，也支持只有行数的整数。"""
    raw = table.get("rows")
    field_names = {e["字段名"] for e in entries if e["存在"]}
    if isinstance(raw, bool) or raw is None:
        gaps.append({"位置": label + ".行", "类型": "缺行", "说明": "rows 字段缺失或类型不对，读不到行"})
        return [], 0, False
    if isinstance(raw, int):
        if raw > 0:
            gaps.append({
                "位置": label + ".行",
                "类型": "缺行数据",
                "说明": "有 %d 行，但快照只给了行数，没有单元格内容" % raw,
            })
        else:
            gaps.append({
                "位置": label + ".行",
                "类型": "缺行",
                "说明": "0 行，未取到明细行",
            })
        return [], raw, False
    if not isinstance(raw, list):
        gaps.append({"位置": label + ".行", "类型": "缺行", "说明": "rows 类型为 %s，读不到行" % type(raw).__name__})
        return [], 0, False
    if not raw:
        gaps.append({"位置": label + ".行", "类型": "缺行", "说明": "行数据是空数组，未取到明细行"})

    rows = []
    missing_cells = []
    for row_no, row in enumerate(raw, 1):
        data = {}
        if isinstance(row, dict):
            unknown = []
            for key, value in row.items():
                field = header_field.get(_norm(key))
                if not field and key in field_names:
                    field = key
                if field:
                    data[field] = value
                else:
                    unknown.append(str(key))
            if unknown:
                gaps.append({
                    "位置": "%s.第%d行" % (label, row_no),
                    "类型": "未映射列",
                    "说明": "单元格键「%s」不在映射里，已忽略" % "、".join(unknown[:5]),
                })
        elif isinstance(row, (list, tuple)):
            for idx, value in enumerate(row):
                field = index_field.get(idx)
                if field:
                    data[field] = value
            if len(row) != len(headers):
                gaps.append({
                    "位置": "%s.第%d行" % (label, row_no),
                    "类型": "缺单元格",
                    "说明": "行有 %d 格，表头有 %d 列，对不齐的部分不猜" % (len(row), len(headers)),
                })
        else:
            gaps.append({
                "位置": "%s.第%d行" % (label, row_no),
                "类型": "缺行",
                "说明": "行类型为 %s，已跳过" % type(row).__name__,
            })
            continue
        absent = [e["字段名"] for e in entries if e["存在"] and e["字段名"] not in data]
        if absent:
            missing_cells.append("第%d行缺 %s" % (row_no, "、".join(absent[:5])))
        rows.append(data)

    if missing_cells:
        gaps.append({
            "位置": label + ".行",
            "类型": "缺单元格",
            "说明": "；".join(missing_cells[:5]) + ("（仅列前 5 行）" if len(missing_cells) > 5 else ""),
        })
    return rows, len(rows), bool(rows)


def _build_table(snapshot, spec, label, gaps):
    """解析一张表，返回 (表结构, 行数据)。"""
    columns = spec.get("列") or []
    structure = {
        "快照路径": None,
        "定位": None,
        "定位说明": "",
        "列": [],
        "未识别列": [],
        "列数": 0,
        "期望列数": spec.get("期望列数"),
        "行数": 0,
        "有行数据": False,
    }
    node, node_path, node_note = _get_node(snapshot, spec)
    structure["快照路径"] = node_path
    if node is None:
        structure["列"] = [{
            "列名原文": c["列名原文"], "字段名": c["字段名"],
            "中文含义": c.get("中文含义", ""), "所属层": c.get("所属层", ""), "存在": False,
        } for c in columns]
        gaps.append({"位置": label, "类型": "缺表", "说明": node_note})
        return structure, []

    table, note = _locate_table(node.get("tables") or [], spec)
    structure["定位说明"] = note
    if table is None:
        structure["列"] = [{
            "列名原文": c["列名原文"], "字段名": c["字段名"],
            "中文含义": c.get("中文含义", ""), "所属层": c.get("所属层", ""), "存在": False,
        } for c in columns]
        gaps.append({"位置": label, "类型": "缺表", "说明": note})
        return structure, []

    headers = list(table.get("headers") or [])
    entries, index_field, header_field = _map_columns(headers, spec, label, gaps)
    rows, count, has_data = _parse_rows(table, headers, entries, index_field, header_field, label, gaps)

    structure.update({
        "定位": table.get("k"),
        "列": entries,
        "未识别列": [h for i, h in enumerate(headers) if i not in index_field],
        "列数": len(headers),
        "行数": count,
        "有行数据": has_data,
    })
    return structure, rows


def _pagination_total(node):
    for page in (node or {}).get("pagination") or []:
        total = page.get("total")
        if isinstance(total, int) and not isinstance(total, bool):
            return total
    return None


CUSTOMER_VIEW_FIELDS = [
    ("name", "客户姓名"),
    ("customer_no", "客户号"),
    ("id_type", "证件类型"),
    ("id_no", "证件号码"),
    ("birth_date", "出生日期"),
    ("age", "年龄"),
    ("gender_raw", "性别"),
    ("id_valid_from", "证件有效起期"),
    ("id_valid_to", "证件有效止期"),
    ("nationality", "国籍"),
    ("occupation_raw", "职业"),
    ("phone", "联系电话"),
    ("risk_level", "客户风险等级"),
    ("address_full", "联系地址"),
]


def extra_customer_view(extra):
    """补采到的客户信息展示视图（只展示，不做业务判断）。"""
    cust = (extra or {}).get("customer") or {}
    view = {}
    for key, label in CUSTOMER_VIEW_FIELDS:
        value = str(cust.get(key) or "").strip()
        if value:
            view[label] = value
    return view


def load_extra(path):
    """读取补采 JSON（--extra）；字段缺失就不写，交由规则记待核。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("补采文件不是 JSON 对象：%s" % path)
    return data


def load_images(path):
    """读取影像盘点 JSON（--images）。只做清单统计，不读图片内容、不做 OCR。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("影像盘点文件不是 JSON 对象：%s" % path)
    materials = data.get("materials")
    if not isinstance(materials, list) or not materials:
        raise ValueError("影像盘点文件没有 materials 清单：%s" % path)
    detail = []
    for item in materials:
        if not isinstance(item, dict):
            raise ValueError("影像盘点清单里有非对象条目：%s" % path)
        name = str(item.get("名称") or item.get("影像名称") or "").strip()
        if not name:
            raise ValueError("影像盘点有条目缺名称：%s" % path)
        try:
            pages = int(str(item.get("页数", "")).strip())
        except ValueError:
            raise ValueError("影像「%s」页数不是整数：%s" % (name, item.get("页数")))
        detail.append({
            "分类": name,
            "名称": name,
            "页数": pages,
            "分类代码": str(item.get("分类代码") or ""),
            "影像类别": str(item.get("影像类别") or ""),
        })
    return {
        "来源文件": str(path),
        "采集时间": data.get("capturedAt"),
        "分类数": len(detail),
        "总页数": sum(item["页数"] for item in detail),
        "分类明细": detail,
    }


def load_ocr(path):
    """读取 OCR 字段 JSON（--ocr）。只做字段比对，不改图、不重新识别。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("OCR 字段文件不是 JSON 对象：%s" % path)
    fields = data.get("字段")
    if not isinstance(fields, dict) or not fields:
        raise ValueError("OCR 字段文件没有 字段 对象：%s" % path)
    clean = {}
    for key, value in fields.items():
        text = str(value if value is not None else "").strip()
        if text:
            clean[str(key).strip()] = text
    if not clean:
        raise ValueError("OCR 字段文件里的字段全为空：%s" % path)
    return {
        "来源": data.get("来源"),
        "图片": data.get("图片"),
        "类型": data.get("类型"),
        "识别时间": data.get("识别时间"),
        "字段": clean,
    }


def load_material(path):
    """读取影像材料识别 JSON（--material）。只做结构校验与引用，不改写识别结论。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("影像材料识别文件不是 JSON 对象：%s" % path)
    if "R4结论" not in data and "R4可判定" not in data:
        raise ValueError("影像材料识别文件没有 R4结论/R4可判定：%s" % path)
    return data


def load_expense(path):
    """读取补充证据里的费用合计（--expense）。字符串转数值，不猜缺失项。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("补充证据文件不是 JSON 对象：%s" % path)
    cost = data.get("费用")
    if not isinstance(cost, dict):
        raise ValueError("补充证据文件没有 费用 对象：%s" % path)
    raw_total = cost.get("合计")
    if raw_total in (None, ""):
        raise ValueError("补充证据文件没有 费用.合计：%s" % path)
    try:
        total = float(str(raw_total).replace(",", "").strip())
    except ValueError:
        raise ValueError("费用合计不是数值：%s" % raw_total)
    try:
        invoices = int(str(cost.get("发票数", 0)).strip() or 0)
        lists = int(str(cost.get("清单数", 0)).strip() or 0)
    except ValueError:
        invoices, lists = 0, 0
    return {
        "合计": total,
        "发票数": invoices,
        "清单数": lists,
        "页数": cost.get("页数"),
        "口径": cost.get("口径"),
        "来源": str(path),
    }


def load_invoices(path):
    """读取费用发票明细（--invoices）。只做清单校验，去重/自费/案件类型交给规则引擎。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("发票明细文件不是 JSON 对象：%s" % path)
    records = data.get("发票")
    if not isinstance(records, list) or not records:
        raise ValueError("发票明细文件没有 发票 列表：%s" % path)
    return data


def load_docs(path):
    """读取逐页单据识别（--docs，影像云识别.py 的输出）：只取每页的识别结果。"""
    data = _load_json(path)
    pages = data.get("逐页") if isinstance(data, dict) else None
    if not isinstance(pages, list):
        raise ValueError("单据识别文件没有 逐页 列表：%s" % path)
    # 066：用户在工作台批阅时改过的图片类型（单据类型更正.json：{图片文件名: 正确类型}），以用户的为准
    fix = {}
    fix_path = Path(path).parent / "单据类型更正.json"
    if fix_path.is_file():
        try:
            # 272：老的更正里存的是用户原话（「出院证」「户口本1」），规则不认——读的时候按 规则\单据类型别名.json 换算
            fix = {str(k): 单据规则.doc_type_of(v) for k, v in (_load_json(fix_path) or {}).items() if v}
        except Exception:
            fix = {}
    rows = []
    for p in pages:
        r = (p or {}).get("识别") or {}
        img = (p or {}).get("图片")
        if r or img in fix:
            row = dict(r, 图片=img)
            if isinstance((p or {}).get("本地字数"), int):
                row["本地字数"] = p["本地字数"]   # 092：云端说看不清时，用本地 OCR 字数做第二意见
            if img in fix and fix[img] != row.get("类型"):
                row.update({"类型": fix[img], "机器类型": row.get("类型") or "未识别", "人工更正": True, "清晰": True})
            rows.append(row)
            if row.get("兼清单") and row.get("类型") == "发票":   # 402：发票和清单拍在一张图上 → 当两页算
                rows.append(dict(row["兼清单"], 图片=img))
    # 115：下载/认字失败的页（有「错误」没「识别」）记个数，材料规则据此不判缺（那页可能就是缺的那份）
    failed = sum(1 for p in pages if isinstance(p, dict) and p.get("错误") and not p.get("识别") and p.get("图片") not in fix)
    return {"来源": data.get("模型"), "逐页": rows, "人工更正页数": sum(1 for r in rows if r.get("人工更正")), "没认出页数": failed,
            "没认出的页": ["单据-%02d" % p["序号"] for p in pages if isinstance(p, dict) and p.get("错误") and not p.get("识别") and p.get("图片") not in fix and isinstance(p.get("序号"), int)]}


def load_policy_occ(path):
    """读取保单职业 JSON（--policy-occ）。只做结构校验，职业比对交给规则引擎。"""
    data = _load_json(path)
    if not isinstance(data, dict):
        raise ValueError("保单职业文件不是 JSON 对象：%s" % path)
    if not isinstance(data.get("被保人"), dict) and not isinstance(data.get("投保人"), dict):
        raise ValueError("保单职业文件缺 投保人/被保人：%s" % path)
    # 106：同目录的 保单客户信息 文件里有投保人证件号，带上给 C-影像-1 认「未成年案传的是监护人身份证」（只比对，不写进结果）
    path = Path(path)
    cust_path = path.with_name(path.name.replace("保单职业", "保单客户信息"))
    holder = data.get("投保人")
    if cust_path != path and cust_path.is_file() and isinstance(holder, dict) and not holder.get("证件号码"):
        try:
            hid = str(((_load_json(cust_path) or {}).get("投保人") or {}).get("证件号码") or "").strip()
        except (ValueError, OSError, AttributeError):
            hid = ""
        if hid:
            holder["证件号码"] = hid
    return data


def apply_extra(inputs, extra):
    """把补采字段并入 规则输入。只填有值的字段，不猜、不编。"""
    if not isinstance(extra, dict):
        return inputs
    cust = extra.get("customer") or {}
    self_pay = (extra.get("self_pay") or {}).get("value")
    if self_pay not in (None, ""):
        try:
            inputs["self_pay"] = float(str(self_pay).replace(",", ""))
        except ValueError:
            inputs["self_pay_raw"] = str(self_pay)
    if cust.get("age") not in (None, ""):
        try:
            inputs["age"] = int(str(cust["age"]).strip())
        except ValueError:
            pass
    elif cust.get("birth_date"):
        try:
            inputs["age"] = 规则引擎.calc_age(str(cust["birth_date"]))
        except Exception:
            pass
    if str(cust.get("gender") or "").strip() in ("男", "女"):
        inputs["gender"] = str(cust["gender"]).strip()
    if str(cust.get("occupation_code") or "").strip():
        inputs["occupation_code"] = str(cust["occupation_code"]).strip()
    if str(cust.get("work_unit") or "").strip():
        inputs["work_unit"] = str(cust["work_unit"]).strip()
    address = str(cust.get("address_full") or "").strip() or str(cust.get("address") or "").strip()
    if address:
        inputs["address"] = address
    id_type = str(cust.get("id_type") or "").strip()
    if id_type:
        inputs["id_type"] = "身份证" if "身份证" in id_type else ("户口本" if "户口" in id_type else id_type)
    policies = []
    for item in extra.get("policies") or []:
        name = str(item.get("rider_name") or "").strip()
        if not name:
            continue
        policies.append({
            "险种名称": name,
            "保单状态": item.get("status") or "",
            "生效日期": item.get("start") or "",
            "保险止期": item.get("end") or "",
            "来源保单": item.get("policy_no") or "",
            **({"可选责任": item["options"]} if isinstance(item.get("options"), list) else {}),   # 384：没读过这张表的老数据不带这一项
            "保额": item.get("amount") or "",   # 178：保额 < 4500 直接判简易；同保单年度既往赔付对比保额
        })
    if policies:
        inputs["policies"] = policies
    claims = []
    for item in extra.get("claims") or []:
        claims.append({
            "案件状态": item.get("status") or "",
            "出险日期": item.get("date") or "",
            "最终赔付金额": item.get("amount") or "",
            "来源案号": item.get("case_no") or "",
        })
    # 空列表是有效结论（已查、无既往赔案）；只有采集明确失败（missing 里记了既往赔案）才不写
    missing_notes = " ".join(str(x) for x in (extra.get("missing") or []))
    if isinstance(extra.get("claims"), list) and "既往" not in missing_notes:
        inputs["prior_claims"] = claims
    if str(extra.get("claim_type") or "").strip():
        inputs["claim_type"] = str(extra["claim_type"]).strip()
    if str(extra.get("medical_kind") or "").strip():
        inputs["medical_kind"] = str(extra["medical_kind"]).strip()   # 意外伤害医疗 / 住院医疗，决定要哪些材料
    # 067：申请了哪些责任（重疾要查病理报告）、出险原因文字（理赔层写明受伤就按意外）
    if isinstance(extra.get("claim_checked"), list):
        inputs["claim_checked"] = [str(x) for x in extra["claim_checked"]]
    for key in ("hospital_name", "accident_desc"):   # 070
        if str(extra.get(key) or "").strip():
            inputs[key] = str(extra[key]).strip()
    if str(extra.get("accident_cause") or "").strip():
        inputs["accident_cause"] = str(extra["accident_cause"]).strip()
    if str(extra.get("policy_used") or "").strip():
        inputs["policy_used"] = str(extra["policy_used"]).strip()
    return inputs


def build_payload(snapshot, mapping, source_path="", extra=None, images=None, ocr=None,
                  material=None, expense=None, invoices=None, policy_occ=None):
    """原始快照 -> 标准 payload。只做结构转换，不做业务判断。"""
    gaps = []
    structures = {}
    rows_by_table = {}
    for key in ("列表", "保单表", "事件表"):
        structure, rows = _build_table(snapshot, mapping["表"][key], key, gaps)
        structures[key] = structure
        rows_by_table[key] = rows

    list_node, _, _ = _get_node(snapshot, mapping["表"]["列表"])
    detail_node, _, _ = _get_node(snapshot, mapping["表"]["保单表"])

    case_rows = rows_by_table["列表"]
    case_info = dict(case_rows[0]) if case_rows else {}

    inputs = snapshot.get("规则输入")
    inputs = dict(inputs) if isinstance(inputs, dict) else {}
    if "accident_date" not in inputs:
        dates = {str(r.get("accident_date") or "").strip() for r in rows_by_table["事件表"]}
        dates.discard("")
        if len(dates) == 1:
            inputs["accident_date"] = dates.pop()
    if extra:
        inputs = apply_extra(inputs, extra)

    field_labels = {}
    for spec in mapping["表"].values():
        for column in spec.get("列") or []:
            field_labels[column["字段名"]] = column.get("中文含义") or column["字段名"]

    counts = {
        "列表表数": len((list_node or {}).get("tables") or []),
        "列表列数": structures["列表"]["列数"],
        "列表行数": structures["列表"]["行数"],
        "列表分页总数": _pagination_total(list_node),
        "列表按钮数": len((list_node or {}).get("buttons") or []),
        "详情表数": len((detail_node or {}).get("tables") or []),
        "详情按钮数": len((detail_node or {}).get("buttons") or []),
        "保单表列数": structures["保单表"]["列数"],
        "保单表行数": structures["保单表"]["行数"],
        "事件表列数": structures["事件表"]["列数"],
        "事件表行数": structures["事件表"]["行数"],
    }

    return {
        "元信息": {
            "来源文件": str(source_path or ""),
            "工具": snapshot.get("tool"),
            "路由": snapshot.get("route"),
            "列表页标题": (list_node or {}).get("title"),
            "详情页标题": (detail_node or {}).get("title"),
            "快照开始": snapshot.get("startedAt"),
            "快照结束": snapshot.get("endedAt"),
            "映射版本": mapping.get("版本"),
        },
        "计数": counts,
        "表结构": structures,
        "案件信息": case_info,
        "案件列表": case_rows,
        "保单层": rows_by_table["保单表"],
        "理赔层": rows_by_table["事件表"],
        "缺项": gaps,
        "规则输入": inputs,
        "客户信息补充": extra_customer_view(extra),
        "字段中文": field_labels,
        "对比配置": mapping.get("对比配置") or {},
        "允许层级": mapping.get("允许层级") or [],
        **({"影像": images} if images else {}),
        **({"OCR": ocr} if ocr else {}),
        **({"影像材料识别": material} if material else {}),
        **({"费用证据": expense} if expense else {}),
        **({"发票证据": invoices} if invoices else {}),
        **({"保单职业": policy_occ} if policy_occ else {}),
    }


def _batch_total(data):
    total = data.get("批改记录总数")
    if isinstance(total, int):
        return total
    text = str(data.get("批改记录说明") or "")
    match = re.search(r"共\s*(\d+)\s*条", text)
    if match:
        return int(match.group(1))
    return len(data.get("批改记录") or [])


def build_result(payload):
    """调用规则引擎，组装最终结果 JSON。"""
    outcome = 规则引擎.compare(payload)
    counts = payload["计数"]
    result = {
        "生成时间": datetime.now().isoformat(timespec="seconds"),
        "数据来源": payload["元信息"],
        "页面结构": {
            "列表": {
                "表数": counts["列表表数"],
                "列数": counts["列表列数"],
                "行数": counts["列表行数"],
                "分页总数": counts["列表分页总数"],
                "按钮数": counts["列表按钮数"],
            },
            "保单表": {
                "列数": counts["保单表列数"],
                "行数": counts["保单表行数"],
                "有行数据": payload["表结构"]["保单表"]["有行数据"],
            },
            "事件表": {
                "列数": counts["事件表列数"],
                "行数": counts["事件表行数"],
                "有行数据": payload["表结构"]["事件表"]["有行数据"],
            },
            "详情按钮数": counts["详情按钮数"],
        },
        "案件信息": payload["案件信息"],
        "客户层信息": payload.get("客户信息补充") or {},
        "保单层": payload["保单层"],
        "理赔层": payload["理赔层"],
        "缺项": payload["缺项"],
        "规则": outcome["规则"],
        "统计": outcome["统计"],
        "规则命中项": outcome["规则命中项"],
        "待核项": outcome["待核项"],
        "结论": outcome["结论"],
        "结论级别": outcome["结论级别"],
        "资料类别": outcome.get("资料类别") or "未分类",   # 332：五类资料审查标准分的类，工作台按它筛
    }
    if payload.get("影像"):
        result["影像"] = payload["影像"]
    material = payload.get("影像材料识别") or {}
    if material:
        result["影像材料识别"] = {
            "已识别数量": len(material.get("已识别") or []),
            "R4可判定": material.get("R4可判定") or {},
            "R4结论": material.get("R4结论"),
            "未覆盖页": material.get("未覆盖页"),
        }
    expense = payload.get("费用证据") or {}
    if expense:
        result["费用证据"] = {
            "合计": expense.get("合计"),
            "发票数": expense.get("发票数"),
            "清单数": expense.get("清单数"),
            "来源": expense.get("来源"),
        }
    analysis = outcome.get("发票分析") or {}
    if analysis:
        hospital_rule = next(
            (rule for rule in outcome["规则"] if rule.get("编号") == "C-医院-1"), None)
        if hospital_rule:
            hospital_match = "%s（%s）" % (hospital_rule.get("状态"), hospital_rule.get("说明"))
        else:
            hospital_match = "待核"
        result["发票证据"] = {
            "张数": analysis.get("张数"),
            "去重后张数": analysis.get("去重后张数"),
            "真实自费": analysis.get("真实自费"),
            "自费口径": analysis.get("自费口径"),
            "案件类型": analysis.get("案件类型"),
            "医院匹配": hospital_match,
            "重复尾号列表": analysis.get("重复尾号") or [],
        }
    policy_occ = payload.get("保单职业") or {}
    if policy_occ:
        occ_rule = next(
            (rule for rule in outcome["规则"] if rule.get("编号") == "C-职业-1"), None)
        holder = policy_occ.get("投保人") or {}
        insured = policy_occ.get("被保人") or {}
        policy_no_label = (payload.get("字段中文") or {}).get("policy_no") or "policy_no"
        result["保单职业"] = {
            policy_no_label: policy_occ.get("policy") or policy_occ.get("policy_no"),
            "投保人": {
                "职业代码": holder.get("职业代码"),
                "职业名称": holder.get("职业名称"),
                "职业等级": holder.get("职业等级"),
                "工作单位": holder.get("工作单位"),
            },
            "被保人": {
                "职业代码": insured.get("职业代码"),
                "职业名称": insured.get("职业名称"),
                "职业等级": insured.get("职业等级"),
                "工作单位": insured.get("工作单位"),
            },
            "是否一致": (occ_rule or {}).get("是否一致") or "待核",
            "批改记录条数": len(policy_occ.get("批改记录") or []),
            "批改记录总数": _batch_total(policy_occ),
        }
    return result


def _cell(text):
    return str(text if text is not None else "").replace("|", "\\|").replace("\n", " ")


def _mask_value(label, value):
    """摘要脱敏：只用于 --ocr 场景，不改变结果 JSON。"""
    text = str(value if value is not None else "").strip()
    if not text:
        return ""
    if label == "客户姓名":
        return text[0] + "*" * max(1, len(text) - 1)
    if label == "证件号码":
        if len(text) > 8:
            return text[:4] + "*" * (len(text) - 8) + text[-4:]
        return "*" * len(text)
    if label == "联系地址":
        return "已脱敏"
    if label == "联系电话":
        if len(text) >= 7:
            return text[:3] + "****" + text[-4:]
        return "*" * len(text)
    return text


def _redact_summary(text, view):
    """把摘要里出现的姓名/证件号/住址/电话原文替换为脱敏值。"""
    for label in ("客户姓名", "证件号码", "联系地址", "联系电话"):
        value = str((view or {}).get(label) or "").strip()
        if value:
            text = text.replace(value, _mask_value(label, value))
    return text


def render_summary(result, payload):
    """白话摘要，可直接给人看。"""
    src = result["数据来源"]
    counts = payload["计数"]
    stats = result["统计"]
    lines = [
        "# 保单层与理赔层信息对比摘要",
        "",
        "## 一、数据来源",
        "",
        "- 快照文件：`%s`" % src.get("来源文件"),
        "- 采集工具：%s" % (src.get("工具") or "未标注"),
        "- 页面：%s → %s" % (src.get("列表页标题") or "初审", src.get("详情页标题") or "初审详细页面"),
        "- 快照时间：%s 至 %s" % (src.get("快照开始") or "未知", src.get("快照结束") or "未知"),
        "- 结构映射：结构映射-07初审.json（版本 %s）" % (src.get("映射版本") or "未标注"),
        "- 补采文件：`%s`" % src["补采文件"] if src.get("补采文件") else "- 补采文件：无（未使用 --extra）",
        "- 生成时间：%s" % result["生成时间"],
        "",
        "## 二、页面结构",
        "",
        "| 区域 | 列数 | 行数 | 备注 |",
        "| --- | ---: | ---: | --- |",
        "| 初审列表 | %d | %d | 分页总数 %s |" % (
            counts["列表列数"], counts["列表行数"],
            counts["列表分页总数"] if counts["列表分页总数"] is not None else "未读到",
        ),
        "| 保单表 | %d | %d | %s |" % (
            counts["保单表列数"], counts["保单表行数"],
            "有逐行数据" if payload["表结构"]["保单表"]["有行数据"] else "未取到明细行",
        ),
        "| 事件表 | %d | %d | %s |" % (
            counts["事件表列数"], counts["事件表行数"],
            "有逐行数据" if payload["表结构"]["事件表"]["有行数据"] else "未取到明细行",
        ),
        "| 详情按钮 | - | - | %d 个，仅计数 |" % counts["详情按钮数"],
        "",
        "## 三、规则结果",
        "",
        "规则共 %d 条：命中 %d、通过 %d、待核 %d、缺项 %d；另有数据缺项 %d 条。" % (
            stats["规则总数"], stats["命中"], stats["通过"], stats["待核"],
            stats["缺项"], stats["数据缺项"],
        ),
        "",
        "| 序号 | 层级 | 规则 | 状态 | 说明 |",
        "| --- | --- | --- | --- | --- |",
    ]
    images = payload.get("影像") or {}
    if images:
        if src.get("影像文件"):
            lines.insert(
                lines.index("- 生成时间：%s" % result["生成时间"]),
                "- 影像盘点：`%s`" % src["影像文件"],
            )
        block = [
            "## 二A、影像资料",
            "",
            "影像共 %d 类、%d 页；清单只有名称和页数，没有材料文字。" % (
                images.get("分类数", 0), images.get("总页数", 0)),
            "",
            "| 分类 | 页数 |",
            "| --- | ---: |",
        ]
        for item in images.get("分类明细") or []:
            block.append("| %s | %s |" % (_cell(item.get("分类")), _cell(item.get("页数"))))
        block += ["| **合计** | **%s** |" % images.get("总页数", 0), ""]
        pos = lines.index("## 三、规则结果")
        lines[pos:pos] = block

    if payload.get("OCR") and src.get("OCR文件"):
        lines.insert(
            lines.index("- 生成时间：%s" % result["生成时间"]),
            "- OCR字段：`%s`" % src["OCR文件"],
        )
    if payload.get("影像材料识别") and src.get("材料识别文件"):
        lines.insert(
            lines.index("- 生成时间：%s" % result["生成时间"]),
            "- 材料识别：`%s`" % src["材料识别文件"],
        )
    if payload.get("费用证据") and src.get("费用证据文件"):
        lines.insert(
            lines.index("- 生成时间：%s" % result["生成时间"]),
            "- 费用证据：`%s`" % src["费用证据文件"],
        )
    if payload.get("发票证据") and src.get("发票文件"):
        lines.insert(
            lines.index("- 生成时间：%s" % result["生成时间"]),
            "- 发票明细：`%s`" % src["发票文件"],
        )
    if payload.get("保单职业") and src.get("保单职业文件"):
        lines.insert(
            lines.index("- 生成时间：%s" % result["生成时间"]),
            "- 保单职业：`%s`" % src["保单职业文件"],
        )

    for index, rule in enumerate(result["规则"], 1):
        lines.append("| %s | %s | %s | %s | %s |" % (
            index, _cell(rule["层级"]), _cell(rule["规则"]),
            _cell(rule["状态"]), _cell(rule["说明"]),
        ))

    lines += ["", "## 四、规则命中项", ""]
    if result["规则命中项"]:
        for rule in result["规则命中项"]:
            lines.append("- **%s**（%s）：%s" % (
                rule["规则"], rule["层级"], rule["说明"]))
    else:
        lines.append("无。")

    lines += ["", "## 五、缺项", ""]
    if result["缺项"]:
        for gap in result["缺项"]:
            lines.append("- [%s] %s：%s" % (gap.get("类型"), gap.get("位置"), gap.get("说明")))
    else:
        lines.append("无。")

    lines += ["", "## 六、待核项", ""]
    if result["待核项"]:
        for rule in result["待核项"]:
            lines.append("- **%s**（%s）：%s" % (
                rule["规则"], rule["层级"], rule["说明"]))
    else:
        lines.append("无。")

    lines += [
        "",
        "## 七、结论",
        "",
        "**%s**" % result["结论级别"],
        "",
        result["结论"],
        "",
    ]
    view = payload.get("客户信息补充") or {}
    if view:
        block = ["", "## 二B、客户信息（补采）", "", "| 字段 | 值 |", "| --- | --- |"]
        secret_labels = ("客户姓名", "证件号码", "联系地址", "联系电话", "常住地址", "手机")
        block += ["| %s | %s |" % (key, _cell(_mask_value(key, value) if key in secret_labels else value))
                  for key, value in view.items()]
        pos = lines.index("## 三、规则结果") if "## 三、规则结果" in lines else len(lines)
        lines[pos:pos] = block

    ocr_rule = next((rule for rule in result["规则"] if rule.get("编号") == "C-影像-1"), None)
    if ocr_rule:
        block = [
            "",
            "## 二C、影像核验",
            "",
            "- 结论：%s（%d/%d 项一致）" % (
                ocr_rule.get("状态"), ocr_rule.get("一致项数", 0), ocr_rule.get("总项数", 5)),
            "",
        ]
        pos = lines.index("## 三、规则结果") if "## 三、规则结果" in lines else len(lines)
        lines[pos:pos] = block

    material = payload.get("影像材料识别") or {}
    if material:
        type_counts = {}
        for item in material.get("已识别") or []:
            name = str((item or {}).get("类型") or "").split("（")[0].strip()
            if name:
                type_counts[name] = type_counts.get(name, 0) + 1
        block = [
            "",
            "## 二D、影像材料识别",
            "",
            "- 已识别：%d 张" % len(material.get("已识别") or []),
            "",
        ]
        if type_counts:
            block += ["| 类型 | 张数 |", "| --- | ---: |"]
            block += ["| %s | %d |" % (_cell(name), count) for name, count in type_counts.items()]
            block.append("")
        block += [
            "- 关系材料结论：%s" % _cell(material.get("R4结论") or "未写"),
            "",
        ]
        pos = lines.index("## 三、规则结果") if "## 三、规则结果" in lines else len(lines)
        lines[pos:pos] = block

    expense = payload.get("费用证据") or {}
    r1_rule = next((rule for rule in result["规则"] if rule.get("编号") == "R1"), None)
    if expense and r1_rule and "影像费用合计" in (r1_rule.get("说明") or ""):
        case_type = "简易案件" if "简易案件" in r1_rule["说明"] else "普通案件"
        block = [
            "",
            "## 二E、案件类型",
            "",
            "- 案件类型：%s" % case_type,
            "- 依据：影像费用合计 %.2f 元（%s 发票+%s 清单）" % (
                float(expense.get("合计") or 0),
                expense.get("发票数", 0), expense.get("清单数", 0)),
            "",
        ]
        pos = lines.index("## 三、规则结果") if "## 三、规则结果" in lines else len(lines)
        lines[pos:pos] = block

    invoice_section = result.get("发票证据") or {}
    if invoice_section:
        tails = invoice_section.get("重复尾号列表") or []
        block = [
            "",
            "## 二F、费用发票",
            "",
            "- 发票 %s 张，去重后 %s 张" % (
                invoice_section.get("张数", 0), invoice_section.get("去重后张数", 0)),
            "- 真实自费 %.2f 元" % float(invoice_section.get("真实自费") or 0),
            "- 案件类型：%s" % (invoice_section.get("案件类型") or "未判定"),
            "- 医院：%s" % (invoice_section.get("医院匹配") or "待核"),
            "- 重复：%s" % (
                "疑似重复，尾号 %s（只算一张）" % "、".join(tails) if tails else "无"),
            "",
        ]
        pos = lines.index("## 三、规则结果") if "## 三、规则结果" in lines else len(lines)
        lines[pos:pos] = block

    occ_section = result.get("保单职业") or {}
    if occ_section:
        def _occ_text(item):
            code = str(item.get("职业代码") or "").strip()
            name = str(item.get("职业名称") or "").strip()
            level = str(item.get("职业等级") or "").strip()
            unit = str(item.get("工作单位") or "").strip()
            text = "%s-%s" % (code, name) if code and name else (code or name or "未写")
            if level:
                text += "（%s）" % level
            if unit:
                text += "，" + unit
            return text

        claim = (payload.get("保单职业") or {}).get("理赔层职业") or {}
        policy_no_label = (payload.get("字段中文") or {}).get("policy_no") or "policy_no"
        occ_rule = next(
            (rule for rule in result["规则"] if rule.get("编号") == "C-职业-1"), None)
        status = occ_section.get("是否一致")
        if status == "否":
            bad = []
            if (occ_rule or {}).get("被保人一致") is False:
                bad.append("被保人")
            if (occ_rule or {}).get("投保人一致") is False:
                bad.append("投保人")
            conclusion = "不一致" + ("（%s）" % "、".join(bad) if bad else "")
        elif status == "是":
            conclusion = "一致"
        else:
            conclusion = "待核"
        block = [
            "",
            "## 二G、保单职业",
            "",
            "- %s：%s" % (policy_no_label, occ_section.get(policy_no_label) or "未写"),
            "- 投保人：%s" % _occ_text(occ_section.get("投保人") or {}),
            "- 被保人：%s" % _occ_text(occ_section.get("被保人") or {}),
        ]
        if isinstance(claim, dict) and (claim.get("代码") or claim.get("名称")):
            block.append("- 理赔层：%s" % _occ_text({
                "职业代码": claim.get("代码"), "职业名称": claim.get("名称")}))
        total = occ_section.get("批改记录总数")
        count = occ_section.get("批改记录条数")
        block.append("- 结论：%s" % conclusion)
        block.append("- 批改记录：%s 条%s" % (
            count, "（共 %s 条）" % total if total and total != count else ""))
        block.append("")
        pos = lines.index("## 三、规则结果") if "## 三、规则结果" in lines else len(lines)
        lines[pos:pos] = block

    text = "\n".join(lines)
    if payload.get("OCR") or payload.get("影像材料识别"):
        text = _redact_summary(text, view)
    return text


def render_opinion(result, payload):
    """初审意见：只写事实与建议，不写“拒赔/通过”结论，不写证件号/电话/地址。"""
    case_no = (payload.get("案件信息") or {}).get("case_no") or "未取到"
    case_no_label = (payload.get("字段中文") or {}).get("case_no") or "case_no"
    invoice = result.get("发票证据") or {}
    expense = result.get("费用证据") or {}
    r1 = next((rule for rule in result["规则"] if rule.get("编号") == "R1"), None)
    r1_text = (r1 or {}).get("说明") or ""
    if invoice:
        case_type = invoice.get("案件类型") or "未判定"
        if invoice.get("自费口径") == "票面合计":
            basis = "票面自费合计 %.2f 元（现金/账户字段为 0，疑电子支付）" % float(invoice.get("真实自费") or 0)
        else:
            basis = "现金+个人账户 %.2f 元" % float(invoice.get("真实自费") or 0)
    elif expense and "影像费用合计" in r1_text:
        case_type = "简易案件" if "简易案件" in r1_text else "普通案件"
        basis = "影像费用合计 %.2f 元" % float(expense.get("合计") or 0)
    elif "自付金额" in r1_text:
        if "简易案件" in r1_text:
            case_type = "简易案件"
        elif "普通案件" in r1_text:
            case_type = "普通案件"
        else:
            case_type = "未判定"
        basis = "自付金额"
    else:
        case_type = "未判定"
        basis = "缺费用依据"

    lines = [
        "# 初审意见",
        "",
        "%s：%s" % (case_no_label, case_no),
        "案件类型：%s（依据：%s）" % (case_type, basis),
        "",
        "必须处理：",
    ]
    if result["规则命中项"]:
        for rule in result["规则命中项"]:
            lines.append("- %s：%s" % (rule["规则"], rule["说明"]))
    else:
        lines.append("- 无")

    lines += ["", "待人工确认："]
    if result["待核项"]:
        for rule in result["待核项"]:
            lines.append("- %s：%s" % (rule["规则"], rule["说明"]))
    else:
        lines.append("- 无")

    material_rules = [rule for rule in result["规则"] if rule["编号"].startswith("C-材料-")]
    na = [rule["规则"].replace("材料齐全性-", "") for rule in material_rules
          if rule["状态"] == "通过" and "无需" in str(rule.get("说明") or "")]
    have = [rule["规则"].replace("材料齐全性-", "") for rule in material_rules
            if rule["状态"] == "通过" and rule["规则"].replace("材料齐全性-", "") not in na]
    lack = [rule["规则"].replace("材料齐全性-", "") for rule in material_rules if rule["状态"] == "命中"]
    unsure = [rule["规则"].replace("材料齐全性-", "") for rule in material_rules if rule["状态"] == "待核"]
    lines += ["", "材料齐全性："]
    if not material_rules:
        lines.append("- 未核对（案件类型未定或无影像清单）")
    else:
        lines.append("- 有：%s" % ("、".join(have) if have else "无"))
        lines.append("- 缺：%s" % ("、".join(lack) if lack else "无"))
        lines.append("- 待确认：%s" % ("、".join(unsure) if unsure else "无"))
        if na:
            lines.append("- 不适用：%s（成年本人申请）" % "、".join(na))

    suggestions = []
    hit_ids = [rule["编号"] for rule in result["规则命中项"]]
    pend_ids = [rule["编号"] for rule in result["待核项"]]
    if "C-职业-1" in hit_ids:
        suggestions.append("先核实并更正被保人职业不一致后再继续")
    elif "R2" in hit_ids:
        suggestions.append("核对职业与年龄是否匹配（学生身份、工作单位是否需写无）")
    if "R3" in hit_ids:
        suggestions.append("地址补到组/队或门牌号后再继续")
    if "C-医院-1" in hit_ids:
        suggestions.append("发票收款单位与理赔层医院不一致，需人工核对医院名称")
    rel_rule = next((rule for rule in result["规则"] if rule["编号"] == "C-材料-关系"), None)
    if rel_rule and rel_rule["状态"] == "通过":
        if "R4" in pend_ids:
            suggestions.append("出生证明/情况说明是否需补交，需业务确认")
    elif any("户口本" in (rule["规则"] + rule["说明"]) or "关系证明" in (rule["规则"] + rule["说明"])
             for rule in result["待核项"]):
        suggestions.append("户口本待核，关系材料需人工确认")
    elif "R4" in pend_ids:
        suggestions.append("关系材料需人工确认")
    if "C-分页" in pend_ids:
        suggestions.append("列表分页总数需补采后再复核覆盖")
    if lack:
        suggestions.append("缺失材料补齐后再复核")
    if not suggestions:
        suggestions.append("按流程继续复核")
    lines += ["", "建议：", "；".join(suggestions) + "。", ""]

    text = "\n".join(lines)
    return _redact_summary(text, payload.get("客户信息补充") or {})


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass

    parser = argparse.ArgumentParser(description="保单层与理赔层信息对比（本地离线）")
    parser.add_argument("--input", required=True, help="原始快照 JSON")
    parser.add_argument("--out", required=True, help="输出目录")
    parser.add_argument("--mapping", default=None, help="结构映射 JSON（默认同目录）")
    parser.add_argument("--extra", default=None, help="补采 JSON（可选，用于补齐 R1-R6 输入）")
    parser.add_argument("--images", default=None, help="影像盘点 JSON（可选，只做清单统计，不读图/不 OCR）")
    parser.add_argument("--ocr", default=None, help="OCR 字段 JSON（可选，用于影像与客户信息一致性核对）")
    parser.add_argument("--material", default=None, help="影像材料识别 JSON（可选，用于 R4 证据说明）")
    parser.add_argument("--expense", default=None, help="补充证据 JSON（可选，用费用合计判案件类型）")
    parser.add_argument("--invoices", default=None, help="费用发票明细 JSON（可选，按发票去重算真实自费）")
    parser.add_argument("--policy-occ", default=None, help="保单职业 JSON（可选，核对投保人/被保人职业）")
    parser.add_argument("--self_pay", default=None, help="页面自付金额（可选，优先于影像费用合计）")
    parser.add_argument("--docs", default=None, help="逐页单据识别 JSON（可选，影像云识别.py 生成）")
    args = parser.parse_args(argv)

    try:
        mapping_path = Path(args.mapping) if args.mapping else 规则引擎.rule_file("结构映射-07初审.json")
        snapshot_path = Path(args.input)
        if not snapshot_path.is_file():
            raise FileNotFoundError("输入快照不存在：%s" % snapshot_path)
        if not mapping_path.is_file():
            raise FileNotFoundError("结构映射不存在：%s" % mapping_path)
        mapping = _load_json(mapping_path)
        snapshot = _load_json(snapshot_path)
        extra = None
        extra_path = None
        if args.extra:
            extra_path = Path(args.extra)
            if not extra_path.is_file():
                raise FileNotFoundError("补采文件不存在：%s" % extra_path)
            extra = load_extra(extra_path)
        images = None
        images_path = None
        if args.images:
            images_path = Path(args.images)
            if not images_path.is_file():
                raise FileNotFoundError("影像盘点文件不存在：%s" % images_path)
            images = load_images(images_path)
        ocr = None
        ocr_path = None
        if args.ocr:
            ocr_path = Path(args.ocr)
            if not ocr_path.is_file():
                raise FileNotFoundError("OCR 字段文件不存在：%s" % ocr_path)
            ocr = load_ocr(ocr_path)
        material = None
        material_path = None
        if args.material:
            material_path = Path(args.material)
            if not material_path.is_file():
                raise FileNotFoundError("影像材料识别文件不存在：%s" % material_path)
            material = load_material(material_path)
        expense = None
        expense_path = None
        if args.expense:
            expense_path = Path(args.expense)
            if not expense_path.is_file():
                raise FileNotFoundError("补充证据文件不存在：%s" % expense_path)
            expense = load_expense(expense_path)
        invoices = None
        invoices_path = None
        if args.invoices:
            invoices_path = Path(args.invoices)
            if not invoices_path.is_file():
                raise FileNotFoundError("发票明细文件不存在：%s" % invoices_path)
            invoices = load_invoices(invoices_path)
        policy_occ = None
        policy_occ_path = None
        if args.policy_occ:
            policy_occ_path = Path(args.policy_occ)
            if not policy_occ_path.is_file():
                raise FileNotFoundError("保单职业文件不存在：%s" % policy_occ_path)
            policy_occ = load_policy_occ(policy_occ_path)
        payload = build_payload(snapshot, mapping, source_path=snapshot_path.resolve(),
                                extra=extra, images=images, ocr=ocr, material=material,
                                expense=expense, invoices=invoices, policy_occ=policy_occ)
        if extra_path is not None:
            payload["元信息"]["补采文件"] = str(extra_path.resolve())
        if images_path is not None:
            payload["元信息"]["影像文件"] = str(images_path.resolve())
        if ocr_path is not None:
            payload["元信息"]["OCR文件"] = str(ocr_path.resolve())
        if material_path is not None:
            payload["元信息"]["材料识别文件"] = str(material_path.resolve())
        if expense_path is not None:
            payload["元信息"]["费用证据文件"] = str(expense_path.resolve())
        if invoices_path is not None:
            payload["元信息"]["发票文件"] = str(invoices_path.resolve())
        if policy_occ_path is not None:
            payload["元信息"]["保单职业文件"] = str(policy_occ_path.resolve())
        if args.docs:
            payload["单据识别"] = load_docs(Path(args.docs))
            payload["元信息"]["单据识别文件"] = str(Path(args.docs).resolve())
        if args.self_pay not in (None, ""):
            try:
                payload["规则输入"]["self_pay"] = float(
                    str(args.self_pay).replace(",", "").strip())
            except ValueError:
                raise ValueError("--self_pay 不是数值：%s" % args.self_pay)
        out_dir = Path(args.out)
        if (out_dir / "已传情况说明.json").is_file():
            payload["已传情况说明"] = True
        if (out_dir / "已改职业.json").is_file():
            payload["已改职业"] = json.loads((out_dir / "已改职业.json").read_text(encoding="utf-8-sig"))   # 395：看改的是哪个框
        if (out_dir / "已改出险原因.json").is_file():
            payload["已改出险原因"] = True   # 380
        # 272：关系证明要申请人、出险人分开核——接口包在案件目录（一键）或输入快照旁边（回归样本），哪个有用哪个
        for d in (out_dir, Path(args.input).resolve().parent):
            packs = sorted(d.glob("接口包-*.json"), key=lambda p: p.stat().st_mtime)
            if packs:
                try:
                    bundle = json.loads(packs[-1].read_text(encoding="utf-8-sig"))
                    payload["关系人"] = 规则引擎.relation_people(bundle)
                    规则引擎.address_payload(payload, bundle, out_dir)   # 433
                except Exception:
                    pass
                break
        result = build_result(payload)
        out_dir.mkdir(parents=True, exist_ok=True)
        (out_dir / "对比结果.json").write_text(
            json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        (out_dir / "对比摘要.md").write_text(
            render_summary(result, payload), encoding="utf-8")
        (out_dir / "初审意见.md").write_text(
            render_opinion(result, payload), encoding="utf-8")
    except Exception as exc:  # 输入/映射不可用时明确失败，不产出半成品结论
        print("失败：%s" % exc, file=sys.stderr)
        return 1

    stats = result["统计"]
    print("列表 %d 列 / %d 行，保单表 %d 列 / %d 行，事件表 %d 列 / %d 行" % (
        payload["计数"]["列表列数"], payload["计数"]["列表行数"],
        payload["计数"]["保单表列数"], payload["计数"]["保单表行数"],
        payload["计数"]["事件表列数"], payload["计数"]["事件表行数"],
    ))
    print("规则 %d 条：命中 %d、通过 %d、待核 %d、缺项 %d；结论：%s" % (
        stats["规则总数"], stats["命中"], stats["通过"], stats["待核"],
        stats["缺项"], result["结论级别"],
    ))
    if images:
        print("影像 %d 类 / %d 页" % (images["分类数"], images["总页数"]))
    ocr_rule = next((rule for rule in result["规则"] if rule.get("编号") == "C-影像-1"), None)
    if ocr_rule:
        print("影像核验：%s（%d/%d 项一致）" % (
            ocr_rule.get("状态"), ocr_rule.get("一致项数", 0), ocr_rule.get("总项数", 5)))
    print("输出：%s" % (out_dir / "对比结果.json"))
    print("输出：%s" % (out_dir / "对比摘要.md"))
    print("输出：%s" % (out_dir / "初审意见.md"))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
