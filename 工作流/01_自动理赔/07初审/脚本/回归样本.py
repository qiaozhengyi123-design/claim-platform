"""
回归样本.py（251）：每次改规则/认图代码，先拿存下的真实案子新旧对比，结论变了的逐条列出来——改坏了在这一步拦下，不等用户发现。
用户 12-14：希望问题系统自己查出来、改完自己验证（目标 99%）。

样本放 本机 保单层与理赔层信息对比\\私有\\回归样本\\案件-XXX\\（不进 git）：
  案件目录里的 *.json（采集快照、接口包、单据识别、对比结果…）+ 基线-对比结果.json + 批注.json（用户批过的话）
  + 影像\\ 里用户改过类型 / 自查报过的那几页图（考题页，--ocr 时重认它们）。

用法：
  python 回归样本.py save <案件目录> [--review 批注.json]   存一件（每周清空前平台自动调；也可手动补）
  python 回归样本.py run [--ocr] [--only 尾号]                全部样本重算对比，和基线比，出 回归报告.json
  python 回归样本.py accept [--ocr] [--only 尾号]             确认这次变化是对的 → 把新结果定为基线（--ocr 连考题页的认图快照一起更新）
  python 回归样本.py --selftest
输出最后一行：REG_SAME n / REG_DIFF m（m>0 要逐条看 回归报告.json：变好写进反馈，变坏就改代码）
"""
import json
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

HERE = Path(__file__).resolve().parent
BASE = Path(r"C:\Users\qzy\Desktop\智能体平台总工作区\保单层与理赔层信息对比")
LIB = BASE / "私有" / "回归样本"
MARKERS = ("已传情况说明.json", "已改职业.json")
PAIRS = (("--extra", "Ego-07-补采2-*.json"), ("--policy-occ", "Ego-07-保单职业-*.json"), ("--images", "Ego-07-影像-*.json"),
         ("--ocr", "影像OCR字段-*.json"), ("--material", "影像材料识别-*.json"), ("--expense", "Ego-07-补充证据-*.json"),
         ("--invoices", "费用发票明细-*.json"), ("--docs", "单据识别-*.json"))


def _latest(d, pattern):
    files = sorted(Path(d).glob(pattern), key=lambda p: p.stat().st_mtime)
    return files[-1] if files else None


