# -*- coding: utf-8 -*-
"""376：费用清单没印页码（或没读到）时，看清单齐不齐——把每页明细的金额加起来，和发票合计比。
用户 12-23：「清单有 4 页，客户只传了 3 页、中间漏一页」。只按费用大类比，漏中间页常看不出来（西药费每页都有）：
拿真清单抽掉中间一页试 25 次：大类抓到 13 次、金额抓到 15 次、合用 16 次；39 份齐的一份没误报。
金额列怎么找：同一行里「单价 × 数量 = 金额」对得上的那一列。"""
import math
import re
import statistics as st

NUM = re.compile(r"^(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,4})?$")


def _upright(txts, boxes):
    """横着、斜着拍的先摆平。返回 [(字, 左, 右, 行高位置, 框高)]。"""
    d = lambda a, b: math.hypot(a[0] - b[0], a[1] - b[1])
    bs = [[(float(p[0]), float(p[1])) for p in b] for b in boxes]
    long_ = [b for t, b in zip(txts, bs) if len(str(t)) >= 4]
    if sum(abs(b[2][1] - b[0][1]) > 1.5 * abs(b[2][0] - b[0][0]) for b in long_) > len(long_) / 2:
        bs = [[(y, -x) for x, y in b] for b in bs]
        long_ = [b for t, b in zip(txts, bs) if len(str(t)) >= 4]
    ang = []
    for b in long_:
        p, q = max(((b[0], b[1]), (b[1], b[2])), key=lambda e: d(*e))
        ang.append((math.atan2(q[1] - p[1], q[0] - p[0]) + math.pi / 2) % math.pi - math.pi / 2)
    a = -st.median(ang) if ang else 0.0
    out = []
    for t, b in zip(txts, bs):
        xs = [x * math.cos(a) - y * math.sin(a) for x, y in b]
        ys = [x * math.sin(a) + y * math.cos(a) for x, y in b]
        out.append((str(t).strip(), min(xs), max(xs), sum(ys) / 4, max(ys) - min(ys)))
    return out


def _drop_subtotals(vals):
    """去掉等于前面连着几个之和的（小计、合计）；小计印在前面的倒着再试，去掉多的那次算。"""
    def once(seq):
        out = []
        for x in seq:
            s = 0
            for n, y in enumerate(reversed(out)):
                s += y
                if n and abs(s - x) < 0.02:
                    break
                if s > x + 0.02:
                    out.append(x)
                    break
            else:
                out.append(x)
        return out
    return min(once(vals), once(vals[::-1]), key=len)


