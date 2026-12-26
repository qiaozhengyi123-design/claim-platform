# -*- coding: utf-8 -*-
"""07 初审 · 影像本地识别（本地 OCR，只读取图，资料不出本机）。

两件事：
1. 身份证：从「身份证明类」找正面，提取姓名/性别/出生日期/住址/身份证号 → 影像OCR字段-<号>.json（C-影像-1）
2. 单据：费用/事故/病历类逐页 OCR → 单据规则.classify 分类、发票抠金额
   → 单据识别-<号>.json（材料齐全、清晰度、缺页、发票-病历对应）+ 费用发票明细-<号>.json（R1、查重）


从接口包的 queryImage.urlInfos 取「身份证明类」图片地址，直接 GET 拿 JPEG（010 反馈：签名地址，
不用点下载），缩图后用 RapidOCR 识别，找出身份证正面，提取 姓名/性别/出生日期/住址/身份证号，
写成对比台认的 影像OCR字段-<立案号>.json，供 C-影像-1「影像与客户信息一致性」使用。

图片和识别结果只落在本机案件目录，不进仓库。
用法：
    python 影像识别.py --input <接口包.json> --out <案件目录>
    python 影像识别.py --selftest     # 只测字段解析，不联网、不跑 OCR
"""
import argparse
import collections
import hashlib
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import 单据规则  # noqa: E402
import 清单金额  # noqa: E402
import 认图模型  # noqa: E402

DOC_CATEGORIES = ("费用", "事故", "病历", "诊断", "医疗", "补充")
CLEAR_SCORE = 0.85
DOC_SIDE = 1024      # 非费用类单据的 OCR 长边   # 平均可信度低于这个、或几乎没字，就记看不清

ID_CATEGORY = "身份证明"     # 影像类别名包含这几个字就算
RECOG_VER = "467"            # 460：认图认法的版本。改了认法、想让夜跑把答错的考题重认一遍时才改这个数
MAX_SIDE = 1280              # 缩到长边 1280：010 反馈原图 1080×1920、18 秒/张，缩图提速
ID_RE = re.compile(r"(?<!\d)[1-9]\d{16}[\dXx](?![\dXx])")


def id_checksum_ok(id_no):
    """GB 11643 校验码：OCR 把一位认错时校验不过，避免拿错号去比对（013 反馈有一件身份证号不一致）。"""
    s = str(id_no).upper()
    if not re.fullmatch(r"\d{17}[\dX]", s):
        return False
    weights = (7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2)
    return "10X98765432"[sum(int(c) * w for c, w in zip(s, weights)) % 11] == s[17]


def id_image_urls(bundle, host):
    sub = (((bundle.get("images") or {}).get("data") or {}).get("subInfo")) or []
    urls = []
    for item in sub:
        if ID_CATEGORY not in str(item.get("subTypeName") or ""):
            continue
        for other in item.get("otherInfos") or []:
            for info in (other or {}).get("urlInfos") or []:
                url = str(info.get("url") or info.get("tifUrl") or "").strip()
                if url:
                    urls.append(url if url.startswith("http") else host.rstrip("/") + url)
    return urls


def fetch(url, timeout=30):
    with urllib.request.urlopen(url, timeout=timeout) as resp:
        return resp.read()


