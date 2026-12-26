"""
改前改后.py（437）：用户 12-25「现在的案件都是结案的、我改过的，拿现有数据测肯定都没问题」。
平台刚接到案子时拉的接口包 = 用户改之前；结案后再拉一次 = 改完的。两份一比就知道用户改了哪些栏，这就是标准答案；再看平台自己会不会改、改得一不一样。
  · 只读两份接口包，不碰内网、不改原文件
  · 汇总（尾号、栏目名、地址只留样子）→ --out；原文明细 → 私有\\改前改后\\明细.json，不进 git

用法：python 改前改后.py --new <结案后重拉的目录，里面是 案件-X\\接口包-X.json> --out <汇总.json> [--old <原始目录>]
      python 改前改后.py --selftest
"""
import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

import 回归样本
import 规则引擎

BOXES = (("申请人信息", "申请人"), ("客户信息", "出险人"))
KEEP = set("省市区县镇乡村街道路巷组号栋幢楼单元室户小社花园家苑")


HUMAN = {   # 451：初审时人会动手改的栏（看 5 件真改动定的），别的多半是提交时系统自己写的
    "地址": r"address$|street$|(rgt|postal)?(province|city|county)$", "职业": r"occupation$", "医院": r"hospital(name|code)$", "其他医院名": r"otherHospitalname$",
    "出险日期": r"accstartdate$", "就诊日期": r"medaccdate$", "出险原因": r"accident(reason|type)1$", "事故地点": r"accidentsite$", "备注和描述": r"(remark|curedesc)$",
    "受托人": r"assignee\w*$", "电话": r"(phone|mobile|tel)\w*$", "领款账户": r"(bank|accno|accname|payee)\w*$", "姓名证件": r"(customername|custname|rgtantname|idno)$",
}


def human(diff):
    """{栏: 怎么改的}：空的填上 / 改了 / 清空了。"""
    out = {}
    for k, (a, b) in diff.items():
        leaf = re.sub(r"\[\d+\]", "", k).split(".")[-1]
        name = next((n for n, r in sorted(HUMAN.items(), key=lambda x: x[0] == "姓名证件") if re.search(r, leaf, re.I) and not (n == "医院" and "other" in leaf)), "")
        if name:
            out.setdefault(name, set()).add("空的填上" if not a else "清空了" if not b else "改了")
    return {k: "改了" if "改了" in v else sorted(v)[0] for k, v in out.items()}


def guess(old, new, pages):
    """453：用户最常改的出险日期、就诊日期、医院——改后的值单据上印没印着（平台能不能自己读出来）。只出差几天、是不是，不出日期和院名。"""
    def field(pack, leaf):
        return next((v for k, v in leaves((pack.get("scanDetail") or {}).get("data")).items() if re.sub(r"\[\d+\]", "", k).split(".")[-1] == leaf and v), "")
    docs = [p for p in pages or [] if isinstance(p, dict)]
    days = Counter(x for p in docs for x in set(p.get("就诊日期") or []))
    names = [x for p in docs for x in [p.get("医院")] + list(p.get("医院候选") or []) if x]
    out = {}
    for name, leaf in (("出险日期", "accstartdate"), ("就诊日期", "medaccdate")):
        a, b = field(old, leaf)[:10], field(new, leaf)[:10]
        if not b:
            continue
        cause = " ".join(v for k, v in leaves((new.get("registerDetail") or {}).get("data")).items() if k.endswith("accidenttypeName"))
        tip = bool(规则引擎.accident_day_issue(a, "疾病" if "疾病" in cause else "意外", docs)[0]) if a and name == "出险日期" else None
        try:
            gap = (规则引擎._parse_date(b) - 规则引擎._parse_date(a)).days if a else None
        except Exception:
            gap = None
        want = 规则引擎.right_days("疾病" if "疾病" in cause else "意外", docs)   # 454：用户说的填法
        out[name] = {"改了": a != b, "按用户说的填法就是改后的": bool(want) and want[0] == b, "按用户说的填法就是改前的": bool(want) and want[0] == a, "差几天": gap, "单据上有日期": bool(days), "印着改后的": b in days, "印着改前的": a in days, **({} if tip is None else {"平台会提醒": tip})}
    a, b = field(old, "hospitalname"), field(new, "hospitalname")
    if b:
        same = lambda x: bool(x and any(规则引擎._org_match(n, x) for n in names))
        out["医院"] = {"改了": a != b, "单据上读到医院": bool(names), "印着改后的": same(b), "印着改前的": same(a)}
    return out


