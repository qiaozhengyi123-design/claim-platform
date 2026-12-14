"""
自查.py（251）：一件案子跑完对比后，机器自己找「说不通」的地方——不用等用户批注才发现。
用户 12-14：希望问题系统自己查出来、改完自己验证（目标 99%），不要靠用户发现。

只读案件目录里的 单据识别-*.json / 对比结果.json，不读图、不碰内网。
用法：python 自查.py <案件目录> [--write]     （--write 写 案件目录\\自查.json）
      python 自查.py --selftest
输出：每条 {级别, 项, 说明}；级别 高=大概率认错/判错，中=要人看一眼。
"""
import json
import re
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

LOW_AFTER_TURN = 0.93      # 转正/倒置纠正后平均可信度低于这个 → 可能转错（0688 单据-03 转错后 0.919；转对的 0662 0.981、0606 0.952）
UNKNOWN_SHARE = 0.25       # 认不出类型的页超过四分之一
IMAGING_TITLE = re.compile(r"CT|MR|磁共振|核磁|DR|彩超|超声|心电图|病理")


def _latest(d, pattern):
    files = sorted(Path(d).glob(pattern), key=lambda p: p.stat().st_mtime)
    return files[-1] if files else None


def _load(p):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def _rules(res):
    return {r.get("编号"): r for r in (res or {}).get("规则") or [] if isinstance(r, dict)}


def check(pages, res):
    """pages：单据识别 逐页；res：对比结果。返回问题列表。"""
    out = []
    add = lambda lvl, item, why: out.append({"级别": lvl, "项": item, "说明": why})
    pages = [p for p in pages or [] if isinstance(p, dict)]
    recs = [(p.get("图片") or "第%s页" % p.get("序号"), p.get("识别") or {}, p) for p in pages]

    # ① 有页码却没认出类型（0688：清单第 1 页被转错后成了「未识别」）
    for name, r, _ in recs:
        if r.get("类型") in ("未识别", "空白页", None) and re.search(r"第\d+页", str(r.get("页码") or "")):
            add("高", "页码页没认出类型", "%s 印着「%s」却是「%s」，多半是清单/病历认错或转错" % (name, r.get("页码"), r.get("类型") or "空"))
    # ② 转过的页认字分低（可能转错方向）
    for name, r, p in recs:
        # 252：心电图这类字少的页转对了分数也只有 0.74~0.94（0679/0688 误报 4 条）——只在转完连类型都没认出来时才报
        if (r.get("转正") or r.get("倒置纠正")) and float(p.get("可信度") or 1) < LOW_AFTER_TURN and r.get("类型") in ("未识别", "空白页", None):
            add("高", "转正后认不清", "%s 转过方向（%s）后平均可信度 %.3f，可能转错了" % (
                name, "倒置纠正" if r.get("倒置纠正") else "转正方向 %s" % r.get("转正方向"), float(p.get("可信度") or 0)))
    # ⑨ 259：没见过的单据——标题不在类型表里（被兜底成未识别），或只靠正文关键词猜的类型（0721 处方笺被猜成门诊病历）
    for name, r, _ in recs:
        odd = str(r.get("陌生标题") or "")
        title = str(r.get("标题") or "")
        if odd:
            add("中", "没见过的标题", "%s 标题「%s」不在类型表里，现在是「%s」——可能是新单据类型，要补表" % (name, odd[:20], r.get("类型")))
        elif r.get("类型来源") == "正文" and r.get("类型") not in ("未识别", "空白页", None) and len(re.findall(r"[\u4e00-\u9fff]", title)) >= 3 \
                and re.search(r"(单|表|笺|证|书|记录|报告|凭证|卡)$", title) and r.get("类型") not in title:
            add("中", "标题和类型对不上", "%s 标题「%s」，却按正文猜成「%s」——看是不是没见过的类型" % (name, title[:20], r.get("类型")))
    # ③ 认不出的页太多
    if recs:
        unk = [n for n, r, _ in recs if r.get("类型") in ("未识别", None)]
        if len(unk) / len(recs) > UNKNOWN_SHARE:
            add("中", "认不出的页太多", "%d/%d 页没认出类型：%s" % (len(unk), len(recs), "、".join(unk[:8])))
    # ④ 有出院小结却没读到诊断（重疾按出院记录诊断判）
    rule = _rules(res)
    dc = [n for n, r, _ in recs if r.get("类型") == "出院小结"]
    if dc and not any(r.get("诊断") for _, r, _ in recs if r.get("类型") == "出院小结") and "C-材料-重疾" in rule:
        add("中", "出院小结没读到诊断", "申请重疾，出院小结 %s 都没抠到诊断" % "、".join(dc[:4]))
    # ⑤ 规则说缺检查，图里却有像检查报告的标题
    rz = rule.get("C-材料-重疾") or {}
    if rz.get("状态") == "待核" and "图里没找到" in str(rz.get("说明")):
        hits = ["%s「%s」" % (n, r.get("标题")) for n, r, _ in recs if IMAGING_TITLE.search(str(r.get("标题") or ""))]
        if hits:
            add("高", "说缺检查但有检查报告", "C-材料-重疾 说%s，可这些页标题像检查报告：%s——关键词可能没认到" % (
                re.search(r"缺 ([^；]+)", str(rz.get("说明"))).group(1) if re.search(r"缺 ([^；]+)", str(rz.get("说明"))) else "缺证据", "、".join(hits[:4])))
    # ⑥ 发票没认出金额
    for name, r, _ in recs:
        if r.get("类型") == "发票" and not r.get("金额合计"):
            add("中", "发票没认出金额", "%s 是发票但没抠到合计金额" % name)
    # ⑦ 清单的合计和所有发票对不上（单独一份清单金额对不上任何发票、几张加起来也不对）
    inv = [float(r.get("金额合计") or 0) for _, r, _ in recs if r.get("类型") == "发票" and r.get("金额合计")]
    for name, r, _ in recs:
        if r.get("类型") != "费用清单":
            continue   # 252：医保结算单等别的页也会记合计（0688 单据-02），只看清单
        for t in r.get("清单合计") or []:
            t = float(t)
            ok = any(abs(t - x) <= max(0.5, t * 0.005) for x in inv) or any(
                abs(t - sum(inv[i:j])) <= max(0.5, t * 0.005) for i in range(len(inv)) for j in range(i + 2, len(inv) + 1))
            if inv and not ok:
                add("中", "清单合计对不上发票", "%s 清单合计 %.2f，发票金额 %s 都对不上（可能认错金额/少传发票）" % (name, t, "、".join("%.2f" % x for x in inv)))
    # ⑧ 规则有缺项（数据没采到）
    miss = [k for k, v in rule.items() if v.get("状态") == "缺项"]
    if miss:
        add("中", "规则缺项", "这些规则缺数据没判：%s" % "、".join(miss[:8]))
    return out


