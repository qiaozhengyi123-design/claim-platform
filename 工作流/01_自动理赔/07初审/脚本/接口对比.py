# -*- coding: utf-8 -*-
"""07 初审 · 接口直取 → 规则打分（本地离线）。

输入：一件案件的接口原始响应包（由 接口拉取_只读.mjs 落盘），形如
    { "registerDetail": {...}, "scanDetail": {...}, "relation": {...},
      "policies": {...}, "images": {...}, "采集时间": "..." }
输出：与 对比台-CLI.py 相同的三份文件：对比结果.json / 对比摘要.md / 初审意见.md

只做字段搬家，规则全部交给 规则引擎.compare；接口给不了的字段不写，规则自动记「待核」。
用法：
    python 接口对比.py --input <接口包.json> --out <输出目录>
    python 接口对比.py --selftest      # 虚构数据自测，不读任何真实文件
"""
import argparse
import importlib.util
import json
import re
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

import 规则引擎  # noqa: E402

_spec = importlib.util.spec_from_file_location("对比台CLI", BASE_DIR / "对比台-CLI.py")
CLI = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(CLI)


def _data(resp):
    """统一响应信封 {code, message, data} → data；失败返回 None。"""
    if not isinstance(resp, dict):
        return None
    if str(resp.get("code")) not in ("0", "200"):
        return None
    return resp.get("data")


def _gap(kind, where, note):
    return {"类型": kind, "位置": where, "说明": note}


def _text(value):
    return str(value if value is not None else "").strip()


def resolve_occupation(raw):
    """只认职业代码表里的代码；给的是名称就不猜（同名职业很多），交给 R2 记待核。"""
    raw = _text(raw)
    return raw if 规则引擎.occupation_info(raw) else ""


def gender_from_id(id_no):
    """18 位身份证第 17 位：奇数男、偶数女。接口性别是 1/2 代码，含义未经字典确认，所以以证件号为准。"""
    text = _text(id_no).upper()
    if len(text) == 18 and text[16].isdigit():
        return "男" if int(text[16]) % 2 else "女"
    return ""


def build_extra(reg, scan):
    """立案详情 + 扫描概况 → 对比台的 extra.customer 结构（只填有值的）。"""
    id_no = _text(reg.get("rgtidno") or scan.get("customeridno"))
    gender = gender_from_id(id_no)
    occupation_raw = _text(reg.get("rgtoccupation") or scan.get("occupation"))
    address = _text(reg.get("rgtantaddress")) or "".join(
        _text(reg.get(k)) for k in ("rgtprovince", "rgtcity", "rgtcounty", "rgtstreet"))
    customer = {
        "name": _text(reg.get("rgtantname") or scan.get("customername")),
        "customer_no": _text(scan.get("customerno")),
        "id_type": _text(reg.get("rgtidtype") or scan.get("customeridtype")),
        "id_no": id_no,
        "birth_date": _text(scan.get("custbirthday") or reg.get("rgtbirthday"))[:10],   # 435：先用出险人的；原来先用申请人的，未成年件算成了家长的年龄（0869）
        "gender": gender,
        "gender_raw": gender,
        "occupation_code": resolve_occupation(occupation_raw),
        "occupation_raw": occupation_raw,
        "phone": _text(reg.get("rgtantmobile") or reg.get("rgtantphone") or scan.get("phone")),
        "address_full": address,
        "id_valid_from": _text(reg.get("rgtantstartidexpdate") or scan.get("startidexpdate")),
        "id_valid_to": _text(reg.get("rgtidexpiry") or scan.get("idexpdate")),
        "nationality": _text(reg.get("rgtnational")),
    }
    return {"customer": {k: v for k, v in customer.items() if v}}


def build_images(sub_info):
    """queryImage.subInfo → 与 load_images 相同的影像统计结构。"""
    groups = {}
    for item in sub_info or []:
        name = _text(item.get("subTypeName"))
        if not name:
            continue
        # 011 反馈：每类只有 1 条 otherInfo，真正的张数是 otherInfos[*].urlInfos 的条数
        pages = sum(len(o.get("urlInfos") or []) for o in (item.get("otherInfos") or []) if isinstance(o, dict))
        group = groups.setdefault(name, {"分类": name, "名称": name, "页数": 0,
                                         "分类代码": _text(item.get("subType")), "影像类别": name})
        group["页数"] += pages
    detail = list(groups.values())
    return {
        "来源文件": "queryImage 接口",
        "页数口径": "otherInfos[*].urlInfos 条数（011 真机核对）",
        "分类数": len(detail),
        "总页数": sum(g["页数"] for g in detail),
        "分类明细": detail,
    }


