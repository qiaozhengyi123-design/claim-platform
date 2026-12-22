# -*- coding: utf-8 -*-
"""07 初审模板自检：独立核对每案产物齐全性、统计口径、隐私红线。
用法：python 07初审-自检.py
输出：对象 JSON + 一行结论；退出码 0=全过，1=有问题。
"""
import glob
import json
import os
import re
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
CASES = sorted(glob.glob(os.path.join(BASE, "原始", "案件-*")))
REQUIRED = ["Ego-07-真实-*.json", "Ego-07-补采2-*.json", "Ego-07-保单职业-*.json",
            "对比结果.json", "对比摘要.md", "初审意见.md"]
PRIVACY_FILES = ["对比摘要.md", "初审意见.md"]
# 证件号(18位/15位)、手机号、详细地址关键词
BAD = [
    # 18 位身份证：前后不能是字母数字（排除 LA 立案号、保单号里的长数字串）
    re.compile(r"(?<![0-9A-Za-z])\d{17}[\dXx](?!\d)"),
    re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)"),
    re.compile(r"(?:省|市|区|县).{0,20}(?:路|街|巷|村|组)\s*\d+号"),
]

cases_out = []
problems = []
for d in CASES:
    case_no = os.path.basename(d).replace("案件-", "")
    item = {"case_no": case_no, "missing_files": [], "privacy": [], "rule_total": None,
            "hit": None, "pend": None, "pass": None, "conclusion_level": None}
    # 没采过真实快照的目录（历史占位/已作废）不算问题，只记为未采集
    if not glob.glob(os.path.join(d, "Ego-07-真实-*.json")):
        item["collected"] = False
        cases_out.append(item)
        continue
    item["collected"] = True
    for pat in REQUIRED:
        if not glob.glob(os.path.join(d, pat)):
            item["missing_files"].append(pat)
    res_path = os.path.join(d, "对比结果.json")
    if os.path.exists(res_path):
        with open(res_path, encoding="utf-8") as f:
            res = json.load(f)
        st = res.get("统计") or {}
        rules = res.get("规则") or []
        counts = {}
        for rule in rules:
            counts[rule.get("状态")] = counts.get(rule.get("状态"), 0) + 1
        item["rule_total"] = st.get("规则总数", len(rules))
        item["hit"] = st.get("命中", counts.get("命中", 0))
        item["pend"] = st.get("待核", counts.get("待核", 0))
        item["pass"] = st.get("通过", counts.get("通过", 0))
        item["conclusion_level"] = res.get("结论级别")
        # 口径一致性：统计与逐条状态必须对得上
        if item["rule_total"] != len(rules) or item["hit"] != counts.get("命中", 0) \
                or item["pend"] != counts.get("待核", 0) or item["pass"] != counts.get("通过", 0):
            item["stat_mismatch"] = True
            problems.append(case_no + " 统计与逐条状态不一致")
    for name in PRIVACY_FILES:
        p = os.path.join(d, name)
        if not os.path.exists(p):
            continue
        text = open(p, encoding="utf-8").read()
        for rx in BAD:
            m = rx.search(text)
            if m:
                item["privacy"].append(name + ":" + m.group(0)[:6] + "…")
    if item["missing_files"]:
        problems.append(case_no + " 缺文件：" + "、".join(item["missing_files"]))
    if item["privacy"]:
        problems.append(case_no + " 隐私嫌疑：" + "；".join(item["privacy"]))
    cases_out.append(item)

# 260：内网脚本里按 offsetParent 判元素可见——弹框/下拉是 fixed 定位，offsetParent 永远是 null，判了就永远找不到（196 修过一处，设简易/改职业没跟着改，保存后的确认框没人点）
for f in sorted(glob.glob(os.path.join(BASE, "*.mjs"))):
    for i, line in enumerate(open(f, encoding="utf-8-sig"), 1):
        code = line.split("//")[0]
        if code.lstrip().startswith(("*", "/*")):
            continue
        if "offsetParent" in code:
            problems.append("%s 第 %d 行按 offsetParent 判可见（弹框是 fixed 定位，永远判成看不见），改用 内网弹框.mjs 或 getComputedStyle" % (os.path.basename(f), i))

# 364：点内网按钮的脚本都得用 等加载.mjs（转圈没停不点下一个）；一口气连点翻页也不许
for f in sorted(glob.glob(os.path.join(BASE, "*.mjs"))):
    name, text = os.path.basename(f), open(f, encoding="utf-8-sig").read()
    if name in ("等加载.mjs", "打开案件.mjs"):   # 它自己、没人用的旧脚本
        continue
    if re.search(r"\.click\(", text) and "等加载.mjs" not in text:
        problems.append(name + " 会点内网按钮但没用 等加载.mjs（页面还在加载就会接着点）")
    if re.search(r"while\s*\([^)]*\)\s*\w+\.click\(", text):
        problems.append(name + " 里有 while 连点按钮，改用 等加载.mjs 的 firstPage/nextPage")

# 261：运行目录的脚本/规则表跟仓库不一样 = 改了没生效（DSH 260 查出运行目录一直是旧版，「同步」是空操作）
REPO = r"C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\工作流\01_自动理赔\07初审\脚本"
if os.path.isdir(REPO) and os.path.normcase(os.path.abspath(REPO)) != os.path.normcase(BASE):
    import hashlib
    h = lambda f: hashlib.md5(open(f, "rb").read()).hexdigest()
    srcs = [f for f in glob.glob(os.path.join(REPO, "*")) if f.endswith((".py", ".mjs", ".ps1"))]
    srcs += glob.glob(os.path.join(os.path.dirname(REPO), "规则", "*.json"))
    stale = [os.path.basename(f) for f in srcs
             if not os.path.exists(os.path.join(BASE, os.path.basename(f))) or h(f) != h(os.path.join(BASE, os.path.basename(f)))]
    if stale:
        problems.append("运行目录有 %d 个文件跟仓库不一样（改了没生效）：%s" % (len(stale), "、".join(sorted(stale)[:8])))

summary = {
    "案件数": len(cases_out),
    "已采集": sum(1 for c in cases_out if c.get("collected")),
    "未采集": sum(1 for c in cases_out if not c.get("collected")),
    "产物齐全": sum(1 for c in cases_out if c.get("collected") and not c["missing_files"]),
    "有命中": sum(1 for c in cases_out if (c["hit"] or 0) > 0),
    "隐私告警": sum(1 for c in cases_out if c["privacy"]),
    "问题数": len(problems),
}
print(json.dumps({"汇总": summary, "案件": cases_out, "问题": problems}, ensure_ascii=False, indent=1))
print("自检结论：" + ("全部通过" if not problems else "发现问题 %d 条" % len(problems)))
sys.exit(0 if not problems else 1)
