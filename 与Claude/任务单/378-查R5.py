# -*- coding: utf-8 -*-
"""378：R5 判错取证。只读本机文件，不进内网、不改任何结果。
用法：在运行目录（规则引擎.py 所在的 保单层与理赔层信息对比）下  python 378-查R5.py
输出只有尾号、险种名、状态、起止日期、判定；没有人名、保单全号、金额。"""
import glob
import hashlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile
import time

BASE = r"C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比"
REPO = r"C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\工作流\01_自动理赔\07初审\脚本"
sys.path.insert(0, BASE)
import 规则引擎 as E

out = {"代码": {}, "案件": []}
for f in ("规则引擎.py", "对比台-CLI.py", "采集当前案件.mjs"):
    h = [hashlib.md5(open(os.path.join(d, f), "rb").read().replace(b"\r\n", b"\n")).hexdigest()[:10] if os.path.isfile(os.path.join(d, f)) else "没有" for d in (BASE, REPO)]
    out["代码"][f] = {"运行目录": h[0], "仓库": h[1]}
spec = importlib.util.spec_from_file_location("cli", os.path.join(BASE, "对比台-CLI.py"))
cli = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cli)
T = lambda p: time.strftime("%m-%d %H:%M:%S", time.localtime(os.path.getmtime(p)))
last = lambda d, pat: max(glob.glob(os.path.join(d, pat)), key=os.path.getmtime, default=None)
load = lambda p: json.loads(open(p, encoding="utf-8-sig").read())


def rows(ps):
    return [{k: (repr(p.get(a) or p.get(b)) if k != "险种" else (p.get(a) or p.get(b))) for k, a, b in (
        ("险种", "rider_name", "险种名称"), ("状态", "status", "保单状态"), ("起", "start", "生效日期"), ("止", "end", "保险止期"))} for p in ps or []]


for tail in ("0849", "0798", "0827", "0848", "0764", "0696"):
    dirs = [d for d in glob.glob(os.path.join(BASE, "原始", "案件-*" + tail)) + glob.glob(os.path.join(BASE, "私有", "回归样本", "案件-*" + tail)) if os.path.isdir(d)]
    for d in dirs[:2]:
        rec = {"尾号": tail, "在哪": "回归样本" if "回归样本" in d else "原始"}
        try:
            xs = sorted(glob.glob(os.path.join(d, "Ego-07-补采2-*.json")), key=os.path.getmtime)
            rec["补采2"] = [T(x) for x in xs]
            r = os.path.join(d, "对比结果.json")
            if os.path.isfile(r):
                j = load(r)
                rec["对比结果时间"] = T(r)
                rec["现存R5"] = [(x.get("状态"), x.get("说明")) for x in (j.get("规则结果") or j.get("规则") or []) if x.get("编号") == "R5"]
                rec["对比结果用的补采文件"] = os.path.basename(str((j.get("元信息") or {}).get("补采文件") or "没用"))[:14]
                rec["对比结果里存的险种条数"] = len(((j.get("规则输入") or {}).get("policies")) or [])
            if not xs:
                out["案件"].append(rec)
                continue
            x = load(xs[-1])
            ps = x.get("policies") or []
            rec["补采2险种"] = {"条数": len(ps), "明细": rows(ps)}
            rec["缺什么"] = [str(m)[:60] for m in x.get("missing") or []]
            inp = cli.apply_extra({}, x)
            snap = last(d, "Ego-07-真实-*.json")
            old = (load(snap).get("规则输入") or {}) if snap else {}
            rec["快照自带规则输入"] = {"有险种": len(old.get("policies") or []), "出险日期": repr(old.get("accident_date"))}
            rec["输入"] = {k: repr(inp.get(k)) for k in ("claim_type", "medical_kind", "claim_checked", "accident_cause")}
            fam = E._claim_family(inp)
            rec["找哪类"] = fam or "没定"
            if snap:   # 用现在的代码在临时目录整件重判一次，不动原结果
                tmp = tempfile.mkdtemp()
                args = [sys.executable, os.path.join(BASE, "对比台-CLI.py"), "--input", snap, "--out", tmp]
                for a, pat in (("--extra", "Ego-07-补采2-*.json"), ("--policy-occ", "Ego-07-保单职业-*.json"), ("--images", "Ego-07-影像-*.json"), ("--ocr", "影像OCR字段-*.json"),
                               ("--expense", "Ego-07-补充证据-*.json"), ("--invoices", "费用发票明细-*.json"), ("--docs", "单据识别-*.json")):
                    f = last(d, pat)
                    if f:
                        args += [a, f]
                subprocess.run(args, cwd=BASE, capture_output=True)
                j2 = load(os.path.join(tmp, "对比结果.json"))
                rec["现在重判R5"] = [(z.get("状态"), z.get("说明")) for z in (j2.get("规则结果") or j2.get("规则") or []) if z.get("编号") == "R5"]
        except Exception as exc:
            rec["出错"] = repr(exc)[:200]
        out["案件"].append(rec)
print(re.sub(r"\d{9,}", lambda m: "尾" + m.group(0)[-4:], json.dumps(out, ensure_ascii=False, indent=1)))   # 长号码只留后 4 位
