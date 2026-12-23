# -*- coding: utf-8 -*-
"""382：看户口本首页读出了哪些字（遮掉姓名、住址、号码），好定「怎样算同一张首页」。
只认本机现成的图：0850 两张 + 别的案子里最多 6 张首页，不进内网、不改任何文件。
运行目录（保单层与理赔层信息对比）下：python 382-户口本首页遮字.py
输出：每行字的样子（印死的栏目名原样留，别的汉字变 □、数字变 9、字母变 A）+ 行号；两张图上一字不差的行编同一个号。"""
import difflib
import glob
import json
import os
import re
import sys

os.environ["CLAIM_OCR_CALLER"] = "一键"   # 就这几张图，几十秒
BASE = r"C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比"
sys.path.insert(0, BASE)
import 影像识别 as Y

KEEP = ("常住人口登记卡 户主姓名 户主 姓名 户号 户别 住址 家庭户 非农业 农业 居民户口簿 居民户口 户口簿 户口登记机关 户口专用 专用章 省级公安机关 承办人 签章 签发 注意事项 首页 "
        "公安局 派出所 公安部 监制 年 月 日 号 地址变动 变更 登记 本人 与户主关系 集体户 户籍 编号 序号").split()
KEEP.sort(key=len, reverse=True)


def mask(t):
    out, i = "", 0
    while i < len(t):
        w = next((k for k in KEEP if t.startswith(k, i)), None)
        if w:
            out += w
            i += len(w)
            continue
        c = t[i]
        out += "9" if c.isdigit() else "□" if "\u4e00" <= c <= "\u9fff" else "A" if c.isalpha() else c
        i += 1
    return out


eng = Y.make_engine()
ids, res, budget = {}, [], 8
dirs = sorted(glob.glob(os.path.join(BASE, "原始", "案件-*")), key=lambda d: (not d.endswith("0850"), -os.path.getmtime(d)))
counts = {"户口本2页以上且有空键的案子": []}
for d in dirs:
    f = os.path.join(d, "影像清单.json")
    j = sorted(glob.glob(os.path.join(d, "单据识别-*.json")), key=os.path.getmtime)
    if not (os.path.isfile(f) and j):
        continue
    man = {m.get("图片"): m for m in json.load(open(f, encoding="utf-8-sig")).get("图片", [])}
    pages = [p for p in json.load(open(j[-1], encoding="utf-8-sig")).get("逐页", []) if (p.get("识别") or {}).get("类型") == "户口本"]
    blank = [p["图片"] for p in pages if not (man.get(p["图片"]) or {}).get("内容键")]
    if len(pages) >= 2 and len(blank) >= 2:
        counts["户口本2页以上且有空键的案子"].append([d[-4:], len(pages), blank])
    if len(blank) < 2 or budget <= 0:
        continue
    lines = {}
    for n in blank[:4]:
        img = os.path.join(d, "影像", n)
        if budget <= 0 or not os.path.isfile(img):
            continue
        budget -= 1
        ls, sc, lay = Y.ocr_layout(eng, open(img, "rb").read(), 4000)
        lines[n] = ls
        res.append({"尾号": d[-4:], "页": n, "行数": len(ls), "清晰": round(sc, 3), "行": ["%d|%s" % (ids.setdefault(re.sub(r"\s", "", x), len(ids) + 1), mask(re.sub(r"\s", "", x))) for x in ls]})
    ks = list(lines)
    for a in range(len(ks)):
        for b in range(a + 1, len(ks)):
            x, y = ("".join(sorted(re.sub(r"\s", "", t) for t in lines[k])) for k in (ks[a], ks[b]))
            res.append({"尾号": d[-4:], "两页": [ks[a], ks[b]], "字的相似度": round(difflib.SequenceMatcher(None, x, y).ratio(), 3)})
print(json.dumps({"计数": counts, "明细": res}, ensure_ascii=False, indent=1))