def _load(p):
    try:
        return json.loads(Path(p).read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def save(case_dir, review=None, lib=LIB):
    src = Path(case_dir)
    dst = Path(lib) / src.name
    dst.mkdir(parents=True, exist_ok=True)
    for f in src.glob("*.json"):
        shutil.copy2(f, dst / f.name)
    if (src / "对比结果.json").is_file():
        shutil.copy2(src / "对比结果.json", dst / "基线-对比结果.json")
    rv = _load(review) if review and Path(review).is_file() else None
    if rv:
        (dst / "批注.json").write_text(json.dumps(rv, ensure_ascii=False, indent=2), encoding="utf-8")
    # 考题页：用户改过类型的、自查报过的那几页，连图一起留（--ocr 重认它们）
    fixes = _load(src / "单据类型更正.json") or {}
    import 自查
    flagged = set(re.findall(r"((?:单据|身份证明)-\d+\.jpg)", json.dumps(自查.check_dir(src), ensure_ascii=False)))
    pics = set(fixes) | flagged
    if pics:
        (dst / "影像").mkdir(exist_ok=True)
        for name in pics:
            f = src / "影像" / name
            if f.is_file():
                shutil.copy2(f, dst / "影像" / name)
    print("REG_SAVED %s 考题页 %d" % (src.name[-4:], len(pics)))
    return dst


def rebuild(sample, out):
    """照 07初审-一键 的 Do-Compare 重算一次对比，结果写到 out。"""
    snap = _latest(sample, "Ego-07-真实-*.json")
    if not snap:
        return None, "没有真实快照"
    for m in MARKERS:
        if (sample / m).is_file():
            shutil.copy2(sample / m, out / m)
    args = [sys.executable, str(HERE / "对比台-CLI.py"), "--input", str(snap), "--out", str(out)]
    for flag, pat in PAIRS:
        f = _latest(sample, pat)
        if f:
            args += [flag, str(f)]
    p = subprocess.run(args, cwd=str(HERE), capture_output=True, text=True, encoding="utf-8", errors="replace")
    res = _load(out / "对比结果.json")
    return res, ("" if p.returncode == 0 and res else (p.stderr or p.stdout)[-300:])


def diff(old, new):
    o = {r.get("编号"): r for r in (old or {}).get("规则") or []}
    n = {r.get("编号"): r for r in (new or {}).get("规则") or []}
    out = []
    for k in sorted(set(o) | set(n), key=str):
        a, b = o.get(k), n.get(k)
        if not a or not b:
            out.append({"规则": k, "变化": "新出" if b else "没了", "现在": (b or a).get("状态"), "说明": str((b or a).get("说明", ""))[:160]})
        elif a.get("状态") != b.get("状态"):
            out.append({"规则": k, "变化": "%s→%s" % (a.get("状态"), b.get("状态")), "原说明": str(a.get("说明", ""))[:160], "现说明": str(b.get("说明", ""))[:160]})
    for key in ("结论", "案件类型"):
        if (old or {}).get(key) != (new or {}).get(key) and ((old or {}).get(key) or (new or {}).get(key)):
            out.append({"规则": key, "变化": "%s→%s" % ((old or {}).get(key), (new or {}).get(key))})
    return out


def exam(sample, rv):
    """用户批过「这条判错了」的规则：现在还是原来那个状态就算没改好（考题没过）。"""
    out = []
    base = {r.get("编号"): r.get("状态") for r in (_load(sample / "基线-对比结果.json") or {}).get("规则") or []}
    now = {r.get("编号"): r.get("状态") for r in (rv or {}).get("规则") or []}
    for w in (_load(sample / "批注.json") or {}).get("wrong") or []:
        code = w.get("code") if isinstance(w, dict) else w
        if code in base and now.get(code) == base.get(code):
            out.append({"规则": code, "说明": "用户批过这条判错，现在还是「%s」" % now.get(code)})
    return out


def ocr_exam(sample):
    """考题页重认：用户改过的类型要对上；转过的页认字分不能低。"""
    pics = sorted((sample / "影像").glob("*.jpg")) if (sample / "影像").is_dir() else []
    if not pics:
        return []
    sys.path.insert(0, str(HERE))
    import 影像识别
    engine = 影像识别.make_engine()
    fixes = _load(sample / "单据类型更正.json") or {}
    old = {p.get("图片"): p for p in (_load(_latest(sample, "单据识别-*.json") or sample / "_无") or {}).get("逐页") or []}
    out = []
    for f in pics:
        if f.name.startswith("转正-"):
            continue
        cat = (old.get(f.name) or {}).get("类别") or ""
        rec = 影像识别.doc_page(engine, 0, cat, f.read_bytes())
        r = rec.get("识别") or {}
        want = fixes.get(f.name)
        if want and r.get("类型") != want:
            out.append({"图片": f.name, "说明": "用户改成「%s」，现在认成「%s」" % (want, r.get("类型"))})
        # 253：存下的单据识别是快照，认图改了不会自己体现——考题页重认后跟快照比，类型/金额/方向变了都列出来（变好变坏由人判）
        o = (old.get(f.name) or {}).get("识别") or {}
        for k in ("类型", "金额合计", "转正方向", "倒置纠正", "页码"):
            if o.get(k) != r.get(k) and not (k == "类型" and want and r.get(k) == want):
                out.append({"图片": f.name, "说明": "%s：快照「%s」→ 现在「%s」" % (k, o.get(k), r.get(k))})
    return out


def run(only=None, with_ocr=False, lib=LIB):
    import 自查
    report, same, changed, selfs = [], 0, 0, 0
    for sample in sorted(Path(lib).glob("案件-*")):
        if only and not sample.name.endswith(only):
            continue
        with tempfile.TemporaryDirectory() as tmp:
            new, err = rebuild(sample, Path(tmp))
        item = {"尾号": sample.name[-4:]}
        if err:
            item["出错"] = err
        else:
            item["变化"] = diff(_load(sample / "基线-对比结果.json"), new)
            item["考题没过"] = exam(sample, new)
            docs = _load(_latest(sample, "单据识别-*.json") or sample / "_无") or {}
            item["自查"] = [x for x in 自查.check(docs.get("逐页"), new) if x["级别"] == "高"]
            if with_ocr:
                item["认图考题"] = ocr_exam(sample)
        # 252：REG_DIFF 只算「改代码带来的变化」（规则结论变了、考题没过、出错）；自查高条单独数（那是数据/认图本身的问题，不是这次改动造成的）
        bad = item.get("出错") or item.get("变化") or item.get("考题没过") or item.get("认图考题")
        changed += bool(bad)
        same += not bad
        selfs += len(item.get("自查") or [])
        report.append(item)
        if bad or item.get("自查"):
            print("REG_%s %s %s" % ("CASE" if bad else "SELF", item["尾号"], json.dumps({k: v for k, v in item.items() if k != "尾号" and v}, ensure_ascii=False)[:600]))
    Path(lib).mkdir(parents=True, exist_ok=True)
    (Path(lib) / "回归报告.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print("REG_SAME %d / REG_DIFF %d / 自查高 %d 条（共 %d 件样本；报告 %s）" % (same, changed, selfs, len(report), Path(lib) / "回归报告.json"))
    return changed


def refresh_snapshot(sample):
    """253：accept --ocr——考题页重认的结果写回样本里的单据识别快照，以后就跟新认图比。"""
    snap = _latest(sample, "单据识别-*.json")
    data = _load(snap) if snap else None
    if not data or not (sample / "影像").is_dir():
        return 0
    import 影像识别
    engine, n = 影像识别.make_engine(), 0
    for p in data.get("逐页") or []:
        f = sample / "影像" / str(p.get("图片") or "")
        if p.get("图片") and f.is_file():
            rec = 影像识别.doc_page(engine, p.get("序号"), p.get("类别") or "", f.read_bytes())
            p["识别"], p["可信度"] = rec.get("识别"), rec.get("可信度")
            n += 1
    snap.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return n


def accept(only=None, lib=LIB, with_ocr=False):
    n = 0
    for sample in sorted(Path(lib).glob("案件-*")):
        if only and not sample.name.endswith(only):
            continue
        if with_ocr:
            refresh_snapshot(sample)
        with tempfile.TemporaryDirectory() as tmp:
            new, err = rebuild(sample, Path(tmp))
        if not err:
            (sample / "基线-对比结果.json").write_text(json.dumps(new, ensure_ascii=False, indent=2), encoding="utf-8")
            n += 1
    print("REG_ACCEPT %d 件基线已更新" % n)


def selftest():
    ok = []
    a = {"结论": "通过", "规则": [{"编号": "R1", "状态": "通过"}, {"编号": "C-材料-清单", "状态": "通过", "说明": "已见 2 页"}]}
    b = {"结论": "待核", "规则": [{"编号": "R1", "状态": "通过"}, {"编号": "C-材料-清单", "状态": "待核", "说明": "缺第 2 页"}, {"编号": "C-事件-单一", "状态": "命中"}]}
    d = diff(a, b)
    ok.append(("状态变了列出来", any(x["规则"] == "C-材料-清单" and x["变化"] == "通过→待核" for x in d)))
    ok.append(("新出的规则列出来", any(x["规则"] == "C-事件-单一" and x["变化"] == "新出" for x in d)))
    ok.append(("结论变了列出来", any(x["规则"] == "结论" for x in d)))
    ok.append(("一样的不列", diff(a, a) == []))
    with tempfile.TemporaryDirectory() as tmp:
        s = Path(tmp)
        (s / "基线-对比结果.json").write_text(json.dumps(a, ensure_ascii=False), encoding="utf-8")
        (s / "批注.json").write_text(json.dumps({"verdict": "wrong", "wrong": ["C-材料-清单"]}, ensure_ascii=False), encoding="utf-8")
        ok.append(("批过判错、现在还一样 → 考题没过", len(exam(s, a)) == 1))
        ok.append(("批过判错、现在改了 → 考题过", exam(s, b) == []))
    for n, v in ok:
        print(("✓ " if v else "✗ ") + n)
    bad = [n for n, v in ok if not v]
    print("自测：%d/%d 通过" % (len(ok) - len(bad), len(ok)))
    return 1 if bad else 0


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
    if not argv:
        print(__doc__)
        return 2
    only = argv[argv.index("--only") + 1] if "--only" in argv else None
    if argv[0] == "save":
        review = argv[argv.index("--review") + 1] if "--review" in argv else None
        save(argv[1], review)
        return 0
    if argv[0] in ("run", "accept"):
        if "--ocr" in argv and daytime_full_blocked(only):
            return 3
        if "--ocr" in argv:
            try:
                import rapidocr  # noqa: F401
            except ImportError:   # 252：内置 python 没装 rapidocr（DSH 251），换装了的那个 python 重跑
                alt = Path(r"C:\Users\qzy\Tools\rapidocr\Scripts\python.exe")
                if alt.is_file() and Path(sys.executable).resolve() != alt.resolve():
                    return subprocess.run([str(alt), str(Path(__file__).resolve())] + argv).returncode
                print("REG_FAIL 这个 python 没装 rapidocr，--ocr 跑不了（用 C:\\Users\\qzy\\Tools\\rapidocr\\Scripts\\python.exe）")
                return 2
        if argv[0] == "accept":
            accept(only, with_ocr="--ocr" in argv)
            return 0
        return 1 if run(only, "--ocr" in argv) else 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.path.insert(0, str(HERE))
    sys.exit(main(sys.argv[1:]))
