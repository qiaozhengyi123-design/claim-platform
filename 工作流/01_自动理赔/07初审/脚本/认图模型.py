#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""367：主脑逐页看了 1430 张真图标出类型，让程序从本地 OCR 的字里学出「哪些字凑在一起是哪种单据」。
用户 12-22：「你把你认的逻辑教给本地的 agent……怎么能矫正到和你直接认的结果最接近」。
权重在 规则/认图模型.json：字眼先打散成编号（查不回原文），只留至少 4 组不同案件都出现过的，没有客户信息。
用法：predict(认出来的每行字, 放大行) → (类型, 把握 0~1)；没有模型文件或字太少返回 ("", 0)。"""
import re
import zlib
from collections import Counter

N = 1 << 16   # 正文、大字各占一段编号
SURE, SURE_WEAK = 0.7, 0.5   # 把握到这个数才压过关键词规则：标题认出来的 / 没标题的。没见过的案件 1426 页实测：规则 86.8% → 合起来 95.4%
_M = None


def grams(lines, big):
    """每段字 → {编号: 权重}。数字一律当 0（金额、号码不学）。"""
    norm = lambda t: re.sub(r"\d", "0", re.sub(r"\s", "", str(t)))
    out = []
    for tag, text, top in (("正", " ".join(norm(t) for t in lines), 3), ("大", " ".join("^" + norm(t) + "$" for t in big), 4)):
        out.append(Counter(zlib.crc32((tag + text[i:i + n]).encode("utf-8")) % N for n in range(2, top + 1) for i in range(len(text) - n + 1)))
    return out


def vector(lines, big, idf):
    """tf 取对数 × idf，正文、大字各自归一。返回 (编号, 值)。"""
    import numpy as np
    ids, vals = [], []
    for k, c in enumerate(grams(lines, big)):
        i = np.fromiter(c.keys(), dtype=np.int64, count=len(c)) + k * N
        v = (1 + np.log(np.fromiter(c.values(), dtype=np.float64, count=len(c)))) * idf[i] if len(c) else np.zeros(0)
        keep = v > 0
        i, v = i[keep], v[keep]
        ids.append(i)
        vals.append(v / (np.linalg.norm(v) or 1.0))
    return np.concatenate(ids), np.concatenate(vals)


def load(d):
    import base64
    import numpy as np
    un = lambda s, t: np.frombuffer(zlib.decompress(base64.b64decode(s)), dtype=t)
    col = un(d["编号"], "<i4")
    idf = np.zeros(2 * N)
    idf[col] = un(d["idf"], "<f4")
    w = np.zeros((len(d["类型"]), 2 * N), dtype=np.float32)
    w[:, col] = un(d["权重"], "i1").reshape(len(d["类型"]), -1) * np.array(d["刻度"], dtype=np.float32)[:, None]
    return d["类型"], idf, w, np.array(d["截距"])


def predict(lines, big, model=None):
    global _M
    if model is None:
        if _M is None:
            import 单据规则
            d = 单据规则._rule_json("认图模型.json")
            _M = load(d) if d else ()
        model = _M
    if not model or len("".join(lines)) < 20:
        return "", 0.0
    import numpy as np
    kinds, idf, w, b = model
    i, v = vector(lines, big, idf)
    s = w[:, i] @ v + b
    p = np.exp(s - s.max())
    p /= p.sum()
    k = int(p.argmax())
    return kinds[k], float(p[k])