def check_dir(case_dir):
    d = Path(case_dir)
    docs = _load(_latest(d, "单据识别-*.json") or d / "_无") or {}
    res = _load(d / "对比结果.json") or {}
    return check(docs.get("逐页"), res)


def selftest():
    pages = [
        {"图片": "单据-01.jpg", "可信度": 0.97, "识别": {"类型": "发票", "金额合计": 500}},
        {"图片": "单据-03.jpg", "可信度": 0.919, "识别": {"类型": "未识别", "页码": "第1页/共3页", "倒置纠正": True, "转正方向": 1}},
        {"图片": "单据-04.jpg", "可信度": 0.97, "识别": {"类型": "费用清单", "页码": "第3页/共3页", "清单合计": [480]}},
        {"图片": "单据-05.jpg", "可信度": 0.95, "识别": {"类型": "出院小结"}},
        {"图片": "单据-06.jpg", "可信度": 0.95, "识别": {"类型": "检查报告", "标题": "螺旋CT诊断报告单"}},
    ]
    res = {"规则": [{"编号": "C-材料-重疾", "状态": "待核", "说明": "…病种「脑中风后遗症」：缺 头颅CT/磁共振（图里没找到）"}]}
    items = {x["项"] for x in check(pages, res)}
    checks = [
        ("0688 那种：页码页没认出", "页码页没认出类型" in items),
        ("0688 那种：转正后认不清", "转正后认不清" in items),
        ("0679 那种：说缺 CT 但有 CT 报告", "说缺检查但有检查报告" in items),
        ("有出院小结没诊断", "出院小结没读到诊断" in items),
        ("清单合计对不上发票", "清单合计对不上发票" in items),
        ("医保结算单的合计不当清单比", not any(x["项"] == "清单合计对不上发票" for x in check(
            [{"图片": "a", "可信度": 0.97, "识别": {"类型": "发票", "金额合计": 5004.6}}, {"图片": "b", "可信度": 0.97, "识别": {"类型": "医保结算单", "清单合计": [3798.78]}}], {}))),
        ("252 心电图页转对了分数低但认出类型 → 不报", not check([{"图片": "e", "可信度": 0.80, "识别": {"类型": "检查报告", "转正": True, "转正方向": 2}}], {})),
        ("259 标题是处方笺却猜成门诊病历 → 报", any(x["项"] == "标题和类型对不上" for x in check([{"图片": "p", "可信度": 0.97, "识别": {"类型": "门诊病历", "类型来源": "正文", "标题": "某某医院处方笺"}}], {}))),
        ("正常的不报", check([{"图片": "a", "可信度": 0.97, "识别": {"类型": "发票", "金额合计": 100}},
                            {"图片": "b", "可信度": 0.97, "识别": {"类型": "费用清单", "页码": "第1页/共1页", "清单合计": [100]}}], {}) == []),
    ]
    bad = [n for n, ok in checks if not ok]
    for n, ok in checks:
        print(("✓ " if ok else "✗ ") + n)
    print("自测：%d/%d 通过" % (len(checks) - len(bad), len(checks)))
    return 1 if bad else 0


def main(argv):
    if "--selftest" in argv:
        return selftest()
    if not argv:
        print(__doc__)
        return 2
    items = check_dir(argv[0])
    if "--write" in argv:
        (Path(argv[0]) / "自查.json").write_text(json.dumps({"问题": items}, ensure_ascii=False, indent=2), encoding="utf-8")
    for x in items:
        print("SELF_%s %s：%s" % ({"高": "HIGH", "中": "MID"}.get(x["级别"], "MID"), x["项"], x["说明"]))
    print("SELF_DONE 高 %d 条、中 %d 条" % (sum(x["级别"] == "高" for x in items), sum(x["级别"] == "中" for x in items)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
