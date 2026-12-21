"""发票清单体检.py（267）：拿本机所有存着图的案子，用现在的认图代码把费用类的页重认一遍，跟用户批过的类型对答案。

用户 12-15：「批注改了这么多版，还是把费用清单认成发票」——不再一件件等用户批，一次把本机能找到的发票/清单页全过一遍：
  ① 认类型：用户改过类型的页是标准答案（单据类型更正.json）；批过、没改的页算「用户没说错」（弱答案，单列）。
     出 发票/费用清单/医保结算单/其他 的对错表，认错的每页写：答案、现在认成、旧结果、依据（哪条规则认的）、页上有哪些关键字（只写有没有，不写内容）。
  ② 重复发票：每件按 票号（差一位且金额一样也算）、md5 找重复组，看删重复（find_duplicates）抓没抓到。
  ③ 清单对发票：每份清单（续页接起来）的合计对不对得上某张发票或连着几张的和；对不上的列出来。
只读本机，不碰内网。完整结果写 保单层与理赔层信息对比\\私有\\体检\\发票清单体检.json（有图片名、不进 git）；
屏幕只打不带隐私的汇总（尾号、计数、关键字有无），可以直接贴进反馈单。

用法（要装了 rapidocr 的 python，没装会自动换 C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe）：
  python 发票清单体检.py [--only 尾号,尾号] [--limit 每件最多几页]
  python 发票清单体检.py --selftest
"""
import json
import re
import subprocess
import sys
import time
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import 单据规则  # noqa: E402

BASE = Path(r"C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比")
REVIEW = Path(r"C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\数据\复核记录.json")
FOCUS = ("发票", "费用清单", "医保结算单")
FEATURES = ("票据代码", "票据号码", "交款人", "财政部监制", "校验码", "收款单位", "收费票据", "电子票据", "医疗收费",
            "统筹", "个人账户", "现金", "合计", "小计", "清单", "明细", "规格", "单价", "数量", "国家编码", "自付比例",
            "项目名称", "结算", "页码")


def bucket(t):
    """类型 → 体检的四类（其他类型都算「其他」）。"""
    t = str(t or "")
    if t in FOCUS:
        return t
    if re.search(r"清单|明细", t):
        return "费用清单"
    if re.search(r"结算单|医保结算", t):
        return "医保结算单"
    if re.search(r"发票|收费票据", t):
        return "发票"
    return "其他"


def features(lines):
    s = 单据规则._flat("\n".join(lines or []))
    has = [k for k in FEATURES if k in s or (k == "页码" and 单据规则.page_marker("\n".join(lines or [])))]
    money = len(re.findall(r"\d+\.\d{2}(?!\d)", "\n".join(lines or [])))
    return {"有": has, "金额个数": money, "行数": len(lines or [])}


def case_dirs():
    dirs = sorted((BASE / "原始").glob("案件-*")) + sorted((BASE / "私有" / "回归样本").glob("案件-*"))
    return [d for d in dirs if (d / "影像").is_dir()]


def latest(d, pattern):
    fs = sorted(d.glob(pattern), key=lambda p: p.stat().st_mtime)
    return fs[-1] if fs else None


def load(p, default=None):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:
        return default


