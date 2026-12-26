"""
考分.py（439）：用户 12-25「立案台账已经发给你了，所有案子缺啥都写给你了」——拿台账备注当标准答案，给平台的结论打分。
  · 写了缺材料的：备注里缺的那几样，平台报的是不是同一样（报了别的不算对）。只算补件前的图，补全后的不算
  · 一次通过的：平台报了待核/命中 = 冤枉
  · 尾号单数 = 练习题（错的给主脑看图改规则），双数 = 考试题（只看分数，不看题），防止只会做见过的题
备注原文只在 私有\\ 里，这里出去的只有尾号、材料种类、规则编号。
用法：python 考分.py --selftest
"""
import re
import sys
from collections import Counter

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

# 材料种类：(备注里怎么写, 平台哪条规则没过算报对)
KINDS = {
    "清单": ("清单", r"C-材料-清单|C-单据-(缺页|清晰)"),
    "病历": ("病历|病例|入院|出院|首页|小结|手术记录|病程", r"C-材料-(病历|住院病历|出院记录)|C-单据-(缺页|清晰)"),
    "发票": ("发票", r"C-材料-发票|C-单据-(清晰|没认出)|R1$"),
    "医保结算": ("结算单|批单|分割单|报销", r"C-医保-"),
    "身份户口": ("户口|身份证|出生证明|关系证明|户主", r"C-材料-(身份|关系)|C-证件-|C-影像-|R4$|R6$"),
    "银行卡": ("银行卡|卡号", r"C-材料-银行卡"),
    "诊断检查": ("诊断证明|病理|活检|检查报告|报告单|CTA|造影|化验", r"C-材料-(检查报告|重疾|住院病历|病历)"),
    "事故": ("事故|认定书", r"C-材料-事故证明|C-医保-"),
}
# 冤不冤枉只看材料这几条；C-医院-1 考题里可能取不到理赔层医院，不算；交通事故、医保没报要打电话问、孙辈平台自己出情况说明，这几样按用户的规矩干净的案子也要提醒，不算冤枉（443/452）
OURS = re.compile(r"(?!.*（(?:按规矩提醒|平台已处理)）)(R1$|C-材料-|C-单据-|C-医保-|C-发票重复-)")


def want(note):
    """备注 → 缺哪几样。「户口本首页」不是病案首页。"""
    text = re.sub(r"户口本?\s*首页", "户口本", str(note or ""))
    text = re.sub(r"卡号(?:不存在|有误|错误|不对)", "", re.sub(r"发票(?:的?配用|对应的?|配套的?)(?=.{0,4}清单)", "", text))   # 467：「发票配用清单」缺的是清单；「卡号不存在」是银行退回来的，看图看不出来
    return [k for k, (words, _) in KINDS.items() if re.search(words, text)]


def mark(codes, note="", before=True):
    """codes = 没过的规则编号。返回 {"类", "得分", "缺的": {材料: 报没报}}；不能当考题的返回空。"""
    if not note:
        wrong = sorted({c for c in codes if OURS.match(c)})
        return {"类": "干净", "得分": "冤枉" if wrong else "对", **({"冤在": wrong} if wrong else {})}
    need = want(note)
    if not need or not before:
        return {}
    got = {k: any(re.match(KINDS[k][1], c) for c in codes) for k in need}
    return {"类": "缺材料", "缺的": got, "得分": "对" if all(got.values()) else "报了一部分" if any(got.values()) else "报了别的" if any(OURS.match(c) for c in codes) else "没报"}


RETIRED = set()   # 466：分数已经看过的老考试题（尾号），转成练习题给主脑看图；名单存在夜跑的进度里


def practice(tail):
    return str(tail)[-1:] in "13579" or str(tail)[-4:] in RETIRED