CAUSE_KEY = "accidenttypeName"   # 436：subCaseDetails 里「出险原因」是哪个字段，DSH 查到后填这里（要的是带「意外」「疾病」字样的那个；只有代码就先空着）

DESC_KEY, HOSP_KEY = "accdentdesc", "hospitalname"   # 443：同一层里「事故描述/出险经过」「就诊医院名称」是哪个字段，DSH 查到后填（平时审案从页面取，考题没有 → 冤枉「没写受伤经过」「理赔层医院缺失」）


def build_payload(bundle, mapping):
    reg = ((_data(bundle.get("registerDetail")) or {}).get("registerInfoDTO")) or {}
    scan = _data(bundle.get("scanDetail")) or {}
    relation = _data(bundle.get("relation")) or []
    images_raw = (_data(bundle.get("images")) or {}).get("subInfo") or []

    gaps = []
    for key, label in (("registerDetail", "立案详情"), ("scanDetail", "扫描概况"),
                       ("relation", "投被保人关系"), ("images", "影像清单")):
        if _data(bundle.get(key)) is None:
            gaps.append(_gap("接口失败", label, "接口未取到或返回失败"))

    case_info = {
        "case_no": _text(reg.get("rgtno") or scan.get("rgtno")),
        "customer_no": _text(scan.get("customerno")),
        "claimant_name": _text(reg.get("rgtantname") or scan.get("customername")),
        "scan_time": _text(scan.get("scandate")),
        "scan_org": _text(scan.get("scanmngcom")),
    }
    # 页面「保单表」就是投被保人关系表，字段一一对应
    policy_rows = [{
        "policy_no": _text(r.get("contno")),
        "policy_holder": _text(r.get("appntname")),
        "insured_name": _text(r.get("insuredname")),
        "insured_is_holder_of": _text(r.get("relationtoappnt1") or r.get("relationtoappnt2")),
        "relation_changed": _text(r.get("changeflag")),
    } for r in relation if isinstance(r, dict)]

    extra = build_extra(reg, scan)
    inputs = CLI.apply_extra({}, extra)
    days = {_text(c.get("accstartdate"))[:10] for c in scan.get("scanCases") or [] if isinstance(c, dict)} - {""}
    if len(days) == 1:   # 435：只有一个事件才当出险日期，不然 C-出险日期 这条跑不起来
        inputs["accident_date"] = days.pop()
    # 436：申请的是医疗还是重疾，接口里写着（DSH 434 查到）。页面上勾的「疾病」就是重疾
    cases = [((c or {}).get("subCaseDetails") or {}) for c in (_data(bundle.get("registerDetail")) or {}).get("caseDetailDTOList") or [] if isinstance(c, dict)]
    names = " ".join(_text(c.get("claimReasonsName")) for c in cases if isinstance(c, dict))
    checked = (["疾病"] if re.search("重疾|疾病", names) else []) + (["医疗"] if "医疗" in names else [])
    if checked:
        inputs["claim_checked"] = checked
    for key, name in ((DESC_KEY, "accident_desc"), (HOSP_KEY, "hospital_name")):
        got = next((_text(c.get(key)) for c in cases if key and isinstance(c, dict) and _text(c.get(key))), "")
        if got:
            inputs[name] = got
    cause = next((_text(c.get(CAUSE_KEY)) for c in cases if CAUSE_KEY and isinstance(c, dict) and _text(c.get(CAUSE_KEY))), "")
    if cause:
        inputs["accident_cause"] = cause
        if "医疗" in checked:
            inputs["medical_kind"] = "意外伤害医疗" if re.search(r"(?<!非)意外", cause) else "住院医疗"
    first = relation[0] if relation and isinstance(relation[0], dict) else {}
    if _text(first.get("appntno")) and _text(first.get("insuredno")):
        inputs["applicant_is_insured"] = first["appntno"] == first["insuredno"]

    field_labels = {}
    for spec in mapping["表"].values():
        for column in spec.get("列") or []:
            field_labels[column["字段名"]] = column.get("中文含义") or column["字段名"]

    images = build_images(images_raw) if images_raw else None
    gaps += [
        _gap("未采集", "理赔层事件表", "待补 EDI 事件接口或详情页事件表"),
        *([] if inputs.get("accident_date") else [_gap("未采集", "事故日期", "接口里没有、或者有几个不一样的，R5 记待核")]),
        _gap("未采集", "险种与保险期间", "policylist 不含险种名称/止期，需 polContQueryByOne"),
        _gap("未采集", "自付金额", "接口不含，需费用影像或发票"),
    ]
    return {
        "元信息": {
            "来源文件": "接口直取",
            "工具": "接口对比.py",
            "采集时间": bundle.get("采集时间"),
            "映射版本": mapping.get("版本"),
        },
        "计数": {
            "来源": "接口",
            "列表表数": 0, "列表列数": 0, "列表行数": 1, "列表分页总数": None, "列表按钮数": 0,
            "详情表数": 0, "详情按钮数": 0,
            "保单表列数": 0, "保单表行数": len(policy_rows),
            "事件表列数": 0, "事件表行数": 0,
        },
        "表结构": {
            "列表": {"来源": "接口", "定位": True, "有行数据": True, "行数": 1},
            "保单表": {"来源": "接口", "定位": True, "有行数据": bool(policy_rows), "行数": len(policy_rows)},
            "事件表": {"来源": "接口", "定位": False, "未采集": True, "有行数据": False, "行数": 0},
        },
        "案件信息": case_info,
        "案件列表": [case_info],
        "保单层": policy_rows,
        "理赔层": [],
        "缺项": gaps,
        "规则输入": inputs,
        "客户信息补充": CLI.extra_customer_view(extra),
        # 266：申请人、出险人分开给（222 摸清：申请人=立案 rgtant*，出险人=扫描概况 customer*）。
        # 客户信息补充是「申请人优先、没有再用出险人」混在一起的，关系证明要两个人分别核
        "关系人": 规则引擎.relation_people(bundle),
        "字段中文": field_labels,
        "对比配置": mapping.get("对比配置") or {},
        "允许层级": mapping.get("允许层级") or [],
        **({"影像": images} if images else {}),
    }


