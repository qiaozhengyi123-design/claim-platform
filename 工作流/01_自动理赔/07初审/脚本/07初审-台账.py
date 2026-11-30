# -*- coding: utf-8 -*-
"""07 初审台账：汇总 原始\\案件-* 下每案的对比结果，出总台账 + 规则分布。
用法：python 07初审-台账.py [--base <对比目录>]
隐私：只写立案号与脱敏姓名；不写证件号/电话/地址。
"""
import argparse
import glob
import json
import os
import sys
from datetime import datetime

def mask_name(s):
    s = str(s or "").strip()
    if not s:
        return ""
    if len(s) == 1:
        return s + "*"
    return s[0] + "*" * (len(s) - 1)

def load_case(d):
    f = os.path.join(d, "对比结果.json")
    if not os.path.exists(f):
        return None
    with open(f, encoding="utf-8") as fh:
        r = json.load(fh)
    case_no = (r.get("案件信息") or {}).get("case_no") or os.path.basename(d).replace("案件-", "")
    name = (r.get("案件信息") or {}).get("claimant_name") or ""
    st = r.get("统计") or {}
    rules = r.get("规则") or []
    hit = [x for x in rules if x.get("状态") == "命中"]
    pend = [x for x in rules if x.get("状态") == "待核"]
    miss = [x for x in rules if x.get("状态") == "缺项"]
    case_type = "未判定（缺费用证据）"
    for x in rules:
        if x.get("编号") != "R1":
            continue
        if x.get("状态") == "通过" and "→" in str(x.get("说明") or ""):
            case_type = str(x["说明"]).split("→")[-1].strip()
        break
    return {
        "dir": os.path.basename(d),
        "case_no": case_no,
        "name": mask_name(name),
        "type": case_type,
        "total": st.get("规则总数", len(rules)),
        "hit": st.get("命中", len(hit)),
        "pass": st.get("通过", 0),
        "pend": st.get("待核", len(pend)),
        "miss": st.get("缺项", len(miss)),
        "conclusion": r.get("结论", ""),
        "hit_rules": [{"编号": x.get("编号"), "说明": x.get("说明")} for x in hit],
        "pend_rules": [{"编号": x.get("编号"), "说明": x.get("说明")} for x in pend],
        "missing_rules": [{"编号": x.get("编号"), "说明": x.get("说明")} for x in miss],
        "mtime": os.path.getmtime(f),
    }

def main():
    ap = argparse.ArgumentParser()
    here = os.path.dirname(os.path.abspath(__file__))
    ap.add_argument("--base", default=here)
    a = ap.parse_args()
    dirs = sorted(glob.glob(os.path.join(a.base, "原始", "案件-*")))
    cases = [c for c in (load_case(d) for d in dirs) if c]
    if not cases:
        print("没有可比对的案件目录（原始\\案件-*\\对比结果.json）")
        return 1
    cases.sort(key=lambda x: x["case_no"])
    ts = datetime.now().strftime("%Y%m%d-%H%M%S")
    out_dir = os.path.join(a.base, "台账")
    os.makedirs(out_dir, exist_ok=True)

    # 规则分布
    rule_stat = {}
    for c in cases:
        for k in ("hit_rules", "pend_rules", "missing_rules"):
            for x in c[k]:
                rid = x["编号"]
                rule_stat.setdefault(rid, {"命中": 0, "待核": 0, "缺项": 0})
                rule_stat[rid][k.replace("_rules", "").replace("hit", "命中").replace("pend", "待核").replace("missing", "缺项")] += 1

    lines = []
    lines.append("# 07 初审台账（保单层与理赔层对比）")
    lines.append("")
    lines.append(f"- 生成时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    lines.append(f"- 案件数：{len(cases)}")
    lines.append(f"- 有命中：{sum(1 for c in cases if c['hit'] > 0)} 件；有待核：{sum(1 for c in cases if c['pend'] > 0)} 件；有缺项：{sum(1 for c in cases if c['miss'] > 0)} 件")
    lines.append("- 数据来源：内网 07 初审真实页面采集快照（本机留存，不提交）")
    lines.append("")
    lines.append("## 一、案件一览")
    lines.append("")
    lines.append("| 立案号 | 出险人 | 案件类型 | 规则 | 命中 | 通过 | 待核 | 缺项 | 结论 |")
    lines.append("| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |")
    for c in cases:
        lines.append("| {case_no} | {name} | {type} | {total} | {hit} | {pass} | {pend} | {miss} | {conclusion} |".format(**c))
    lines.append("")
    lines.append("## 二、逐案必须处理项")
    lines.append("")
    for c in cases:
        lines.append(f"### {c['case_no']}（{c['name']}）")
        lines.append("")
        if c["hit_rules"]:
            for x in c["hit_rules"]:
                lines.append(f"- **{x['编号']}** {x['说明']}")
        else:
            lines.append("- 无命中项")
        if c["pend_rules"]:
            lines.append("")
            lines.append("待人工确认：")
            for x in c["pend_rules"]:
                lines.append(f"- {x['编号']} {x['说明']}")
        if c["missing_rules"]:
            lines.append("")
            lines.append("缺项：")
            for x in c["missing_rules"]:
                lines.append(f"- {x['编号']} {x['说明']}")
        lines.append("")
    lines.append("## 三、规则分布（哪些规则最常触发）")
    lines.append("")
    lines.append("| 编号 | 命中 | 待核 | 缺项 |")
    lines.append("| --- | ---: | ---: | ---: |")
    for rid in sorted(rule_stat, key=lambda k: (-(rule_stat[k]["命中"] * 3 + rule_stat[k]["待核"] + rule_stat[k]["缺项"]), k)):
        s = rule_stat[rid]
        lines.append(f"| {rid} | {s['命中']} | {s['待核']} | {s['缺项']} |")
    lines.append("")

    md = os.path.join(out_dir, f"07初审台账-{ts}.md")
    with open(md, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    latest = os.path.join(out_dir, "07初审台账.md")
    with open(latest, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    # CSV（给表格用）
    csv = os.path.join(out_dir, f"07初审台账-{ts}.csv")
    with open(csv, "w", encoding="utf-8-sig", newline="") as f:
        f.write("立案号,出险人,案件类型,规则数,命中,通过,待核,缺项,结论\n")
        for c in cases:
            f.write(",".join(str(c[k]).replace(",", "，") for k in ("case_no", "name", "type", "total", "hit", "pass", "pend", "miss", "conclusion")) + "\n")

    # JSON（机读）
    js = os.path.join(out_dir, f"07初审台账-{ts}.json")
    with open(js, "w", encoding="utf-8") as f:
        json.dump({"at": datetime.now().isoformat(timespec="seconds"), "cases": cases, "rule_stat": rule_stat}, f, ensure_ascii=False, indent=1)

    print(f"台账 OK：{len(cases)} 件")
    print(f"MD={md}")
    print(f"CSV={csv}")
    return 0

if __name__ == "__main__":
    sys.exit(main())