def total(papers):
    """{尾号: 含 mark 结果的字典} → 练习、考试两张成绩单；错题尾号只列练习的。"""
    out = {}
    group = lambda t: 2 if t in RETIRED else int(practice(t))
    for name, mine in (("考试题（双数尾号，主脑不看图）", 0), ("练习题（单数尾号）", 1)) + ((("老考试题（分数看过了，转成练习题）", 2),) if RETIRED else ()):
        ps = {t: p for t, p in papers.items() if p.get("得分") and group(t) == mine}
        bad, ok = ({t: p for t, p in ps.items() if p["类"] == k} for k in ("缺材料", "干净"))
        each = {k: [sum(p["缺的"].get(k) is True for p in bad.values()), sum(k in p["缺的"] for p in bad.values())] for k in KINDS}
        out[name] = {"缺材料": {"件数": len(bad), **Counter(p["得分"] for p in bad.values())}, "各样材料 报对/共": {k: "%d/%d" % tuple(v) for k, v in each.items() if v[1]},
                     "干净": {"件数": len(ok), **Counter(p["得分"] for p in ok.values())}, "冤在哪条": dict(Counter(c for p in ok.values() for c in p.get("冤在") or []).most_common())}
        cards = [(p["卡"], "银行卡" in p.get("缺的", {})) for p in ps.values() if (p.get("卡") or [0])[0]]
        if cards:   # 452：试认，还不当规则
            out[name]["银行卡号面试认"] = {"缺卡号面的，认出没有卡号": "%d/%d" % (sum(not c[1] for c, w in cards if w), sum(w for _, w in cards)),
                                    "别的案子，认出有卡号": "%d/%d" % (sum(bool(c[1]) for c, w in cards if not w), sum(not w for _, w in cards))}
            # 460：两种说法各报对几件、冤枉几件——一张有卡号的都没有；同时还看见背面的字
            hit = lambda f: "报对 %d/%d，冤枉 %d/%d" % (sum(f(c) for c, w in cards if w), sum(w for _, w in cards), sum(f(c) for c, w in cards if not w), sum(not w for _, w in cards))
            looks = [x for p in ps.values() for x in p.get("卡样") or []]
            # 464：读到过 8 位以上的数字，多半是有卡号、只是没读全 → 不报
            half = lambda p: max([n for x in p.get("卡样") or [] for n in x.get("数字段") or []] or [0]) >= 8
            pick = lambda lack: [p for p in ps.values() if (p.get("卡") or [0])[0] and ("银行卡" in p.get("缺的", {})) == lack]
            bare = lambda qs: "%d/%d" % (sum(not p["卡"][1] and not half(p) for p in qs), len(qs))
            shape = lambda p: [{k: v for k, v in x.items() if k != "有卡号"} for x in p["卡样"]]
            out[name]["银行卡号面试认"].update({"没卡号、也没读到 8 位以上数字才报": "报对 %s，冤枉 %s" % (bare(pick(True)), bare(pick(False))),
                                         "真缺卡号面的样子": [shape(p) for p in pick(True) if p.get("卡样")][:30]})
            out[name]["银行卡号面试认"].update({"没卡号就报": hit(lambda c: not c[1]), "没卡号又有背面的字才报": hit(lambda c: not c[1] and len(c) > 2 and c[2] > 0),
                                         "怎么认出来的": dict(Counter(x.get("怎么认的") for x in looks if x.get("有卡号")).most_common()),
                                         "没缺却没认出的样子": [[{k: v for k, v in x.items() if k != "有卡号"} for x in p["卡样"]] for p in ps.values() if (p.get("卡") or [0, 1])[0] and not p["卡"][1] and p.get("卡样") and "银行卡" not in p.get("缺的", {})][:30]})
        if mine:
            out[name]["错题"] = {k: sorted(t for t, p in ps.items() if p["得分"] == k) for k in ("没报", "报了别的", "报了一部分", "冤枉")}
    return out