def run(bundle, out_dir, ocr_path=None, invoices_path=None, docs_path=None):
    mapping = CLI._load_json(规则引擎.rule_file("结构映射-07初审.json"))
    payload = build_payload(bundle, mapping)
    if ocr_path:
        payload["OCR"] = CLI.load_ocr(Path(ocr_path))
        payload["元信息"]["OCR文件"] = str(Path(ocr_path).resolve())
    if docs_path:
        payload["单据识别"] = CLI.load_docs(Path(docs_path))
    if invoices_path:
        payload["发票证据"] = CLI.load_invoices(Path(invoices_path))
        payload["元信息"]["发票文件"] = str(Path(invoices_path).resolve())
    out_dir = Path(out_dir)
    if (out_dir / "已传情况说明.json").is_file():
        payload["已传情况说明"] = True
    if (out_dir / "银行卡.json").is_file():
        payload["银行卡"] = json.loads((out_dir / "银行卡.json").read_text(encoding="utf-8-sig"))   # 465
    if (out_dir / "已改职业.json").is_file():
        payload["已改职业"] = json.loads((out_dir / "已改职业.json").read_text(encoding="utf-8-sig"))   # 395：看改的是哪个框
    规则引擎.address_payload(payload, bundle, out_dir)
    result = CLI.build_result(payload)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "对比结果.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    (out_dir / "对比摘要.md").write_text(CLI.render_summary(result, payload), encoding="utf-8")
    (out_dir / "初审意见.md").write_text(CLI.render_opinion(result, payload), encoding="utf-8")
    return result, payload