def page_money(txts, boxes):
    """一页清单 → {明细: [每行金额], 存疑: [可能是大类小计、也可能是单独一大笔], 小计: [印着「小计」的金额]}；找不到金额列 → None。"""
    if boxes is None or len(boxes) != len(txts or []):
        return None
    items, money, nums = _upright(txts, boxes), [], []
    for t, x0, x1, y, h in items:
        s = t.replace("，", ",").replace(" ", "").strip("|¥￥:：")
        m = NUM.match(s)
        if m:
            v = float(m.group(1).replace(",", "") + (m.group(2) or ""))
            if 0 < v < 1e6:
                money.append((v, x0, x1, y, h, bool(m.group(2))))
                nums.append((v, x0, y))
        else:   # 「床位·日12」「36袋」这种和单位粘在一起的数量
            nums += [(float(q), x0, y) for q in re.findall(r"(?<![\d.*/])(\d{1,5}(?:\.\d{1,4})?)(?=$|[\u4e00-\u9fa5/])", s)[-2:]]
    if len(money) < 4:
        return None
    hh = st.median(c[4] for c in money)
    beside = lambda c: [v for v, x, y in nums if abs(y - c[3]) < 0.6 * hh and (x, y) != (c[1], c[3])]
    pairs = lambda r: [(a, b) for i, a in enumerate(r) for b in r[i + 1:] if a > 0 and b > 0]
    hit = {}
    for n, c in enumerate(money):
        w = [3 if a != 1 and b != 1 else 1 for a, b in pairs(beside(c)) if abs(a * b - c[0]) <= max(0.0101, 0.0008 * c[0])]
        if w:
            hit[n] = max(w)
    if not hit:
        return None
    decimals = sum(money[n][5] for n in hit) > 0.8 * len(hit)
    tol = max(1.5 * hh, 8)
    # 命中最多的那一列（左对齐、右对齐都试；一样多取靠右的），再沿列拟合一条线（照片有斜度）
    _, x, side = max((sum(w for m, w in hit.items() if abs(money[m][s] - money[n][s]) < 1.3 * tol) + money[n][2] / 1e6, money[n][s], s) for n in hit for s in (1, 2))
    pts = [(money[m][side], money[m][3]) for m in hit if abs(money[m][side] - x) < 1.5 * tol]
    slope = [(p[0] - q[0]) / (p[1] - q[1]) for i, p in enumerate(pts) for q in pts[:i] if abs(p[1] - q[1]) > 40] if len(pts) >= 4 else []
    k = st.median(slope) if slope else 0.0
    k = k if abs(k) < 0.25 else 0.0
    x = st.median(px - k * py for px, py in pts)
    labels = [(x1, y) for t, x0, x1, y, h in items if re.search("小计|合计|总计|累计|总额|费用总", t)]
    col = sorted((c[3], n) for n, c in enumerate(money) if abs(c[side] - x - k * c[3]) < tol and (n in hit or not any(abs(c[3] - y) < 0.6 * hh for _, y in labels)))
    vals = [money[n][0] for _, n in col]
    med, rows, doubt = st.median(vals) if vals else 0, [], []

    def is_sum(seq, v):
        s = 0
        for q in seq:
            s += q
            if s >= 0.97 * v:
                return s <= 1.03 * v
        return False
    for i, (_, n) in enumerate(col):
        v, near = money[n][0], beside(money[n])
        if n in hit:
            rows.append(v)
        elif not near and v > 3 * med:   # 这一行就一个数、又大：前后几行加起来就是它 → 大类小计，不要
            if not is_sum(vals[i + 1:], v) and not is_sum(vals[:i][::-1], v):
                doubt.append(v)
        elif decimals and not money[n][5] and v >= 100:   # 别的都带小数、就它没有：小数点丢了
            rows.append(round(v / 100, 2))
            doubt.append(v)
        else:
            real = [round(a * b, 2) for a, b in pairs(near) if any(abs(a * b * 10 ** e - v) <= 0.006 * v for e in (1, 2, 3))]
            rows.append(real[0] if real else v)
    subs = [float(m.group(1).replace(",", "")) for t, *_ in items for m in [re.search(r"小计[:：]?\s*([\d,]*\d(?:\.\d+)?)$", t)] if m]
    for x1, y in labels:
        right = [c for c in money if abs(c[3] - y) < 0.6 * hh and -hh < c[1] - x1 < 25 * hh]
        if right:
            subs.append(min(right, key=lambda c: c[1])[0])
    return {"明细": [round(v, 2) for v in _drop_subtotals(rows)], "存疑": doubt, "小计": subs}


def named_items(txts, boxes, categories=()):
    """387：外地发票票面上直接写着买了什么——「冻干人用狂犬病疫苗 1.00/瓶 98.00」「急诊诊查费(普通) 1.00/次 25.00」，不用再交清单（用户 12-23 批 0847）。
    找「数量/单位」（单位是瓶、次、盒这类，不是元）那几行，同一行上的名字都不是「西药费」这种大类 → 返回这些名字；有一行只写了大类就不算。"""
    if boxes is None or len(boxes) != len(txts or []):
        return []
    items, out = _upright(txts, boxes), []
    for t, x0, x1, y, h in items:
        if not re.fullmatch(r"\d+(\.\d+)?/(瓶|次|支|盒|片|粒|袋|部位|项|日|天|张|个|人次|针|剂|套|组|贴|包|付|剂次)", re.sub(r"\s", "", t)):
            continue
        names = [re.sub(r"\s", "", n) for n, *_, ny, _h in items if abs(ny - y) < 0.7 * h and len(re.findall(r"[\u4e00-\u9fa5]", n)) >= 3]
        names = [n for n in names if not re.sub(r"^\*.*\*", "", n) in categories and not re.search(r"项目名称|数量|金额|备注|自付|乙类|甲类|丙类", n)]
        if not names:
            return []
        out.append(max(names, key=len)[:20])
    return out