def selftest():
    checks = [
        ("备注认得出缺哪几样", [want(x) for x in ("缺少门诊费用清单、发票看不清", "缺少户口本首页", "缺少全套病历", "职业不对", "缺少事故责任认定书、三方赔付批单", "")]
         == [["清单", "发票"], ["身份户口"], ["病历"], [], ["医保结算", "事故"], []]),
        ("467 「发票配用清单」缺的是清单；「卡号不存在」看图看不出来，不算", [want(x) for x in ("缺少发票配用清单", "卡号不存在", "缺少发票、病历")] == [["清单"], [], ["病历", "发票"]]),
        ("报对、报了一部分、报了别的、没报", [mark(c, "缺少费用清单、缺少户口本申请人页")["得分"] for c in (["C-材料-清单", "R4"], ["C-材料-清单"], ["C-材料-发票"], ["C-医院-1"])] == ["对", "报了一部分", "报了别的", "没报"]),
        ("干净的报了就是冤枉；缺医院名不算", [mark(c)["得分"] for c in (["C-医院-1"], ["R1"], [])] == ["对", "冤枉", "对"]),
        ("443 交通事故的提示不算冤枉，真缺认定书时算报对", mark(["C-材料-事故证明（按规矩提醒）"])["得分"] == "对" and mark(["C-材料-事故证明（按规矩提醒）"], "缺少事故责任认定书")["得分"] == "对"),
        ("460 没章的结算单平台自己删了：缺的算报对，干净的不算冤枉", mark(["C-医保-分割单（平台已处理）"], "医保结算单未盖章")["得分"] == "对" and mark(["C-医保-分割单（平台已处理）"])["得分"] == "对"),
        ("职业不对、补全后的图不当考题", mark(["R1"], "职业不对") == {} and mark([], "缺少发票", before=False) == {}),
    ]
    t = total({"0001": mark([], "缺少发票"), "0002": mark(["C-材料-清单"], "缺少费用清单"), "0003": mark(["R1"]), "0004": mark([]), "0005": {}})
    a, b = t.values()
    k = total({"0002": dict(mark([], "缺少卡号面照片"), 卡=[1, 0, 1, 0]), "0004": dict(mark([]), 卡=[2, 1, 0, 0], 卡样=[{"有卡号": True, "怎么认的": "放大"}]), "0006": dict(mark([]), 卡=[1, 0, 0, 0], 卡样=[{"有卡号": False, "几行": 3, "数字段": [14]}])})["考试题（双数尾号，主脑不看图）"]["银行卡号面试认"]
    checks.append(("452 银行卡试认攒数", k == {"缺卡号面的，认出没有卡号": "1/1", "别的案子，认出有卡号": "1/2", "没卡号就报": "报对 1/1，冤枉 1/2", "没卡号又有背面的字才报": "报对 1/1，冤枉 0/2", "怎么认出来的": {"放大": 1}, "没缺却没认出的样子": [[{"几行": 3, "数字段": [14]}]],
                                                  "没卡号、也没读到 8 位以上数字才报": "报对 1/1，冤枉 0/2", "真缺卡号面的样子": []}))
    checks.append(("成绩单分练习、考试，考试的不列错题", a["缺材料"] == {"件数": 1, "对": 1} and a["各样材料 报对/共"] == {"清单": "1/1"} and a["干净"] == {"件数": 1, "对": 1} and "错题" not in a
                   and b["错题"] == {"没报": ["0001"], "报了别的": [], "报了一部分": [], "冤枉": ["0003"]} and b["冤在哪条"] == {"R1": 1}))
    RETIRED.add("0002")
    old = total({"0002": mark([], "缺少费用清单"), "0004": mark([])})
    checks.append(("466 老考试题单独一张成绩单、列错题，新考试题不受影响", practice("案件-A0002") and not practice("0004") and old["老考试题（分数看过了，转成练习题）"]["错题"]["没报"] == ["0002"]
                   and old["考试题（双数尾号，主脑不看图）"]["缺材料"] == {"件数": 0} and old["考试题（双数尾号，主脑不看图）"]["干净"]["件数"] == 1))
    RETIRED.clear()
    for n, v in checks:
        print("  %s %s" % ("✓" if v else "✗", n))
    print("自测：%d/%d 通过" % (sum(v for _, v in checks), len(checks)))
    return 0 if all(v for _, v in checks) else 1


if __name__ == "__main__":
    sys.exit(selftest())