# ---------------------------------------------------------------- 自测（全部虚构数据）
MOCK = {
    "采集时间": "2026-11-30T20:00:00",
    "registerDetail": {"code": "0", "data": {"registerInfoDTO": {
        "rgtno": "LA0000000000000001", "rgtantname": "张三", "rgtantsex": "男", "rgtbirthday": "1990-01-01",
        "rgtoccupation": "4030110", "rgtantsex": "1", "rgtidtype": "居民身份证", "rgtidno": "110101199001010011",
        "rgtantmobile": "13800000000", "rgtantaddress": "河南省某市某区某路8号3单元601室"}}},
    "scanDetail": {"code": "0", "data": {"rgtno": "LA0000000000000001", "customerno": "C0001", "customername": "张三"}},
    "relation": {"code": "0", "data": [{"contno": "P0001", "appntno": "C0001", "appntname": "张三",
                                         "insuredno": "C0001", "insuredname": "张三", "relationtoappnt1": "本人"}]},
    "images": {"code": "0", "data": {"subInfo": [
        {"subTypeName": "身份证明类", "otherInfos": [{"urlInfos": [{}, {}]}]},
        {"subTypeName": "事件1-费用类", "otherInfos": [{"urlInfos": [{}]}]},
        {"subTypeName": "事件1-费用类", "otherInfos": [{"urlInfos": [{}, {}]}]}]}},
}