def list_docs(pages):
    """清单页按顺序接成一份份（第2页起或续页接在前一页后面），同 server.js labelImages。"""
    docs, cur = [], None
    for p in pages:
        r = p.get("识别") or {}
        if r.get("类型") != "费用清单":
            cur = None
            continue
        m = re.search(r"第(\d+)页", str(r.get("页码") or ""))
        if cur and ((m and int(m.group(1)) >= 2) or r.get("续页")):
            cur.append(p)
        else:
            cur = [p]
            docs.append(cur)
    # 275：页序传乱（第2页在前）的，紧挨着、「共N页」一样、页号不重复就并成一份（同 server.js labelImages）
    mk = lambda p: re.search(r"第(\d+)页\D*共(\d+)页", str((p.get("识别") or {}).get("页码") or ""))
    i = 0
    while i + 1 < len(docs):
        a, b = docs[i], docs[i + 1]
        # 315：没读到页码的页也能并（同 server.js）——读到的页码同属一个「共N页」、页号不重复、两份加起来不超过 N 页
        ma, mb = [m for m in map(mk, a) if m], [m for m in map(mk, b) if m]
        ms = ma + mb
        if ma and mb and len({m.group(2) for m in ms}) == 1 and len({m.group(1) for m in ms}) == len(ms) \
                and len(a) + len(b) <= int(ms[0].group(2)) and pages.index(b[0]) == pages.index(a[-1]) + 1:
            docs[i:i + 2] = [sorted(a + b, key=lambda p: int(mk(p).group(1)) if mk(p) else 99)]
            continue
        i += 1
    # 315：一份印了「共N页」正好缺一页，紧挨着一页没读到页码的单页清单 → 就是缺的那页（同 server.js；0706 末页页脚没拍进）
    i = 0
    while i < len(docs):
        d = docs[i]
        ms = [mk(p) for p in d]
        if all(ms) and len({m.group(2) for m in ms}) == 1 and len({m.group(1) for m in ms}) == len(d) == int(ms[0].group(2)) - 1:
            n = int(ms[0].group(2))
            miss = next(k for k in range(1, n + 1) if str(k) not in {m.group(1) for m in ms})
            for j in (i - 1, i + 1):
                if not 0 <= j < len(docs) or len(docs[j]) != 1 or re.search(r"第\d+页", str((docs[j][0].get("识别") or {}).get("页码") or "")):
                    continue
                o = docs[j][0]
                adj = pages.index(o) + 1 == pages.index(d[0]) if j < i else pages.index(d[-1]) + 1 == pages.index(o)
                if not adj or (miss == n and not (o.get("识别") or {}).get("有合计行")):
                    continue
                docs[min(i, j):min(i, j) + 2] = [d[:miss - 1] + [o] + d[miss - 1:]]
                i = min(i, j)
                break
        i += 1
    return docs


def match_lists(pages):
    """③ 每份清单的合计对得上哪张发票（或连着几张的和）。返回 [(清单页名单, 结果)]。"""
    invs = [float((p.get("识别") or {}).get("金额合计") or (p.get("识别") or {}).get("金额推算") or 0) for p in pages if (p.get("识别") or {}).get("类型") == "发票"]   # 303：同 server.js
    tol = lambda v: max(0.5, v * 0.005)
    out, used, cand = [], set(), []
    for doc in list_docs(pages):
        totals = [float(x) for p in doc for x in ((p.get("识别") or {}).get("清单合计") or []) if float(x) > 0]
        subs = [float(x) for p in doc for x in ((p.get("识别") or {}).get("小计") or []) if float(x) > 0]
        if len(subs) >= 2:
            totals.append(round(sum(subs), 2))   # 279：同 server.js——小计加起来、金额列加起来也算合计候选
        cols = [(p.get("识别") or {}).get("金额列合计") for p in doc]
        if cols and all(isinstance(x, (int, float)) and x > 0 for x in cols):
            totals.append(round(sum(cols), 2))
        hit = ""
        for t in totals:
            same = [k + 1 for k, v in enumerate(invs) if v and abs(v - t) <= tol(t)]
            if same:
                pick = next((k for k in same if k not in used), same[0])   # 283：金额一样的几张，先给没配过清单的（同 server.js）
                used.add(pick)
                hit = "对上一张发票（发票%d）" % pick
                break
            for i in range(len(invs)):
                acc = 0.0
                for j in range(i, len(invs)):
                    acc += invs[j]
                    if j > i and abs(acc - t) <= tol(t):
                        hit = "对上连着 %d 张发票的和（发票%d~%d）" % (j - i + 1, i + 1, j + 1)
                        break
                if hit:
                    break
            if hit:
                break
        if not hit and len([v for v in invs]) == 1:
            hit = "对上一张发票（发票1，只有这一张）"   # 283：同 server.js——只有一张发票，清单只能是它的
        out.append([[p.get("图片") for p in doc], hit or ("没读到合计" if not totals else "合计对不上任何发票")])
        cand.append(sorted({float(x) for p in doc for x in ((p.get("识别") or {}).get("金额候选") or [])}, reverse=True)[:3])
    # 290：同 server.js——合计都没对上的，拿页上最大的 3 个金额去对还没配上清单的发票，只有一张对得上才算
    for row, top in zip(out, cand):
        if row[1].startswith("对上"):
            continue
        same = sorted({k + 1 for k, v in enumerate(invs) if v and (k + 1) not in used for t in top if abs(v - t) <= tol(t)})
        if len({invs[k - 1] for k in same}) == 1:
            used.add(same[0])
            row[1] = "对上一张发票（发票%d，按页上最大金额）" % same[0]
            continue
        # 297：同 server.js——没配过的都对不上，页上最大的数正好是唯一一张已配过的发票 → 一张发票几份清单，挂上去
        again = [k + 1 for k, v in enumerate(invs) if v and top and abs(v - top[0]) <= tol(top[0])]
        if len(again) == 1:
            row[1] = "对上一张发票（发票%d，按页上最大金额，这张发票还有别的清单）" % again[0]
        elif not any(invs):
            row[1] = "本件没有读到发票金额（没法对）"   # 297：DSH 295——0694 发票金额全没读到、0723/0733 本件没发票，不算清单的错
    return [tuple(r) for r in out]