def layout_of(txts, boxes, w, h):
    """069：由每行字的位置算版面——标题（上方中间的几行）、竖排比例（大于一半说明图是横着的）、表格度（短格子占比）。"""
    items, sizes = [], []
    for t, b in zip(txts or [], boxes if boxes is not None else []):
        t = str(t).strip()
        if not t:
            continue
        xs, ys = [float(p[0]) for p in b], [float(p[1]) for p in b]
        items.append((t, min(xs), max(xs), min(ys), max(ys)))
        sizes.append(char_size(t, b))
    long_ = [i for i in items if len(i[0]) >= 3]
    vertical = sum(1 for _, x0, x1, y0, y1 in long_ if (y1 - y0) > 1.5 * (x1 - x0)) / len(long_) if long_ else 0.0
    title = [i for i in items if (i[3] + i[4]) / 2 < 0.22 * h and abs((i[1] + i[2]) / 2 - w / 2) < 0.3 * w]
    title.sort(key=lambda i: i[3])
    short = sum(1 for i in items if len(i[0]) <= 6)
    med = sorted(sizes)[len(sizes) // 2] if sizes else 0
    return {"标题": [i[0] for i in title[:3]], "放大行": [i[0] for i, s in zip(items, sizes) if s >= 1.3 * med],
            "大字": big_lines(items, h, sizes=sizes), "竖排": round(vertical, 2),
            "表格度": round(short / len(items), 2) if len(items) >= 15 else 0.0, "金额列合计": money_column_sum(items),
            "合计行": row_amounts(items, r"合\s*计|总\s*计|合计金额", True), "小计行": row_amounts(items, r"小\s*计"),
            "版面": (txts, boxes), "宽高": (w, h), "费用构成": fee_by_pos(txts, boxes)}   # 315 试过用 TOTAL_LABEL：表头「费用总额：」右边读到别的数（0746），退回


def fee_by_pos(txts, boxes):
    """365：发票费用构成按位置配——「西药费」同一行右边最近的金额就是它的（横着拍、按列读都管用，不靠文字先后）。"""
    import math
    import statistics as st
    items = [(re.sub(r"\s", "", str(t)), [(float(p[0]), float(p[1])) for p in b]) for t, b in zip(txts or [], boxes if boxes is not None else [])]
    long_ = [b for t, b in items if len(t) >= 4]
    if len(long_) < 5:
        return {}
    side = lambda b, i, j: math.hypot(b[j][0] - b[i][0], b[j][1] - b[i][1])
    vert = sum(side(b, 0, 3) > 1.5 * side(b, 0, 1) for b in long_) > len(long_) / 2
    i, j = (0, 3) if vert else (0, 1)
    ang = st.median(math.atan2(b[j][1] - b[i][1], b[j][0] - b[i][0]) for b in long_ if side(b, i, j) > 0)
    ux, uy = math.cos(ang), math.sin(ang)
    at = lambda b: (sum(p[0] for p in b) / 4 * ux + sum(p[1] for p in b) / 4 * uy, -sum(p[0] for p in b) / 4 * uy + sum(p[1] for p in b) / 4 * ux)
    names, money = [], []
    for t, b in items:
        k = next((k for k in sorted(单据规则.FEE_ITEMS, key=len, reverse=True) if t.startswith(k)), None)
        if k and len(t) <= len(k) + 2:
            names.append((k, *at(b), side(b, 1, 2) if not vert else side(b, 0, 1)))
        m = re.fullmatch(r"(?:\d{1,3}/[^\d.]{0,2})?[¥￥]?(\d[\d,]*\.\d{2})", t)
        if m:
            money.append((round(float(m.group(1).replace(",", "")), 2), *at(b)))
    best = {}
    for sign in (1, -1) if vert else (1,):   # 竖着的字分不清朝上朝下，两个方向都配一遍，配上多的算
        out, used = {}, set()
        for k, x, y, h in names:
            c = sorted((sign * (mx - x), n) for n, (v, mx, my) in enumerate(money) if n not in used and sign * (mx - x) > 0 and abs(my - y) < 0.7 * h)
            if c:
                used.add(c[0][1]); out.setdefault(k, money[c[0][1]][0])
        if len(out) > len(best):
            best = out
    return best


INSTITUTION_END = re.compile(r"(医院|院|中心|卫生所|诊所|门诊部|卫生站|服务站|公司|局)$")


def char_size(t, b):
    """355：一行字的字号 = 框宽 ÷ 字数（汉字算 1、数字字母标点算 0.55）。
    原来用框高：照片一斜，长行的框高被撑大（主脑拿用户给的出院证实测：「出院证」框高 18、正文框高 15~22，分不开；
    按每个字的宽度算，「出院证」22.7、正文 11~13，差将近一倍）。字数不到 2 个单位的退回用框高。"""
    import math
    try:
        d = lambda p, q: math.hypot(float(p[0]) - float(q[0]), float(p[1]) - float(q[1]))
        hh = (d(b[0], b[3]) + d(b[1], b[2])) / 2
        ww = (d(b[0], b[1]) + d(b[3], b[2])) / 2
    except Exception:
        return 0.0
    cn = len(re.findall(r"[\u4e00-\u9fff]", t))
    units = cn + 0.55 * len(re.sub(r"[\s\u4e00-\u9fff]", "", t))
    return ww / units if units >= 2 and ww >= hh else hh


def big_lines(items, h, ratio=1.3, top=0.45, n=4, sizes=None):
    """338：用户 12-21 的思路——单据名字比正文字号大。横排字的框高 ≈ 字号；比本页正文（框高中位数）大 1.3 倍以上、
    在上半页（上 45%）、2~24 个字的行算「大字」，按字号从大到小排，最多 4 行。医院/中心这种机构名（也常是大字）不算。
    按位置挑的「标题」会挑到别的行（宣传字、上一张纸露出来的字），大字先看。"""
    sz = list(sizes) if sizes and len(sizes) == len(items) else [y1 - y0 for _, _, _, y0, y1 in items]   # 355：有按字宽算的字号就用它
    horiz = [(it[0], s) for it, s in zip(items, sz) if (it[2] - it[1]) >= (it[4] - it[3]) and len(_flat_cn(it[0])) >= 2]
    if len(horiz) < 5:
        return []
    hs = sorted(x[1] for x in horiz)
    med = hs[len(hs) // 2] or 1.0
    big = [(t, s) for (t, x0, x1, y0, y1), s in zip(items, sz)
           if (x1 - x0) >= (y1 - y0) and (y0 + y1) / 2 < top * h and 2 <= len(_flat_cn(t)) <= 24
           and s >= ratio * med and not INSTITUTION_END.search(_flat_cn(t))
           and 单据规则.looks_like_title(t) and len(re.findall(r"\d", t)) <= 1]
    # 339：大字也得长得像单据名（以 单/表/记录/报告/证明/书/证… 结尾、没冒号、不带一串数字）——DSH 338：0727 大字挑到
    # 「…2 型糖尿病 3. 高血压病3级」（出院诊断那行，里面「血糖」撞了检查报告）、0815 挑到「…心电图检查费-十二导联」，把对的改错了
    big.sort(key=lambda x: -x[1])
    return [t for t, _ in big[:n]]


def _flat_cn(t):
    return re.sub(r"\s+", "", str(t or ""))


def row_amounts(items, label, biggest=False):
    """287：标签（合计/小计）同一行右边的金额——DSH 284：0738 门诊清单「合计」在页底左边，金额在同一行最右边，
    认字顺序里紧跟标签的是「医生：」，按行读不到。用位置找：跟标签上下重叠、在它右边、最靠近的那个数（整数也算）。"""
    out = []
    for t, x0, x1, y0, y1 in items:
        if not re.fullmatch("(" + label + r")[:：]?", t.replace(" ", "")):
            continue
        h = max(y1 - y0, 1.0)
        cands, texts = [], []
        for t2, a0, a1, b0, b1 in items:
            v = 单据规则.thousands(t2.replace(" ", "")).replace(",", "").lstrip("¥￥")
            if a0 >= x1 - 2 and re.fullmatch(r"\d{1,7}(\.\d{1,2})?", v) and abs((b0 + b1) / 2 - (y0 + y1) / 2) <= 0.6 * h:
                # 290：DSH 288 0738 单据-06 小计读成 6 位整数——OCR 把小数点丢了。清单金额都印两位小数，5 位以上的整数按丢了小数点算
                cands.append((a0 - x1, float(v) / 100 if re.fullmatch(r"\d{5,}", v) else float(v)))
                texts.append(v)
        if cands:
            # 415：合计那一行先印数量、再印金额（6307「总金额 19 … 3228.04」、0696「合计 795.57 795.57 7986.08」），取最靠近的会读成数量 → 合计取这行最大的带小数的数
            dec = [v for (_, v), s in zip(cands, texts) if "." in s]
            out.append(max(dec) if biggest and dec else min(cands)[1])
    return out


def money_column_sum(items):
    """279：清单「金额」那一列往下加起来（DSH 273：0727 的费用汇总单根本没印合计，只能自己加）。
    找表头「金额」的格子，取它正下方、跟它左右对得上的纯金额格子相加；跟「小计/合计」同一行的不加（免得重复）。
    items：(字, x0, x1, y0, y1)。找不到表头或一个数都没有返回 None。"""
    heads = [i for i in items if re.fullmatch(r"(金额|总金额|金额\(元\)|金额（元）|费用|金额元)", i[0].replace(" ", ""))]
    if not heads:
        return None
    hd = max(heads, key=lambda i: i[1])   # 有好几个就取最右边那个（单价、数量、金额从左往右）
    width = max(hd[2] - hd[1], 1.0)
    lo, hi = hd[1] - 0.8 * width, hd[2] + 0.8 * width
    labels = [i for i in items if re.search(r"小计|合计|总计", i[0])]
    total, n = 0.0, 0
    for t, x0, x1, y0, y1 in items:
        t = 单据规则.thousands(t.replace(" ", ""))
        if y0 <= hd[4] or not re.fullmatch(r"-?\d[\d,]*\.\d{2}", t.replace(" ", "")):
            continue
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        if not lo <= cx <= hi or any(l[3] <= cy <= l[4] for l in labels):
            continue
        total += float(t.replace(",", "").replace(" ", ""))
        n += 1
    return round(total, 2) if n else None


def ocr_layout(engine, data, side=None, rotate=None):
    """返回（文字行, 平均可信度, 版面）。"""
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return [], 0.0, {"标题": [], "竖排": 0.0, "表格度": 0.0}
    if rotate is not None:
        img = cv2.rotate(img, (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE)[rotate])
    h, w = img.shape[:2]
    scale = (side or MAX_SIDE) / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
        h, w = img.shape[:2]
    result = engine(img)
    txts = list(result.txts or [])
    lines = [str(t).strip() for t in txts if str(t).strip()]
    scores = [float(x) for x in (result.scores or [])]
    boxes = getattr(result, "boxes", None)
    lay = layout_of(txts, boxes, w, h) if boxes is not None and len(boxes) == len(txts) else {"标题": [], "竖排": 0.0, "表格度": 0.0}
    return lines, (sum(scores) / len(scores) if scores else 0.0), lay


def ocr_page(engine, data, side=None, rotate=None):
    """返回（文字行, 平均可信度）。side：缩到的长边像素，默认 MAX_SIDE。rotate：0/1/2 = 顺时针 90/180/逆时针 90。"""
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return [], 0.0
    if rotate is not None:
        img = cv2.rotate(img, (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE)[rotate])
    h, w = img.shape[:2]
    scale = (side or MAX_SIDE) / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    result = engine(img)
    lines = [str(t).strip() for t in (result.txts or []) if str(t).strip()]
    scores = [float(x) for x in (result.scores or [])]
    return lines, (sum(scores) / len(scores) if scores else 0.0)


def hukou_full_res(engine, index, cat, data, rec, turned=None):
    """263/264：户口本登记卡页一个号码都没读出来 → 按摆正的方向用原图重认，读出号码就用（标「原图重认」）。
    登记卡上身份证号那行字小，缩图常丢（0721 身份证明-02：缩图一个号码没读出，原图能读出前 14 位、就是被保人）。
    认身份证明类、单据类、--redo 三条路都走这里（264：原来只加在单据那条路上，身份证明类那两条路没走到，改了没生效）。"""
    r0 = rec["识别"]
    if not (r0.get("类型") == "户口本" and r0.get("户口本登记卡") and not (r0.get("户口本号码串") or r0.get("户口本证件号"))):
        return rec
    try:
        l2, s2, y2 = ocr_layout(engine, data, 4000, rotate=turned)
        r2 = page_record(index, cat, l2, s2, y2)
        if r2["识别"].get("户口本号码串") or r2["识别"].get("户口本证件号"):
            r2["识别"]["原图重认"] = True
            return r2
        # 464：原图也没读出号码（0637：被保人那页没读出来，白报一条关系证明）→ 和银行卡一样换几种看法：放大、把字拉清楚、转方向
        for name, pic, turn in card_views(data):
            l2, s2, y2 = ocr_layout(engine, pic, MAX_SIDE, rotate=turn)
            r2 = page_record(index, cat, l2, s2, y2)
            if r2["识别"].get("类型") == "户口本" and (r2["识别"].get("户口本号码串") or r2["识别"].get("户口本证件号")):
                r2["识别"]["换看法认的"] = name
                return r2
    except Exception:
        pass
    return rec


def ink_ratio(data):
    """315：纸面上墨迹（深色像素）占多少——空白纸 < 1%，有一页字/表格的一般 5% 以上。图读不了返回 0。"""
    import cv2
    import numpy as np
    try:
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_GRAYSCALE)
        h, w = img.shape[:2]
        k = 1000 / max(h, w)
        if k < 1:
            img = cv2.resize(img, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
        bw = cv2.adaptiveThreshold(img, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 25, 15)
        return float((bw > 0).mean())
    except Exception:
        return 0.0


BIG = {}   # 414：大一号的识别模型，用到才建


def big_engine():
    """414：PP-OCRv6 识别中号（本地跑，图不出电脑）。只给金额对不上账的发票用。模型文件没下好就返回 None，不在认图时现下载。"""
    if "e" not in BIG:
        BIG["e"] = None
        try:
            import rapidocr
            if (Path(rapidocr.__file__).parent / "models" / "PP-OCRv6_rec_medium.onnx").is_file():
                note = dict(ENGINE_NOTE)
                BIG["e"] = make_engine("v6m") if "退回默认" not in ENGINE_NOTE else None
                if ENGINE_NOTE.get("模型") != "PP-OCRv6-medium":
                    BIG["e"] = None
                ENGINE_NOTE.clear()
                ENGINE_NOTE.update(note)
        except Exception:
            pass
    return BIG["e"]


def invoice_reread(data, rec, turned=None, read=None):
    """414：发票四个金额没读全或对不上账 → 用大一号的模型再认一遍，两遍凑得出对得上账的才换；凑不出就不动，记「金额自检」。
    12 张怎么都读错的老发票里认对 8 张；原来就对得上账的不走这里，不会改坏。"""
    r0, keys = rec["识别"], ("金额合计", "统筹支付", "个人账户支付", "现金支付")
    pay = [r0.get(k) for k in keys[1:]]
    if r0.get("类型") != "发票" or all(p is None for p in pay) and not r0.get("住院"):
        return rec
    if r0.get("金额合计") and None not in pay and abs(r0["金额合计"] - sum(pay)) < 0.011:
        return rec
    if pay == [0, 0, 0]:   # 扫码付的票三项都印 0（0734），不是读错
        return rec
    try:
        if read is None:
            eng = big_engine()
            read = 单据规则.invoice_fields("\n".join(ocr_layout(eng, data, 1600, rotate=turned)[0])) if eng else {}
        got = 单据规则.fill_payment(dict(read, 类型="发票"))
        sets = [sorted({v for v in (r0.get(k), got.get(k)) if v is not None}) for k in keys]
        ok = [(t, a, b, c) for t in sets[0] for a in sets[1] for b in sets[2] for c in sets[3] if abs(t - a - b - c) < 0.011]
        # 合计两遍也读得一样的不许改：0739 两个模型把统筹同一位数都认错了，差点把对的合计改错
        if not ok and r0.get("金额合计") and got.get("金额合计") != r0["金额合计"] and None not in pay and pay == [got.get(k) for k in keys[1:]]:
            # 三项支付两遍读得一样、只有合计差一位数字 → 合计认错了
            x, y = "%.2f" % r0["金额合计"], "%.2f" % sum(pay)
            ok = [(round(sum(pay), 2), *pay)] if len(x) == len(y) and sum(c != d for c, d in zip(x, y)) == 1 else []
        if len(ok) == 1:
            r0.update(zip(keys, ok[0]))
            r0["金额对账"] = "大一号的模型重读，对得上账"
            r0.pop("金额自检", None)
            r0.pop("统筹推算", None)
        elif r0.get("有其他报销") or got.get("有其他报销"):
            pass
        elif r0.get("金额合计") and None not in pay:
            r0["金额自检"] = "统筹+个人账户+现金不等于合计，换大一号的模型重读也对不上，人工看"
        # 420：用户 12-24「我们不怕慢，怕的是错」——没读全的也不许悄悄过（老发票剩下的错全是这种：0811 合计没读到、现金两遍差一位，以前一声不吭）
        elif None not in pay and pay == [got.get(k) for k in keys[1:]]:
            r0.update({"金额合计": round(sum(pay), 2), "金额对账": "合计没读到，另外三项两遍读得一样，按加起来算"})
        elif not (r0.get("金额合计") and pay[0] is None and r0.get("统筹推算") is not None and None not in pay[1:]
                  and [r0["金额合计"], *pay[1:]] == [got.get(k) for k in ("金额合计", *keys[2:])]):
            r0["金额自检"] = "%s没读出来，换大一号的模型重读也凑不上，人工看" % "、".join(k for k in keys if r0.get(k) is None)
    except Exception:
        pass
    return rec


def invoice_full_res(engine, index, cat, data, rec, turned=None, other_text=""):
    """302：发票没读到总金额或票号 → 先拿这页别的那次认字结果（大图重认前的）抠，还没有就原图再认一遍，只补金额/票号/支付项，类型不动。
    DSH 301：0694 单据-04 第一次认字读到「(小写)·…」，换成大图重认的结果后那行没了，金额合计空。"""
    r0 = rec["识别"]
    parts = [r0.get(k) for k in ("统筹支付", "个人账户支付", "现金支付")]
    # 305：自己核一遍——三项支付加起来比总金额还多，一定有数读错了（少了不算：可能还有大病保险、医疗救助这类别的支付），原图重认
    bad_sum = r0.get("金额合计") and all(p is not None for p in parts) and sum(parts) - r0["金额合计"] > 0.05
    no_pool = r0.get("统筹支付") is None and r0.get("统筹推算") is None   # 369：看不出医保报没报 → 原图再认（385：门诊票也认，0848 备注那行小字缩图漏掉）
    if r0.get("类型") != "发票" or (r0.get("金额合计") and r0.get("发票号码") and not bad_sum and not no_pool):
        return rec
    if bad_sum:
        try:
            l2, _, _ = ocr_layout(engine, data, 4000, rotate=turned)
            got = 单据规则.invoice_fields("\n".join(l2))
            p2 = [got.get(k) for k in ("统筹支付", "个人账户支付", "现金支付")]
            if got.get("金额合计") and all(p is not None for p in p2) and sum(p2) - got["金额合计"] <= 0.05:
                for k in ("金额合计", "统筹支付", "个人账户支付", "现金支付"):
                    r0[k] = got[k]
                r0["补读"] = (r0.get("补读") or []) + ["原图重认：三项支付加起来超过总金额，原图读的对得上，换成原图的"]
            else:
                r0["金额自检"] = "统筹+个人账户+现金超过总金额，原图也一样，有数读错了，人工看"
        except Exception:
            pass
        return rec
    def fill(got, how):
        added = [k for k, v in got.items() if v not in (None, "", [], {}) and not r0.get(k)]
        for k in added:
            r0[k] = got[k]
        if added:
            r0["补读"] = (r0.get("补读") or []) + ["%s：%s" % (how, "、".join(added))]
    if other_text:
        fill(单据规则.invoice_fields(other_text), "前一次认字")
    if not r0.get("金额合计") or no_pool:
        try:
            l2, _, _ = ocr_layout(engine, data, 4000, rotate=turned)
            fill(单据规则.invoice_fields("\n".join(l2)), "原图重认")
        except Exception:
            pass
    return rec


def list_full_res(engine, index, cat, data, rec, turned=None):
    """292：费用清单页没读到合计、也没印票号 → 原图再认一遍，补合计/小计/金额候选（DSH 290：0738 单据-07 的合计
    在原图里是整页最大的数，缩图没读到，清单对不上发票）。只补金额，类型和别的字段不动。"""
    r0 = rec["识别"]
    # 376：没读到「共几页」的也用原图认一遍——补页码；补不出来就靠明细金额加起来看齐不齐
    if r0.get("类型") != "费用清单" or ((r0.get("清单合计") or r0.get("关联票号")) and "共" in str(r0.get("页码") or "")):
        return rec
    try:
        l2, s2, y2 = ocr_layout(engine, data, 4000, rotate=turned)
        r2 = page_record(index, cat, l2, s2, y2)["识别"]
    except Exception:
        return rec
    if r2.get("类型") != "费用清单":
        return rec
    if r2.get("清单金额"):
        r0["清单金额"] = r2["清单金额"]   # 376：小字多，原图读得全
    for k in ("清单合计", "小计", "关联票号", "页码"):
        if r2.get(k) and not r0.get(k):
            r0[k] = r2[k]
    if r2.get("金额候选"):
        r0["金额候选"] = sorted(set(r0.get("金额候选") or []) | set(r2["金额候选"]), reverse=True)[:3]
        r0["原图重认"] = True
    return rec


def id_page(engine, index, data, cat="身份证明类"):
    """264：身份证明类一页：认字 → 单据记录（户口本登记卡没读出号码就原图重认）。下载认图（run_id）和 --redo 共用这一个，别再各写一份。
    返回（文字行, 可信度, 单据记录）。"""
    lines, score = ocr_page(engine, data)
    rec = hukou_full_res(engine, index, cat, data, page_record(index, cat, lines, score))
    return lines, score, rec


FLIP_SIDE = 960   # 181：判正反只看个大概，缩小点省时间
TURN_PLUS_180 = {None: 1, 0: 2, 2: 0, 1: None}


def upside_down(engine, data, turn):
    """181：照 turn 转过之后，图是不是还倒着（用户：标了已转正，其实是倒的）。
    认字默认带方向分类，倒着的字也能读出来，所以顺/逆时针挑不出对错；关掉方向分类再认：正着的字分高，倒着的读成乱码分低。
    倒过来认的分明显高（多 15% 以上）才算倒置。"""
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return False
    if turn is not None:
        img = cv2.rotate(img, (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE)[turn])
    h, w = img.shape[:2]
    scale = FLIP_SIDE / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)

    # rapidocr 的 use_det/use_cls/use_rec 传一次会一直留着（改的是引擎自己的设置），用完必须改回去，不然后面整页认字就没了方向分类/没认字
    keep = {k: getattr(engine, k, None) for k in ("use_det", "use_cls", "use_rec")}
    try:
        return _upside_votes(engine, img, cv2, np)
    finally:
        for k, v in keep.items():
            if v is not None:
                setattr(engine, k, v)


def _upside_votes(engine, img, cv2, np):
    # 181 提速：只找一次字框，挑最宽的 8 行，正着、倒过来各认一次（不重认整页，DSH 反馈整页认两遍一件要 4.5 分钟）
    det = engine(img, use_det=True, use_cls=False, use_rec=False)
    boxes = det.boxes if det.boxes is not None else []
    crops = []
    for box in boxes:
        pts = np.array(box, dtype=np.float32)
        x0, y0 = pts.min(axis=0)
        x1, y1 = pts.max(axis=0)
        bw, bh = x1 - x0, y1 - y0
        if bh >= 8 and bw >= bh * 2:   # 横着的一行字才算数
            crops.append((bw, img[int(max(y0, 0)):int(y1) + 1, int(max(x0, 0)):int(x1) + 1]))
    crops = [c for _, c in sorted(crops, key=lambda t: -t[0])[:8] if c.size]
    if len(crops) < 2:
        return False
    # 242：方向分类模型逐行投票——判成 180° 的占六成以上就是倒着的（DSH 242 用这法找出 0591/0606/0636 的 7 张，正着的页没误报）；
    # 原来只比「正着认/倒过来认」的分数，倒着的字也常认得分不低，这 7 张漏了
    try:
        votes = 0
        for c in crops:
            cr = engine(c, use_det=False, use_cls=True, use_rec=False)
            lab = (getattr(cr, "cls_res", None) or [("0", 0)])[0][0]
            votes += str(lab) == "180"
        if votes >= 0.6 * len(crops):
            return True
    except Exception:
        pass
    a = b = 0.0
    for c in crops:
        r1 = engine(c, use_det=False, use_cls=False, use_rec=True)
        r2 = engine(cv2.rotate(c, cv2.ROTATE_180), use_det=False, use_cls=False, use_rec=True)
        a += sum(float(v) for v in (r1.scores or []))
        b += sum(float(v) for v in (r2.scores or []))
    return b > a * 1.15


def doc_image_urls(bundle, host):
    sub = (((bundle.get("images") or {}).get("data") or {}).get("subInfo")) or []
    picks = []
    for item in sub:
        cat = str(item.get("subTypeName") or "")
        if not any(k in cat for k in DOC_CATEGORIES):
            continue
        for other in item.get("otherInfos") or []:
            for info in (other or {}).get("urlInfos") or []:
                url = str(info.get("url") or info.get("tifUrl") or "").strip()
                if url:
                    picks.append((cat, url if url.startswith("http") else host.rstrip("/") + url))
    return picks


OWNER = {"名": ""}   # 425：这件案子的出险人姓名（接口包里的）。只用来比，页上只记「是/不是」，不存名字
OWNER_TYPES = ("发票", "费用清单", "出院小结", "诊断证明", "门诊病历", "入院记录", "病案首页")


def set_owner(bundle):
    data = (bundle or {}).get("scanDetail") or {}
    OWNER["名"] = str((data.get("data") if isinstance(data.get("data"), dict) else data).get("customername") or "").strip()


def page_record(index, cat, lines, score, layout=None, qr=""):
    lines = [re.sub(r"(?<![\d.])(\d+\.\d{2})00(?!\d)", r"\1", str(x)) for x in lines]   # 434：有的医院清单金额印四位小数「2600.5500」，合计一个都读不到（0484）
    text = "\n".join(lines)
    kind, why = 单据规则.classify_why(text)
    # 338：标题区 = 大字（按字号从大到小，用户 12-21）+ 版面标题 + 最上面几行；title_type 按这个顺序先对上谁算谁
    big = list((layout or {}).get("大字") or [])
    by_title = 单据规则.title_type(big + list((layout or {}).get("标题") or []) + 单据规则.head_titles(lines))
    if by_title == "发票" and 单据规则.looks_list_not_invoice(单据规则._flat(text)):
        by_title = ""   # 267：标题区认出「票据」，正文却是清单表头、没有票头（清单页眉印着医院收费处）→ 不按标题当发票
    # 315：最上面几行里的陌生标题也算（主脑看图：0710「一次性介入耗材使用记录单」版面标题挑成了上一张纸露出来的「有效期…」，
    # 陌生标题没认着，被正文「规格/数量」带成了清单）
    odd_title = "" if by_title else next((x for x in big + list((layout or {}).get("标题") or []) + [t for t in 单据规则.head_titles(lines) if not re.search(r"\d", t)]
                              if 单据规则.looks_like_title(x)), "")
    # 438：用户 12-25「标题写的出院证（出院记录），会识别成出院证、报缺资料」——两个名字分成两行时，标题只取到「出院证」；页头单独有一行「（出院记录）」就是出院记录
    if by_title == "出院证" and any(re.fullmatch(r"[^\u4e00-\u9fa5]{0,2}出院(记.|.录|小结)单?[^\u4e00-\u9fa5]{0,2}", re.sub(r"\s", "", x)) for x in lines[:8]):
        by_title = "出院小结"
    if by_title:
        kind, why = by_title, "标题"   # 069：有标题就按标题定（用户口径），正文关键词只在没标题时兜底
    elif odd_title and kind not in STRONG_OWN:
        kind, why = "未识别", "陌生标题"    # 072：有像标题的字但不在标题表里（如「医用高值耗材黏贴页」），不硬猜，也不当续页
    if odd_title and re.search(r"[粘黏]贴[单页纸]", odd_title) and not re.search(r"耗材|票据|发票|收据|条码|合格证|\d\.\d{2}(?!\d)", text):
        # 360：医院的「粘贴单」是贴心电图条、化验单用的（用户 12-22 发的图：心电图条的字太淡一个没认出，只认出「粘贴单」）；
        # 贴票据、耗材条码的不算
        kind, why, odd_title = "检查报告", "粘贴单（贴心电图、化验单）", ""
    # 268：发票/清单最后由证据条数定（单据规则.invoice_or_list），不看关键字规则谁先对上——
    # 只在 发票/清单/认不出 之间改，标题认出别的具体类型（出院记录、检查报告…）不动
    ni, nl, ev = 单据规则.invoice_list_evidence(text, qr)
    verdict, ev2 = 单据规则.invoice_or_list(text, qr)
    money_n = len(re.findall(r"(?<![\d.])\d+\.\d{2}(?![\d.])", text))   # 日期「2026.10.22」不算
    if by_title and by_title != "费用清单" and verdict == "费用清单" and "清单表头" in ev and \
            any(单据规则.title_type([t]) == "费用清单" for t in big + list((layout or {}).get("标题") or []) + 单据规则.head_titles(lines)):
        # 315：标题区同时有别的单据标题和清单标题（主脑看图：0753 单据-22 清单第2页上面压着一张出院证，露出「出院证」三个字），
        # 正文又是清单（表头+清单证据）→ 按清单
        kind, why = "费用清单", "标题区有清单标题、正文是清单（%s）" % "、".join(ev)
    # 418：后面那张纸在最上面露出「出院记录」几个字，这张自己的清单标题排在第 7 行、又长，上面没看到（0313 清单末页认成出院记录）
    elif by_title in 单据规则.RECORD_TYPES and verdict == "费用清单" and "清单表头" in ev and not re.search(r"主诉|出院诊断|出院医嘱|处理意见", text) and \
            any(re.search(r"(费用|收费).{0,4}(清单|汇总单?|明细单?)$", re.sub(r"\s", "", x)) for x in lines[:15]):
        kind, why, by_title = "费用清单", "上面露出别的纸的标题，这张自己的标题和正文是清单", "费用清单"
    if kind == "检查报告" and not by_title and verdict == "费用清单" and "一行行金额" in ev and len(ev) >= 3 and money_n >= 3:
        # 319：正文里有「CT/彩超」这类检查字样就认成检查报告，可页上是一行行收费（项目编码、单价/数量/金额、清单字样）——
        # 那是检查费的收费明细（DSH 319：0759 单据-04 门诊收费票据的明细页，「CT 平扫」被正文规则抢成检查报告）。标题认的不改
        kind, why = "费用清单", "正文有检查字样、但页上是一行行收费（%s）" % "、".join(ev)
    # 467：标题就叫「医疗收费明细（电子）」的，上面照样印着「所属电子票据代码、号码」，被当成了发票（0636 十张）→ 是清单
    if by_title == "费用清单" and verdict == "发票" and "所属电子票据" in text and "收费票据" not in text:
        verdict = ""
    # 370：标题是清单、页脚印着「第3页 共3页」→ 就是清单；票头、票号是后面压着的发票露出来的（0824-04）
    if by_title == "费用清单" and verdict == "发票" and "收费票据" not in text and re.search(r"共([2-9]|\d\d)页", 单据规则.page_marker(text)):
        verdict = ""
    if verdict and verdict != kind and kind in ("发票", "费用清单", "未识别", "空白页") \
            and not (why == "陌生标题" and verdict == "费用清单" and money_n < 10):   # 315：陌生标题的页没几个金额，别靠表头字改成清单
        kind, why = verdict, "发票清单证据（%s）" % "、".join(ev)
    elif kind == "住院病历" and not by_title and not re.search(r"主诉|现病史|病程|查房|入院诊断|出院诊断|体格检查", text) \
            and ((verdict == "费用清单" and "清单表头" in ev and len(re.findall(r"\d+\.\d{2}(?!\d)", text)) >= 10)
                 or len(re.findall(r"\d+\.\d{2}(?!\d)", text)) >= 15):
        # 缩图 OCR 表头字常读丢（DSH 298：原图重分就是清单），一页 15 个以上两位小数金额、又没病历字的也算清单
        # 300：用户批 0746 单据-07（DSH 298：有清单表头、50 行金额、没病历字）——页眉印着住院号/床号就被住院病历的正文规则抢了
        kind, why = "费用清单", "清单表头+一行行金额压过住院号字样（%s）" % "、".join(ev)
    elif verdict == "发票" and kind == "医保结算单" and by_title != "医保结算单" and ({"收费票据抬头", "票据代码+票号"} & set(ev2)):
        # 296：用户批 0746「天津市医疗住院收费票据」认成医保结算单——天津的发票上印着「个人现金支付」「结算」，
        # 被结算单的正文规则抢了。抬头是收费票据、或票据代码+票号都在，标题又不是结算单 → 发票
        kind, why = "发票", "收费票据抬头压过结算字样（%s）" % "、".join(ev2)
    if kind == "发票" and why.startswith("正文规则") and ni == 0 and not by_title and "收费统一发" not in text:   # 434：老式统一发票没有票头那几样
        # 315：一条发票证据都没有（没票头、没票号、没二维码），只是正文里有「发票」两个字（结算小票印「扫码获取电子发票」，主脑看图：0739 单据-07）→ 不当发票
        kind, why = ("费用清单" if nl >= 1 else "未识别"), "正文只有「发票」字样、没有票头票号"
    if kind == "费用清单" and not by_title and why.startswith("正文规则") and money_n < 2 and "疫苗" not in text \
            and not re.search(单据规则.TOTAL_LABEL + r"|金额|单价|费", text):   # 整数金额的门诊清单（0749「金额 4 47 30 81」）有「金额」字
        # 315：只凭「名称/规格/数量」表头字认成清单、页上却几乎没金额（耗材条码贴纸印着产品名称/规格型号/数量，主脑看图：0746 单据-18）→ 不当清单
        kind, why = "未识别", "有表头字但没金额"
    # 367：主脑看 1430 张真图教出来的（认图模型.py）。标题认出来的要 7 成把握才改，没标题的 5 成；没图可学的（身份证明类、户口本、银行卡…）不动
    guess, sure = 认图模型.predict(lines, (layout or {}).get("放大行") or [])
    learned = bool(guess and not (kind == "发票" and "收费统一发" in text) and sure >= (认图模型.SURE if by_title else 认图模型.SURE_WEAK) and kind not in NOT_LEARNED and not str(cat).startswith("身份证明")
                   and not (kind == "发票" and guess == "医保结算单" and ni >= 2)   # 有票头、票号的就是发票
                   # 416：入院记录、病程记录、出院记录正文写法差不多，学出来的会认混（8234 病程记录认成入院记录）→ 页头单独一行印着标题的，听标题的
                   and not (by_title == kind and {kind, guess} <= {"入院记录", "住院病历", "出院小结"} and any(
                       re.fullmatch(r"(首次)?(病程记录|入院记录|出院记录|出院小结)", re.sub(r"\s", "", x)) for x in lines[:4])))
    if learned and guess != kind:
        kind, why, odd_title = guess, "学出来的（把握 %d%%，关键词规则判的是%s）" % (sure * 100, kind), ""
        by_title = ""
    rec = {"类型": kind, "票清证据": [ni, nl], "清单表头": "清单表头" in ev,
           "清单标题": any(re.search(r"清单|费用明细|汇总单|明细单|费用[帐账]单", ln) and len(ln) <= 16 for ln in lines[:6]), "清晰": bool(score >= CLEAR_SCORE and len(text) > 20),
           "页码": 单据规则.page_marker(text), "有合计行": bool(re.search(r"(?<!小)合\s*计|总\s*计|费用总额|(?<!结算)(?<!预交)(?<!预缴)总\s*金\s*额", text)), "类型依据": why}   # 315：「费用总额」也算（0694）；表头的「结算总金额」不算（0740 每页表头都印）
    # 351：用户 12-22「费用清单第一页表头上才有入院、出院时间」——页头（前 12 行）印着入院和出院日期/时间的清单页是第 1 页
    head12 = "".join(re.sub(r"\s+", "", ln) for ln in lines[:12])
    rec["清单首页"] = bool(re.search(r"入院(日期|时间)", head12) and re.search(r"出院(日期|时间)", head12))
    rec["金额个数"] = len(re.findall(r"\d+\.\d{2}(?!\d)", text))
    if kind == "户口本":
        rec["户口本键"] = content_key(text, kind)
    if kind == "费用清单" and not rec.get("清单合计") and (layout or {}).get("合计行"):
        rec["清单合计"] = layout["合计行"]   # 287：按位置读到的合计（标签同一行右边）
    if kind == "费用清单" and not rec["有合计行"] and not rec.get("清单合计") and 单据规则.whole_total(lines):
        rec["清单合计"] = 单据规则.whole_total(lines)   # 436
    if kind == "费用清单":
        if (layout or {}).get("小计行") and not 单据规则.list_subtotals(text):
            rec["小计"] = layout["小计行"]
        sub = 单据规则.list_subtotals(text)
        if sub:
            rec["小计"] = sub   # 279：0729 只印「小计：」（标签在上、金额在下一行），整份的合计 = 小计加起来
        if (layout or {}).get("金额列合计") is not None:
            rec["金额列合计"] = layout["金额列合计"]   # 279：没印合计的汇总单，金额那列加起来
    if kind == "费用清单":
        # 290：合计/小计/金额列都没读对时（DSH 288：0738 06/07/08），平台拿页上最大的几个金额去对还没配上清单的发票
        rec["清单金额"] = 清单金额.page_money(*((layout or {}).get("版面") or ([], None)))   # 376：每行金额，没页码时加起来和发票比
        rec["清单大类"] = 单据规则.list_categories(text)   # 366：没页码时拿去对发票的费用大类
        rec["金额候选"] = 单据规则.page_amounts(text, ((layout or {}).get("合计行") or []) + ((layout or {}).get("小计行") or []))
    if kind == "医保结算单":
        rec["金额候选"] = 单据规则.page_amounts(text, top=8)   # 467：「出院结算单」不写合计，报销金额也没有小数以外的标记（0037），没盖章的拿页上的数去对发票的统筹
    if kind == "处方笺":   # 400：处方笺印着药名、数量和「金额(元)：54.84元」，门诊买药的可以当清单（用户 12-23 批 0815）
        rx = re.search(r"(?:金额|药费)\D{0,8}?(\d[\d,]*\.\d{2})(?!\d)", re.sub(r"\s+", "", text))   # 467：有的印「药费：12.34」（0686）
        if rx:
            rec["处方金额"] = float(rx.group(1).replace(",", ""))
    # 419：用户 12-24 批 0302「要清单的目的，是为了知道这笔钱具体花在啥地方」——检查申请单印着项目和总金额，和门诊发票一样就当清单；
    # 发票只写「检查费」的，看诊那天的检查报告在就行，所以报告页要记下日期、是化验还是拍片
    if re.search(r"(检查|检验|化验)申请单", re.sub(r"\s", "", "".join(big + lines[:8]))) and kind != "发票":
        due = re.search(r"总?金额\D{0,4}?(\d[\d,]*\.\d{2})(?!\d)", re.sub(r"\s+", "", text))
        if due:
            rec["申请单金额"] = float(due.group(1).replace(",", ""))
    if kind in ("发票", "出院小结", "出院证", "入院记录", "病案首页", "诊断证明", "门诊病历", "费用清单") and 单据规则.visit_dates(text):
        rec["就诊日期"] = 单据规则.visit_dates(text)[:6]   # 433
    if kind in ("检查报告", "病理报告"):
        rec["页日期"] = [x for x in 单据规则.doc_fingerprint(text) if x.isdigit()][:8]
        rec["化验单"] = bool(re.search("检验报告|化验", text)) or any(k in text for k in 单据规则._LAB)
    if kind == "费用清单" and 单据规则.list_invoice_no(text):
        rec["关联票号"] = 单据规则.list_invoice_no(text)   # 271：清单页上印着哪张发票的票号，平台按它对发票
    if kind == "发票":
        rec.update(单据规则.invoice_fields(text))
        if not rec.get("明细"):   # 387：票面写明了具体项目的不用清单
            named = 清单金额.named_items(*((layout or {}).get("版面") or ([], None)), 单据规则.FEE_ITEMS)
            if named:
                rec["明细"] = named
        pos, tot = (layout or {}).get("费用构成") or {}, rec.get("金额合计")
        if pos and not (tot and sum(pos.values()) > tot + 0.02) and len(pos) >= len(rec.get("费用构成") or {}):
            rec["费用构成"] = pos   # 365：按位置配的比按文字先后抠的准（118 张票：和票面对上的 27 → 45）；加起来超过票面 = 配错，不用
            rec.pop("只收诊费", None)
        plain = re.sub(r"门诊\s*/\s*住院", "", text)   # 369：门诊票上的「其他门诊/住院收费」不算住院票
        visit = bool(re.search(r"门诊\s*号|门诊收费|就诊日期", plain))
        if visit:   # 432：门诊票上盖的「住院收费专用章」也不算（7332：两个窗口合用一个章）
            plain = re.sub(r"住院收费\s*(?:专用)?章?", "", plain)
        rec["住院"] = "住院" in plain
        if visit and not rec["住院"]:
            rec["门诊票"] = True
    elif rec["有合计行"]:
        totals = 单据规则.list_totals(text)
        if totals:
            rec["清单合计"] = totals   # 143：清单按金额对发票（不是发票的页都记，续页接成清单也能用）
    elif 单据规则.hospital(text):
        rec["医院"] = 单据规则.hospital(text)   # 病历也要有医院名，才能和发票对上
    if kind in 单据规则.RECORD_TYPES:
        rec["事故经过"] = 单据规则.accident_cause(text)
        dx = 单据规则.diagnosis(text)
        if dx:
            rec["诊断"] = dx   # 233：重疾按病种查材料
    if kind not in ("发票", "费用清单", "出院证", "诊断证明", "医嘱单", "病案首页", "医保结算单"):   # 467：出院记录有没有传全——后半页才有出院诊断、出院医嘱、医师签字（0037 只传了第一页）
        whole = bool(re.search("出院医嘱|出院诊断|出院情况|出院时情况|出院后注意|出院带药|医师签[名字]", re.sub(r"\s", "", text)))
        if whole or kind == "出院小结":
            rec["出院尾"] = whole
    if kind not in ("发票", "费用清单"):
        homes = 单据规则.home_addresses(lines)
        if homes:
            rec["家庭地址"] = homes   # 427：只存本机
    if OWNER["名"] and kind in OWNER_TYPES:
        rec["本人"] = 单据规则.owner_check(lines, OWNER["名"])
    rec["证据"] = 单据规则.evidence(text)   # 237：重疾按病种查证据
    if kind == "户口本":
        rec["孙辈"] = 单据规则.grandchild_on_hukou(text)
        rec["户口本证件号"], rec["户口本出生日期"] = 单据规则.hukou_people(text)   # 259：关系证明看户口本上有没有被保人
        rec["户口本登记卡"], rec["户口本号码串"] = 单据规则.hukou_card(text), 单据规则.id_runs(text)   # 260：登记卡页没读出人就不下「不同户」
        rec["户口本户主"] = hukou_head_name(text)   # 396：首页户主就是申请人 → 申请人在这个户口本上
        rec["户口本关系"] = 单据规则.hukou_relation(text)   # 278：这页的人是户主的什么人（用户批 0724：申请人那页写长女）
    if kind == "出生证明":
        rec["出生证明出生日期"] = 单据规则.hukou_people(text)[1]   # 259：出生证明是不是被保人的
        rec["出生证明姓名"] = 单据规则.birth_names(text)   # 266：被保人、申请人的名字在不在上面（用户批 0728）
        rec["出生证明文本"] = 单据规则.hanzi_only(text)   # 278：按「姓名：」抠名字常抠不到（0728 两页都 0 个），存汉字拿已知名字去找（本机私有，不进 git）
    elif "户主" in text and 单据规则.grandchild_on_hukou(text):
        rec["孙辈"] = True   # 102：户口本被保人页常没标题、认成未识别再接成户口本续页，原来就漏了孙辈标记（12-03 批注 0543/0547 孙子辈却判通过）
    if kind == "费用清单" and 单据规则.sheet_serial(text):
        rec["纸号"] = 单据规则.sheet_serial(text)   # 315：一份清单几页连号（0746 天津清单右上角连号）
    if kind in ("费用清单", "支付凭证", "医保结算单", "发票"):
        rec["指纹"] = 单据规则.doc_fingerprint(text)[:12]   # 315：认重拍用（同合计还得同日期/同门诊号）
    if kind == "支付凭证" and 单据规则.trade_id(text):
        rec["交易单号"] = 单据规则.trade_id(text)
    if 单据规则.rabies(text):
        rec["狂犬"] = True   # 065：打狂犬疫苗/免疫球蛋白 = 猫抓狗咬 = 意外
    if layout:
        rec["类型来源"] = "标题" if by_title else "学习" if learned else "正文"
        if layout.get("标题"):
            rec["标题"] = layout["标题"][0][:30]
        if big:
            rec["大字"] = big[0][:30]   # 338：本页字号最大的那行（诊断用）
        if odd_title:
            rec["陌生标题"] = odd_title[:30]
        rec["表格度"] = layout.get("表格度", 0.0)
    # 093：本地字数（去空白）写到页上，规则引擎「清晰=false 但本地认出 ≥200 字」按能看清（092 只加在云识别，默认流程没有）
    return {"序号": index, "类别": cat, "图片": "单据-%02d.jpg" % index, "可信度": round(score, 3),
            "本地字数": len(re.sub(r"\s", "", text)), "识别": rec}


def qr_decode(data):
    """发票上的二维码（财政电子票据/医疗电子票据大多印着）：本机 OpenCV 解码，比认字可靠。解不出返回空串。"""
    try:
        import cv2
        import numpy as np
    except ImportError:
        return ""
    try:
        img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return ""
        det = cv2.QRCodeDetector()
        for scale in (1.0, 0.5, 2.0):   # 二维码太小/太大都试一下
            im = img if scale == 1.0 else cv2.resize(img, None, fx=scale, fy=scale)
            text, _, _ = det.detectAndDecode(im)
            if text:
                return text.strip()
    except Exception:
        return ""
    return ""


def parse_qr(text):
    """从二维码内容里认出 金额 / 开票日期 / 票据号码。各省格式不一，只认得有把握的；认不出的字段不填。"""
    out = {}
    if not text:
        return out
    # 036 实测：河南财政电子票据二维码是查验链接 …/EivcCheckH5?payer=姓名&ivccode=票据代码&ivcno=票据号&ckno=校验码（不含金额）
    if re.match(r"https?://", text, re.I) and "ivcno=" in text:
        from urllib.parse import urlparse, parse_qs
        q = {k.lower(): v[0] for k, v in parse_qs(urlparse(text).query).items() if v}
        if q.get("ivcno"):
            out["票据号码"] = q["ivcno"]
        if q.get("ivccode"):
            out["票据代码"] = q["ivccode"]
        if q.get("ckno"):
            out["校验码"] = q["ckno"]
        out["查验链接"] = text
        return out
    tokens = [t.strip() for t in re.split(r"[,，|;；\s&?=]+", text) if t.strip()]
    money = [t for t in tokens if re.fullmatch(r"\d{1,7}\.\d{2}", t)]
    if len(money) == 1:                       # 只有一个两位小数才当金额，多个就不猜
        out["金额"] = float(money[0])
    dates = [t for t in tokens if re.fullmatch(r"20\d{6}", t) or re.fullmatch(r"20\d{2}-\d{2}-\d{2}", t)]
    if dates:
        d = dates[0].replace("-", "")
        out["开票日期"] = "%s-%s-%s" % (d[:4], d[4:6], d[6:8])
    # 121：全电发票二维码「01,32,,20位发票号,金额,日期,,校验」——票号是 20 位，原来只认 8~12 位，二维码解出金额却没票号
    nums = [t for t in tokens if (re.fullmatch(r"\d{8,12}", t) or re.fullmatch(r"\d{20}", t)) and t not in dates]
    if nums:
        out["票据号码"] = nums[-1] if len(nums) > 1 else nums[0]
    return out


def apply_qr(rec, qr_text):
    """二维码结果并进发票识别：OCR 没抠到金额就用二维码的；两边都有且对不上就标出来待核。"""
    if not qr_text:
        return rec
    rec["二维码"] = qr_text[:300]
    q = parse_qr(qr_text)
    if "金额" in q:
        rec["二维码金额"] = q["金额"]
        if not rec.get("金额合计"):
            rec["金额合计"] = q["金额"]
            rec["金额来源"] = "二维码"
        elif abs(float(rec["金额合计"]) - q["金额"]) > 0.01:
            rec["金额不一致"] = "认字 %.2f / 二维码 %.2f" % (float(rec["金额合计"]), q["金额"])
    if q.get("票据号码"):
        # 二维码里的票号是机器写的，比认字可靠：认字没认出就补上，认出来但对不上就以二维码为准并标出
        ocr_no = re.sub(r"\D", "", str(rec.get("发票号码", "")))
        if ocr_no and ocr_no != q["票据号码"]:
            rec["票号不一致"] = "认字 %s / 二维码 %s" % (ocr_no, q["票据号码"])
        rec["发票号码"] = q["票据号码"]
        rec["票号来源"] = "二维码"
    for k in ("票据代码", "校验码", "查验链接"):
        if q.get(k):
            rec[k] = q[k]
    if q.get("开票日期"):
        rec["开票日期"] = q["开票日期"]
    return rec


def invoices_from(pages):
    rows = []
    for p in pages:
        r = p["识别"]
        if r.get("类型") != "发票":
            continue
        rows.append({"序号": len(rows) + 1, "发票号码": r.get("发票号码", ""), "收款单位": r.get("医院", ""),
                     "收款单位候选": r.get("医院候选", []), "狂犬": bool(r.get("狂犬")),
                     "金额合计": r.get("金额合计", 0), "现金支付": r.get("现金支付", 0),
                     "个人账户支付": r.get("个人账户支付", 0), "统筹支付": r.get("统筹支付"), "统筹推算": r.get("统筹推算"),   # 369：没读到就是空，别写成 0（写成 0 就成了「医保没报」）
                     "自付上限": 单据规则.self_pay_cap(r), "金额自检": r.get("金额自检", ""),
                     "住院": bool(r.get("住院")), "门诊票": bool(r.get("门诊票")), "自费": r.get("自费"), "费用构成": r.get("费用构成", {}), "只收诊费": bool(r.get("只收诊费")), "明细": r.get("明细", []), "来源图片": p["图片"],
                     "金额来源": r.get("金额来源", "认字"), "二维码金额": r.get("二维码金额"), "金额不一致": r.get("金额不一致", ""),
                     "票号来源": r.get("票号来源", "认字"), "票号不一致": r.get("票号不一致", ""), "查验链接": r.get("查验链接", "")})
    return rows


def save_upright(img_path, data, rec):
    """167：认字时转正过的页，另存一张转正的图（影像\\转正-原名），平台详情里显示它（用户：说转正了其实图还是横的）。"""
    turn = (rec.get("识别") or {}).get("转正方向")
    if turn not in (0, 1, 2):
        try:   # 181：重认后不用转了，删掉上回转错方向存的图，免得平台还显示它
            Path(img_path).with_name("转正-" + Path(img_path).name).unlink()
        except Exception:
            pass
        return
    try:
        import cv2
        import numpy as np
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if img is None:
            return
        img = cv2.rotate(img, (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE)[turn])
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if ok:
            Path(img_path).with_name("转正-" + Path(img_path).name).write_bytes(buf.tobytes())
    except Exception:
        pass


LAST_TEXT = {"行": []}   # 267：最近一页认出的字（发票清单体检.py 拿去算特征，不落盘）


def combo_box(txts, boxes, w, h):
    """402：用户 12-23「有些时候喜欢把清单和发票放到一起拍」——一张图里既有完整的发票票面、旁边又有一片清单时，
    返回发票那块的位置（占整张图的比例 x0,y0,x1,y1）；不是这种图返回 None。
    票面靠票头（票据代码/号码、校验码、开票日期）+ 大写合计 + 支付信息 + 收款单位 这几处定位；
    票面外面至少有 4 个金额、还有清单的字样才算——只带进一截边角的（0852）不算。"""
    items = [(re.sub(r"\s", "", str(t)), min(float(p[0]) for p in b), max(float(p[0]) for p in b), min(float(p[1]) for p in b), max(float(p[1]) for p in b))
             for t, b in zip(txts or [], boxes if boxes is not None else [])]
    find = lambda rx: [i for i in items if re.search(rx, i[0]) and "所属" not in i[0]]
    top, total = find(r"票据代码|票据号码|校验码|收费票据|开票日期|发票号码|普通发票|购买方|销售方"), find(r"大写|小写")
    pay, foot = find(r"统筹基金支付|个人账户支付|现金支付"), find(r"收款单位|复核人|收款人|开票人")
    if len(top) < 2 or not total or not (pay or foot):
        return None
    a = top + total + pay + foot
    line = sorted(i[4] - i[3] for i in items)[len(items) // 2]
    x0, x1, y0, y1 = min(i[1] for i in a), max(i[2] for i in a), min(i[3] for i in a) - 1.5 * line, max(i[4] for i in a) + 0.6 * line
    x0, x1 = x0 - 0.03 * (x1 - x0), x1 + 0.03 * (x1 - x0)
    rest = [i[0] for i in items if not (x0 <= (i[1] + i[2]) / 2 <= x1 and y0 <= (i[3] + i[4]) / 2 <= y1)]
    if sum(bool(re.search(r"\d\.\d{2}(?!\d)", t)) for t in rest) < 4 or not re.search(r"清单|明细|单价|规格|数量|项目|汇总", "".join(rest)):
        return None
    return max(0.0, x0 / w), max(0.0, y0 / h), min(1.0, x1 / w), min(1.0, y1 / h)


def doc_page(engine, index, cat, data):
    """一页单据。402：发票和清单拍在同一张图上的，把两块分开各认一遍：类型记「发票」，清单那块的结果放在「兼清单」里，对比时当两页算。"""
    rec = one_page(engine, index, cat, data)
    box, turned = LAST_TEXT.pop("合拍", None) or (None, None)
    if not box:
        return rec
    try:
        import cv2
        import numpy as np
        img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if turned is not None:
            img = cv2.rotate(img, (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE)[turned])
        h, w = img.shape[:2]
        x0, y0, x1, y1 = int(box[0] * w), int(box[1] * h), int(box[2] * w), int(box[3] * h)
        jpg = lambda m: cv2.imencode(".jpg", m, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes()
        inv = one_page(engine, index, cat, jpg(img[y0:y1, x0:x1]))["识别"]
        other = img.copy()
        other[y0:y1, x0:x1] = 255
        # 清单那块占哪边就只留哪边，字大一点认得准
        sides = {"上": other[:y0], "下": other[y1:], "左": other[:, :x0], "右": other[:, x1:]}
        lst = one_page(engine, index, cat, jpg(max(sides.values(), key=lambda m: m.shape[0] * m.shape[1])))["识别"]
        LAST_TEXT.pop("合拍", None)
        # 411：旁边露出别的清单一个角（0858-06：只有两三个数、没标题没合计）不算合拍
        real = lst.get("清单合计") or lst.get("清单标题") or lst.get("页码") or (lst.get("金额个数") or 0) >= 6
        if inv.get("类型") == "发票" and inv.get("金额合计") and lst.get("类型") == "费用清单" and real:
            keep = {k: rec["识别"][k] for k in ("转正", "转正方向", "倒置纠正") if k in rec["识别"]}
            for r in (inv, lst):
                for k in ("转正", "转正方向", "倒置纠正"):
                    r.pop(k, None)
            rec["识别"] = dict(inv, 类型依据="发票和清单拍在一起，分开认的", 兼清单=lst, **keep)
    except Exception:
        LAST_TEXT.pop("合拍", None)
    return rec


def one_page(engine, index, cat, data):
    """一页单据：认字 → 分类抠字段；发票认不出院名就转向重认；发票扫二维码。（067 拆出来，--redo 也用）"""
    # 017 反馈平均 14 秒/页、慢的 20 秒：病历/报告只要认类型和关键词，缩到 1024；费用类要抠金额，保持 1280
    side = MAX_SIDE if "费用" in cat else DOC_SIDE
    lines, score, lay = ocr_layout(engine, data, side)
    turned, lay0 = None, lay
    if lay["竖排"] > 0.5:
        # 069：大半行字是竖着的 = 图横着拍的，顺/逆时针各转一次，取认得好的那个（用户：转正后标题就能读出来）
        best = None
        for turn in (0, 2):
            l2, s2, y2 = ocr_layout(engine, data, side, rotate=turn)
            good = s2 * len(l2) * (1.5 if 单据规则.title_type(y2.get("大字", []) + y2["标题"]) else 1.0)
            if best is None or good > best[0]:
                best = (good, l2, s2, y2, turn)
        # 238：竖排占七成以上就是横着拍的，直接用转过来里认得好的那个（0637 费用清单 37/38 竖框 0.8，原来横着认分数也不低，没转）
        if best and (best[0] > score * len(lines) or lay["竖排"] >= 0.7):
            _, lines, score, lay, turned = best
    flipped = False
    try:
        if upside_down(engine, data, turned):
            # 181：转完还是倒的（或本来就倒着拍）→ 再转 180°，按摆正的图重认一遍（标题在上面才认得出类型）
            # 248：转完认得明显更差就不转（0688 单据-03 正的清单被方向分类误判成倒的，转完认不出标题、变「未识别」）
            t2 = TURN_PLUS_180[turned]
            l2, s2, y2 = ocr_layout(engine, data, side, rotate=t2)
            if s2 * len(l2) >= score * len(lines) * 0.95:
                turned, flipped = t2, True
                lines, score, lay = l2, s2, y2
    except Exception:
        pass
    rec = page_record(index, cat, lines, score, lay)
    LAST_TEXT.pop("合拍", None)
    if "费用" in cat or rec["识别"].get("类型") in ("发票", "费用清单"):
        for y2, t in ((lay, turned), (lay0, None)):   # 发票正着、清单横着的，转之前那遍才看得到票面
            box = combo_box(*(y2.get("版面") or ([], None)), *(y2.get("宽高") or (1, 1)))
            if box:
                LAST_TEXT["合拍"] = (box, t)
                break
    first_text = "\n".join(lines)
    if rec["识别"].get("类型") in ("未识别", "空白页") and len(lines) < 60 and not rec["识别"].get("陌生标题"):
        # 315：有陌生标题的页（标题读得清清楚楚，只是不在标题表里，如「陪护证明」）不再大图重认——重认会被日期之类的数带成清单（0751 单据-07）
        # 254/256：认不出类型、字又不多的页（心电图打印页小字多）：用大一号的图把四个方向都认一遍，能认出类型、字不比现在少就用
        #（0688 单据-32：竖排分支已转了方向、但 1024 缩图把「心电图」小字丢了；DSH 256 全分辨率转 90° 能认成检查报告）
        best = None
        for t in (turned, None, 0, 2, 1):
            if best is not None and t == turned:
                continue
            l2, s2, y2 = ocr_layout(engine, data, max(side, 1600), rotate=t)
            r2 = page_record(index, cat, l2, s2, y2)
            good = s2 * len(l2)
            if r2["识别"].get("类型") not in ("未识别", "空白页") and good >= score * max(len(lines), 1) * 0.8 and (best is None or good > best[0]):
                best = (good, r2, l2, s2, y2, t)
        if best:
            flipped = flipped and best[5] == turned   # 换了方向，原来的「倒置纠正」就不算了
            _, rec, lines, score, lay, turned = best
            rec["识别"]["类型依据"] = "大图重认（%s）" % rec["识别"].get("类型依据", "")
    if rec["识别"].get("类型") == "空白页" and ink_ratio(data) >= 0.03:
        # 315：字读不出来不等于空白（主脑看图：0701 单据-05 是拍糊了的清单第 2 页，被标成「空白页」，清晰度那条就漏了）——
        # 纸上墨迹多的按「看不清」算：未识别 + 不清晰，交给清晰度规则和人
        rec["识别"].update({"类型": "未识别", "类型依据": "有内容但读不出字（拍糊/太小）", "清晰": False, "看不清": True})
    rec = hukou_full_res(engine, index, cat, data, rec, turned)
    rec = list_full_res(engine, index, cat, data, rec, turned)
    rec = invoice_full_res(engine, index, cat, data, rec, turned, first_text if first_text != "\n".join(lines) else "")
    单据规则.fill_payment(rec["识别"])   # 411
    rec = invoice_reread(data, rec, turned)
    LAST_TEXT["行"] = lines
    if flipped:
        rec["识别"]["倒置纠正"] = True
    if turned is not None:
        rec["识别"]["转正"] = True
        rec["识别"]["转正方向"] = turned   # 167：0 顺时针 90°、1 转 180°、2 逆时针 90°；save_upright 照这个存一张转正的图给平台看
    kind0 = rec["识别"].get("类型")
    if not rec["识别"].get("医院") and (kind0 == "发票" or ("费用" in cat and kind0 in ("未识别", "空白页"))):
        # 065/067：用户批文「发票摆正以后左下角是第六人民医院」——横着拍的票认不出医院（甚至认不出是发票），
        # 转三个方向再认一次：认出医院就用；原来连发票都没认出、转过来认出是发票，就整页用转过来的结果
        for turn in (0, 2, 1):
            l2, s2 = ocr_page(engine, data, MAX_SIDE, rotate=turn)
            r2 = page_record(index, cat, l2, s2)
            names = 单据规则.hospitals("\n".join(l2))
            inv_like = any(k in 单据规则._flat("\n".join(l2)) for k in 单据规则.INVOICE_MARKS)
            if kind0 != "发票" and r2["识别"].get("类型") == "发票" and inv_like:
                # 267：转过来认成发票，得真看到票头（票据代码/票号/交款人…）才算——横着认的乱字里凑出「医疗收费」就当发票，清单被认成发票
                rec = r2
                rec["识别"]["类型依据"] = "转向重认（%s）" % r2["识别"].get("类型依据", "")
                try:
                    if upside_down(engine, data, turn):   # 181：方向分类能读倒字，挑出来的方向可能差 180°
                        turn = TURN_PLUS_180[turn]
                        rec["识别"]["倒置纠正"] = True
                except Exception:
                    pass
                if turn is not None:
                    rec["识别"]["转正方向"] = turn   # 167：转过来才认出是发票 = 图是歪的
            elif not names:
                continue
            if names:
                rec["识别"]["医院"] = names[0]
                if len(names) > 1:
                    rec["识别"]["医院候选"] = names
            rec["识别"]["转向重认"] = True
            for k, v in r2["识别"].items():   # 转正后认出的金额/号码，原来没认到的补上
                rec["识别"].setdefault(k, v)
            break
    if rec["识别"].get("类型") == "发票" and not rec["识别"].get("医院"):
        # 200：电子票据「收款单位（章）：××医院」在左下角、字小还压着红章，整页认常漏（用户批 0669 截图）——
        # 把左下角裁出来放大、去掉红章（取红色通道，红章变白、黑字不变）再认一次
        try:
            names, raw = payee_zoom(engine, data, rec["识别"].get("转正方向", turned))
            if names:
                rec["识别"]["医院"] = names[0]
                rec["识别"]["医院来源"] = "左下角放大重认"
            elif raw:
                rec["识别"]["左下角原文"] = raw[:200]   # 201：糊得认不全（0669 认成「文阳市偃师人」），留给规则拿理赔层医院名去比
        except Exception:
            pass
    if rec["识别"].get("类型") == "医保结算单":
        try:
            rec["识别"]["红章"] = red_stamp(data)   # 266：结算单没红章才要提示（用户批 0725）
            if rec["识别"]["红章"] is False and red_stamp(data, True):
                rec["识别"]["章存疑"] = True   # 454：有一点像章，不敢当没章删
        except Exception:
            pass
    if rec["识别"].get("类型") == "发票" or "费用" in cat:
        qr = qr_decode(data)
        q = parse_qr(qr)
        # 370：只救认不出、没把握的页。清单后面露出发票一角，二维码也扫得到（0824-04 清单第3页被改成发票，害得真发票当重复删了）
        sure = rec["识别"].get("类型") not in ("未识别", "空白页") and rec["识别"].get("类型来源") in ("标题", "学习")
        if rec["识别"].get("类型") != "发票" and not sure and (q.get("票据号码") or q.get("金额")) and LAST_TEXT.get("行"):
            # 268：页上二维码解出票号/金额 = 电子票据，算一条发票证据重新定（字认糊了、标题没认出的发票靠它救回来）
            r2 = page_record(index, cat, LAST_TEXT["行"], rec.get("可信度") or 0, None, qr=qr)
            if r2["识别"].get("类型") == "发票":
                keep = {k: rec["识别"][k] for k in ("转正", "转正方向", "倒置纠正") if k in rec["识别"]}
                rec = dict(rec, 识别=dict(r2["识别"], **keep))
        apply_qr(rec["识别"], qr)
    return rec


def red_stamp(data, loose=False):
    """266：页上有没有红章（用户口径：有医保结算单但没红章才要提示）。返回 True/False；图读不了返回 None。
    359：重写（用户 12-22：很多结算单明明有章却判没章）。原来按固定的红色范围找、宽高比最多 1.7——照片发黄、章被拍扁、章偏淡都漏。
    现在先按旁边纸的颜色校正回白纸，再看红多少（发黄、偏蓝、偏暗的照片都一样判），再看红点是不是聚成一团、大小像章（短边 8%~50%）、
    四边都有红（圈形）；一团实心的（手指、红桌布）、直线（红表格）、细长的（红字标题）不算。淡章那档不看页顶 15%（291：页眉粉 logo）。
    拿用户给的出院证真章做 21 种变体：旧 7 对、新 18 对；没章的 11 种干扰：旧错 2、新错 0；偏蓝的真结算单旧漏、新认出。淡到几乎看不见的仍判没章、人看。"""
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return None
    h, w = img.shape[:2]
    scale = 1600 / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
        h, w = img.shape[:2]
    short = min(h, w)
    # 先按旁边纸的颜色把每一处校正回白纸（用户 12-22 的结算单：照片偏蓝，纸 151,191,254、章成了紫色，直接找红找不到）
    small = cv2.resize(img, (max(1, w // 8), max(1, h // 8)), interpolation=cv2.INTER_AREA)
    k = min(255, max(15, short // 16)) | 1
    paper = np.maximum(cv2.resize(cv2.medianBlur(small, k), (w, h)).astype(np.float32), 40)
    flat = np.clip(cv2.GaussianBlur(img, (3, 3), 0).astype(np.float32) / paper * 230, 0, 255).astype(np.uint8)
    lab = cv2.cvtColor(flat, cv2.COLOR_BGR2LAB).astype(np.int16)
    da, db = lab[..., 1] - 128, lab[..., 2] - 128
    noise = 1.48 * float(np.median(np.abs(da)))
    c = max(5, int(short * 0.02)) | 1
    k, ratio, round_ = (0.6, 3.0, 0.25) if loose else (1, 2.4, 0.35)   # 454：loose = 有一点像就算（删没盖章的结算单之前再看一遍，拿不准就不删）
    for t, top, need in ((18 * (0.6 if loose else 1), 0.0, 0.05 * k), (max(5, 3.5 * noise), 0.15, 0.08 * k)):   # 先鲜红、再淡红
        m = ((da >= t) & (da >= db)).astype(np.uint8)
        dense = (cv2.boxFilter(m.astype(np.float32), -1, (c, c)) >= 0.18).astype(np.uint8)
        n, labels, stats, _ = cv2.connectedComponentsWithStats(dense)
        for i in range(1, n):
            x, y, bw, bh, _area = [int(v) for v in stats[i]]
            if y + bh / 2 < top * h or min(bw, bh) < 0.08 * short or max(bw, bh) > 0.5 * short or not 1 / ratio <= bw / bh <= ratio:
                continue
            sub = (labels[y:y + bh, x:x + bw] == i) & (m[y:y + bh, x:x + bw] > 0)
            fill = float(sub.mean())
            side = min(sub[:bh // 2].mean(), sub[bh // 2:].mean(), sub[:, :bw // 2].mean(), sub[:, bw // 2:].mean())
            line = max(sub.mean(axis=1).max(), sub.mean(axis=0).max())
            if need <= fill <= 0.75 and side >= round_ * fill and line <= 0.85:
                return True
    return False


def _stamp_demo():
    import cv2
    import numpy as np
    page = np.full((1000, 800, 3), 255, np.uint8)
    cv2.putText(page, "TITLE TITLE TITLE", (50, 80), cv2.FONT_HERSHEY_SIMPLEX, 2, (0, 0, 220), 4)   # 红字标题（细长条）
    plain = cv2.imencode(".jpg", page)[1].tobytes()
    cv2.circle(page, (600, 800), 100, (30, 30, 210), 8)   # 红色圆章
    stamped = cv2.imencode(".jpg", page)[1].tobytes()
    faint = np.full((1000, 800, 3), 255, np.uint8)
    cv2.circle(faint, (400, 440), 70, (137, 144, 196), 5)   # 281：淡粉红的章（0736：平均 RGB 196,144,137）
    faint = cv2.imencode(".jpg", faint)[1].tobytes()
    logo = np.full((1000, 800, 3), 255, np.uint8)
    cv2.circle(logo, (600, 80), 50, (151, 154, 200), 5)   # 291：页眉右上的淡粉 logo 不算章（0609，鲜红档抓不到、只在淡红档出现）
    logo = cv2.imencode(".jpg", logo)[1].tobytes()
    word = np.full((1000, 800, 3), 255, np.uint8)
    cv2.putText(word, "AB", (300, 500), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (40, 40, 220), 3)   # 一两个红字不算章
    word = cv2.imencode(".jpg", word)[1].tobytes()
    gray = np.full((1000, 800, 3), 235, np.uint8)
    cv2.putText(gray, "TEXT TEXT", (50, 400), cv2.FONT_HERSHEY_SIMPLEX, 2, (60, 60, 60), 4)   # 灰底黑字不算
    gray = cv2.imencode(".jpg", gray)[1].tobytes()
    base = np.full((1000, 800, 3), 235, np.uint8)
    cv2.ellipse(base, (500, 600), (110, 60), 0, 0, 360, (60, 60, 200), 6)
    cv2.putText(base, "STAMP", (440, 612), cv2.FONT_HERSHEY_SIMPLEX, 1.2, (60, 60, 200), 3)
    yellow = cv2.imencode(".jpg", (base * np.array([0.72, 0.92, 1.0])).astype(np.uint8))[1].tobytes()   # 359：发黄又压扁
    finger = np.full((1000, 800, 3), 235, np.uint8)
    cv2.ellipse(finger, (700, 900), (70, 140), 20, 0, 360, (150, 170, 215), -1)
    finger = cv2.imencode(".jpg", finger)[1].tobytes()
    blue = cv2.imencode(".jpg", (base * np.array([1.08, 0.81, 0.64])).clip(0, 255).astype(np.uint8))[1].tobytes()   # 偏蓝：纸 151,191,254
    if red_stamp(yellow) is not True or red_stamp(blue) is not True or red_stamp(finger) is not False:
        return False
    return (red_stamp(stamped) is True and red_stamp(plain) is False and red_stamp(faint) is True and red_stamp(gray) is False
            and red_stamp(logo) is False and red_stamp(word) is False)


def payee_zoom(engine, data, turn=None):
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return []
    if turn in (0, 1, 2):
        img = cv2.rotate(img, (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_180, cv2.ROTATE_90_COUNTERCLOCKWISE)[turn])
    h, w = img.shape[:2]
    crop = img[int(h * 0.7):, :int(w * 0.65)]
    red = cv2.cvtColor(crop[:, :, 2], cv2.COLOR_GRAY2BGR)
    scale = max(1.0, 1600.0 / max(1, crop.shape[1]))
    red = cv2.resize(red, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    r = engine(red)
    raw = "\n".join(r.txts or [])
    return 单据规则.hospitals(raw), raw


NOT_LEARNED = ("身份证", "户口本", "银行卡", "出生证明", "申请声明类", "事故证明", "分割单")   # 367：没图可学，学的不许改
STRONG_OWN = ("发票", "身份证", "户口本", "银行卡", "出生证明")   # 这几类正文特征很硬（金额栏、证件号、卡号），没标题也不当续页


def spread_page_total(pages):
    """357：用户 12-22「先读页码，住院清单一般 2~3 页，总有一张显示总页码」——有一张清单印着「第k页/共N页」，
    按上传顺序它前后正好凑齐 N 张连着的清单、别的页没印页码（或印的对得上）→ 补上页码、接成一份。
    凑不齐、页码打架、中间页自己带合计（那是另一份清单）都不补，宁可留空。补的记 页码来源=推算。"""
    rec = lambda q: q.get("识别") if isinstance(q, dict) and isinstance(q.get("识别"), dict) else {}
    for i, p in enumerate(pages):
        r = rec(p)
        m = re.fullmatch(r"第(\d+)页/共(\d+)页", str(r.get("页码") or ""))
        if r.get("类型") != "费用清单" or not m or r.get("页码来源"):
            continue
        k, n = int(m.group(1)), int(m.group(2))
        start = i - (k - 1)
        if not (1 <= k <= n and 2 <= n <= 20) or start < 0 or start + n > len(pages):
            continue
        group = pages[start:start + n]
        def fits(j, q):
            x = rec(q)
            if x.get("类型") != "费用清单" or q.get("类别") != p.get("类别") or q.get("序号") != group[0].get("序号") + j - 1:
                return False
            mk = str(x.get("页码") or "")
            if mk:
                return mk in ("第%d页/共%d页" % (j, n), "第%d页" % j)
            return bool(x.get("有合计行")) == (j == n) if k == 1 else not (x.get("有合计行") and j < n)
        if not all(fits(j, q) for j, q in enumerate(group, 1)):
            continue
        for j, q in enumerate(group, 1):
            x = rec(q)
            if x.get("页码") != "第%d页/共%d页" % (j, n):
                x["页码"], x["页码来源"] = "第%d页/共%d页" % (j, n), "推算"
            if j > 1 and not x.get("续页"):
                x["续页"], x["续页接"], x["类型来源"] = True, group[0].get("序号"), "续页（按总页数凑齐一份，接第 %s 张图）" % group[0].get("序号")
    return pages


def _spread_demo(marks, totals=()):
    ps = [{"序号": i, "类别": "费用", "识别": {"类型": "费用清单", "页码": m, "有合计行": i in totals}} for i, m in enumerate(marks, 1)]
    return [x["识别"]["页码"] for x in spread_page_total(ps)]


def link_continuations(pages):
    """069/072：用户口径「页码一般连续；某页标题读出是病案首页，下一页没标题，大概率是病案首页续页（续页表格多）」。
    没读到标题的页，紧挨着同一类别里上一份有类型的单据，满足下面任一条才当它的续页、类型照搬：
      自己认不出（未识别）；自己认的和上一份一样；自己只认成笼统的「住院病历」而上一份是住院类单据；
      印着第 2 页及以后；上一份是病案首页且这页表格很多。
    072 批注对照教训：自己认出了别的具体类型（检查报告、医嘱单等）就别硬接；有陌生标题的页也不接。"""
    last, prev_total = None, False
    for p in pages:
        r = p.get("识别")
        if not isinstance(r, dict) or not r:
            last, prev_total = None, False   # 下载/识别失败的页隔开，不跨过去接
            continue
        cat = p.get("类别", "")
        own = r.get("类型") or "未识别"
        marker = str(r.get("页码") or "")
        m = re.match(r"第(\d+)页", marker)
        later_page = bool(m and int(m.group(1)) >= 2)
        inv_ev = (r.get("票清证据") or [0, 0])[0]
        tot = re.search(r"共(\d+)页", marker)
        # 281：页上印的「共N页」跟前面那份不一样，就不是同一份（0736：入院记录第2、3页/共3页 被接成了前面出院小结的续页，入院记录就报缺页）
        other_doc = bool(tot and last and last[4] and int(tot.group(1)) != last[4])
        # 283：清单页自己有表头（项目+单价/规格+数量）、又没印「第2页」——是一张新清单，不是上一张的续页
        #（DSH 280：0738 五张一页的门诊清单没印页码，被接成了一份，五张发票只对上一张）
        if own == "费用清单" and (r.get("清单表头") or r.get("清单标题")) and not later_page:
            other_doc = True   # 287：页头印着「门诊清单」这类标题的也是新一张（0738 单据-07/10 表头没「数量」，还是被接成续页）
        if own in ("费用清单", "未识别") and prev_total and last and last[1] == "费用清单" and not later_page:
            other_doc = True   # 315：上一页已经印了合计（一份到头了），这页又没印「第2页」 → 是另一张（主脑看图：0714 三张门诊帐单各带合计被接成一份；
            # 0739 清单末页后面的结算小票被接成清单续页）。合计页传在前面的同一份（0740），下面 300 按同标题再并回去
        if r.get("类型来源") != "标题" and not (r.get("类型来源") == "学习" and last and own != last[1]) and not r.get("陌生标题") and last and last[0] == cat and p.get("序号") == last[2] + 1 and not other_doc \
                and own not in STRONG_OWN and not marker.startswith("第1页") and not (inv_ev >= 2 and last[1] == "费用清单") \
                and last[1] != "发票" \
                and not (last[1] == "费用清单" and own in ("未识别", "空白页") and (r.get("金额个数") or 0) < 3 and r.get("金额个数") is not None):
            # 279：认不出的页几乎没金额就不接成清单续页（0728 单据-11 是出院通知单，被接成了清单）
            # 272：发票一张一页，没有续页——0729 单据-03（清单第2页/共2页）跟在发票后面，被「印着第2页」接成了发票续页
            # 268：有两条以上发票证据（票头、票号、二维码）的页不当清单续页——认不出的发票接在清单后面就被当成清单了
            fits = (own in ("未识别",) or own == last[1] or later_page
                    or (own == "住院病历" and last[1] in 单据规则.INPATIENT_TYPES)
                    or (last[1] == "病案首页" and (r.get("表格度") or 0) >= 0.5)
                    or (own == "空白页" and (r.get("表格度") or 0) > 0))
            if fits:
                if own != last[1]:
                    r["机器原判"] = own
                r["类型"] = last[1]
                r["类型来源"] = "续页（接第 %s 张图%s）" % (last[3], "，" + marker if marker else "")
                r["续页"] = True
                r["续页接"] = last[3]
        prev_total = bool(r.get("有合计行"))
        kind = r.get("类型") or "未识别"
        if kind not in ("未识别", "空白页"):
            cont = bool(r.get("续页") and last)
            head = last[3] if cont else p.get("序号")
            head_total = last[4] if cont else (int(tot.group(1)) if tot else 0)
            last = (cat, kind, p.get("序号"), head, head_total)
        else:
            last = None
    # 300：同一份多页清单每页都印着同样的标题、都没印页码（DSH 298：0740 住院费用汇总清单 02/03），283/287 按「有标题就是新一张」拆成了两份，
    # 平台排页序（带合计的排最后）就进不去。紧挨着的两页清单：标题一样、都没页码、只有一页带「合计」→ 是同一份，后一页接前一页
    #（0738 五张门诊清单每张都带合计，不会并）
    for prev, p in zip(pages, pages[1:]):
        a, b = prev.get("识别"), p.get("识别")
        if not (isinstance(a, dict) and isinstance(b, dict)) or a.get("类型") != "费用清单" or b.get("类型") != "费用清单" or b.get("续页"):
            continue
        if prev.get("类别") != p.get("类别") or p.get("序号") != (prev.get("序号") or 0) + 1 or a.get("页码") or b.get("页码"):
            continue
        if a.get("标题") and a.get("标题") == b.get("标题") and bool(a.get("有合计行")) != bool(b.get("有合计行")):
            b["续页"] = True
            b["续页接"] = a.get("续页接") or prev.get("序号")
            b["类型来源"] = "续页（同标题、没页码、只有一页带合计，接第 %s 张图）" % b["续页接"]
    # 315：清单纸上印着连号的流水编号（0746 天津住院费用清单右上角编号连号，只有最后一页印「第5页/共5页」，
    # 前四页各带标题被拆成了四份，用户批 07 应是 1-4）——紧挨着的两页清单纸号正好差 1 → 后一页接前一页
    for prev, p in zip(pages, pages[1:]):
        a, b = prev.get("识别"), p.get("识别")
        if not (isinstance(a, dict) and isinstance(b, dict)) or a.get("类型") != "费用清单" or b.get("类型") != "费用清单" or b.get("续页"):
            continue
        if a.get("纸号") and b.get("纸号") and b["纸号"] == a["纸号"] + 1 and p.get("序号") == (prev.get("序号") or 0) + 1:
            b["续页"] = True
            b["续页接"] = a.get("续页接") or prev.get("序号")
            b["类型来源"] = "续页（纸上流水号连号，接第 %s 张图）" % b["续页接"]
    # 281：页序传乱（第2、3页排在第1页前面）的：认不出的页印着「第k页/共N页」，前后 3 张以内有同类别、「第1页/共N页」的那份，就接到那份上
    for i, p in enumerate(pages):
        r = p.get("识别")
        # 285：被接成别人续页的也算（DSH 282：0736 单据-09/10 印着第2、3页/共3页，被接成前面没印页码的出院小结的续页）
        if not isinstance(r, dict) or ((r.get("类型") or "未识别") not in ("未识别", "空白页") and not r.get("续页")):
            continue
        m = re.search(r"第(\d+)页\D*共(\d+)页", str(r.get("页码") or ""))
        if not m or int(m.group(1)) < 2:
            continue
        if r.get("续页"):
            # 已经接上的那份自己印着同样的「共N页」就没接错，不动
            head = next((q for q in pages if isinstance(q, dict) and q.get("序号") == r.get("续页接")), None)
            mh = re.search(r"共(\d+)页", str(((head or {}).get("识别") or {}).get("页码") or ""))
            if mh and mh.group(1) == m.group(2):
                continue
        for j in sorted(range(max(0, i - 3), min(len(pages), i + 4)), key=lambda j: abs(j - i)):
            q = pages[j].get("识别") if isinstance(pages[j], dict) else None
            mq = re.search(r"第(\d+)页\D*共(\d+)页", str((q or {}).get("页码") or ""))
            if q and j != i and pages[j].get("类别") == p.get("类别") and mq and mq.group(1) == "1" and mq.group(2) == m.group(2) \
                    and (q.get("类型") or "未识别") not in ("未识别", "空白页") and q.get("类型") != r.get("类型"):
                r["机器原判"] = r.get("机器原判") or r.get("类型") or "未识别"
                r["类型"] = q["类型"]
                r["类型来源"] = "续页（同一份的第1页在第 %s 张图，%s）" % (pages[j].get("序号"), r.get("页码"))
                r["续页"] = True
                break
    return pages


def fetch_twice(url, wait=3):
    """421：下载偶尔断一下，隔几秒再试一次。"""
    try:
        return fetch(url)
    except Exception:
        time.sleep(wait)
        return fetch(url)


def run_docs(engine, bundle, out_dir, host, case_no, extra_pages=()):
    picks = doc_image_urls(bundle, host)
    if not picks:
        print("NO_DOC_IMAGE")
        return False
    img_dir = Path(out_dir) / "影像"
    img_dir.mkdir(parents=True, exist_ok=True)
    pages, started = list(extra_pages), time.time()
    for index, (cat, url) in enumerate(picks, len(pages) + 1):
        name = "单据-%02d.jpg" % index
        try:
            data = fetch_twice(url)
            (img_dir / name).write_bytes(data)
            MANIFEST.append({"图片": "单据-%02d.jpg" % index, "类别": cat, "url": url, "md5": hashlib.md5(data).hexdigest()})
            try:
                rec = doc_page(engine, index, cat, data)
            except Exception:
                rec = doc_page(engine, index, cat, data)   # 421：偶尔认图出错，再认一次
            save_upright(img_dir / ("单据-%02d.jpg" % index), data, rec)
            r0 = rec.get("识别") or {}
            MANIFEST[-1].update(内容键=content_key("", r0.get("类型"), r0), 清晰分=clear_score(rec.get("可信度"), 0))   # 245
            pages.append(rec)
        except Exception as exc:
            # 421：图下到了的写上图名，--redo 时能补认（0310 第 13 页认图失败，没图名，重认也跳过它）
            pages.append(dict({"序号": index, "类别": cat, "错误": str(exc)[:200]}, **({"图片": name} if (img_dir / name).is_file() else {})))
    out = Path(out_dir)
    if not any("识别" in p for p in pages[len(extra_pages):]):
        # 115：一张都没下载/认出来（地址过期、断网）就不写单据识别——只剩户口本页会被当成「逐页认过、没发票没病历」误判缺件
        print("NO_DOC_FETCH 共%d张都没下载/认出来，没写单据识别" % len(picks))
        return False
    link_continuations(pages)
    spread_page_total(pages)   # 357
    write_manifest(out, pages)
    (out / ("单据识别-%s.json" % case_no)).write_text(json.dumps({
        "模型": "本地 RapidOCR + 单据规则", "认字模型": dict(ENGINE_NOTE), "认图版本": recog_version(), "识别时间": datetime.now().isoformat(timespec="seconds"),
        "张数": len(picks), "用时秒": round(time.time() - started), "逐页": pages}, ensure_ascii=False, indent=2), encoding="utf-8")
    invoices = invoices_from([p for p in pages if "识别" in p])
    inv_file = out / ("费用发票明细-%s.json" % case_no)
    foreign = inv_file.is_file() and "影像" not in str(json.loads(inv_file.read_text(encoding="utf-8-sig")).get("来源", ""))
    if invoices and not foreign:   # 别的采集脚本写过的发票明细不覆盖
        inv_file.write_text(json.dumps({"来源": "影像识别.py（本地 OCR）", "发票": invoices}, ensure_ascii=False, indent=2), encoding="utf-8")
    kinds = {}
    for p in pages:
        k = (p.get("识别") or {}).get("类型", "失败")
        kinds[k] = kinds.get(k, 0) + 1
    print("DOC_OK=%s 页数=%d 发票=%d 用时=%ds 类型=%s" % (case_no, len(pages), len(invoices), time.time() - started, json.dumps(kinds, ensure_ascii=False)))
    return True


def parse_id_card(lines, known_name=""):
    """身份证正面文字行 → 字段。认不出的字段就不写，交给规则记待核。

    known_name：系统里的出险人姓名。OCR 把「姓名」标签认丢或拆开时，只要这个名字原样出现在证件上就算认到；
    没出现就不写（记缺失），绝不拿系统值顶替。
    """
    text = "".join(lines).replace(" ", "")
    fields = {}
    for m in ID_RE.finditer(text):
        if id_checksum_ok(m.group(0)):
            fields["身份证号"] = m.group(0).upper()
            break
    m = re.search(r"姓名(.{2,6}?)(?=性别|民族|$)", text)
    if m:
        fields["姓名"] = m.group(1)
    if known_name and known_name in text and fields.get("姓名") != known_name:
        fields["姓名"] = known_name   # 名字原样印在证件上，标签认丢也算
    m = re.search(r"性别([男女])", text) or re.search(r"([男女])民族", text)
    if m:
        fields["性别"] = m.group(1)
    m = re.search(r"出生(\d{4})年(\d{1,2})月(\d{1,2})日", text) or re.search(r"(\d{4})年(\d{1,2})月(\d{1,2})日", text)
    if m:
        fields["出生日期"] = "%s-%02d-%02d" % (m.group(1), int(m.group(2)), int(m.group(3)))
    m = re.search(r"住址(.+?)(?=公民身份号码|公民身份|$)", text)
    if m and len(m.group(1)) >= 6:
        fields["住址"] = m.group(1)
    return fields


def is_front(lines):
    text = "".join(lines)
    return bool(ID_RE.search(text.replace(" ", ""))) and ("姓名" in text or "住址" in text or "公民身份" in text)


MANIFEST = []   # 194：这次下载的每张图（图片名/影像类别/下载地址/md5），找重复页、在内网删重复页用


_HUKOU_ONLY = ("户主", "户号", "户别", "籍贯", "曾用名", "婚姻", "文化程度", "兵役", "服务处所", "何时由何地", "宗教", "登记日期", "承办人", "常住人口", "户口")


def _is_hukou_cover(lines):
    """412：是不是户口本首页。「户别」两个字隔得开，常被认成单独的「户」「别」两行（0851，户主就读成了空）；户号也只有首页印。"""
    return any("户别" in x or "注意事项" in x or "户号" in x for x in lines) or {"户", "别"} <= set(lines)


def hukou_head_name(text):
    """396：户口本首页上的户主姓名（读不出返回空）。用户 12-23 批 0851「户口本首页就是申请人，关系很明确」。"""
    lines = [re.sub(r"\s+", "", x) for x in str(text or "").splitlines()]
    at = next((i for i, x in enumerate(lines) if "户主姓名" in x), None)
    if at is None or not _is_hukou_cover(lines):
        return ""
    after = [lines[at].split("户主姓名", 1)[1].lstrip(":：")] + lines[at + 1:]
    return next((x for x in after[:5] if re.fullmatch(r"[\u4e00-\u9fa5]{2,4}", x) and not re.search(r"户|住址|登记|机关|公安|派出所|签|专用|事项", x)), "")


def hukou_head(text):
    """381：户口本首页（没有证件号的那页）是谁家的——户主姓名 + 住址，两样都读出来才算，缺一样返回空。
    0850：同一张首页拍了两次，「户号」后面的号码都没读出来，姓名和住址两张读得一字不差。首页版式家家一样，只有这两样能分清是不是同一户。"""
    lines = [re.sub(r"\s+", "", x) for x in str(text or "").splitlines()]
    at = next((i for i, x in enumerate(lines) if "户主姓名" in x), None)
    if at is None or not _is_hukou_cover(lines):
        return ""
    label = r"户|住址|登记|机关|公安|派出所|签|专用|事项"
    after = [lines[at].split("户主姓名", 1)[1].lstrip(":：")] + lines[at + 1:]
    name = hukou_head_name(text)
    addr = [re.sub(r"^住址[:：]?", "", x) for x in lines[max(0, at - 3):at] + after[:16]]
    addr = max((x for x in addr if len(re.findall(r"[\u4e00-\u9fa5]", x)) >= 6 and not re.search(label, x)), key=len, default="")
    return hashlib.md5((name + "|" + addr).encode("utf-8")).hexdigest()[:16] if name and addr else ""   # 只留指纹，姓名住址不落盘


def content_key(text, kind, rec=None):
    """245：同一张东西重拍/重扫（图不一样、md5 不同）也要认成重复（用户 12-14：身份证、户口本、发票、费用清单重复的一律删）。
    返回「这是哪张东西」的键：身份证人像面按号码、国徽面按有效期限、户口本按页上号码/户号、清单按页码+合计；认不准返回空（不删）。"""
    flat = re.sub(r"\s+", "", str(text or ""))
    rec = rec or {}
    if kind == "户口本":
        if not flat:
            return rec.get("户口本键") or ""   # 381：单据那条路、本机重认时手里没有整页的字，用认图时存下的
        m = ID_RE.search(flat)
        if m:
            return "户口本|" + m.group(0).upper()
        if hukou_head(text):
            return "户口本首页|" + hukou_head(text)
        m = re.search(r"户号[:：]?(\d{6,})", flat)
        return ("户口本首页|" + m.group(1)) if m else ""
    if kind == "出生证明":
        m = re.search(r"[A-Z]\d{9}", flat)
        return ("出生证明|" + m.group(0)) if m else ""
    if kind == "费用清单":
        # 315：只按「页码+合计」认重拍会把金额碰巧一样的几次看病当成一张（0694 五张门诊清单都是 21 元）——还得日期/门诊号这些也一样；
        # 没读到日期号码就不认（宁可不删）
        totals = rec.get("清单合计") or []
        marker = str(rec.get("页码") or "")
        fp = rec.get("指纹") or []
        # 一份清单每页表头都印着同样的日期/住院号/预交金，合计也可能印在表头——页上最大的几个金额（金额候选）也得一样才算同一页
        #（0720 两页页码读成一样、表头总额一样，差点把第2页当重复删了）
        cand = ",".join("%.2f" % x for x in sorted(float(v) for v in rec.get("金额候选") or [])[-3:])
        if totals and fp and cand:
            return "费用清单|%s|%s|%s|%s" % (marker, ",".join("%.2f" % float(x) for x in sorted(totals)), cand, ",".join(fp))
        # 315：没印合计的那页（多页清单的第1页）重拍了也要认（主脑看图：0727 第1、2页各拍两遍，第2页认出重复、第1页没认）——
        # 印着页码、页上最大的 3 个金额和日期/住院号都一样才算
        if marker and fp and cand.count(",") >= 2:
            return "费用清单|%s|候选%s|%s" % (marker, cand, ",".join(fp))
        return ""
    if kind == "支付凭证" and rec.get("交易单号"):
        return "支付凭证|" + rec["交易单号"]   # 315：同一笔付款截了几张图（主脑看图：0609）
    # 246：用户担心户口本被认成身份证（认字看不到版面）——只认分类器判成「身份证」的；
    # 再加一道：页上有户口本才有的栏目（户主、户号、籍贯、婚姻、文化程度、服务处所…）就不当身份证，宁可不删
    if kind == "身份证" and not any(w in flat for w in _HUKOU_ONLY):
        m = ID_RE.search(flat)
        if m and ("姓名" in flat or "住址" in flat or "公民身份" in flat or "出生" in flat):
            return "身份证人像面|" + m.group(0).upper()
        if "签发机关" in flat or "有效期" in flat:
            dates = re.findall(r"(\d{4})[.\-/年]?(\d{2})[.\-/月]?(\d{2})", flat)
            if dates:
                return "身份证国徽面|" + "|".join("".join(d) for d in dates[:2])
    return ""


def clear_score(score, n_lines):
    """245：几张一样的留哪张——平均可信度高、认出的字多的那张更清楚（用户 12-14：能判断哪张清晰就留哪张）。"""
    return round(float(score or 0) + min(int(n_lines or 0), 200) / 2000.0, 4)


def _amount_close(a, b):
    """353：两次读出的金额算不算同一个：差 0.01 以内、差 5% 以内，或一样长只差一位数字（认字把 8 读成 3）。"""
    try:
        x, y = float(a), float(b)
    except (TypeError, ValueError):
        return False
    if abs(x - y) <= max(0.01, 0.05 * max(x, y)):
        return True
    sa, sb = "%.2f" % x, "%.2f" % y
    return len(sa) == len(sb) and sum(c != d for c, d in zip(sa, sb)) == 1


def _junk_cat(cat):
    """344：杂项类别（事故证明、能够证明事故性质的其他材料）——重复时优先删这里的。"""
    return 1 if re.search(r"事故|其他材料", str(cat or "")) else 0


def with_unsealed(dup, manifest, pages):
    """454：用户 12-26「如果医保结算单没有章且发票上能看出医保报了多少，就把医保结算单删了，如果不删，总公司会让客户去补盖章」。
    借删重复影像那条路：要留的 = 报销金额对得上的那张发票（内网里先确认发票还在才删）。"""
    by = {m["图片"]: m for m in manifest}
    going = {d["图片"] for d in dup}
    for page, inv in 单据规则.unsealed([dict(p.get("识别") or {}, 图片=p.get("图片")) for p in pages if isinstance(p, dict)]):
        inv = next((n for n in inv if n in by and n not in going), None)
        if page in by and inv:
            dup = [d for d in dup if d["图片"] != page] + [dict(by[page], 同于=inv, 同于url=by[inv].get("url", ""), 同于类别=by[inv].get("类别", ""), 依据="没盖章的结算单（发票上看得出医保报了多少）")]
    return dup


def find_duplicates(manifest, pages):
    """194：重复页（用户 12-12：完全一样的图 + 同号发票都在内网自动删）。
    ① md5 一样 = 同一张图传了几次（留第一张）；② 发票号码一样（金额也一样或认不出金额）= 同一张发票传了几次；
    ③ 245：同一张身份证/户口本页/出生证明/费用清单重拍重扫（内容键一样）——用户 12-14 授权；②③ 每组留最清楚的那张。"""
    dup, first_md5 = [], {}
    by_name = {m["图片"]: m for m in manifest}
    # 344：同一张图传在几个类别里（发票又在事故证明/其他材料里传一遍，用户批 0776），留在正经类别里那张、删杂项类别里的
    order = sorted(manifest, key=lambda m: _junk_cat(m.get("类别")))
    for m in order:
        keep = first_md5.setdefault(m["md5"], m)
        if keep is not m:
            dup.append(dict(m, 同于=keep["图片"], 同于url=keep.get("url", ""), 同于类别=keep.get("类别", ""), 依据="完全一样的图"))
    done = {d["图片"] for d in dup}
    with_list = {p.get("图片") for p in pages if (p.get("识别") or {}).get("兼清单")}
    score = {m["图片"]: float(m.get("清晰分") or 0) for m in manifest}
    for p in pages:
        if p.get("图片") in by_name and not by_name[p["图片"]].get("清晰分"):
            score[p["图片"]] = clear_score(p.get("可信度"), 0)
    groups = {}
    fps = {p.get("图片"): (p.get("识别") or {}).get("指纹") or [] for p in pages if isinstance(p, dict)}
    # 401：票号一样，合计、统筹、现金、个人账户四个数也全一样 = 同一张票拍了两次，下面两条「像清单」的防误删不用管——
    # 0852 第二张的上边拍进了一截费用清单，印着「第1页，共3页」，就没删（用户 12-23「重复的发票没删」）。明细页上不印这几个支付金额，进不来
    def face(r):
        four = [r.get(k) for k in ("金额合计", "统筹支付", "现金支付", "个人账户支付")]
        if r.get("清单表头") or (r.get("票清证据") or [0])[0] < 6:   # 清单盖着半张发票的不算（0824）
            return None
        return (str(r.get("发票号码") or "").strip(),) + tuple(four) if r.get("类型") == "发票" and all(isinstance(x, (int, float)) for x in four) and four[0] else None
    faces = collections.Counter(face(p.get("识别") or {}) for p in pages if p.get("图片") in by_name)
    for p in pages:   # ② 同号发票
        r = p.get("识别") or {}
        twin = face(r) is not None and faces[face(r)] > 1
        no = str(r.get("发票号码") or "").strip()
        if r.get("类型") != "发票" or len(no) < 6 or p.get("图片") in done or p.get("图片") not in by_name:
            continue
        if not twin and (r.get("票清证据") or [0, 0])[1] >= 2:
            continue   # 271：同票号的还有电子票据明细页（同一个票号印在明细页上），像清单的页不当重复发票删
        amt = r.get("金额合计")
        # 370：金额没读到、标题像清单、印着「共 N 页」（N>1）的都不算同号发票——删错一张真发票比留一张重复的严重得多（0824 真发票被删）
        total = re.search(r"共\s*(\d+)\s*页", str(r.get("页码") or ""))
        if not amt or not twin and ((total and int(total.group(1)) > 1) or re.search(r"清单|汇总|明细", "%s%s" % (r.get("标题") or "", r.get("大字") or ""))):
            continue
        g = groups.setdefault("发票|" + no, [])
        if g and not _amount_close(amt, g[0][1]):
            continue   # 同号金额差得多：不当重复（可能认错号），不删
        # 353：用户 12-22「票号一样、金额差一点，99% 是认错了」——金额只差一点（差一位数字或差 5% 以内）也并
        g.append((p["图片"], amt, "同号发票（尾号%s）" % no[-4:]))
    # 267：同一张发票两次认出的票号差一位（OCR 把 8 认成 3 这种）就分成两组、谁也没删（用户批 0729「两张发票一样」）——
    # 票号一样长、只差一位、金额都认出来且一样 → 并成一组
    inv = [k for k in groups if k.startswith("发票|")]
    for i, a in enumerate(inv):
        for b in inv[i + 1:]:
            na, nb = a[3:], b[3:]
            if a not in groups or b not in groups or len(na) != len(nb) or sum(x != y for x, y in zip(na, nb)) != 1:
                continue
            amt_a, amt_b = groups[a][0][1], groups[b][0][1]
            # 315：连号的几张票金额一样很常见（0712 狂犬疫苗五针，票号 …241/…242/…261 各 126 元），差一位不一定是认错——
            # 还得两张票上的日期对得上才并（读不到日期就不并，宁可不删）
            da = {x for x in fps.get(groups[a][0][0], []) if x.isdigit()}
            db = {x for x in fps.get(groups[b][0][0], []) if x.isdigit()}
            if amt_a and amt_b and abs(float(amt_a) - float(amt_b)) <= 0.01 and da and db and (da == db):
                groups[a] += [(n, amt, "同一张发票（票号差一位、金额一样，尾号%s）" % na[-4:]) for n, amt, _ in groups.pop(b)]
    # 315：票号没读到的那张（拍斜/反光）——金额一样、票上的日期和住院号/流水号也一模一样，就是同一张
    #（主脑看图：0700 同一张住院票拍了三遍、0746 天津住院票拍了两遍，没读到票号的那张没删）。读到的票号不一样的不并（0712 疫苗连号票）
    same = {}
    for p in pages:
        r = p.get("识别") or {}
        fp = r.get("指纹") or []
        if r.get("类型") != "发票" or not r.get("金额合计") or p.get("图片") in done or p.get("图片") not in by_name:
            continue
        if not (any(x.isdigit() for x in fp) and any(not x.isdigit() for x in fp)):
            continue   # 要有日期、也要有住院号/流水号这类号码
        same.setdefault("%.2f|%s" % (float(r["金额合计"]), ",".join(fp)), []).append((p["图片"], str(r.get("发票号码") or "").strip()))
    page_group = {x[0]: k for k, g in groups.items() for x in g}
    for key, items in same.items():
        # 读到的票号已经在同一组里（267 差一位并过的，0700 两张票号差一位）也算一个号
        gks = {page_group.get(n) or ("发票|" + no) for n, no in items if no}
        if len(items) < 2 or len(gks) > 1:
            continue
        gk = gks.pop() if gks else "同票|" + key
        g = groups.setdefault(gk, [])
        have = {x[0] for x in g}
        g += [(n, None, "同一张发票（金额、日期、住院号/流水号都一样，票号没读全）") for n, _ in items if n not in have]
    for m in manifest:   # ③ 内容一样
        key = m.get("内容键")
        if key and m["图片"] not in done:
            groups.setdefault(key, []).append((m["图片"], None, "同一张%s重拍/重扫" % key.split("|")[0]))
    for g in groups.values():
        names = list(dict.fromkeys(x[0] for x in g))
        if len(names) < 2:
            continue
        keep = max(names, key=lambda n: (n in with_list, not _junk_cat(by_name[n].get("类别")), score.get(n, 0), -names.index(n)))
        for n in names:
            if n != keep and n not in done and n not in with_list:   # 402：图上还带着清单的不删，删了清单就没了
                done.add(n)
                dup.append(dict(by_name[n], 同于=keep, 同于url=by_name[keep].get("url", ""), 同于类别=by_name[keep].get("类别", ""),
                                依据=g[0][2] + "（留最清楚的 %s）" % keep))
    return dup


def write_manifest(out_dir, pages, manifest=None):
    manifest = MANIFEST if manifest is None else manifest
    try:
        for p in pages:
            单据规则.fees_total(p.get("识别") or {})
        dup = with_unsealed(find_duplicates(manifest, pages), manifest, pages)
        (Path(out_dir) / "影像清单.json").write_text(json.dumps({"图片": manifest}, ensure_ascii=False, indent=2), encoding="utf-8")
        (Path(out_dir) / "重复影像.json").write_text(json.dumps({"找出时间": datetime.now().isoformat(timespec="seconds"), "重复": dup}, ensure_ascii=False, indent=2), encoding="utf-8")
        if dup:
            print("DUP=%d %s" % (len(dup), "、".join("%s=%s" % (d["图片"], d["同于"]) for d in dup)))
    except Exception as exc:
        print("找重复页出错：%s" % exc, file=sys.stderr)


def local_manifest(case_dir):
    """194：重认老案子时按本机图片算 md5；下载地址从上回的 影像清单.json 接（没有就空，内网删不了只标出来）。"""
    out = Path(case_dir)
    old = {}
    try:
        old = {m["图片"]: m for m in json.loads((out / "影像清单.json").read_text(encoding="utf-8-sig")).get("图片", [])}
    except Exception:
        pass
    items = []
    for f in sorted((out / "影像").glob("*.jpg")):
        if f.name.startswith("转正-") or not re.match(r"(身份证明|单据)-\d+\.jpg$", f.name):
            continue
        o = old.get(f.name) or {}
        # 344：类别也从上回的清单接（原来单据都写空，重认后重复页的类别是空，删重复时「表格里没找到这一类」）
        items.append({"图片": f.name, "类别": ID_CATEGORY if f.name.startswith("身份证明") else o.get("类别", ""), "url": o.get("url", ""),
                      "md5": hashlib.md5(f.read_bytes()).hexdigest()})
    return items


def run(bundle, out_dir, host, docs=True):
    reg = ((bundle.get("registerDetail") or {}).get("data") or {}).get("registerInfoDTO") or {}
    known_name = str(reg.get("rgtantname") or "").strip()
    set_owner(bundle)
    case_no = str(((bundle.get("registerDetail") or {}).get("data") or {}).get("registerInfoDTO", {}).get("rgtno") or "未知")
    engine = make_engine()
    id_ok, id_pages = run_id(engine, bundle, out_dir, host, case_no, known_name)
    docs_ok = run_docs(engine, bundle, out_dir, host, case_no, id_pages) if docs else False
    if docs:
        run_card(bundle, out_dir, host, engine)   # 465：银行卡有没有拍卡号面（规则 C-材料-银行卡 用）
    return 0 if (id_ok or docs_ok) else 3


CARD_BACK = "签名|签字|磁条|拾到|拾获|捡到|退回|转借|只限本人|仅限本人|本卡|SIGNATURE|客户服务|客服热线|服务热线|CVN|安全码|请勿"


def card_face(lines):
    """452：银行卡照片上有没有卡号（15 到 19 位数字，可能几位一段分成几行）。只说有没有，不记号码。
    460：段的长短不限（12+7、6+13 都见过）；像数字的字母（O、I、l、B、S）先当数字。"""
    fix = str.maketrans("OoQDIlBS", "00001185")
    rows = [re.sub(r"[\s\-·.]", "", str(x)) for x in lines]
    rows = [r.translate(fix) if len(re.findall(r"\d", r)) >= 3 and re.fullmatch(r"[\dOoQDIlBS]+", r) else r for r in rows]
    run = ""
    for r in rows + [""]:
        if re.fullmatch(r"\d{15,19}", r) and not (len(r) == 18 and id_checksum_ok(r)):
            return True
        run = run + r if re.fullmatch(r"\d{2,14}", r) and not re.fullmatch(r"1[3-9]\d{9}", r) else ""
        if 15 <= len(run) <= 19 and not (len(run) == 18 and id_checksum_ok(run)):
            return True
    return any(re.search(r"(?<!\d)62\d{13,17}(?!\d)", r) for r in rows)


def card_look(lines):
    """460：没认出卡号的银行卡照片长什么样——只记数字各段几位、有没有背面的字，不记号码、不记别的字。"""
    text = "".join(str(x) for x in lines)
    return {"几行": len(lines), "数字段": [len(x) for x in re.findall(r"\d+", re.sub(r"[ \-·.]", "", " ".join(re.sub(r"\s", "", str(x)) + "|" for x in lines))) if len(x) >= 3][:12],
            "背面的字": bool(re.search(CARD_BACK, text, re.I)), "银行": "银行" in text or "信用社" in text or "农商" in text}


def card_views(data):
    """460：原图没认出卡号的，换几种看法再认：放大、把凸起的字拉清楚（局部对比度）、转 90/270/180 度。一张一张给，认出来就不往下试。"""
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return
    jpg = lambda m: cv2.imencode(".jpg", m, [cv2.IMWRITE_JPEG_QUALITY, 95])[1].tobytes()
    k = MAX_SIDE / max(img.shape[:2])
    big = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC if k > 1 else cv2.INTER_AREA)
    clear = cv2.createCLAHE(clipLimit=4.0, tileGridSize=(8, 8)).apply(cv2.cvtColor(big, cv2.COLOR_BGR2GRAY))
    if k > 1:
        yield "放大", jpg(big), None
    yield "拉清楚", jpg(clear), None
    for r, name in ((0, "转90"), (2, "转270"), (1, "转180")):
        yield name, jpg(clear), r


def read_card(engine, data):
    """460：一张银行卡照片 → {有卡号, 怎么认出的 或 长什么样}。"""
    lines = ocr_page(engine, data)[0]
    if card_face(lines):
        return {"有卡号": True, "怎么认的": "原图"}
    looks = [card_look(lines)]
    for name, pic, turn in card_views(data):
        more = ocr_page(engine, pic, rotate=turn)[0]
        if card_face(more):
            return {"有卡号": True, "怎么认的": name}
        looks.append(card_look(more))
    best = max(looks, key=lambda x: (x["背面的字"], sum(x["数字段"]), x["几行"]))
    return {"有卡号": False, **best}


def run_card(bundle, out_dir, host, engine=None):
    """452：台账里「缺少卡号面照片」一年十几件，平台只看有没有银行卡这一类、不看拍的是哪面。只记有没有，不记号码。
    465：133 件考题上报对 4/5、冤枉 2/128，当正式规则用（规则引擎.card_unseen）。"""
    urls = [url if url.startswith("http") else host.rstrip("/") + url for s in (((bundle.get("images") or {}).get("data") or {}).get("subInfo")) or [] if re.search("银行卡|存折", str(s.get("subTypeName") or ""))
            for o in s.get("otherInfos") or [] for i in (o or {}).get("urlInfos") or [] for url in [str(i.get("url") or i.get("tifUrl") or "").strip()] if url]
    faces, engine = [], engine or (make_engine() if urls else None)
    for url in urls:
        try:
            faces.append(read_card(engine, fetch(url)))
        except Exception as exc:
            print("银行卡没下到：%s" % exc, file=sys.stderr)
    good = sum(f["有卡号"] for f in faces)
    (Path(out_dir) / "银行卡.json").write_text(json.dumps({"张": len(faces), "有卡号": good, "没下到": len(urls) - len(faces), "逐张": faces}, ensure_ascii=False), encoding="utf-8")
    print("CARD_OK %d 张，有卡号 %d 张" % (len(faces), good))
    return 0


def run_id(engine, bundle, out_dir, host, case_no, known_name):
    """身份证明类每页都过一遍：找身份证正面出 OCR 字段；户口本/出生证明/情况说明记成单据页（关系证明要用）。"""
    urls = id_image_urls(bundle, host)
    if not urls:
        print("NO_ID_IMAGE")
        return False, []
    extra, found = [], False
    img_dir = Path(out_dir) / "影像"
    img_dir.mkdir(parents=True, exist_ok=True)
    started = time.time()
    for index, url in enumerate(urls, 1):
        try:
            data = fetch(url)
        except Exception as exc:
            print("下载失败 第%d张：%s" % (index, exc), file=sys.stderr)
            continue
        name = "身份证明-%02d.jpg" % index
        (img_dir / name).write_bytes(data)
        MANIFEST.append({"图片": name, "类别": ID_CATEGORY, "url": url, "md5": hashlib.md5(data).hexdigest()})
        lines, score, rec = id_page(engine, index, data)
        kind = 单据规则.classify("\n".join(lines))
        MANIFEST[-1].update(内容键=content_key("\n".join(lines), kind), 清晰分=clear_score(score, len(lines)))   # 245
        if kind in ("户口本", "出生证明", "情况说明"):
            rec["图片"] = name
            extra.append(rec)
            continue
        if found or not is_front(lines):
            continue
        fields = parse_id_card(lines, known_name)
        if "身份证号" not in fields:
            continue   # 号码没认准（校验不过）就看下一张，正反面/多张复印件里总有一张清楚的
        out = Path(out_dir) / ("影像OCR字段-%s.json" % case_no)
        out.write_text(json.dumps({
            "来源": "影像识别.py（RapidOCR）",
            "图片": name,
            "类型": "身份证正面",
            "识别时间": datetime.now().isoformat(timespec="seconds"),
            "字段": fields,
        }, ensure_ascii=False, indent=2), encoding="utf-8")
        print("OCR_OK=%s 字段=%s 用时=%.0fs 第%d/%d张" % (case_no, "、".join(fields), time.time() - started, index, len(urls)))
        found = True
    if not found:
        print("NO_ID_FRONT 共%d张，用时%.0fs" % (len(urls), time.time() - started))
    return found, extra


def _link_demo(first_page=False):
    def p(i, kind, src="正文", marker="", cat="事件1-病历类"):
        return {"序号": i, "类别": cat, "识别": {"类型": kind, "类型来源": src, "页码": marker}}
    pages = [p(1, "病案首页", "标题"), p(2, "未识别"), p(3, "检查报告", marker="第1页/共1页" if first_page else ""),
             p(4, "发票", cat="事件1-费用类"), p(5, "费用清单", "标题", cat="事件1-费用类"), p(6, "门诊病历", cat="事件1-费用类")]
    return [x["识别"]["类型"] for x in link_continuations(pages)]


def _link_demo2():
    def p(i, kind, src="正文", extra=None):
        return {"序号": i, "类别": "事件1-病历类", "识别": dict({"类型": kind, "类型来源": src}, **(extra or {}))}
    pages = [p(1, "医嘱单", "标题"), p(2, "检查报告"), p(3, "入院记录", "标题"), p(4, "住院病历"),
             p(5, "住院病历", "标题"), p(6, "未识别", extra={"陌生标题": "医用高值耗材黏贴页"})]
    return [x["识别"]["类型"] for x in link_continuations(pages)]


def _hukou_redo_demo():
    """263：登记卡页缩图没读出号码 → 原图重认读出来就用。"""
    global ocr_layout, upside_down
    keep = (ocr_layout, upside_down)
    sides = []
    def fake(engine, data, side=None, rotate=None):
        sides.append(side)
        base = ["常住人口登记卡", "姓名 某某", "户主或与户主关系 子", "公民身份号码"]
        return (base + ["11010520160101"] if side and side >= 4000 else base), 0.95, {"竖排": 0.0, "标题": ["常住人口登记卡"]}
    ocr_layout, upside_down = fake, (lambda *a, **k: False)
    try:
        r = doc_page(None, 2, "身份证明类", b"x")["识别"]
    finally:
        ocr_layout, upside_down = keep
    ok_doc = r.get("户口本号码串") == ["11010520160101"] and r.get("原图重认") is True and sides == [DOC_SIDE, 4000]
    # 264：身份证明类（下载认图、--redo）走 id_page，也要原图重认
    global ocr_page
    keep2 = ocr_page
    ocr_page = lambda engine, data, side=None, rotate=None: (["常住人口登记卡", "姓名 某某", "公民身份号码"], 0.95)
    ocr_layout = fake
    try:
        _, _, r2 = id_page(None, 2, b"x")
    finally:
        ocr_page, (ocr_layout, upside_down) = keep2, keep
    return ok_doc and r2["识别"].get("户口本号码串") == ["11010520160101"] and r2["识别"].get("原图重认") is True and r2["类别"] == "身份证明类"


def _hukou_views_demo():
    global ocr_layout
    import cv2
    import numpy as np
    keep, pic = ocr_layout, cv2.imencode(".jpg", np.full((300, 480, 3), 200, np.uint8))[1].tobytes()
    base, lay = ["常住人口登记卡", "姓名 某某", "户主或与户主关系 子", "公民身份号码"], {"竖排": 0.0, "标题": ["常住人口登记卡"]}
    rec = page_record(1, "身份证明类", base, 0.95, dict(lay))
    try:
        ocr_layout = lambda engine, data, side=None, rotate=None: (base + (["11010520160101"] if rotate == 2 else []), 0.95, dict(lay))
        a = hukou_full_res(None, 1, "身份证明类", pic, rec)["识别"]
        ocr_layout = lambda engine, data, side=None, rotate=None: (base, 0.95, dict(lay))
        b = hukou_full_res(None, 1, "身份证明类", pic, rec)
    finally:
        ocr_layout = keep
    return a.get("换看法认的") == "转270" and a["户口本号码串"] == ["11010520160101"] and b is rec


def _learned_demo():
    ls = ["入院日期 2026-01-01 出院日期 2026-01-05 住院天数 4", "入院情况：患者因咳嗽咳痰三天入院，听诊双肺呼吸音粗", "诊疗经过：入院后完善相关检查，给予抗感染、止咳化痰治疗",
          "出院情况：患者一般情况可，无咳嗽", "出院医嘱：注意休息，按时服药，一周后复查，不适随诊"]
    lay = {"标题": [], "竖排": 0.0, "表格度": 0.0}
    a, b = page_record(1, "事件1-病历类", ls, 0.95, dict(lay))["识别"], page_record(1, "身份证明类", ls, 0.95, dict(lay))["识别"]
    return a["类型"] == "出院小结" and a["类型来源"] == "学习" and b["类型来源"] != "学习"


def _same_title_demo():
    def pg(n, total):
        r = {"类型": "费用清单", "标题": "某医院住院病人费用汇总清单", "有合计行": total, "清单表头": True, "清单标题": True, "页码": ""}
        return {"序号": n, "类别": "事件1-费用类", "识别": r}
    two = [pg(2, True), pg(3, False)]
    link_continuations(two)
    five = [pg(i, True) for i in range(6, 11)]
    link_continuations(five)
    return two[1]["识别"].get("续页") is True and two[1]["识别"].get("续页接") == 2 and not any(p["识别"].get("续页") for p in five)


def _two_totals_demo():
    ps = [{"序号": i, "类别": "事件1-费用类", "识别": {"类型": t, "有合计行": True, "类型来源": "正文", "金额个数": 6}}
          for i, t in ((4, "费用清单"), (5, "费用清单"), (6, "未识别"))]
    link_continuations(ps)
    return not ps[1]["识别"].get("续页") and not ps[2]["识别"].get("续页")


def _grid_page():
    import cv2
    import numpy as np
    p = np.full((1000, 700, 3), 250, np.uint8)
    for y in range(60, 950, 22):
        cv2.line(p, (40, y), (660, y), (60, 60, 60), 1)
        cv2.putText(p, "xx 12.50 3 37.50", (50, y + 16), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (40, 40, 40), 1)
    p = cv2.GaussianBlur(p, (9, 9), 0)
    return cv2.imencode(".jpg", p)[1].tobytes()


def _invoice_redo_demo():
    """302：发票缩图没读到总金额 → 原图重认补上；类型不动。"""
    global ocr_layout, upside_down
    keep = (ocr_layout, upside_down)
    def fake(engine, data, side=None, rotate=None):
        base = ["河南省医疗住院收费票据", "票据代码：41060125", "交款人某某", "收款单位某县医院", "现金支付：12.00"]
        return (base + ["(小写)·86.50"] if side and side >= 4000 else base), 0.95, {"竖排": 0.0, "标题": ["河南省医疗住院收费票据"]}
    ocr_layout, upside_down = fake, (lambda *a, **k: False)
    try:
        r = doc_page(None, 4, "事件1-费用类", b"x")["识别"]
    finally:
        ocr_layout, upside_down = keep
    return r.get("类型") == "发票" and r.get("金额合计") == 86.5 and any("原图重认" in x for x in r.get("补读") or [])


def _list_redo_demo():
    """292：清单页缩图没读到合计 → 原图重认，原图读出的最大金额进金额候选。"""
    global ocr_layout, upside_down
    keep = (ocr_layout, upside_down)
    def fake(engine, data, side=None, rotate=None):
        base = ["某某医院门诊费用清单", "项目名称 单价 数量 金额", "西药 3.00 2 6.00", "检查 20.00 1 20.00"]
        return (base + ["86.50"] if side and side >= 4000 else base), 0.95, {"竖排": 0.0, "标题": ["门诊费用清单"]}
    ocr_layout, upside_down = fake, (lambda *a, **k: False)
    try:
        r = doc_page(None, 7, "事件1-费用类", b"x")["识别"]
    finally:
        ocr_layout, upside_down = keep
    return r.get("类型") == "费用清单" and (r.get("金额候选") or [None])[0] == 86.5 and r.get("原图重认") is True


def _fee_pos_test():
    """365：造一张小票：两栏项目，文字顺序打乱（先认完名字再认金额），正放和顺时针转 90° 都要配对。"""
    cells = [("某省医疗门诊收费票据", 200, 10), ("项目名称", 20, 60), ("数量/单位", 120, 60), ("诊察费", 20, 100), ("西药费", 320, 100), ("检查费", 20, 140),
             ("产前检查费：", 20, 300), ("1/1", 130, 100), ("1/1", 130, 140), ("12.00", 200, 101), ("30.50", 500, 99), ("77.00", 200, 141), ("0.00", 200, 300)]
    box = lambda t, x, y: [(x, y), (x + 14 * len(t), y), (x + 14 * len(t), y + 16), (x, y + 16)]
    want = {"诊察费": 12.0, "西药费": 30.5, "检查费": 77.0}
    up = [box(*c) for c in cells]
    side = []
    for b in up:   # 转 90° 以后认字引擎给的四个点还是从图上左上角开始数
        q = [(400 - y, x) for x, y in b]
        xs, ys = [k[0] for k in q], [k[1] for k in q]
        side.append([(min(xs), min(ys)), (max(xs), min(ys)), (max(xs), max(ys)), (min(xs), max(ys))])
    names = [c[0] for c in cells]
    return fee_by_pos(names, up) == want and fee_by_pos(names, side) == want


def _card_run_demo():
    global fetch
    import cv2
    import numpy as np
    keep, pic = fetch, cv2.imencode(".jpg", np.full((60, 90, 3), 200, np.uint8))[1].tobytes()

    def fake(url):
        if url.endswith("2"):
            raise OSError("没下到")
        return pic
    fetch = fake
    try:
        with tempfile.TemporaryDirectory() as t:
            run_card({"images": {"data": {"subInfo": [{"subTypeName": "转账银行卡/存折", "otherInfos": [{"urlInfos": [{"url": "http://x/1"}, {"url": "http://x/2"}]}]}]}}}, t, "http://x",
                     lambda img: type("O", (), {"scores": [0.9], "txts": ["某某银行"]})())
            got = json.loads((Path(t) / "银行卡.json").read_text(encoding="utf-8"))
    finally:
        fetch = keep
    return {k: got[k] for k in ("张", "有卡号", "没下到")} == {"张": 1, "有卡号": 0, "没下到": 1}


def _card_demo():
    import cv2
    import numpy as np
    pic = cv2.imencode(".jpg", np.full((300, 480, 3), 200, np.uint8))[1].tobytes()
    seen = []

    class Out:
        scores = [0.9]

    def engine(img):   # 假的：只有竖过来（转 90 度）才读得出号码
        seen.append(img.shape[:2])
        out = Out()
        out.txts = ["6200 0000 0000 0000 000"] if img.shape[0] > img.shape[1] else ["某某银行", "持卡人签名"]
        return out
    a = read_card(engine, pic)
    b = read_card(lambda img: type("O", (), {"scores": [0.9], "txts": ["某某银行", "持卡人签名"]})(), pic)
    return a == {"有卡号": True, "怎么认的": "转90"} and seen[1][1] == MAX_SIDE and b == {"有卡号": False, "几行": 2, "数字段": [], "背面的字": True, "银行": True}


def selftest():
    F401 = {"类型": "发票", "发票号码": "0100200300", "票清证据": [8, 1], "清单表头": False, "页码": "", "金额合计": 700.0, "统筹支付": 470.0, "现金支付": 230.0, "个人账户支付": 0.0}
    lines = ["姓名张三", "性别男民族汉", "出生1990年1月1日", "住址河南省洛阳市偃师区", "某村1号", "公民身份号码", "110101199001010015"]
    f = parse_id_card(lines)
    bundle = {"images": {"data": {"subInfo": [
        {"subTypeName": "身份证明类", "otherInfos": [{"urlInfos": [{"url": "/download/api/v1/download/file?objectKey=a"}, {"tifUrl": "https://x/b"}]}]},
        {"subTypeName": "事件1-费用类", "otherInfos": [{"urlInfos": [{"url": "/c"}]}]}]}}}
    urls = id_image_urls(bundle, "https://core.example")
    heads = [["注意事项", "居民户口簿登记事项变动由户口登记机关办理", "户别", "户主姓名", n, "非农业家庭户口", "住址", a, "户号", "某某县公安局", "省级公安机关", "2020年月日签发"] for n, a in (
        ("张某某", "某某省某某县某某镇某某村"), ("李某某", "某某省某某县某某镇某某村"), ("张某某", "某某省某某县某某乡别的村"))]
    again = ["居民户口簿", "户别", "户主姓名", "页9.页", "张某某", "非农业家庭户口", "户号", "住址", "某某省某某县某某镇某某村", "省级公安机关"]
    hk = [content_key("\n".join(x), "户口本") for x in heads + [again, ["户别", "户主姓名", "住址", "户号"]]]
    checks = 清单金额.self_test() + [
        ("414 重读：两遍凑得出对得上账的才换；凑不出不动、记自检；合计两遍读得一样就不改；有别的报销的不记", [[r.get(k) for k in ("金额合计", "现金支付")] + [bool(r.get("金额自检"))] for r in (
            invoice_reread(b"", {"识别": dict({"类型": "发票", "统筹支付": 60.0, "个人账户支付": 0.0}, **a)}, read=dict({"统筹支付": 60.0, "个人账户支付": 0.0}, **b))["识别"] for a, b in (
                ({"金额合计": 100.0, "现金支付": 48.0}, {"现金支付": 40.0}), ({"金额合计": 180.0, "现金支付": 40.0}, {"现金支付": 40.0}), ({"金额合计": 150.0, "现金支付": 48.0}, {"现金支付": 47.0}),
                ({"金额合计": 150.0, "现金支付": 40.0, "有其他报销": True}, {"现金支付": 40.0, "金额合计": 150.0}), ({"金额合计": 180.0, "现金支付": 40.0}, {"现金支付": 40.0, "金额合计": 180.0}), ({"金额合计": 100.0, "现金支付": 40.0}, {"金额合计": 107.0, "现金支付": 47.0})))]
         == [[100.0, 40.0, False], [100.0, 40.0, False], [150.0, 48.0, True], [150.0, 40.0, False], [180.0, 40.0, True], [100.0, 40.0, False]]),
        ("420 没读全的：三项两遍一样 → 合计按加起来算；两遍不一样、缺项 → 记自检；统筹是推算的、两遍一样 → 不记", [[r.get("金额合计"), bool(r.get("金额自检"))] for r in (
            invoice_reread(b"", {"识别": dict({"类型": "发票"}, **a)}, read=b)["识别"] for a, b in (
                ({"统筹支付": 60.0, "个人账户支付": 0.0, "现金支付": 40.0}, {"统筹支付": 60.0, "个人账户支付": 0.0, "现金支付": 40.0}),
                ({"统筹支付": 60.0, "个人账户支付": 0.0, "现金支付": 48.0}, {"统筹支付": 60.0, "个人账户支付": 0.0, "现金支付": 40.0}),
                ({"金额合计": 97.0, "现金支付": 3.0, "统筹推算": 0.0}, {"金额合计": 97.0, "现金支付": 3.0}),
                ({"金额合计": 100.0, "现金支付": 40.0, "个人账户支付": 0.0, "统筹推算": 60.0}, {"金额合计": 100.0, "现金支付": 40.0, "个人账户支付": 0.0})))]
         == [[100.0, False], [None, True], [97.0, True], [100.0, False]]),
        ("434 金额印四位小数的清单也读得到合计（0484）", page_record(1, "费用类", ["住院病人费用汇总清单", "项目名称 单价 数量 金额", "西药收入合计： 80.5500", "总费用合计 2600.5500"], .95)["识别"].get("清单合计")[-1] == 2600.55),
        ("434 卫生院老式「住院收费统一发票」是发票，不是清单（0591）", page_record(1, "费用类", ["河南医疗机构住院收费统一发", "姓名：", "西药费", "200.55", "治疗费", "200.00", "化验费", "300.10", "费用合计：", "1200.55"], .95)["识别"]["类型"] == "发票"),
        ("432 门诊票盖了「住院收费专用章」不算住院票；真的住院票照旧", [[page_record(1, "事件1-费用类", x, .95)["识别"].get(k) for k in ("类型", "住院", "门诊票")] for x in (
            ["某省医疗门诊收费票据（电子）", "票据代码：00000000", "票据号码：0000000001", "检查费", "77.00", "金额合计（小写）81.00", "住院收费专用章（8）", "门诊号：1", "就诊日期：2026年01月01日"],
            ["某省医疗住院收费票据（电子）", "票据代码：00000000", "票据号码：0000000001", "检查费", "77.00", "金额合计（小写）81.00", "住院收费专用章", "住院号：1", "住院科室：外科"])] == [["发票", False, True], ["发票", True, None]]),
        ("414 三项都是 0 的票（扫码付）不算对不上账", "金额自检" not in invoice_reread(b"", {"识别": {"类型": "发票", "金额合计": 106.0, "统筹支付": 0.0, "个人账户支付": 0.0, "现金支付": 0.0}}, read={})["识别"]),
        ("415 合计行先印数量再印金额 → 取金额；小计还取最近的", [row_amounts([("合计", 10, 40, 880, 900), ("19", 100, 120, 881, 899), ("795.57", 200, 260, 881, 899), ("7,986.08", 400, 480, 881, 899)], r"合\s*计", b) for b in (True, False)] == [[7986.08], [19.0]]),
        ("412 「户别」拆成两行、姓名和标签之间隔着住址，也读得出户主；登记卡上没有户主", [hukou_head_name(chr(10).join(x)) for x in (["户", "户", "别", "户主姓名", "某省某县某镇某某村1号", "张某某"], ["常住人口登记卡", "姓名", "张某某", "户主或与户主关系", "子"])] == ["张某某", ""]),
        ("381 户口本首页重拍：户主和住址都一样才算同一张（0850），别的户、没读全的不算", bool(hk[0]) and hk[0] == hk[3] and len(set(hk[:3])) == 3 and hk[4] == ""),
        ("381 户口本传在别的类别里、本机重认，也用存下的键认重拍", content_key("", "户口本", {"户口本键": hk[0]}) == hk[0] and content_key("", "户口本", {}) == ""),
        ("452 银行卡有没有卡号面：整行、分四段、连着字都认；背面、身份证号、电话不算", [card_face(x) for x in (["某某银行", "6200 0000 0000 0000 000"], ["6200", "0000", "0000", "0000"], ["卡号6200000000000000000有效期"],
            ["客服电话 95500", "持卡人签名"], ["11010119900101001X"], ["13800000000", "2026"])] == [True] * 3 + [False] * 3),
        ("460 卡号分成 12+7、把 0 认成 O 也算；没认出的只记几位几位、有没有背面的字", [card_face(x) for x in (["620000000000", "0000000"], ["62OO 0000 0000 0000"], ["13800000000", "95500"])] == [True, True, False]
            and card_look(["某某银行", "本卡只限本人使用", "服务热线 95500", "000 12"]) == {"几行": 4, "数字段": [5, 5], "背面的字": True, "银行": True}),
        ("460 倒着、放大才认得出的银行卡", _card_demo()),
        ("465 正常认图也认银行卡：一张没号、一张没下到，都记下来", _card_run_demo()),
        ("263/264：户口本登记卡页缩图没读出号码 → 原图重认（单据、身份证明两条路都走）", _hukou_redo_demo()),
        ("464：登记卡原图也没读出号码 → 换看法再认；怎么都读不出的照原来的留着", _hukou_views_demo()),
        ("292：清单页没读到合计 → 原图重认补金额候选", _list_redo_demo()),
        ("302：发票没读到总金额 → 原图重认补上（0694 单据-04）", _invoice_redo_demo()),
        ("315：前一页清单有合计、这页自己也有合计 → 不接成续页（0714 三张门诊帐单）", _two_totals_demo()),
        ("319：正文有 CT 字样、页上是一行行收费 → 清单不是检查报告（0759 明细页）",
         page_record(4, "事件1-费用类", ["河南省", "票据号码：9999999999", "校验码：abc123", "项目编码 项目名称 单价 金额",
                                          "250300001 CT平扫 120.00 120.00 次", "250300002 CT平扫-薄层扫描 60.00 60.00 次",
                                          "非药品项目 胶片 15.00 30.00 张", "本清单共3项 流水号 9999 就诊科室 放射科"], 0.9, {})["识别"]["类型"] == "费用清单"),
        ("315：墨迹量——白纸很少、满页表格很多", ink_ratio(__import__("cv2").imencode(".jpg", __import__("numpy").full((800, 600, 3), 250, __import__("numpy").uint8))[1].tobytes()) < 0.01
         and ink_ratio(_grid_page()) >= 0.03),
        ("300：同标题、没页码、只有一页带合计的相邻两页清单并成一份（0740）；每页都带合计的不并（0738）", _same_title_demo()),
        ("300：表头字读丢、只剩住院号/床号 + 16 个金额 → 也是费用清单",
         page_record(7, "事件1-费用类", ['天津市医疗', '住院号 ZY00123', '床号 12', '医师 某某', '药品1 1.00 2.00', '药品2 2.00 4.00', '药品3 3.00 6.00', '药品4 4.00 8.00', '药品5 5.00 10.00', '药品6 6.00 12.00', '药品7 7.00 14.00', '药品8 8.00 16.00'], 0.95, {"标题": []})["识别"]["类型"] == "费用清单"),
        ("300：页眉有住院号/床号、正文是清单表头+一行行金额 → 费用清单（0746 单据-07）",
         page_record(7, "事件1-费用类", ['天津市医疗', '住院号 ZY00123', '床号 12', '项目名称 规格 单位单价 数量 金额', '药品1 0.25g 片 1.00 2 2.00', '药品2 0.25g 片 2.00 2 4.00', '药品3 0.25g 片 3.00 2 6.00', '药品4 0.25g 片 4.00 2 8.00', '药品5 0.25g 片 5.00 2 10.00', '药品6 0.25g 片 6.00 2 12.00', '药品7 0.25g 片 7.00 2 14.00', '药品8 0.25g 片 8.00 2 16.00', '药品9 0.25g 片 9.00 2 18.00', '药品10 0.25g 片 10.00 2 20.00', '药品11 0.25g 片 11.00 2 22.00', '药品12 0.25g 片 12.00 2 24.00'], 0.95, {"标题": []})["识别"]["类型"] == "费用清单"),
        ("296：天津「医疗住院收费票据」印着个人现金支付/结算 → 还是发票（0746）",
         page_record(1, "事件1-费用类", ["天津市医疗住院收费票据", "票据代码：12060125", "票据号码：0012345678", "交款人某某",
                                       "医保统筹基金支付 800.00", "个人现金支付 200.00", "结算方式 医保结算", "合计 1000.00"], 0.95,
                     {"标题": []})["识别"]["类型"] == "发票"
         and page_record(1, "事件1-费用类", ["医疗保险结算单", "统筹支付 800.00", "个人现金支付 200.00", "结算 合计 1000.00"], 0.95,
                         {"标题": ["医疗保险结算单"]})["识别"]["类型"] == "医保结算单"),
        ("266/281：红章——鲜红、淡粉红的圆章都认得出，红字标题、灰底黑字不算", _stamp_demo()),
        ("351 清单页头有入院、出院时间 → 清单首页",
         page_record(1, "费用类", ["某医院住院费用汇总清单", "姓名 某某 入院日期 2026-12-01 出院日期 2026-12-08", "项目名称 单价 数量 金额",
                                   "西药 1.00 2 2.00", "检查 50.00 1 50.00", "化验 30.00 1 30.00"], 0.9, {"标题": ["某医院住院费用汇总清单"], "竖排": 0, "表格度": 0.8})["识别"].get("清单首页") is True),
        ("360 医院粘贴单（贴心电图、化验单）→ 检查报告；贴票据、耗材的不算",
         [page_record(1, "医疗类", ls, 0.8, {"标题": ls[:1], "竖排": 0, "表格度": 0})["识别"]["类型"] == "检查报告" for ls in (
             ["某县人民医院", "粘贴单", "姓名：某某 性别：男 住院号：123 科室：内科病区"], ["某县人民医院", "黏贴单", "姓名 某某"],
             ["某公司", "票据粘贴单", "金额 12.00"], ["某县人民医院", "粘贴单", "一次性耗材 条码"])] == [True, True, False, False]),
        ("357 只有一张印总页数 → 前后凑齐一份补页码；凑不齐、页码打架、前页自带合计的不补",
         _spread_demo(["", "", "第3页/共3页"], (3,)) == ["第1页/共3页", "第2页/共3页", "第3页/共3页"]
         and _spread_demo(["第1页/共2页", ""], (2,)) == ["第1页/共2页", "第2页/共2页"]
         and _spread_demo(["", "第3页/共3页"], (2,)) == ["", "第3页/共3页"]
         and _spread_demo(["第1页", "第3页", "第3页/共3页"]) == ["第1页", "第3页", "第3页/共3页"]
         and _spread_demo(["", "第2页/共2页"], (1, 2)) == ["", "第2页/共2页"]
         and _spread_demo(["第1页/共2页", ""]) == ["第1页/共2页", ""]),
        ("365 发票费用构成按位置配（正着、横着拍都对；底下固定印的「产前检查费」不算）", _fee_pos_test()),
        ("355 字号按每个字的宽度算：斜拍时框高分不开、字宽分得开（用户给的出院证实测）",
         round(char_size("出院证", [[0, 0], [68, 2], [68, 20], [0, 18]])) == 23 and round(char_size("现住址：新安县正村镇十万村", [[0, 0], [150, 8], [150, 23], [0, 15]])) == 12),
        ("370 清单第3页后面露出发票一角（同号、没金额、共3页）→ 不许把真发票当重复删",
         find_duplicates([{"图片": "单据-0%d.jpg" % i, "md5": str(i), "url": "u%d" % i, "清晰分": sc} for i, sc in ((1, .9), (4, .99))],
                         [{"图片": "单据-01.jpg", "识别": {"类型": "发票", "发票号码": "0001112223", "金额合计": 800.0}},
                          {"图片": "单据-04.jpg", "识别": {"类型": "发票", "发票号码": "0001112223", "页码": "第3页/共3页"}}]) == []),
        ("370 清单标题 + 共3页，后面露出发票的票头票号 → 还是清单", page_record(4, "事件1-费用类", ["财政部监制", "票据号码：0001112223", "校验码：a12345", "开票日期：2026-01-11",
            "某医院患者费用汇总(2)", "费用日期：", "合计：800.00", "个人账户支付", "第3页 共3页"], 0.9, {"标题": ["财政部监制", "某医院患者费用汇总(2)"], "竖排": 0, "表格度": 0})["识别"]["类型"] == "费用清单"),
        ("353 同号发票金额差一点（认字读错）也算重复；差得多不算",
         _amount_close(126.0, 128.0) and _amount_close(1286.50, 1236.50) and not _amount_close(126.0, 860.0)),
        ("344 同一张发票在费用类和事故证明里各传一张：删事故证明那张、记要留的类别",
         [(d["图片"], d["同于"], d["同于类别"]) for d in find_duplicates(
             [{"图片": "单据-02.jpg", "类别": "事件1-事故证明", "md5": "a", "url": "u2"},
              {"图片": "单据-05.jpg", "类别": "事件1-费用类", "md5": "a", "url": "u5"}], [])] == [("单据-02.jpg", "单据-05.jpg", "事件1-费用类")]),
        ("338/339 大字：字号大的单据名排前面、机构名/宣传字/正文小字不算",
         big_lines([("某县人民医院", 200, 600, 20, 70), ("出院记录", 300, 500, 90, 140), ("宣传标语一行", 100, 700, 150, 180),
                    ("姓名", 50, 100, 300, 320), ("性别", 150, 200, 300, 320), ("年龄", 250, 300, 300, 320), ("科室", 350, 400, 300, 320),
                    ("入院日期", 450, 560, 330, 350), ("出院日期", 50, 160, 360, 380)], 1100) == ["出院记录"]),
        ("339 大字：诊断行、带数字/冒号的不算（0727「2 型糖尿病 3. 高血压病3级」、住址：）",
         big_lines([("2型糖尿病 3. 高血压病3级", 100, 700, 80, 130), ("住址：某某村", 100, 400, 140, 180), ("住院收费专用章", 100, 400, 190, 230),
                    ("姓名", 50, 100, 300, 320), ("性别", 150, 200, 300, 320), ("年龄", 250, 300, 300, 320), ("科室", 350, 400, 300, 320),
                    ("入院日期", 450, 560, 330, 350), ("出院日期", 50, 160, 360, 380)], 1100) == []),
        ("338 大字：行太少不判", big_lines([("出院记录", 0, 200, 0, 60), ("姓名", 0, 50, 100, 120)], 1100) == []),
        ("438 「出院证」「（出院记录）」分两行、括号里认错字 → 出院记录；只有出院证、正文里提到出院记录的还是出院证", [
            page_record(1, "医疗类", ["某某医院"] + t + ["姓名 某某", "出院诊断 某某"], 0.9, {"标题": ["某某医院", t[0]], "大字": [t[0]], "竖排": 0, "表格度": 0})["识别"]["类型"]
            for t in (["出院证", "（出院记录）"], ["出院证（出院记泉）"], ["出院证（出院记录）"], ["出院证"], ["出院证", "凭此证复印出院记录"])] == ["出院小结"] * 3 + ["出院证"] * 2),
        ("338/352 大字排前：大字是出院证、版面标题是宣传字 → 出院证",
         page_record(1, "医疗类", ["健康中国", "出院证", "姓名 某某", "诊断 某某"], 0.9, {"标题": ["健康中国"], "大字": ["出院证"], "竖排": 0, "表格度": 0})["识别"]["类型"] == "出院证"),
        ("版面：上方中间那行是标题", layout_of(["某县人民医院", "住院病案首页", "姓名", "性别"], [[[300, 20], [500, 20], [500, 50], [300, 50]], [[320, 60], [480, 60], [480, 90], [320, 90]], [[50, 300], [100, 300], [100, 320], [50, 320]], [[150, 300], [200, 300], [200, 320], [150, 320]]], 800, 1100)["标题"] == ["某县人民医院", "住院病案首页"]),
        ("版面：竖排多=图横着", layout_of(["门诊收费票据", "现金支付"], [[[10, 10], [40, 10], [40, 300], [10, 300]], [[60, 10], [90, 10], [90, 200], [60, 200]]], 800, 1100)["竖排"] == 1.0),
        ("续页：病案首页下一张认不出→病案首页续页；认出别的具体类型的不接", _link_demo() == ["病案首页", "病案首页", "检查报告", "发票", "费用清单", "门诊病历"]),
        ("续页：标了第1页的不接上一份", _link_demo(first_page=True)[2] == "检查报告"),
        ("续页：自己认出别的具体类型就不硬接（072 批注：检查报告接在医嘱单后面）", _link_demo2()[1] == "检查报告"),
        ("续页：入院记录后面笼统的住院病历页接成入院记录", _link_demo2()[3] == "入院记录"),
        ("续页：有陌生标题（耗材黏贴页）的不接", _link_demo2()[5] == "未识别"),
        ("打码：人名、证件、数字都盖掉，标题行留着", masked_lines(["某县人民医院门诊收费票据", "姓名张三 性别男", "张三 门诊号 12345",
                                                     "西药费 12.50", "备注：随便写写"], names=["张三"]) == ["某某医院门诊收费票据", "姓名某某", "某某门诊号99999", "西药费99.99", "备注：随便写写"]),
        ("打码：医院全名、住址行、单独人名行、小区名、科室名盖掉（101）", masked_lines(["某省某某大学第一附属医院", "某村八组12号", "王小明", "某某华庭", "科别：某某显微外科病区", "体温单"])
         == ["某某医院", "某处", "某某", "科别某某", "体温单"]),
        ("打码：第 6 行以后只留关键词", masked_lines([""] * 6 + ["随便一行", "检验者：王某某 核对者：李某 检验日期 2026"]) == ["…检验…"]),
        ("打码：检验者/核对者后面的名字盖掉", masked_lines(["检验者：王小明核对者：李四"]) == ["检验者某某"] and masked_lines(["报告医生：王小明"]) == ["报告医生某某"]),
        ("姓名", f.get("姓名") == "张三"),
        ("性别", f.get("性别") == "男"),
        ("出生日期补零", f.get("出生日期") == "1990-01-01"),
        ("住址跨行拼接", f.get("住址") == "河南省洛阳市偃师区某村1号"),
        ("身份证号校验通过才收", f.get("身份证号") == "110101199001010015" and "身份证号" not in parse_id_card(["110101199001010018"])),
        ("校验码 X 大写", id_checksum_ok("11010519491231002x")),
        ("245 内容键：人像面按号码、国徽面按期限、户口本页按号码", content_key("姓名 某某 公民身份号码 110101199001010015", "身份证") == "身份证人像面|110101199001010015"
         and content_key("签发机关 某县公安局 有效期限 2016.01.01-2026.01.01", "身份证") == "身份证国徽面|20160101|20260101"
         and content_key("常住人口登记卡 公民身份号码 110101199001010015", "户口本") == "户口本|110101199001010015"),
        ("246 户口本页（就算被认成身份证/未识别）不进身份证分组", content_key("常住人口登记卡 姓名 某某 籍贯 某县 公民身份号码 110101199001010015", "身份证") == ""
         and content_key("姓名 某某 婚姻 未婚 公民身份号码 110101199001010015", "未识别") == ""),
        ("245 同一张身份证拍三次 → 留最清楚的，删两张", [d["图片"] for d in find_duplicates(
            [{"图片": "身份证明-0%d.jpg" % i, "md5": str(i), "url": "u%d" % i, "内容键": "身份证人像面|X", "清晰分": sc} for i, sc in ((3, .9), (5, .97), (9, .8))], [])] == ["身份证明-03.jpg", "身份证明-09.jpg"]),
        ("287 合计/小计按位置读（标签同一行右边，整数也算）", row_amounts([("项目", 10, 60, 10, 20), ("小计", 10, 40, 880, 900), ("医生：", 10, 50, 905, 920), ("99", 500, 530, 882, 898),
            ("合计", 10, 40, 910, 930), ("123.50", 480, 540, 912, 928)], r"合\s*计|总\s*计|合计金额") == [123.5]
         and row_amounts([("小计", 10, 40, 880, 900), ("99", 500, 530, 882, 898)], r"小\s*计") == [99.0]
         and row_amounts([("小计", 10, 40, 880, 900), ("101202", 500, 560, 882, 898)], r"小\s*计") == [1012.02]),
        ("287 页头印着「门诊清单」的是新一张，不接成上一张续页", [x["识别"].get("续页") for x in link_continuations([
            dict(page_record(6, "事件1-费用类", ["某某医院", "门诊清单", "项目 单价 金额", "西药 12.00 36.00"], .95), 序号=6),
            dict(page_record(7, "事件1-费用类", ["某某医院", "门诊清单", "项目 单价 金额", "检查 50.00 50.00"], .95), 序号=7)])] == [None, None]),
        ("279 金额列往下加（小计那行不加）", money_column_sum([("项目名称", 10, 60, 10, 20), ("单价", 100, 130, 10, 20), ("金额", 200, 230, 10, 20),
            ("西药", 10, 60, 30, 40), ("3.00", 100, 130, 30, 40), ("12.50", 198, 232, 30, 40),
            ("检查", 10, 60, 50, 60), ("5.00", 100, 130, 50, 60), ("100.00", 196, 234, 50, 60),
            ("小计", 10, 60, 70, 80), ("112.50", 196, 234, 70, 80)]) == 112.5 and money_column_sum([("单价", 1, 2, 1, 2)]) is None),
        ("285 被接成没印页码那份续页的第2、3页/共3页，改接回印着第1页/共3页的那份（0736）", [x["识别"]["类型"] for x in link_continuations([
            dict(page_record(8, "事件1-病历类", ["出院记录", "出院诊断"], .95, {"标题": ["出院记录"], "竖排": 0, "表格度": 0}), 序号=8),
            dict(page_record(9, "事件1-病历类", ["打印人 姓名 中医望闻切诊", "第2页/共3页"], .95), 序号=9),
            dict(page_record(10, "事件1-病历类", ["处方 黄芪桂枝五物汤加减 针灸取穴", "第3页/共3页"], .95), 序号=10),
            dict(page_record(11, "事件1-病历类", ["入院记录", "第1页/共3页"], .95, {"标题": ["入院记录"], "竖排": 0, "表格度": 0}), 序号=11)])] == ["出院小结", "入院记录", "入院记录", "入院记录"]),
        ("283 自带表头、没印第2页的清单页是新的一张，不接成上一张的续页（0738）", [x["识别"].get("续页") for x in link_continuations([
            dict(page_record(6, "事件1-费用类", ["门诊清单", "项目名称 单价 数量 金额", "西药 12.00 3 36.00", "合计 36.00"], .95), 序号=6),
            dict(page_record(7, "事件1-费用类", ["门诊清单", "项目名称 单价 数量 金额", "检查 50.00 1 50.00", "合计 50.00"], .95), 序号=7),
            dict(page_record(8, "事件1-费用类", ["葡萄糖 5.00 2 10.00", "氯化钠 4.50 2 9.00", "输液器 3.00 2 6.00", "第2页/共2页"], .95), 序号=8)])] == [None, None, True]),
        ("281 共N页对不上不接续页；第2、3页排在第1页前面也接回那份（0736 入院记录）", [x["识别"]["类型"] for x in link_continuations([
            dict(page_record(8, "事件1-病历类", ["出院记录", "出院诊断", "第1页/共1页"], .95), 序号=8),
            dict(page_record(9, "事件1-病历类", ["主诉 现病史", "第2页/共3页"], .95), 序号=9),
            dict(page_record(10, "事件1-病历类", ["体格检查", "第3页/共3页"], .95), 序号=10),
            dict(page_record(11, "事件1-病历类", ["入院记录", "第1页/共3页"], .95), 序号=11)])] == ["出院小结", "入院记录", "入院记录", "入院记录"]),
        ("279 认不出、没几个金额的页不接成清单续页", [x["识别"]["类型"] for x in link_continuations([
            dict(page_record(1, "事件1-费用类", ["项目名称 规格 单价 数量 金额", "西药费 12.00 3 36.00", "葡萄糖 5.00 2 10.00", "第1页/共1页"], .95), 序号=1),
            dict(page_record(2, "事件1-费用类", ["出院诊断", "住院天数", "主管医生"], .95), 序号=2)])][1] != "费用清单"),
        ("272 发票后面印着第2页的页不接成发票续页（0729 单据-03）", [x["识别"]["类型"] for x in link_continuations([
            dict(page_record(1, "事件1-费用类", ["河南省医疗住院收费票据（电子）", "票据代码 41060123", "交款人 某某", "票据号码 0012345678"], .95), 序号=1),
            dict(page_record(2, "事件1-费用类", ["某某医院出院病人", "姓名 某某", "第2页/共2页"], .95), 序号=2)])][1] != "发票"),
        ("268 认不出类型、但有票头票号的页不接成清单续页；有清单表头的末页不判发票", [x["识别"]["类型"] for x in link_continuations([
            dict(page_record(1, "事件1-费用类", ["项目名称 规格 单价 数量 金额", "西药费 12.00 3 36.00", "第1页/共2页"], .95), 序号=1),
            dict(page_record(2, "事件1-费用类", ["某某医院", "票据代码 41060123", "交款人 某某", "票据号码 0012345678"], .95), 序号=2)])] == ["费用清单", "发票"]
         and page_record(3, "事件1-费用类", ["国家编码 项目名称 规格 单价 数量", "第2页/共2页", "统筹基金支付 800.00", "个人账户支付 100.00", "现金支付 334.56"], .95)["识别"]["类型"] == "费用清单"),
        ("402 发票和清单拍在一张图上：找得到票面那块；只有发票、或只带进清单一角（0852）的不拆", (lambda ls, lst: [bool(combo_box(
            [t for t, *_ in x], [[(l, y), (l + 200, y), (l + 200, y + 20), (l, y + 20)] for _, l, y in x], 1000, 1400)) for x in (ls + lst, ls, ls + lst[-1:])])(
            [("票据代码：1", 50, 50), ("票据号码：2", 600, 50), ("开票日期：3", 600, 80), ("金额合计（大写）", 50, 400), ("现金支付：1.00", 50, 450), ("收款单位（章）", 50, 500)],
            [("费用清单", 300, 700)] + [("药%d 单价 %d.00" % (i, i), 100, 750 + 30 * i) for i in range(6)]) == [True, False, False]),
        ("402 图上还带着清单的那张不当重复删，删另一张", [d["图片"] for d in find_duplicates(
            [{"图片": "单据-01.jpg", "md5": "a", "清晰分": .97}, {"图片": "单据-02.jpg", "md5": "b", "清晰分": .90}],
            [{"图片": "单据-01.jpg", "识别": dict(F401)}, {"图片": "单据-02.jpg", "识别": dict(F401, 兼清单={"类型": "费用清单"})}])] == ["单据-01.jpg"]),
        ("401 同一张票拍两次、第二张边上拍进一截清单（0852）→ 删那张；清单盖着半张发票的、有一个金额不一样的不删", [[d["图片"] for d in find_duplicates(
            [{"图片": "单据-01.jpg", "md5": "a", "清晰分": .97}, {"图片": "单据-02.jpg", "md5": "b", "清晰分": .95}],
            [{"图片": "单据-01.jpg", "识别": dict(F401)}, {"图片": "单据-02.jpg", "识别": dict(F401, 票清证据=[8, 2], 页码="第1页/共3页", **x)}])]
            for x in ({}, {"清单表头": True}, {"现金支付": 231.0})] == [["单据-02.jpg"], [], []]),
        ("267 同一张发票两次票号差一位、金额一样 → 删一张；金额不一样不删", [d["图片"] for d in find_duplicates(
            [{"图片": "单据-0%d.jpg" % i, "md5": str(i), "url": "u%d" % i, "清晰分": sc} for i, sc in ((2, .95), (5, .9))],
            [{"图片": "单据-02.jpg", "识别": {"类型": "发票", "发票号码": "0012345678", "金额合计": 1234.5, "指纹": ["20261120"]}},
             {"图片": "单据-05.jpg", "识别": {"类型": "发票", "发票号码": "0012345673", "金额合计": 1234.5, "指纹": ["20261120"]}}])] == ["单据-05.jpg"]
         # 315：一张没读到票号、金额日期住院号都一样 → 同一张（0700）
         and [d["图片"] for d in find_duplicates([{"图片": "单据-01.jpg", "md5": "a", "清晰分": .95}, {"图片": "单据-03.jpg", "md5": "b", "清晰分": .9}],
            [{"图片": "单据-01.jpg", "识别": {"类型": "发票", "发票号码": "0001234567", "金额合计": 5809.42, "指纹": ["20261123", "住院:9900000001"]}},
             {"图片": "单据-03.jpg", "识别": {"类型": "发票", "金额合计": 5809.42, "指纹": ["20261123", "住院:9900000001"]}}])] == ["单据-03.jpg"]
         # 315：连号、金额一样、日期不一样 → 是几张票（0712 疫苗五针各 126）
         and find_duplicates([{"图片": "单据-02.jpg", "md5": "a"}, {"图片": "单据-05.jpg", "md5": "b"}],
            [{"图片": "单据-02.jpg", "识别": {"类型": "发票", "发票号码": "0001230041", "金额合计": 126.0, "指纹": ["20261117"]}},
             {"图片": "单据-05.jpg", "识别": {"类型": "发票", "发票号码": "0001230061", "金额合计": 126.0, "指纹": ["20261213"]}}]) == []
         and find_duplicates([{"图片": "单据-02.jpg", "md5": "a"}, {"图片": "单据-05.jpg", "md5": "b"}],
            [{"图片": "单据-02.jpg", "识别": {"类型": "发票", "发票号码": "0012345678", "金额合计": 1234.5}},
             {"图片": "单据-05.jpg", "识别": {"类型": "发票", "发票号码": "0012345673", "金额合计": 99.0}}]) == []),
        ("正面判定", is_front(lines) and not is_front(["中华人民共和国", "居民身份证", "签发机关"])),
        ("只取身份证明类、补全地址", urls == ["https://core.example/download/api/v1/download/file?objectKey=a", "https://x/b"]),
        ("缺字段不臆造", parse_id_card(["性别女"]) == {"性别": "女"}),
        ("姓名标签认丢时按名字原样出现兜底", parse_id_card(["张三", "性别男"], "张三").get("姓名") == "张三"),
        ("证件上没这个名字就不顶替", "姓名" not in parse_id_card(["居民身份证", "性别男"], "张三")),
        ("单据页：发票带金额进发票明细", invoices_from([page_record(1, "事件1-费用类", ["医疗收费票据", "票据号码：0012345678", "(小写)88.00", "现金支付：88.00"], 0.97)])[0]["现金支付"] == 88.0),
        ("单据页：低可信度记看不清", page_record(2, "事件1-事故证明", ["诊断证明书", "某某某某某某某某某某某某某某某某某某"], 0.6)["识别"]["清晰"] is False),
        ("单据页带本地字数（去空白）", page_record(6, "事件1-事故证明", ["诊断 证明书", "某某"], 0.6)["本地字数"] == 7),
        ("病历页带受伤经过", page_record(3, "事件1-事故证明", ["入院记录", "主诉：骑电动车摔伤致左腿疼痛2小时"], 0.95)["识别"]["事故经过"] == "交通"),
        ("户口本页带孙辈标记", page_record(4, "身份证明类", ["常住人口登记卡", "户主或与户主关系 孙子"], 0.95)["识别"]["孙辈"] is True),
        ("没标题的户口本页（未识别）也带孙辈标记（102 批注 0543/0547）", page_record(5, "身份证明类", ["姓名 某某", "户主或与户主关系", "性别 男", "孙"], 0.95)["识别"].get("孙辈") is True),
        ("病历页不带孙辈标记", "孙辈" not in page_record(6, "病历类", ["入院记录 住院号 9 主诉 摔伤 孙子陪同"], 0.95)["识别"]),
        ("住院发票带住院标记和统筹", invoices_from([page_record(5, "费用", ["住院收费票据", "现金支付：10.00", "个人账户支付：0", "医保统筹基金支付：90.00"], 0.95)])[0]["统筹支付"] == 90.0),
        ("单据类别挑费用/事故，不挑身份证明", [c for c, _ in doc_image_urls(bundle, "https://h")] == ["事件1-费用类"]),
        ("出生标签认丢也能取日期", parse_id_card(["1990年1月1日"]).get("出生日期") == "1990-01-01"),
        ("二维码：逗号分隔认出金额日期号码", parse_qr("01,41060122,0012345678,128.50,20261120,abc123") == {"金额": 128.5, "开票日期": "2026-11-20", "票据号码": "0012345678"}),
        ("二维码：网址参数也能认", parse_qr("https://pjcy.example.cn/check?code=41060122&no=0012345678&money=66.00&date=2026-11-02").get("金额") == 66.0),
        ("二维码：多个金额不猜", "金额" not in parse_qr("1,10.00,20.00,20261101")),
        ("121：票号只给位数和尾4位", number_shape("24442000000012345678") == "20位 尾5678" and number_shape("") == "没抠到"),
        ("121：全电发票二维码 20 位票号", parse_qr("01,32,,24442000000012345678,100.00,20261120,,B6A1") == {"金额": 100.0, "开票日期": "2026-11-20", "票据号码": "24442000000012345678"}),
        ("二维码：河南财政票据查验链接", parse_qr("http://fs.hncz.gov.cn:8094//EivcCheckH5?payer=张三&ivccode=41060122&ivcno=0195943003&ckno=ab12cd") == {"票据号码": "0195943003", "票据代码": "41060122", "校验码": "ab12cd", "查验链接": "http://fs.hncz.gov.cn:8094//EivcCheckH5?payer=张三&ivccode=41060122&ivcno=0195943003&ckno=ab12cd"}),
        ("二维码票号覆盖认错的票号并标出", apply_qr({"类型": "发票", "发票号码": "0195943008"}, "http://fs.hncz.gov.cn:8094//EivcCheckH5?payer=x&ivccode=1&ivcno=0195943003&ckno=c").get("票号不一致") == "认字 0195943008 / 二维码 0195943003"),
        ("二维码补上认字没抠到的金额", apply_qr({"类型": "发票"}, "01,41060122,0012345678,88.00,20261120")["金额来源"] == "二维码"),
        ("120：金额行数字换9、大写换某、人名打码", amount_lines(["某医院收费票据", "金额合计（大写）壹佰贰拾元整", "现金支付", "¥120.00", "收款人：张三", "西药费"])
                                     == ["1:金额合计（大写）某某某某某某", "2:现金支付", "3:¥999.99"]),
        ("二维码与认字对不上要标出", "金额不一致" in apply_qr({"类型": "发票", "金额合计": 80.0}, "01,41060122,0012345678,88.00,20261120")),
        ("解不出二维码不报错", qr_decode(b"not an image") == ""),
        ("419：检查申请单记总金额；检查报告记日期、是不是化验单", (lambda a, b, c: [a.get("申请单金额"), b.get("页日期"), b.get("化验单"), c.get("化验单")] == [120.0, ["20260102"], False, True])(*(
            page_record(1, "事件1-事故证明", ls, .95, {"标题": ls[:1], "大字": ls[1:2], "竖排": 0, "表格度": .2})["识别"] for ls in (
                ["某某医院", "检查申请单", "检查项目/部位", "腰椎平扫（1）", "[0.8]", "120.00元", "总金额：120.00", "申请医师："],
                ["某某医院", "MR诊断报告单", "检查时间：2026-01-02 20:07:53", "影像表现：", "印象："],
                ["某某医院", "检验报告单", "采样时间 2026-01-02 08:01", "参考范围", "标本种类：血清"])))),
        ("418：清单末页上面露出别的纸的「出院记录」→ 还是清单；真出院记录不动", [page_record(1, "事件1-费用类", ls, .95, {"标题": ["出院记录"], "大字": ["出院记录"], "竖排": 0, "表格度": .6})["识别"]["类型"] for ls in (
            ["出院记录", "性别：某 年龄：某", "住院次数：1", "床号：某", "某某科", "姓名：某某", "H00某某县人民医院出院病人费用汇总单", "统计时间：2026/01/02", "国家编码 项目名称 规格 单价 单位 数量 金额",
             "材料费", "采血容器 0.32 支 1 0.32", "输液器 1.50 支 2 3.00", "治疗费", "测定 200.00 次 1 200.00", "化验费", "核酸检测 14.00 人次 1 14.00", "总金额：", "217.32"],
            ["出院记录", "姓名：某某", "入院情况：某症状", "出院诊断：某病", "出院医嘱：注意休息"])] == ["费用清单", "出院小结"]),
        ("367：没读到标题的出院记录，学出来的能认出；身份证明类的页不许改", _learned_demo()),
    ]
    passed = 0
    for name, ok in checks:
        print(("  ✓ " if ok else "  ✗ ") + name)
        passed += bool(ok)
    print("\n自测：%d/%d 通过" % (passed, len(checks)))
    return 0 if passed == len(checks) else 1


# 066：用户批注图片类型时，把这张图认出的字打码后随复核推给 Claude（仓库公开，只留认类型用得上的行）
NO_TEXT_TYPES = ("身份证", "户口本", "出生证明", "银行卡", "申请声明类", "情况说明")   # 这几类满纸都是个人信息，一个字都不发
TYPE_HINTS = ("理赔申请", "声明", "情况说明", "出生医学证明", "分割单", "病案首页", "常住人口", "户口", "户主", "居民身份证",
              "银联", "借记卡", "结算", "票据", "发票", "医疗收费", "医嘱", "费用", "明细", "清单", "项目", "单价", "数量", "规格",
              "诊断", "证明", "出院", "入院", "门诊", "急诊", "病历", "病程", "报告", "检查", "检验", "住院", "床号", "事故",
              "受伤", "狂犬", "疫苗", "免疫球蛋白", "合计", "小计", "小票", "缴费", "收费", "处方", "医院", "卫生院", "卫生室", "中心")
PII_HINTS = ("姓名", "患者", "病人", "身份证", "证件", "电话", "手机", "住址", "地址", "联系人", "卡号", "账号", "医保编号",
             "个人编号", "社保", "参保人", "收款人", "复核", "开票人", "经办", "医师", "医生", "签名", "交款人", "缴款人", "付款人",
             "检验者", "检验人", "核对者", "审核者", "审核人", "报告者", "操作者", "录入", "护士", "技师", "送检",
             "科别", "科室")   # 101：科室名常带院内品牌字，能反查医院
_HOSP_NAME = re.compile(r"[\u4e00-\u9fa5（）()]{2,20}?(医院|卫生院|卫生室|诊所|保健院)")   # 101：医院全名换成「某某医院」（仓库公开，红线不带医院名）
_ADDR = re.compile(r"(村|组|路|街|巷|小区|镇|乡|苑|庭|园).*\d+(号|栋|单元|室)|\d+(号|栋|单元|室).*(村|组|路|街|巷|小区)")
_PLACE_END = ("庭", "苑", "园", "小区", "村", "镇", "乡")


def masked_lines(lines, names=()):
    """前 6 行（标题区）打码后留整行；后面的行只留认类型用的关键词（072：整行留会漏医生/检验员名字）。"""
    out = []
    for i, raw in enumerate(lines):
        line = re.sub(r"\s+", "", str(raw))
        if not line:
            continue
        if i >= 6:
            keys = [k for k in TYPE_HINTS if k in line]
            if keys:
                item = "…" + "、".join(keys[:4]) + "…"
                if item not in out:
                    out.append(item)
            continue
        for name in names:
            if name and len(name) >= 2:
                line = line.replace(name, "某某")
        line = _HOSP_NAME.sub(lambda m: "某某" + m.group(1), line)
        if _ADDR.search(line):
            line = "某处"   # 101：12-03 有页标题区第一行是病人住址
        elif re.fullmatch(r"[\u4e00-\u9fa5]+", line) and not 单据规则.DOC_TITLE.search(line) and not any(k in line for k in TYPE_HINTS) \
                and (len(line) <= 3 or (len(line) <= 8 and line.endswith(_PLACE_END))):
            line = "某某"   # 101：单独一行两三个字多半是人名（医生/护士签字），带小区村镇结尾的是地名
        hit = next((k for k in PII_HINTS if k in line), None)
        if hit:
            line = line[:line.index(hit) + len(hit)] + "某某"   # 标签留着，后面的内容不要
        m = re.search(r"(者|人|医生|医师|护士|员|签名|签字)[:：]", line)   # 072：检验者：xx、核对者：xx、检验人：xx
        if m:
            line = line[:m.end()] + "某某"
        line = re.sub(r"\d", "9", line)[:40]
        if line not in out:
            out.append(line)
    return out[:30]


def page_text(image_path, names=()):
    data = Path(image_path).read_bytes()
    lines, score = ocr_page(make_engine(), data, MAX_SIDE)
    kind = 单据规则.classify("\n".join(lines))
    return {"机器类型": kind, "可信度": round(score, 3), "行": [] if kind in NO_TEXT_TYPES else masked_lines(lines, names)}


_AMT_KEYS = ("支付", "账户", "统筹", "合计", "小写", "大写", "自付", "自费", "金额", "现金", "¥", "￥", "基金", "医保", "报销")
_CN_NUM = re.compile(r"[零壹贰叁肆伍陆柒捌玖拾佰仟萬万亿圆元角分整]")


def amount_lines(lines, names=()):
    """120：发票金额没抠到时拆因用——只留带金额标签的行和纯数字行（带行号看排版），数字全换 9、大写金额换「某」。"""
    out = []
    for i, raw in enumerate(lines):
        line = re.sub(r"\s+", "", str(raw))
        if not line:
            continue
        if any(k in line for k in _AMT_KEYS) or re.fullmatch(r"[¥￥]?[0-9][0-9,.]*", line):
            if "大写" in line:
                line = line[:line.index("大写") + 2] + _CN_NUM.sub("某", line[line.index("大写") + 2:])
            m = masked_lines([line], names)
            if m:
                out.append("%d:%s" % (i, m[0]))
    return out[:60]


def page_amounts(image_path, names=()):
    data = Path(image_path).read_bytes()
    lines, score, _ = ocr_layout(make_engine(), data, MAX_SIDE)
    text = "\n".join(lines)
    got = 单据规则.invoice_fields(text)
    qr = qr_decode(data)
    return {"机器类型": 单据规则.classify(text), "可信度": round(score, 3), "行数": len(lines),
            "抠到的金额字段": [k for k in ("现金支付", "个人账户支付", "统筹支付", "自费", "按比例自付", "金额合计") if k in got],
            "二维码": ("解出、带金额" if parse_qr(qr).get("金额") else "解出、没金额") if qr else "没解出",
            # 121：票号空会在去重时整张被跳过，顺带看票号抠没抠到（只给位数和尾 4 位）
            "票号": number_shape(got.get("发票号码") or parse_qr(qr).get("票据号码") or ""),
            "票号来源": "认字" if got.get("发票号码") else ("二维码" if parse_qr(qr).get("票据号码") else ""),
            "票号标签": [k for k in ("发票号码", "票据号码", "据号码") if k in re.sub(r"\s", "", text)][:1],
            "金额行": amount_lines(lines, names)}


def number_shape(no):
    no = str(no or "")
    return "%d位 尾%s" % (len(no), no[-4:]) if no else "没抠到"


def redo_docs(case_dir):
    """067：老案子用已存在本机的图片（案件目录\影像\）重新认一遍，不联网、不打开案件。
    用新规则重出 单据识别-<号>.json 和 费用发票明细-<号>.json（别的脚本写的发票明细不覆盖），之后 -CompareOnly 重算即可。"""
    out = Path(case_dir)
    docs = sorted(out.glob("单据识别-*.json"), key=lambda f: f.stat().st_mtime)
    if not docs:
        print("NO_DOC_FILE")
        return 3
    case_no = docs[-1].stem.replace("单据识别-", "")
    old = json.loads(docs[-1].read_text(encoding="utf-8-sig"))
    pack = sorted(out.glob("接口包-*.json"), key=lambda f: f.stat().st_mtime)
    if pack:
        set_owner(json.loads(pack[-1].read_text(encoding="utf-8-sig")))
    engine = make_engine()
    started, pages, redone = time.time(), [], 0
    for p in old.get("逐页") or []:
        img = out / "影像" / str(p.get("图片") or "")
        if not p.get("图片") or not img.is_file():
            pages.append(p)
            continue
        data = img.read_bytes()
        if str(p.get("类别", "")).startswith("身份证明"):
            _, _, rec = id_page(engine, p.get("序号"), data, p.get("类别"))
        else:
            rec = doc_page(engine, p.get("序号"), p.get("类别") or "", data)
            save_upright(img, data, rec)
        rec["图片"] = p["图片"]
        pages.append(rec)
        redone += 1
    link_continuations(pages)
    spread_page_total(pages)   # 357
    cats = {p.get("图片"): p.get("类别", "") for p in pages}
    items = [dict(m, 类别=m["类别"] or cats.get(m["图片"], "")) for m in local_manifest(out)]
    by_page = {p.get("图片"): p for p in pages}
    for m in items:   # 245：重认时也算内容键/清晰分——单据页用刚认的结果，身份证照（不在逐页里）补认一遍
        p = by_page.get(m["图片"])
        if p and "识别" in p:
            r0 = p["识别"]
            m.update(内容键=content_key("", r0.get("类型"), r0), 清晰分=clear_score(p.get("可信度"), 0))
        elif m["图片"].startswith("身份证明"):
            try:
                lines, score = ocr_page(engine, (out / "影像" / m["图片"]).read_bytes())
                text = "\n".join(lines)
                m.update(内容键=content_key(text, 单据规则.classify(text)), 清晰分=clear_score(score, len(lines)))
            except Exception:
                pass
    write_manifest(out, pages, items)
    (out / ("单据识别-%s.json" % case_no)).write_text(json.dumps({
        "模型": "本地 RapidOCR + 单据规则（--redo 用本机图片重认）", "认字模型": dict(ENGINE_NOTE), "认图版本": recog_version(), "识别时间": datetime.now().isoformat(timespec="seconds"),
        "张数": len(pages), "用时秒": round(time.time() - started), "逐页": pages}, ensure_ascii=False, indent=2), encoding="utf-8")
    invoices = invoices_from([p for p in pages if "识别" in p])
    inv_file = out / ("费用发票明细-%s.json" % case_no)
    foreign = inv_file.is_file() and "影像" not in str(json.loads(inv_file.read_text(encoding="utf-8-sig")).get("来源", ""))
    if invoices and not foreign:
        inv_file.write_text(json.dumps({"来源": "影像识别.py（本地 OCR，--redo）", "发票": invoices}, ensure_ascii=False, indent=2), encoding="utf-8")
    kinds = {}
    for p in pages:
        k = (p.get("识别") or {}).get("类型", "失败")
        kinds[k] = kinds.get(k, 0) + 1
    print("REDO_OK=%s 重认=%d/%d 发票=%d 用时=%ds 类型=%s" % (case_no, redone, len(pages), len(invoices), time.time() - started, json.dumps(kinds, ensure_ascii=False)))
    return 0


def make_engine(model=None):
    """294：认字引擎只在这里建，各脚本都用它（原来五处各自 RapidOCR()）。
    model（或环境变量 CLAIM_OCR_MODEL）：空 = 现在的默认模型；v5 = PP-OCRv5 轻量版；v5server = PP-OCRv5 服务器版（更准更慢）。
    建不起来（版本太老、模型下不来）就退回默认，并在 ENGINE_NOTE 里记原因。"""
    # 354：用户 12-22「重任务白天不要做」——规定了 DSH 也会忘（12-21、12-22 两天白天各跑了 5 小时），锁进认字引擎：
    # 每天 08:00~18:00 只有 07初审-一键（值守跑新件，CLAIM_OCR_CALLER=一键）能认字；别的脚本（体检、逐页重认、手写的循环）一律拒绝，18:00 后照常
    import time as _t
    # 411：用户 12-24「不用放今晚了，最近年底没那么多案子，火力全开」——年底前白天也放行（夜跑.py 会给值守让路），2027-01-01 起自动恢复
    if _t.localtime().tm_year >= 2027 and 8 <= _t.localtime().tm_hour < 18 and os.environ.get("CLAIM_OCR_CALLER", "") != "一键":
        raise SystemExit("DAYTIME_BLOCK 白天 08:00~18:00 只有值守跑新件能认字；重认/体检/逐页认图请 18:00 以后再跑")
    from rapidocr import RapidOCR
    model = (model if model is not None else os.environ.get("CLAIM_OCR_MODEL", "")).strip().lower()
    ENGINE_NOTE.clear()
    ENGINE_NOTE["模型"] = "默认"
    # 327：认字别把电脑吃满（DSH 321：认图/全库体检占满 CPU 时，ego 浏览器页面卡死 15 秒 → 自动付款、初审采集 exit 1）——
    # 认字进程降到「低于正常」优先级，线程数最多用一半的核（CLAIM_OCR_THREADS 可改）
    # 330：DSH 327 实测——不声明签名时 GetCurrentProcess 的伪句柄被截断、设优先级返回 0 没生效；一半的核（16 逻辑核→8）≈ onnxruntime 默认，等于没限。
    # 改：声明签名、看返回值再记；线程默认 = 逻辑核 / 4（16 核→4：实测 3.6 核、单张 5.5 秒 vs 不限 6.6 核、4.7 秒）
    try:
        if os.name == "nt":
            import ctypes
            k32 = ctypes.windll.kernel32
            k32.GetCurrentProcess.restype = ctypes.c_void_p
            k32.SetPriorityClass.argtypes = [ctypes.c_void_p, ctypes.c_uint]
            k32.GetPriorityClass.argtypes = [ctypes.c_void_p]
            ok = k32.SetPriorityClass(k32.GetCurrentProcess(), 0x00004000)   # BELOW_NORMAL
            ENGINE_NOTE["优先级"] = "低于正常" if ok and k32.GetPriorityClass(k32.GetCurrentProcess()) == 0x00004000 else "没设上"
    except Exception as e:
        ENGINE_NOTE["优先级"] = "没设上：%s" % type(e).__name__
    threads = int(os.environ.get("CLAIM_OCR_THREADS") or max(1, (os.cpu_count() or 4) // 4))
    base = {"EngineConfig.onnxruntime.intra_op_num_threads": threads, "EngineConfig.onnxruntime.inter_op_num_threads": 1}
    if model == "v6m":   # 414：找字还用小号，认字换中号（73MB）
        try:
            from rapidocr import ModelType, OCRVersion
            eng = RapidOCR(params={**base, "Det.ocr_version": OCRVersion.PPOCRV6, "Rec.ocr_version": OCRVersion.PPOCRV6,
                                   "Det.model_type": ModelType.SMALL, "Rec.model_type": ModelType.MEDIUM})
            ENGINE_NOTE.update({"模型": "PP-OCRv6-medium", "线程": threads})
            return eng
        except Exception as e:
            ENGINE_NOTE["退回默认"] = "%s: %s" % (type(e).__name__, str(e)[:200])
    if model in ("v5", "v5server"):
        try:
            from rapidocr import ModelType, OCRVersion
            kind = ModelType.SERVER if model == "v5server" else ModelType.MOBILE
            eng = RapidOCR(params={**base, "Det.ocr_version": OCRVersion.PPOCRV5, "Rec.ocr_version": OCRVersion.PPOCRV5,
                                   "Det.model_type": kind, "Rec.model_type": kind})
            ENGINE_NOTE["模型"] = "PP-OCRv5-" + ("server" if model == "v5server" else "mobile")
            ENGINE_NOTE["线程"] = threads
            return eng
        except Exception as e:
            ENGINE_NOTE["退回默认"] = "%s: %s" % (type(e).__name__, str(e)[:200])
    try:
        eng = RapidOCR(params=base)
        ENGINE_NOTE["线程"] = threads
        return eng
    except Exception as e:
        ENGINE_NOTE["限线程失败"] = "%s: %s" % (type(e).__name__, str(e)[:200])
        return RapidOCR()


ENGINE_NOTE = {}


def recog_version():
    """280：认图代码的版本（影像识别.py + 单据规则.py 内容的指纹）。存进 单据识别-*.json；
    值守看到还在待办的案子是老版本认的，就重跑一遍（0731：老结果没有票号字段，删重复抓不到重复发票）。"""
    h = hashlib.md5()
    for f in (Path(__file__).resolve(), Path(__file__).resolve().parent / "单据规则.py", Path(__file__).resolve().parent / "认图模型.py", Path(__file__).resolve().parent / "清单金额.py"):
        try:
            h.update(f.read_bytes().replace(b"\r\n", b"\n"))
        except Exception:
            pass
    h.update(json.dumps(单据规则._rule_json("认图模型.json"), sort_keys=True).encode())   # 367：换模型也算新版本
    h.update(os.environ.get("CLAIM_OCR_MODEL", "").strip().lower().encode())   # 294：换认字模型也算新版本
    return h.hexdigest()[:10]


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    parser = argparse.ArgumentParser(description="07 初审：身份证影像识别")
    parser.add_argument("--input", help="接口包 JSON")
    parser.add_argument("--out", help="案件目录")
    parser.add_argument("--host", default="https://core.minshenglife.com", help="图片相对地址的前缀")
    parser.add_argument("--no-docs", action="store_true", help="只做身份证，不做单据")
    parser.add_argument("--card", action="store_true", help="452：只看银行卡照片上有没有卡号")
    parser.add_argument("--selftest", action="store_true")
    parser.add_argument("--page-text", help="066：只认这一张图，输出打码后的文字（JSON）")
    parser.add_argument("--names", default="", help="要打码的人名，逗号隔开")
    parser.add_argument("--amount-lines", help="120：只认这一张发票图，输出金额相关行的形状（数字换 9，JSON），查金额为啥没抠到")
    parser.add_argument("--redo", help="067：案件目录。用本机已存图片重认，不联网")
    parser.add_argument("--version", action="store_true", help="280：打印认图版本")
    args = parser.parse_args(argv)
    if args.version:
        print(recog_version())
        return 0
    if args.selftest:
        return selftest()
    if args.redo:
        return redo_docs(args.redo)
    if args.page_text:
        print(json.dumps(page_text(args.page_text, [n for n in args.names.split(",") if n]), ensure_ascii=False))
        return 0
    if args.amount_lines:
        print(json.dumps(page_amounts(args.amount_lines, [n for n in args.names.split(",") if n]), ensure_ascii=False))
        return 0
    if not args.input or not args.out:
        parser.error("需要 --input 和 --out")
    bundle = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
    if args.card:
        return run_card(bundle, args.out, args.host)
    return run(bundle, args.out, args.host, docs=not args.no_docs)


if __name__ == "__main__":
    raise SystemExit(main())