def selftest():
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        result, payload = run(MOCK, tmp)
        files_ok = all((Path(tmp) / n).is_file() for n in ("对比结果.json", "对比摘要.md", "初审意见.md"))
    with tempfile.TemporaryDirectory() as tmp:
        ocr_file = Path(tmp) / "ocr.json"
        ocr_file.write_text(json.dumps({"字段": {"姓名": "张三", "性别": "男", "出生日期": "1990-01-01",
            "住址": "河南省某市某区某路8号3单元601室", "身份证号": "110101199001010011"}}, ensure_ascii=False), encoding="utf-8")
        with_ocr, _ = run(MOCK, tmp, ocr_file)
        inv_file = Path(tmp) / "inv.json"
        inv_file.write_text(json.dumps({"发票": [{"发票号码": "A1", "现金支付": 3000, "个人账户支付": 1500},
                                                {"发票号码": "A1", "现金支付": 3000}]}, ensure_ascii=False), encoding="utf-8")
        with_inv, _ = run(MOCK, tmp, None, inv_file)
        docs_file = Path(tmp) / "docs.json"
        docs_file.write_text(json.dumps({"逐页": [
            {"图片": "1", "识别": {"类型": "发票", "医院": "某市人民医院", "清晰": True}},
            {"图片": "2", "识别": {"类型": "费用清单", "医院": "某市人民医院", "页码": "第1页/共3页", "清晰": True}},
            {"图片": "3", "识别": {"类型": "费用清单", "医院": "某市人民医院", "页码": "第3页/共3页", "清晰": False}},
            {"图片": "4", "识别": {"类型": "发票", "医院": "某县中医院", "清晰": True}},
            {"图片": "5", "识别": {"类型": "诊断证明", "医院": "某市人民医院", "清晰": True, "事故经过": "意外"}}]}, ensure_ascii=False), encoding="utf-8")
        with_docs, _ = run(MOCK, tmp, None, None, docs_file)
    dr = {r["编号"]: r for r in with_docs["规则"]}
    r1 = next((r for r in with_inv["规则"] if r["编号"] == "R1"), {})
    ocr_rule = next((r for r in with_ocr["规则"] if r["编号"] == "C-影像-1"), {})
    rules = {r["编号"]: r for r in result["规则"]}
    status = lambda code: (rules.get(code) or {}).get("状态")
    bad_mock = dict(MOCK, relation={"code": "500", "data": None})
    bad = build_payload(bad_mock, CLI._load_json(规则引擎.rule_file("结构映射-07初审.json")))
    ask = lambda names: build_payload(dict(MOCK, registerDetail={"code": "0", "data": dict(MOCK["registerDetail"]["data"], caseDetailDTOList=[{"subCaseDetails": {"claimReasonsName": names}}])}),
                                      CLI._load_json(规则引擎.rule_file("结构映射-07初审.json")))["规则输入"].get("claim_checked")
    checks = [
        ("436 申请责任从接口取：医疗、重疾（页面上叫疾病）、两样都有、没写", [ask(x) for x in ("00-医疗", "04-重疾、09-豁免", "0002-疾病、0003-医疗", "")] == [["医疗"], ["疾病"], ["疾病", "医疗"], None]),
        ("三份输出文件都生成", files_ok),
        ("保单层来自关系接口", payload["保单层"][0]["insured_name"] == "张三"),
        ("出险人能在被保险人里找到", status("B-一致-1") == "通过"),
        ("年龄由出生日期算出", isinstance(payload["规则输入"].get("age"), int)),
        ("投保人即被保险人", payload["规则输入"].get("applicant_is_insured") is True),
        ("地址规则真正跑了", status("R3") == "通过"),
        ("职业规则缺工作单位就不出这条（065：初审页没有工作单位）", "R2" not in rules),
        ("事件表未采集记缺项而非命中", status("B-覆盖") == "缺项"),
        ("单案不出分页规则", "C-分页" not in rules),
        ("影像同类合并、页数相加", payload["影像"]["分类数"] == 2 and payload["影像"]["总页数"] == 5),
        ("自付金额缺失不臆造", "self_pay" not in payload["规则输入"]),
        ("接口失败写进缺项", any(g["位置"] == "投被保人关系" for g in bad["缺项"])),
        ("带 OCR 时身份证四项一致即通过", ocr_rule.get("状态") == "通过"),
        ("带发票时 R1 按去重后自费判普通（4500 整）", r1.get("状态") == "通过" and r1.get("案件类型") == "普通案件"),
        ("病历写了受伤经过→按意外伤害医疗查，门诊病历通过", dr.get("C-材料-病历", {}).get("状态") == "通过" and dr.get("C-材料-事故证明", {}).get("状态") == "通过"),
        ("逐页识别：清单缺第 2 页记待核", "缺第 2 页" in dr.get("C-单据-缺页", {}).get("说明", "")),
        ("逐页识别：模糊页记待核", dr.get("C-单据-清晰", {}).get("状态") == "待核"),
        ("179：发票与病历对应已删", "C-单据-对应" not in dr),
        ("性别按证件号推算", payload["规则输入"].get("gender") == "男" and gender_from_id("11010119900101002X") == "女"),
        ("职业只认代码、名称不猜", resolve_occupation("4030110") == "4030110" and resolve_occupation("餐厅服务人员") == ""),
    ]
    passed = 0
    for name, ok in checks:
        print(("  ✓ " if ok else "  ✗ ") + name)
        passed += bool(ok)
    print("\n自测：%d/%d 通过；规则 %d 条（命中 %d / 通过 %d / 待核 %d / 缺项 %d）" % (
        passed, len(checks), result["统计"]["规则总数"], result["统计"]["命中"],
        result["统计"]["通过"], result["统计"]["待核"], result["统计"]["缺项"]))
    return 0 if passed == len(checks) else 1


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    parser = argparse.ArgumentParser(description="07 初审：接口包 → 规则打分")
    parser.add_argument("--input", help="接口原始响应包 JSON")
    parser.add_argument("--out", help="输出目录")
    parser.add_argument("--ocr", help="影像OCR字段 JSON（可选，由 影像识别.py 生成）")
    parser.add_argument("--invoices", help="费用发票明细 JSON（可选，由 影像云识别.py 生成）")
    parser.add_argument("--docs", help="影像云识别 JSON（可选，逐页单据类型）")
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args(argv)
    if args.selftest:
        return selftest()
    if not args.input or not args.out:
        parser.error("需要 --input 和 --out")
    try:
        bundle = CLI._load_json(Path(args.input))
        result, _ = run(bundle, args.out, args.ocr, args.invoices, args.docs)
    except Exception as exc:
        print("失败：%s" % exc, file=sys.stderr)
        return 1
    s = result["统计"]
    print("规则 %d 条：命中 %d、通过 %d、待核 %d、缺项 %d；结论：%s" % (
        s["规则总数"], s["命中"], s["通过"], s["待核"], s["缺项"], result["结论级别"]))
    print("输出：%s" % Path(args.out).resolve())
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