def run(only=None, limit=0):
    import 影像识别
    engine = 影像识别.make_engine()
    reviews = load(REVIEW, {}) or {}
    report = {"时间": time.strftime("%Y-%m-%d %H:%M:%S"), "件数": 0, "页数": 0, "对错表": {}, "弱答案对错表": {},
              "认错": [], "弱答案认错": [], "重复发票": [], "清单对发票": [], "用时秒": 0, "认字模型": dict(影像识别.ENGINE_NOTE)}
    started = time.time()
    for d in case_dirs():
        tail = d.name[-4:]
        if only and tail not in only:
            continue
        docs = load(latest(d, "单据识别-*.json") or "", {}) or {}
        old_pages = [p for p in docs.get("逐页") or [] if isinstance(p, dict) and p.get("图片")]
        if not old_pages:
            continue
        fixes = load(d / "单据类型更正.json", {}) or {}
        reviewed = any(str(k).endswith(tail) for k in reviews) or (d / "批注.json").is_file()
        # 309：「批过没改」只在用户真看过这件的单据时才当答案——跳过的件（身故/空的/用户说不进自动初审）不算（DSH 308：0723 七页弱答案
        # 其实是手术记录、耗材明细、血压图，用户批注原话是「不要进自动初审」，根本没逐页看类型）
        skip_note = " ".join(str(v) for k, v in reviews.items() if str(k).endswith(tail))
        if (d / "跳过.json").is_file() or re.search(r"不要进自动初审|不进自动初审|跳过", skip_note):
            reviewed = False
        report["件数"] += 1
        new_pages, n = [], 0
        for p in old_pages:
            img = d / "影像" / p["图片"]
            old_t = (p.get("识别") or {}).get("类型")
            truth = 单据规则.doc_type_of(fixes.get(p["图片"])) or None   # 295：用户写的原话（「接种证明」）按别名表换成类型再对（DSH 292：0734 三页误算认错）
            cat = str(p.get("类别") or "")
            in_scope = bucket(truth) in FOCUS or bucket(old_t) in FOCUS or "费用" in cat
            if not img.is_file() or not in_scope:
                new_pages.append(p)
                continue
            if limit and n >= limit:
                new_pages.append(p)
                continue
            n += 1
            try:
                rec = 影像识别.doc_page(engine, p.get("序号"), cat, img.read_bytes())
            except Exception as exc:
                report["认错"].append({"尾号": tail, "图片": p["图片"], "出错": str(exc)[:120]})
                new_pages.append(p)
                continue
            rec["图片"] = p["图片"]
            new_pages.append(rec)
            report["页数"] += 1
            if rec["识别"].get("原图重认") and rec["识别"].get("类型") == "费用清单":
                report["清单原图重认页"] = report.get("清单原图重认页", 0) + 1   # 295：量一下原图重认花了多少页（全库体检 52→90 分钟）
            now_t = rec["识别"].get("类型")
            row = {"尾号": tail, "图片": p["图片"], "类别": cat, "现在": now_t, "旧": old_t, "依据": rec["识别"].get("类型依据", ""),
                   "标题": rec["识别"].get("标题", ""), "特征": features(影像识别.LAST_TEXT.get("行"))}
            if truth:
                key = "%s→%s" % (bucket(truth), bucket(now_t))
                report["对错表"][key] = report["对错表"].get(key, 0) + 1
                if bucket(truth) != bucket(now_t):
                    report["认错"].append(dict(row, 答案=truth))
            elif reviewed and old_t:
                key = "%s→%s" % (bucket(old_t), bucket(now_t))
                report["弱答案对错表"][key] = report["弱答案对错表"].get(key, 0) + 1
                if bucket(old_t) != bucket(now_t):
                    report["弱答案认错"].append(dict(row, 答案="（用户批过没改）" + str(old_t)))
        影像识别.link_continuations(new_pages)
        # ② 重复发票
        manifest = load(d / "影像清单.json", {}).get("图片") if (d / "影像清单.json").is_file() else None
        manifest = manifest or 影像识别.local_manifest(d)
        names = {m["图片"] for m in manifest}
        found = {x["图片"]: x.get("依据", "") for x in 影像识别.find_duplicates(manifest, [p for p in new_pages if p.get("图片") in names])}
        invs = [p for p in new_pages if (p.get("识别") or {}).get("类型") == "发票"]
        by_no = {}
        for p in invs:
            no = re.sub(r"\D", "", str(p["识别"].get("发票号码") or ""))
            by_no.setdefault(no or ("没读到票号-" + p["图片"]), []).append(p["图片"])
        md5 = {}
        for m in manifest:
            md5.setdefault(m["md5"], []).append(m["图片"])
        for no, imgs in by_no.items():
            if len(imgs) > 1:
                report["重复发票"].append({"尾号": tail, "票号尾4": no[-4:], "图片": imgs, "删重复抓到": [i for i in imgs if i in found]})
        for h, imgs in md5.items():
            inv_imgs = [i for i in imgs if i in {p["图片"] for p in invs}]
            if len(inv_imgs) > 1 and not any(set(inv_imgs) <= set(r["图片"]) for r in report["重复发票"] if r["尾号"] == tail):
                report["重复发票"].append({"尾号": tail, "票号尾4": "（同一张图）", "图片": inv_imgs, "删重复抓到": [i for i in inv_imgs if i in found]})
        report["发票张数_%s" % tail] = len(invs)
        # ③ 清单对发票
        for imgs, res in match_lists(new_pages):
            report["清单对发票"].append({"尾号": tail, "清单页": imgs, "结果": res})
    report["用时秒"] = round(time.time() - started)
    out = BASE / "私有" / "体检"
    out.mkdir(parents=True, exist_ok=True)
    (out / "发票清单体检.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    bad = len(report["认错"])
    summary = {
        "件数": report["件数"], "重认页数": report["页数"], "用时秒": report["用时秒"], "认字模型": report["认字模型"], "清单原图重认页": report.get("清单原图重认页", 0),
        "对错表(答案→现在)": report["对错表"], "认错页数": bad,
        "认错": [{k: r.get(k) for k in ("尾号", "图片", "答案", "现在", "旧", "依据", "特征")} for r in report["认错"]],
        "弱答案对错表": report["弱答案对错表"],
        "弱答案认错": [{k: r.get(k) for k in ("尾号", "图片", "答案", "现在", "依据", "特征")} for r in report["弱答案认错"]],
        "重复发票组": [{k: r[k] for k in ("尾号", "票号尾4", "图片", "删重复抓到")} for r in report["重复发票"]],
        "清单对不上": [r for r in report["清单对发票"] if not r["结果"].startswith(("对上", "本件没有读到发票金额"))],
        "没发票金额可对": [r for r in report["清单对发票"] if r["结果"].startswith("本件没有读到发票金额")],
        "清单对上": sum(1 for r in report["清单对发票"] if r["结果"].startswith("对上")),
    }
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    print("TIJIAN 件%d 页%d 认错%d 弱认错%d 重复发票组%d 清单对不上%d 没发票金额可对%d" % (
        report["件数"], report["页数"], bad, len(report["弱答案认错"]), len(report["重复发票"]), len(summary["清单对不上"]), len(summary["没发票金额可对"])))
    return 0


def selftest():
    pages = [{"图片": "单据-01.jpg", "识别": {"类型": "发票", "金额合计": 100.0}},
             {"图片": "单据-02.jpg", "识别": {"类型": "发票", "金额合计": 50.0}},
             {"图片": "单据-03.jpg", "识别": {"类型": "费用清单", "页码": "第1页/共2页"}},
             {"图片": "单据-04.jpg", "识别": {"类型": "费用清单", "页码": "第2页/共2页", "清单合计": [150.0]}},
             {"图片": "单据-05.jpg", "识别": {"类型": "费用清单", "清单合计": [77.0]}}]
    m = match_lists(pages)
    m2 = match_lists([{"图片": "i1", "识别": {"类型": "发票", "金额合计": 100.0}}, {"图片": "i2", "识别": {"类型": "发票", "金额合计": 50.0}},
                      {"图片": "l1", "识别": {"类型": "费用清单", "清单合计": [50.0]}},
                      {"图片": "l2", "识别": {"类型": "费用清单", "清单合计": [7.0], "金额候选": [100.0, 50.0, 30.0]}}])
    checks = [
        ("315：同 server.js——没页码带合计的末页并进缺一页的那份（0706）；第1页单独、[末页+第2页]并成一份（0751）",
         [x["图片"] for x in list_docs([{"图片": "a", "识别": {"类型": "费用清单", "有合计行": True, "清单合计": [9.0]}},
                                     {"图片": "b", "识别": {"类型": "费用清单", "页码": "第1页/共3页"}},
                                     {"图片": "c", "识别": {"类型": "费用清单", "页码": "第2页/共3页", "续页": True}}])[0]] == ["b", "c", "a"]
         and [x["图片"] for x in list_docs([{"图片": "b", "识别": {"类型": "费用清单", "页码": "第1页/共3页"}},
                                         {"图片": "a", "识别": {"类型": "费用清单", "有合计行": True}},
                                         {"图片": "c", "识别": {"类型": "费用清单", "页码": "第2页/共3页"}}])[0]] == ["b", "c", "a"]),
        ("类型归四类", [bucket(x) for x in ("发票", "费用清单1-2", "医保结算单", "出院小结", "门诊收费票据")] == ["发票", "费用清单", "医保结算单", "其他", "发票"]),
        ("清单两页接成一份、合计对上两张发票的和", m[0] == (["单据-03.jpg", "单据-04.jpg"], "对上连着 2 张发票的和（发票1~2）")),
        ("对不上的列出来", m[1] == (["单据-05.jpg"], "合计对不上任何发票")),
        ("290 合计没对上 → 页上最大金额对还没配的那张（50 已给 l1，l2 只剩 100）", m2[1] == (["l2"], "对上一张发票（发票1，按页上最大金额）")),
        ("297 没配过的都对不上、最大金额是已配过的那张 → 也挂上",
         match_lists([{"图片": "i1", "识别": {"类型": "发票", "金额合计": 100.0}}, {"图片": "i2", "识别": {"类型": "发票", "金额合计": 50.0}},
                      {"图片": "l1", "识别": {"类型": "费用清单", "清单合计": [100.0]}},
                      {"图片": "x", "识别": {"类型": "住院病历"}},
                      {"图片": "l2", "识别": {"类型": "费用清单", "清单合计": [7.0], "金额候选": [100.0, 30.0]}}])[1][1].startswith("对上一张发票（发票1")),
        ("清单页序传乱（第2页在前）并成一份", [[p["图片"] for p in d] for d in list_docs([{"图片": "a", "识别": {"类型": "费用清单", "页码": "第2页/共2页"}}, {"图片": "b", "识别": {"类型": "费用清单", "页码": "第1页/共2页"}}])] == [["b", "a"]]),
        ("特征只写有没有", features(["票据代码 123", "合计 12.00", "第1页/共2页"])["有"] == ["票据代码", "合计", "页码"]),
    ]
    for name, ok in checks:
        print(("  ✓ " if ok else "  ✗ ") + name)
    print("\n自测：%d/%d 通过" % (sum(ok for _, ok in checks), len(checks)))
    return 0 if all(ok for _, ok in checks) else 1


def daytime_full_blocked(only):
    """339：用户 12-21——白天别跑全量（全库体检/批量重认会把电脑占满、拖慢自动付款）。规定了 DSH 也会过段时间忘，
    所以写进代码：每天 08:00~18:00 不带 --only 的全量直接拒绝，不留开关；要白天跑全量得用户发话、主脑改这里。"""
    import time as _t
    if only or not (8 <= _t.localtime().tm_hour < 18):
        return False
    print("DAYTIME_BLOCK 白天 08:00~18:00 不跑全量（会拖慢自动付款）。18:00 以后再跑，或只跑点名的：--only 立案号")
    return True


def main(argv):
    if "--selftest" in argv:
        return selftest()
    try:
        import rapidocr  # noqa: F401
    except ImportError:
        alt = Path(r"C:\Users\qzy\Tools\rapidocr\Scripts\python.exe")
        if alt.is_file() and Path(sys.executable).resolve() != alt.resolve():
            return subprocess.run([str(alt), str(Path(__file__).resolve())] + argv).returncode
        print("TIJIAN_FAIL 这个 python 没装 rapidocr")
        return 2
    only = set(argv[argv.index("--only") + 1].split(",")) if "--only" in argv else None
    limit = int(argv[argv.index("--limit") + 1]) if "--limit" in argv else 0
    if daytime_full_blocked(only):
        return 3
    return run(only, limit)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