def leaves(x, path=""):
    """接口包摊平成 {栏目路径: 值}。"""
    if isinstance(x, dict):
        return {k: v for a, b in x.items() for k, v in leaves(b, path + "." + a if path else a).items()}
    if isinstance(x, list):
        return {k: v for i, b in enumerate(x) for k, v in leaves(b, "%s[%d]" % (path, i)).items()}
    return {path: str(x if x is not None else "").strip()}


def changed(old, new):
    """用户改了哪些栏（立案详情、扫描概况里的；时间、状态这类系统自己变的由汇总里的次数看出来）。"""
    out = {}
    for key in ("registerDetail", "scanDetail"):
        a, b = leaves((old.get(key) or {}).get("data"), key), leaves((new.get(key) or {}).get("data"), key)
        out.update({k: (a.get(k, ""), b.get(k, "")) for k in set(a) | set(b) if a.get(k, "") != b.get(k, "")})
    return out


def look(*texts):
    """几段地址换成同一套代号（甲→A、2→a），看得出哪里重复、哪里改了，看不出是哪儿。"""
    seen, out = {}, []
    for t in texts:
        out.append("".join(c if c in KEEP or c == "|" else seen.setdefault(c, chr((97 if c.isdigit() else 65) + sum(k.isdigit() == c.isdigit() for k in seen) % 26)) for c in t))
    return out


def address(old, new, pages, home=""):
    """两处地址：用户改没改、平台会改成什么。返回 [{框, 结果, 样子}]。"""
    a, b, plan = 规则引擎.relation_people(old), 规则引擎.relation_people(new), 规则引擎.address_plan(old, pages, home)
    out = []
    for box, who in BOXES:
        was, now = (["" if v is None else re.sub(r"\s", "", v) for v in x[who]["地址"][3:]] for x in (a, b))
        ours = plan["改"].get(box) or was
        mine, his = ours != was, now != was
        kind = ("改得一样" if ours == now else "都改了、改得不一样") if mine and his else "用户改了平台没改" if his else "用户没改平台要改" if mine else "都没改"
        out.append({"框": box, "结果": kind, **({} if kind == "都没改" else dict(zip(("改前", "平台", "用户"), look("|".join(was), "|".join(ours), "|".join(now)))))})
    return out


WAYS = {"用户的填法": {}, "再看开票日期": {"bill": True}, "再看开票日期、印一处也算": {"bill": True, "once": True}}


def final(pack, pages):
    """455：结案的件填的都是用户改对了的 → 几种填法算出来的，和最后填的对不对得上。只说差几天，不写日期。"""
    get = lambda leaf: next((v for k, v in leaves((pack.get("scanDetail") or {}).get("data")).items() if re.sub(r"\[\d+\]", "", k).split(".")[-1] == leaf and v), "")[:10]
    day, docs = get("accstartdate"), [p for p in pages or [] if isinstance(p, dict)]
    cause = " ".join(v for k, v in leaves((pack.get("registerDetail") or {}).get("data")).items() if k.endswith("accidenttypeName"))
    if not day:
        return {}
    kind = "疾病" if "疾病" in cause else "意外" if cause else "没读到原因"
    family = "疾病" if kind == "疾病" else "意外"
    gap = lambda d: (规则引擎._parse_date(d) - 规则引擎._parse_date(day)).days
    out = {"原因": kind, "住院": any(p.get("类型") == "发票" and p.get("住院") for p in docs), "现在的规则会提醒": bool(规则引擎.accident_day_issue(day, family, docs)[0])}
    for name, how in WAYS.items():
        out[name] = [gap(d) for d in 规则引擎.right_days(family, docs, **how)][:6]   # 第一个是 0 = 对得上；[] = 没读到
    names = [x for p in docs for x in [p.get("医院")] + list(p.get("医院候选") or []) if x]
    hosp = get("hospitalname")
    out["医院"] = "没填" if not hosp else "填的其他医院" if "不存在" in hosp else "对得上" if any(规则引擎._org_match(n, hosp) for n in names) else "对不上" if names else "单据没读到"
    return out