def complete(pages, total):
    """各页 page_money + 发票合计 → (齐 / 缺 / 看不准, 加出来多少)。
    明细或小计加起来 ≈ 票面（差 3% 以内）= 齐；每页都读到了、怎么加都不到票面八成 = 缺；其他看不准，不提示。"""
    ok = [p for p in pages if p]
    s = sum(v for p in ok for v in p["明细"] if v <= 1.001 * total)
    sub = sum(v for p in ok for v in p["小计"] if v <= 0.97 * total)
    if any(abs(x - total) <= 0.03 * total for x in (s, sub)):
        return "齐", total
    top = max(s + sum(v for p in ok for v in p["存疑"] if v <= 0.97 * total), sub)
    if len(ok) < len(pages) or any(len(p["明细"]) < 3 for p in ok):
        return "看不准", top
    return ("缺" if top < 0.8 * total else "看不准"), top


def self_test():
    # 假清单：单价、数量、金额三列；第 2 页带大类小计
    def fake(rows, extra=()):
        t, b = [], []
        for i, r in enumerate(rows):
            for j, v in enumerate(r):
                t.append(v)
                b.append([(100 + 200 * j, 30 * i), (160 + 200 * j, 30 * i), (160 + 200 * j, 30 * i + 20), (100 + 200 * j, 30 * i + 20)])
        return t, b
    p1 = fake([["甲药片剂", "2.50", "4", "10.00"], ["乙药注射液", "30.00", "2", "60.00"], ["丙项目测定", "5.00", "3", "15.00"], ["丁项目测定", "15.00", "1", "15.00"]])
    p2 = fake([["戊材料一套", "20.00", "2", "40.00"], ["己材料一套", "10.00", "5", "50.00"], ["庚材料一套", "3.00", "4", "12.00"], ["材料费", "小计", "", "102.00"]])
    turned = (p1[0], [[(-y, x) for x, y in b] for b in p1[1]])
    a, b = page_money(*p1), page_money(*p2)
    inv = fake([["西药费", "", "98.00"], ["冻干人用某某疫苗", "1.00/瓶", "98.00"], ["诊察费", "", "25.00"], ["急诊诊查费(普通)", "1.00/次", "25.00"]])
    only = fake([["检查费", "1/次", "300.00"], ["冻干人用某某疫苗", "1.00/瓶", "98.00"]])
    cat = ("西药费", "诊察费", "检查费")
    return [("387 发票上每一行都写明买了什么 → 算写明；有一行只写大类 → 不算", named_items(*inv, cat) == ["冻干人用某某疫苗", "急诊诊查费(普通)"] and named_items(*only, cat) == []),
            ("376 按 单价×数量=金额 找金额列，横着拍也行", a["明细"] == [10.0, 60.0, 15.0, 15.0] or sorted(a["明细"]) == [10.0, 15.0, 15.0, 60.0]),
            ("376 横着拍的和正着一样", sorted(page_money(*turned)["明细"]) == sorted(a["明细"])),
            ("376 小计不算进明细", sum(b["明细"]) == 102.0 and b["小计"] == [102.0]),
            ("376 齐 / 缺 / 有一页没读到就不说", [complete([a, b], 202.0)[0], complete([a], 202.0)[0], complete([a, None], 500.0)[0]] == ["齐", "缺", "看不准"])]


if __name__ == "__main__":
    bad = [n for n, ok in self_test() if not ok]
    print("清单金额 自测", "全过" if not bad else "没过：%s" % bad)
    raise SystemExit(1 if bad else 0)