def finals(root, out):
    rows = []
    for d in sorted(Path(root).glob("案件-*")):
        pack, docs = 回归样本._latest(d, "接口包-*.json"), 回归样本._latest(d, "单据识别-*.json")
        if pack and docs:
            r = final(回归样本._load(pack) or {}, [dict(p.get("识别") or {}) for p in (回归样本._load(docs) or {}).get("逐页") or []])
            if r:
                rows.append({"尾号": d.name[-4:], **r})
    mark = lambda ds: "没读到" if not ds else "对得上" if ds[0] == 0 else "填的是后面那个" if 0 in ds else "对不上"
    box = {"件数": len(rows), "现在的规则会提醒（结案的件提醒了就是冤枉）": sum(r["现在的规则会提醒"] for r in rows), "医院": dict(Counter(r["医院"] for r in rows)),
           **{w: {k: dict(Counter(mark(r[w]) for r in rows if r["原因"] + ("住院" if r["住院"] else "门诊") == k)) for k in sorted({r["原因"] + ("住院" if r["住院"] else "门诊") for r in rows})} for w in WAYS}}
    Path(out).write_text(json.dumps({**box, "逐件（算出来的比填的晚几天，0=对上）": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(box, ensure_ascii=False, indent=1))
    return 0


def one(old, new, pages, home=""):
    diff = changed(old, new)
    return {"改了的栏": sorted({re.sub(r"\[\d+\]", "", k).split("data.")[-1] for k in diff}), "人改的": human(diff), "平台能不能自己得出": guess(old, new, pages), "地址": address(old, new, pages, home)}, diff


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--new")
    ap.add_argument("--old", default=str(回归样本.BASE / "原始"))
    ap.add_argument("--out")
    ap.add_argument("--final", help="455：结案考题的目录，比几种出险日期填法")
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    if a.final:
        return finals(a.final, a.out)
    rows, detail, skip = [], {}, []
    for d in sorted(Path(a.new).glob("案件-*")):
        src = Path(a.old) / d.name
        was = 回归样本._latest(src, "首次接口包-*.json") or 回归样本._latest(src, "接口包-*.json")
        now = 回归样本._latest(d, "接口包-*.json")
        if not was or not now:
            skip.append(d.name[-4:])
            continue
        seen = [f for x in [src] + [y / d.name for y in (回归样本.BASE / "私有" / "夜跑").glob("*")] for f in [回归样本._latest(x, "单据识别-*.json")] if f]   # 453：夜跑用新版重认过的优先（老识别没有就诊日期）
        docs = 回归样本._load(max(seen, key=lambda f: f.stat().st_mtime) if seen else src / "_无") or {}
        ocr = 回归样本._load(回归样本._latest(src, "影像OCR字段-*.json") or src / "_无") or {}
        pages = [dict(p.get("识别") or {}) for p in docs.get("逐页") or []]
        r, diff = one(回归样本._load(was) or {}, 回归样本._load(now) or {}, pages, str((ocr.get("字段") or {}).get("住址") or ""))
        rows.append({"尾号": d.name[-4:], **r})
        detail[d.name] = {k: list(v) for k, v in diff.items()}
    box = 回归样本.BASE / "私有" / "改前改后"
    box.mkdir(parents=True, exist_ok=True)
    (box / "明细.json").write_text(json.dumps(detail, ensure_ascii=False, indent=1), encoding="utf-8")
    out = {"件数": len(rows), "少一份接口包没比的": skip, "地址结果": dict(Counter(x["结果"] for r in rows for x in r["地址"])),
           "人改的栏": {k: dict(Counter(r["人改的"][k] for r in rows if k in r["人改的"])) for k in HUMAN if any(k in r["人改的"] for r in rows)},
           "平台能不能自己得出": {n + ("（用户改了的）" if hit else "（没改的）"): {"件数": len(xs), **{k: sum(bool(x.get(k)) for x in xs) for k in xs[0] if k not in ("改了", "差几天")}}
                           for n in ("出险日期", "就诊日期", "医院") for hit in (True, False)
                           for xs in [[r["平台能不能自己得出"][n] for r in rows if r["平台能不能自己得出"].get(n, {}).get("改了") is hit]] if xs},
           "各栏改了几件": dict(Counter(k for r in rows for k in r["改了的栏"]).most_common()), "逐件": rows}
    Path(a.out).write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps({k: v for k, v in out.items() if k != "逐件"}, ensure_ascii=False, indent=1))
    return 0


def selftest():
    def pack(a, c, occ="1"):
        five = lambda x, *k: dict(zip(k, ["某省", "某市", "某县"] + x))
        return {"registerDetail": {"data": {"registerInfoDTO": dict(five(a, "rgtprovince", "rgtcity", "rgtcounty", "rgtstreet", "rgtantaddress"), rgtantname="甲", rgtoccupation=occ)}},
                "scanDetail": {"data": dict(five(c, "postalprovince", "postalcity", "postalcounty", "street", "postaladdress"), custbirthday="1990-01-01")}}
    ok, dup = ["东王镇", "东王村2号"], ["东王镇", "东王镇东王村2号"]
    kinds = lambda o, n: [x["结果"] for x in one(o, n, [])[0]["地址"]]
    r, _ = one(pack(dup, ok), pack(ok, ok, "2"), [])
    checks = [
        ("改得一样、都没改", kinds(pack(dup, ok), pack(ok, ok)) == ["改得一样", "都没改"]),
        ("平台多改、平台漏改", kinds(pack(dup, ok), pack(dup, ["东王镇", "东王村3号"])) == ["用户没改平台要改", "用户改了平台没改"]),
        ("改了哪些栏认得出，不带值", r["改了的栏"] == ["registerDetail.registerInfoDTO.rgtantaddress", "registerDetail.registerInfoDTO.rgtoccupation"] or r["改了的栏"] == ["registerInfoDTO.rgtantaddress", "registerInfoDTO.rgtoccupation"]),
        ("453 改后的日期、医院单据上印没印着", guess({"scanDetail": {"data": {"scanCases": [{"accstartdate": "2026-01-02 00:00:00", "hospitalname": "甲县人民医院"}]}}},
            {"scanDetail": {"data": {"scanCases": [{"accstartdate": "2026-01-05", "hospitalname": "乙县中医院"}]}}, "registerDetail": {"data": {"x": {"accidenttypeName": "1--疾病"}}}},
            [{"就诊日期": ["2026-01-05"], "医院": "乙县中医院"}] * 2) == {"出险日期": {"改了": True, "按用户说的填法就是改后的": True, "按用户说的填法就是改前的": False, "差几天": 3, "单据上有日期": True, "印着改后的": True, "印着改前的": False, "平台会提醒": True},
                                                       "医院": {"改了": True, "单据上读到医院": True, "印着改后的": True, "印着改前的": False}}),
        ("455 结案的件：几种填法各差几天，不写日期", (lambda r: [r[w] for w in WAYS] == [[], [0], [0, 2]] and r["医院"] == "填的其他医院" and "2026" not in json.dumps(r))(final(
            {"scanDetail": {"data": {"scanCases": [{"accstartdate": "2026-01-03 00:00:00", "hospitalname": "本代码表中不存在的其他医院"}]}}, "registerDetail": {"data": {"x": {"accidenttypeName": "2--意外"}}}},
            [{"类型": "发票", "指纹": ["20260103"]}, {"类型": "诊断证明", "就诊日期": ["2026-01-05"]}]))),
        ("451 人改的栏归类", r["人改的"] == {"地址": "改了", "职业": "改了"} and human({"x.hospitalname": ("", "某院"), "x.otherHospitalname": ("某院", ""), "x.modifydate": ("1", "2")}) == {"医院": "空的填上", "其他医院名": "清空了"}),
        ("地址样子看得出重复、看不出地名", look("东王镇|东王镇东王村2号", "东王镇|东王村2号") == ["AB镇|AB镇AB村a号", "AB镇|AB村a号"] and "东" not in json.dumps(r, ensure_ascii=False)),
    ]
    for n, v in checks:
        print("  %s %s" % ("✓" if v else "✗", n))
    print("自测：%d/%d 通过" % (sum(v for _, v in checks), len(checks)))
    return 0 if all(v for _, v in checks) else 1


if __name__ == "__main__":
    sys.exit(main())
