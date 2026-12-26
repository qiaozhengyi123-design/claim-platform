"""
夜跑.py（408）：夜里自己排队重认老案子，新旧结果对比。DSH 的对话做完一段就收工，守不了一夜 → 挂在后台的脚本自己跑。
  · 在 私有\\夜跑\\<日期>\\案件-XXX 里跑（图是硬链接、json 是拷贝），原来的识别和对比结果一个字不动
  · 值守（07初审-一键）一开始认图，这边就暂停，等它认完再接着——两头不抢电脑
  · 到点（默认 07:30）停；一件认完存一件，中断了再启动从没做的接着来
  · 汇总写到 与Claude\\反馈单\\夜跑-<日期>.json（只有尾号、页名、类型、规则编号，没有姓名和金额），平台会自动推 git

用法：python 夜跑.py --first 0815,0819 --exam-from 0851 --recent 40 [--until 07:30] [--exam-repo <claim-review-tmp 的本机路径>]
      python 夜跑.py --selftest
"""
import argparse
import hashlib
import importlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8")
    except Exception:
        pass

import 回归样本
import 考分
import 规则引擎
HERE, BASE = Path(__file__).resolve().parent, 回归样本.BASE
SELF = Path(__file__).read_bytes()
MARKER = Path(__file__).with_name("考分.py")   # 464：打分的文件开着就读进来了，光它换了新版也要重开
MARKED = MARKER.read_bytes()
PRIVATE = ("身份证明", "身份证", "户口本", "出生证明", "银行卡")   # 这几类页的图和内容不外传
INV = ("金额合计", "统筹支付", "现金支付", "个人账户支付")


def duty_ocr():
    """值守那边（07初审-一键 起的）正在认图没有。"""
    if os.name != "nt":
        return False
    cmd = "@(Get-CimInstance Win32_Process -Filter \"Name like 'python%'\" | Where-Object { $_.CommandLine -match '影像识别' -and $_.CommandLine -match '--input' -and $_.CommandLine -notmatch '考题' }).Count"   # 425：考题是夜跑自己起的，不算值守
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command", cmd], capture_output=True, text=True, timeout=60, creationflags=0x08000000).stdout
        return int((out or "0").strip() or 0) > 0
    except Exception:
        return False


def pause(proc, on):
    """暂停/恢复我们自己起的认图进程（只动自己的）。"""
    if os.name == "nt":
        import ctypes
        k, n = ctypes.windll.kernel32, ctypes.windll.ntdll
        k.OpenProcess.restype = ctypes.c_void_p
        h = k.OpenProcess(0x0800, False, proc.pid)
        if h:
            (n.NtSuspendProcess if on else n.NtResumeProcess)(ctypes.c_void_p(h))
            k.CloseHandle(ctypes.c_void_p(h))


def recognize(case_dir, until, busy=duty_ocr, cmd=None, wait=None):
    """重认一件；值守忙就停下等。到点了杀掉自己这件，返回 False。"""
    while busy():
        if datetime.now() >= until:
            return False
        time.sleep(20)
    # 虚拟环境里的 python.exe 只是个壳，真干活的是它再起的子进程——暂停、停掉壳没用，直接用底下那个 python
    env = dict(os.environ, PYTHONIOENCODING="utf-8", PYTHONPATH=os.pathsep.join(x for x in sys.path if "site-packages" in x))
    p = subprocess.Popen(cmd or [getattr(sys, "_base_executable", "") or sys.executable, str(HERE / "影像识别.py"), "--redo", str(case_dir)], cwd=str(HERE), env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                         creationflags=0x08000040 if os.name == "nt" else 0)   # 411：0x40 = 最低优先级，自动付款、值守、浏览器要用电脑时先给它们
    held = False
    while p.poll() is None:
        if datetime.now() >= until:
            if held:
                pause(p, False)
            p.kill()
            p.wait()
            return False
        b = busy()
        if b != held:
            pause(p, b)
            held = b
        time.sleep(wait or (10 if cmd is None else 0.05))
    return p.returncode == 0


def clean(text):
    return re.sub(r"[A-Za-z]{0,4}\d{8,}", lambda m: "尾号" + m.group()[-4:], str(text))[-160:]


def pages_of(d):
    j = 回归样本._load(回归样本._latest(d, "单据识别-*.json") or d / "_无") or {}
    return {p.get("图片"): dict(p.get("识别") or {}, 类别=p.get("类别")) for p in j.get("逐页") or [] if p.get("图片")}


def balance(r):
    v = [r.get(k) for k in INV]
    return "没读全" if None in v else "平" if abs(v[0] - v[1] - v[2] - v[3]) <= 0.011 else "不平"


def dup_names(d):
    return {x.get("图片"): str(x.get("依据") or "").split("（")[0] for x in (回归样本._load(d / "重复影像.json") or {}).get("重复") or []}


def address_note(d, pages):
    """427：理赔层地址会怎么改——先只记种类（说明里没有地址原文），不真改。"""
    pack = 回归样本._latest(d, "接口包-*.json")
    if not pack:
        return {}
    import 规则引擎
    ocr = 回归样本._load(回归样本._latest(d, "影像OCR字段-*.json") or d / "_无") or {}
    x = 规则引擎.address_plan(回归样本._load(pack) or {}, pages, str((ocr.get("字段") or {}).get("住址") or ""))
    got = {"会改": x["说明"] if x["改"] else [], "人工": x["人工"] + ([x["受托人"]] if x["受托人"] else [])}
    return {"地址": {k: v for k, v in got.items() if v}} if any(got.values()) else {}


def summary(old_dir, new_dir):
    a, b, tail = pages_of(old_dir), pages_of(new_dir), new_dir.name[-4:]
    out = {"尾号": tail, "页数": len(b)}
    t = ["%s %s→%s" % (k, a.get(k, {}).get("类型"), r.get("类型")) for k, r in b.items() if a.get(k, {}).get("类型") != r.get("类型")]
    m = ["%s %s：%s→%s" % (k, "、".join(x for x in INV if a[k].get(x) != r.get(x)), balance(a[k]), balance(r)) for k, r in b.items()
         if k in a and r.get("类型") == a[k].get("类型") == "发票" and any(a[k].get(x) != r.get(x) for x in INV)]
    old_dup, new_dup = dup_names(old_dir), dup_names(new_dir)
    c = {"类型变了": t, "发票金额变了": m, "发票四个金额": {x: [balance(r) for r in b.values() if r.get("类型") == "发票"].count(x) for x in ("平", "不平", "没读全")},
         "新版多判要删的": ["%s %s" % kv for kv in new_dup.items() if kv[0] not in old_dup], "合拍": [k for k, r in b.items() if r.get("兼清单")]}
    try:
        with tempfile.TemporaryDirectory() as tmp:
            new, err = 回归样本.rebuild(new_dir, Path(tmp))
        was = {r.get("编号"): r.get("状态") for r in (回归样本._load(old_dir / "对比结果.json") or {}).get("规则") or []}
        now = {r.get("编号"): r.get("状态") for r in (new or {}).get("规则") or []}
        c["规则变了"] = [clean(err)] if err else ["%s %s→%s" % (k, was.get(k), v) for k, v in now.items() if was.get(k) != v]
        if new:
            (new_dir / "对比结果-新.json").write_text(json.dumps(new, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception as e:
        c["规则变了"] = ["没比成：%s" % clean(e)]
    try:
        c.update(address_note(new_dir, list(b.values())))
    except Exception as e:
        c["地址"] = {"没比成": clean(e)}
    return dict(out, **{k: v for k, v in c.items() if v})


def export_exam(old_dir, new_dir, repo):
    """新案考试：图 + 新旧两版识别放进私有仓库的 新案考试2\\尾号；证件、户口本、银行卡不放。"""
    a, b, dst = pages_of(old_dir), pages_of(new_dir), Path(repo) / "新案考试2" / new_dir.name[-4:]
    ok = [k for k, r in b.items() if not any(str(x or "").startswith(PRIVATE) for x in (r.get("类型"), r.get("类别"), a.get(k, {}).get("类型")))]
    (dst / "图片").mkdir(parents=True, exist_ok=True)
    for k in ok:
        shutil.copy2(new_dir / "影像" / k, dst / "图片" / k)
    for name, d in (("识别-旧.json", a), ("识别-新.json", b)):
        (dst / name).write_text(json.dumps([dict({x: y for x, y in d[k].items() if not x.startswith("户口本")}, 图片=k) for k in ok if k in d], ensure_ascii=False, indent=1), encoding="utf-8")
    git = lambda *x: subprocess.run(["git", "-C", str(repo)] + list(x), capture_output=True, text=True, encoding="utf-8", errors="replace")
    git("add", "新案考试2")
    git("commit", "-q", "-m", "新案考试2 %s" % new_dir.name[-4:])
    git("pull", "-q", "--rebase")
    return git("push", "-q").returncode == 0


KEEP = ("R1", "C-材料-", "C-单据-", "C-医保-", "C-医院-", "C-发票重复-")   # 考题只看材料这几类；保单、客户那几条接口包里不全


MADE = re.compile("申请书|声明|调查|其他资料|通知书")   # 系统生成的、公司自己传的（调查资料 39 件里都是晚传的），不是客户补的


def first_batch(pack):
    """446：用户 12-25「排在个税声明后面的就是我联系客户补的件」「日期最早的一批就是客户传的」（DSH 444 验过 7 件：都是当天补的，晚 41~322 分钟）。
    450：真补件的分类名都是「补充资料-…」（主脑看 25 件：446 只按时间，把系统最后生成的 3 张理赔申请书也当成补件，23 件干净的冤枉剔掉）
    → 分类叫「补充资料」的 = 补件；别的类比个税声明晚传 10 分钟以上的也算，申请书、声明这种系统生成的不算。返回 (只留客户第一次传的接口包, 去掉几张)。"""
    when = lambda x: re.sub(r"\D", "", str((x or {}).get("createTime") or ""))[:14]
    groups = [(str(s.get("subTypeName") or ""), o) for s in ((pack.get("images") or {}).get("data") or {}).get("subInfo") or [] if isinstance(s, dict) for o in s.get("otherInfos") or [] if isinstance(o, dict)]
    times = [when(u) for _, o in groups for u in o.get("urlInfos") or [] if len(when(u)) == 14]
    tax = [when(u) for n, o in groups if "税收" in n and "声明" in n for u in o.get("urlInfos") or [] if len(when(u)) == 14]
    if not times:
        return pack, 0
    last = (datetime.strptime(min(tax), "%Y%m%d%H%M%S") + timedelta(minutes=10)).strftime("%Y%m%d%H%M%S") if tax else min(times)[:8] + "235959"
    cut = 0
    for n, o in groups:
        keep = [u for u in o.get("urlInfos") or [] if not n.startswith("补充资料") and (len(when(u)) != 14 or when(u) <= last or MADE.search(n))]
        cut += len(o.get("urlInfos") or []) - len(keep)
        o["urlInfos"] = keep
    return pack, cut


def late_gap(pack):
    """449：每批晚传的图比个税声明（没有就比最早一张）晚几分钟、几张、什么类——看 10 分钟这条线划得对不对。只有数字和影像分类名。"""
    when = lambda x: re.sub(r"\D", "", str((x or {}).get("createTime") or ""))[:14]
    rows = [(when(u), str(s.get("subTypeName") or "")) for s in ((pack.get("images") or {}).get("data") or {}).get("subInfo") or [] if isinstance(s, dict)
            for o in s.get("otherInfos") or [] if isinstance(o, dict) for u in o.get("urlInfos") or [] if len(when(u)) == 14]
    if not rows:
        return []
    t = lambda x: datetime.strptime(x, "%Y%m%d%H%M%S")
    base = min([x for x, n in rows if "税收" in n and "声明" in n] or [min(rows)[0]])
    out = {}
    for x, n in sorted(rows):
        m = round((t(x) - t(base)).total_seconds() / 60)
        if m > 0 or n.startswith("补充资料"):
            key = next((k for k in out if m - k[1] <= 5), None)   # 5 分钟内接着传的算一批
            n0, kinds = out.pop(key) if key else (0, set())
            out[(key[0] if key else m, m)] = (n0 + 1, kinds | {re.sub(r"\d", "", n)})
    return ["晚%d分 %d张 %s" % (a, c, "、".join(sorted(k))) for (a, _), (c, k) in out.items()]


def seen_supp(d):
    """450：缺材料的考题，得真看见过「补充资料」那几张、并且已经拿掉了，才知道剩下的是补件前的样子；没看见的不打分。"""
    return any("补充资料" in x for x in 回归样本._load(d / "晚传.json") or []) and "夜跑自动" in str((回归样本._load(d / "补件原因.json") or {}).get("怎么分的"))


def split_exam(d, pack):
    """认图前：缺材料的只留补件前的图；没写备注却有补件的不是干净件，返回 False 不当考题。"""
    whole = 回归样本._load(pack) or {}
    late = late_gap(whole)
    data, cut = first_batch(whole)
    if cut or not (d / "晚传.json").is_file():   # 原包一会儿就裁掉了，先记下来
        (d / "晚传.json").write_text(json.dumps(late, ensure_ascii=False), encoding="utf-8")
    why = 回归样本._load(d / "补件原因.json")
    if not cut:
        return True
    if not why:
        return False
    for f in d.glob("单据识别-*.json"):   # 连补件一起认过的不算数，重认
        (d / "旧识别").mkdir(exist_ok=True)
        f.replace(d / "旧识别" / f.name)
    pack.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    (d / "补件原因.json").write_text(json.dumps(dict(why, 图="补件前", 怎么分的="补充资料类（夜跑自动）"), ensure_ascii=False), encoding="utf-8")
    return True


def exam_pack(d, until, repo, run_cmd=recognize):
    """425：一件考题（私有\\考题\\案件-X，里面有 接口包-X.json）：下图认图 → 跑规则 → 图和结论推私有仓库。返回给汇总的几句（只有编号和状态）。"""
    pack = 回归样本._latest(d, "接口包-*.json")
    if not split_exam(d, pack):
        return {"尾号": d.name[-4:], "不算": "没写备注但补过件", "晚传": 回归样本._load(d / "晚传.json") or []}
    if not 回归样本._latest(d, "单据识别-*.json"):
        py = getattr(sys, "_base_executable", "") or sys.executable
        t0 = time.time()
        if not run_cmd(d, until, cmd=[py, str(HERE / "影像识别.py"), "--input", str(pack), "--out", str(d)], wait=10):
            return None
        (d / "识别版.txt").write_text(recog_ver(), encoding="utf-8")
        (d / "用时.json").write_text(json.dumps({"分": round((time.time() - t0) / 60, 1)}), encoding="utf-8")   # 448：自己记速度（含给值守让路的时间）
    if "逐张" not in (回归样本._load(d / "银行卡.json") or {}):   # 452：试认银行卡有没有拍卡号面，先攒数；460 换了认法，老结果重认
        if not run_cmd(d, until, cmd=[getattr(sys, "_base_executable", "") or sys.executable, str(HERE / "影像识别.py"), "--input", str(pack), "--out", str(d), "--card"], wait=10):
            return None
    args = [sys.executable, str(HERE / "接口对比.py"), "--input", str(pack), "--out", str(d)]
    for flag, pat in (("--docs", "单据识别-*.json"), ("--invoices", "费用发票明细-*.json"), ("--ocr", "影像OCR字段-*.json")):
        f = 回归样本._latest(d, pat)
        args += [flag, str(f)] if f else []
    p = subprocess.run(args, cwd=str(HERE), capture_output=True, text=True, encoding="utf-8", errors="replace")
    res = 回归样本._load(d / "对比结果.json")
    if p.returncode or not res:
        raise RuntimeError("规则没跑成：" + (p.stderr or p.stdout)[-200:])
    odd = [r for r in res.get("规则") or [] if str(r.get("编号")).startswith(KEEP) and r.get("状态") != "通过"]
    why = 回归样本._load(d / "补件原因.json") or {}
    score = 考分.mark([str(r.get("编号")) + ("（按规矩提醒）" if re.search("交通事故|需电话核实|是否有三方赔付|出一份情况说明", str(r.get("说明"))) else "") for r in res.get("规则") or [] if r.get("状态") in ("命中", "待核")]
                     + ["C-医保-分割单（平台已处理）" for r in res.get("规则") or [] if r.get("状态") == "通过" and "把结算单删掉" in str(r.get("说明"))], why.get("原因", ""), seen_supp(d))
    out = dict({"尾号": d.name[-4:], **address_note(d, list(pages_of(d).values())), "页数": len(pages_of(d)), "没过的": ["%s %s" % (r.get("编号"), r.get("状态")) for r in odd], "补过件": bool(why)}, **score, **({"卡": [c.get("张"), c.get("有卡号"), sum(bool(x.get("背面的字")) for x in c.get("逐张") or []), c.get("没下到", 0)], "卡样": c.get("逐张") or []} if (c := 回归样本._load(d / "银行卡.json")) else {}), **({"晚传": w} if (w := 回归样本._load(d / "晚传.json")) else {}), **({"用时分": t["分"]} if (t := 回归样本._load(d / "用时.json")) else {}))
    # 439：几百件考题的图全推上去装不下 → 只推单数尾号里答错的（练习题），答对的抽五分之一（尾号倒数第二位 0、5），免得蒙对的没人看；双数尾号当考试题，图不给主脑看
    if repo and score.get("得分") and 考分.practice(d.name) and (score["得分"] != "对" or (d.name[-2] in "05" and d.name[-4:] not in 考分.RETIRED)) and not (d / "已推.txt").is_file():
        dst = Path(repo) / "新案考试2" / d.name[-4:]
        dst.mkdir(parents=True, exist_ok=True)
        (dst / "结论.json").write_text(json.dumps({"没过的": [{k: r.get(k) for k in ("编号", "状态", "说明")} for r in odd], "补件原因": why, "得分": score}, ensure_ascii=False, indent=1), encoding="utf-8")
        out["已推"] = export_exam(d, d, repo)
        if out["已推"]:
            (d / "已推.txt").write_text("", encoding="utf-8")
    return out


RULE_JSON = [规则引擎.rule_file(n) for n in ("资料标准.json", "重疾证据.json")]


def speed(papers):
    """448：认图多快，每件几分钟、每页几秒。"""
    ps = [p for p in papers.values() if p.get("用时分") and p.get("页数")]
    mins, pages = sum(p["用时分"] for p in ps), sum(p["页数"] for p in ps)
    return {"件": len(ps), "页": pages, "每件分": round(mins / len(ps), 1), "每页秒": round(mins * 60 / pages, 1)} if ps else {}


def recog_ver():
    """460：影像识别.py 现在的认法版本（直接读文件，换了新文件马上看得见）。"""
    p = HERE / "影像识别.py"
    m = re.search(r'^RECOG_VER = "(\w+)"', p.read_text(encoding="utf-8") if p.is_file() else "", re.M)
    return m.group(1) if m else ""


def stale(d, paper, ver):
    """460：判题只重跑规则、不重认图，认图改好了在分数里看不出来 → 认法变了，答错的重认一遍；
    答对的抽十分之一（尾号倒数第二位是 3 的）也重认，看新认法有没有把对的认坏。"""
    f = d / "识别版.txt"
    return bool(paper.get("得分")) and (paper["得分"] != "对" or d.name[-2] == "3") and (f.read_text(encoding="utf-8").strip() if f.is_file() else "") != ver


def set_aside(d):
    """重认前把旧的认图结果挪进 旧识别\\，不删。"""
    (d / "旧识别").mkdir(exist_ok=True)
    for f in d.glob("单据识别-*.json"):
        f.replace(d / "旧识别" / f.name)


def whole_new():
    """448：夜跑.py 换了新版、而且文件是完整的（正复制到一半的不算）。"""
    now, mark = Path(__file__).read_bytes(), MARKER.read_bytes()
    try:
        if mark != MARKED and mark.rstrip().endswith(b"sys.exit(selftest())") and compile(mark, "考分.py", "exec"):
            return True
        return now != SELF and now.rstrip().endswith(b"sys.exit(main())") and bool(compile(now, "夜跑.py", "exec"))
    except (SyntaxError, ValueError):
        return False


def rule_ver():
    """445：判分用到的这几个文件的指纹。改了规则就变 → 判过的自己重判（图不重认），不用谁来停了重开。"""
    h = hashlib.md5()
    for p in [HERE / (n + ".py") for n in ("规则引擎", "单据规则", "接口对比", "对比台-CLI", "清单金额", "考分", "夜跑")] + RULE_JSON:
        h.update(p.read_bytes() if p.is_file() else b"")
    return h.hexdigest()[:8]


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--first", default=""); ap.add_argument("--exam", default=""); ap.add_argument("--tag", default="");   # 411：--exam 点名当考题的尾号；--tag 这一轮的名字（白天接着跑，别和昨晚那轮混）
    ap.add_argument("--exam-from", default=""); ap.add_argument("--recent", type=int, default=40)
    ap.add_argument("--packs", default="", help="425：考题目录（私有\\考题），里面没认过、没判过的先做")
    ap.add_argument("--until", default="07:30", help="HH:MM，或 445：整的日期时间 2026-12-28T08:30，一口气跑几天"); ap.add_argument("--exam-repo", default=""); ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args(argv)
    if a.selftest:
        return selftest()
    now = datetime.now()
    if "T" in a.until:
        until = datetime.fromisoformat(a.until)
    else:
        until = datetime.combine(now.date(), datetime.strptime(a.until, "%H:%M").time())
        until += timedelta(days=1) if until <= now else timedelta(0)
    day = a.tag or (now if now.hour >= 12 else now - timedelta(days=1)).strftime("%Y%m%d")
    root = BASE / "私有" / "夜跑" / day
    root.mkdir(parents=True, exist_ok=True)
    lock = open(root / "夜跑.lock", "a+")
    try:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            msvcrt.locking(lock.fileno(), msvcrt.LK_LOCK, 1)   # 448：最多等 10 秒，自己换新版重开时等旧的退干净
    except OSError:
        print("NIGHT_SKIP 已经有一个夜跑在跑")
        return 0
    cases = {}
    for lib in (BASE / "私有" / "回归样本", BASE / "原始"):   # 原始里有就用原始的（图全）
        for d in sorted(lib.glob("案件-*")) if lib.is_dir() else []:
            if 回归样本._latest(d, "单据识别-*.json") and any((d / "影像").glob("单据-*.jpg")):
                cases[d.name[-4:]] = d
    order = [x for x in a.first.split(",") if x in cases]
    exam = [x for x in a.exam.split(",") if x in cases] + sorted(x for x in cases if a.exam_from and x >= a.exam_from)
    order += [x for x in exam if x not in order]
    order += [x for x in sorted(cases, reverse=True) if x not in order][:max(0, a.recent)]
    done = root / "进度.json"
    state = 回归样本._load(done) or {"件": {}}
    repo = next((p for p in (HERE, *HERE.parents) if (p / "与Claude").is_dir()), None) or Path(os.environ.get("CLAIM_REPO", "")) or BASE
    report = Path(repo) / "与Claude" / "反馈单" / ("夜跑-%s.json" % day)

    said = [time.time() - 3000]   # 开跑十分钟后写第一次

    def save(end="", final=True):
        state.update({"更新": datetime.now().isoformat(timespec="minutes"), "排了": len(order), "做完": len(state["件"]), "没做的": [x for x in order if x not in state["件"]], "停在": end})
        done.write_text(json.dumps(state, ensure_ascii=False, indent=2), encoding="utf-8")
        if report.parent.is_dir() and ((end and final) or time.time() - said[0] > 3600):   # 445：一小时写一次（重判几百件时别每件都推一次 git），收工时必写
            said[0] = time.time()
            fresh = {t: p for t, p in papers.items() if p.get("版本") == state.get("规则版本")}   # 451：规则变了还没轮到重判的不算进成绩，免得新旧混着
            brief = {t: p for t, p in fresh.items() if p.get("出错") or (p.get("得分") not in (None, "对") and 考分.practice(t))}   # 439：几百件全写太长，只写练习里答错的
            report.write_text(json.dumps(dict(state, 考分=考分.total(fresh), 考题做完=len(fresh), 等重判=len(papers) - len(fresh), 速度=speed(fresh), 晚传={t: p["晚传"] for t, p in fresh.items() if p.get("晚传")}, 不算的=sum("不算" in p for p in fresh.values()), 重认过的={"%s→%s" % k: n for k, n in Counter((p["重认前"], p.get("得分")) for p in fresh.values() if p.get("重认前")).items()}, 考题=brief, 说明="夜跑.py 自动写的：新版重认和原来的比，只比不改"), ensure_ascii=False, indent=2), encoding="utf-8")
    papers = state.setdefault("考题", {})
    def do_packs(most=0):   # 430：每做一件老案子之前都看一眼有没有新取来的考题，有就先做。返回 False = 到点了
        # 451：认过图的先重判（几秒一件），再按取来的先后认新的（取的时候就把缺材料的和干净的掺开了）；most = 认完几件考题就去做一件老案子，别让老案子一直排不上
        if a.packs and whole_new():   # 448：夜跑.py 自己换了新版 → 存好进度，用同样的参数自己重开，不用谁来停了再开
            save()
            print("NIGHT_RELOAD", flush=True)
            subprocess.Popen([sys.executable, str(Path(__file__).resolve())] + (argv or sys.argv[1:]), cwd=str(HERE))
            os._exit(0)
        ver = rule_ver()
        if state.get("规则版本") not in (None, ver):
            importlib.reload(考分)
        state["规则版本"] = ver
        考分.RETIRED.clear()   # 466：到今天为止判过的双数件，分数已经看过，转成练习题；以后新认的双数件才是考试题
        考分.RETIRED.update(state.setdefault("老考题", sorted(t for t, p in papers.items() if p.get("得分") and str(t)[-1:] in "02468")))
        new, packs = 0, [(回归样本._latest(d, "接口包-*.json"), d) for d in (Path(a.packs).glob("案件-*") if a.packs else []) if papers.get(d.name[-4:], {}).get("版本") != ver or (papers[d.name[-4:]].get("得分") and not 回归样本._latest(d, "单据识别-*.json"))]   # 460：重认到一半停了的接着认
        todo = sorted((bool(not 回归样本._latest(d, "单据识别-*.json")), p.stat().st_mtime, d) for p, d in packs if p)
        rv = recog_ver()
        again = [d for d in sorted(Path(a.packs).glob("案件-*") if a.packs else []) if d not in [t[2] for t in todo] and stale(d, papers.get(d.name[-4:], {}), rv)]
        # 先把判过的都重判完（快），再重认答错的，最后才认新的
        for new_one, _, d in [t for t in todo if not t[0]] + [(None, 0, d) for d in again] + [t for t in todo if t[0]]:
            x = d.name[-4:]
            if (most and new >= most) or (new_one is not False and (whole_new() or rule_ver() != ver)):   # 463：认图一件几分钟，中途换了新版就别把手上这一大批认完才看见
                break
            if new_one is None:
                was = papers[x].get("得分")
                set_aside(d)
            new += not 回归样本._latest(d, "单据识别-*.json")
            try:
                got = exam_pack(d, until, a.exam_repo)
                if got is None:
                    if datetime.now() >= until:
                        save("到点 %s" % a.until)
                        return False
                    raise RuntimeError("认图失败")
                papers[x] = dict(got, 重认前=was) if new_one is None else dict(got, **({"重认前": papers[x]["重认前"]} if papers.get(x, {}).get("重认前") else {}))
            except Exception as e:
                papers[x] = {"尾号": x, "出错": clean(e)}
            papers[x]["版本"] = ver
            save()
            print("EXAM %s %s" % (x, papers[x]), flush=True)
        return True

    for n, x in enumerate(order, 1):
        if x in state["件"]:
            continue
        if not do_packs(5):
            return 0
        src, dst = cases[x], root / cases[x].name
        shutil.rmtree(dst, ignore_errors=True)
        (dst / "影像").mkdir(parents=True)
        for f in src.glob("*.json"):
            shutil.copy2(f, dst / f.name)
        for f in (src / "影像").glob("*.jpg"):
            if not f.name.startswith("转正-"):   # 转正图会被重写，不能和原件连着
                try:
                    os.link(f, dst / "影像" / f.name)
                except OSError:
                    shutil.copy2(f, dst / "影像" / f.name)
        t0 = time.time()
        try:
            if not recognize(dst, until):
                if datetime.now() >= until:
                    save("到点 %s" % a.until)
                    print("NIGHT_STOP 做完 %d/%d" % (len(state["件"]), len(order)))
                    return 0
                raise RuntimeError("重认失败")
            state["件"][x] = dict(summary(src, dst), 用时分=round((time.time() - t0) / 60, 1))
            if x in exam and a.exam_repo:
                state["件"][x]["考试已推"] = export_exam(src, dst, a.exam_repo)
        except Exception as e:
            state["件"][x] = {"尾号": x, "出错": clean(e)}
        save()
        print("NIGHT %d/%d %s" % (n, len(order), x), flush=True)
    while do_packs() and a.packs and datetime.now() < until:   # 439：做完了也不收工，等新考题取过来
        save("手上的做完了，等新考题", final=False)
        time.sleep(min(600, max(0, (until - datetime.now()).total_seconds())))
    if a.packs:
        return 0
    save("全部做完")
    print("NIGHT_DONE %d" % len(state["件"]))
    return 0


def selftest():
    ok = []
    with tempfile.TemporaryDirectory() as t:
        o, n = Path(t) / "案件-A0001", Path(t) / "n" / "案件-A0001"
        for d, kind, cash in ((o, "未识别", None), (n, "费用清单", 5.0)):
            (d / "影像").mkdir(parents=True)
            inv = {"类型": "发票", "金额合计": 15.0, "统筹支付": 10.0, "现金支付": cash, "个人账户支付": 0.0}
            (d / "单据识别-A.json").write_text(json.dumps({"逐页": [{"图片": "单据-01.jpg", "识别": inv}, {"图片": "单据-02.jpg", "识别": {"类型": kind}}, {"图片": "单据-03.jpg", "识别": {"类型": "户口本", "户口本户主": "某"}}]}), encoding="utf-8")
            for i in (1, 2, 3):
                (d / "影像" / ("单据-0%d.jpg" % i)).write_bytes(b"x")
        (n / "重复影像.json").write_text(json.dumps({"重复": [{"图片": "单据-02.jpg", "依据": "同号发票（尾号1）"}]}), encoding="utf-8")
        s = summary(o, n)
        ok.append(("新旧对比：类型、金额、重复图", s["类型变了"] == ["单据-02.jpg 未识别→费用清单"] and "没读全→平" in s["发票金额变了"][0] and s["新版多判要删的"] == ["单据-02.jpg 同号发票"]))
        export_exam(o, n, Path(t) / "repo")
        e = Path(t) / "repo" / "新案考试2" / "0001"
        ok.append(("考试导出：户口本的图和字都不出去", sorted(x.name for x in (e / "图片").iterdir()) == ["单据-01.jpg", "单据-02.jpg"] and "户口本" not in (e / "识别-新.json").read_text(encoding="utf-8")))
        far, py = datetime.now() + timedelta(minutes=5), [sys.executable, "-c", "import time;time.sleep(0.2)"]
        calls = iter([False, True, True, False])
        ok.append(("报错里的立案号只留尾号", clean("C:\\\\案件-LA00000020260101000123 坏了") == "C:\\\\案件-尾号0123 坏了"))
        ok.append(("值守忙就等，忙完接着", recognize(o, far, busy=lambda: next(calls, False), cmd=py) is True))
        ok.append(("到点就停", recognize(o, datetime.now() + timedelta(seconds=0.3), busy=lambda: False, cmd=[sys.executable, "-c", "import time;time.sleep(9)"]) is False))
        d = Path(t) / "考题" / "案件-B0017"
        shutil.copytree(n / "影像", d / "影像")
        (d / "接口包-B.json").write_text("{}", encoding="utf-8")
        (d / "晚传.json").write_text('["晚9分 1张 补充资料-事件-费用类"]', encoding="utf-8")
        (d / "补件原因.json").write_text(json.dumps({"原因": "缺清单", "怎么分的": "夜跑自动"}, ensure_ascii=False), encoding="utf-8")
        real, seen = subprocess.run, []

        def fake(cmd, **kw):   # 规则那一步用假的：写一份结论
            if "接口对比.py" in str(cmd):
                seen.append(cmd)
                (d / "对比结果.json").write_text(json.dumps({"规则": [{"编号": "C-材料-清单", "状态": "命中", "说明": "缺：费用清单"}, {"编号": "R7", "状态": "待核"}, {"编号": "R1", "状态": "通过"}]}, ensure_ascii=False), encoding="utf-8")
            return real([sys.executable, "-c", ""], capture_output=True, text=True)
        subprocess.run = fake
        try:
            shutil.copy2(n / "单据识别-A.json", d / "单据识别-B.json")
            got = exam_pack(d, far, Path(t) / "repo")
            sent = [(Path(t) / "repo" / "新案考试2" / "0017").exists()]
            (d / "补件原因.json").write_text(json.dumps({"原因": "缺发票", "怎么分的": "夜跑自动"}, ensure_ascii=False), encoding="utf-8")
            miss = exam_pack(d, far, Path(t) / "repo")
            (d / "晚传.json").write_text('["晚90分 3张 理赔申请书"]', encoding="utf-8")
            sent.append(exam_pack(d, far, Path(t) / "repo").get("得分"))
        finally:
            subprocess.run = real
        img = lambda *g: {"images": {"data": {"subInfo": [{"subTypeName": n, "otherInfos": [{"urlInfos": [{"createTime": t} for t in ts]}]} for n, *ts in g]}}}
        left = lambda p: [len(s["otherInfos"][0]["urlInfos"]) for s in p["images"]["data"]["subInfo"]]
        a1 = first_batch(img(("费用类", "2026-10-08 09:00:00", "2026-10-08 09:50:00"), ("个人税收居民身份声明文件", "2026-10-08 09:03:42")))
        a2 = first_batch(img(("费用类", "2026-10-08 09:00:00", "2026-10-08 18:00:00", "2026-10-09 09:00:00")))
        ok.append(("446 个税声明后面传的是补件；没有声明按最早那天", (left(a1[0]), a1[1], left(a2[0]), a2[1]) == ([1, 1], 1, [2], 1) and first_batch({})[1] == 0))
        ok.append(("449 晚传的几批、隔多久", late_gap(img(("事件1-费用类", "2026-10-08 09:00:00", "2026-10-08 09:50:00", "2026-10-08 09:52:00"), ("个人税收居民身份声明文件", "2026-10-08 09:00:00"), ("补充资料", "2026-10-08 12:00:00")))
                   == ["晚50分 2张 事件-费用类", "晚180分 1张 补充资料"]))
        a3 = first_batch(img(("费用类", "2026-10-08 09:00:00"), ("理赔申请书", "2026-10-08 12:00:00"), ("个人税收居民身份声明文件", "2026-10-08 09:00:00"), ("补充资料-事件1-费用类", "2026-10-08 09:05:00")))
        ok.append(("450 系统后生成的申请书不算补件，「补充资料」才是", (left(a3[0]), a3[1]) == ([1, 1, 1, 0], 1)))
        x = Path(t) / "考题" / "案件-B0009"
        x.mkdir(parents=True)
        (x / "接口包-B.json").write_text(json.dumps(img(("费用类", "2026-10-08 09:00:00", "2026-10-09 09:00:00"))), encoding="utf-8")
        clean_out = split_exam(x, x / "接口包-B.json")
        (x / "补件原因.json").write_text('{"原因": "缺清单", "图": "补全后"}', encoding="utf-8")
        ok.append(("446 没写备注却补过件的不当干净考题；写了的只留补件前", clean_out is False and split_exam(x, x / "接口包-B.json") and 回归样本._load(x / "补件原因.json")["图"] == "补件前"
                   and left(回归样本._load(x / "接口包-B.json")) == [1]))
        ok.append(("448 速度自己算", speed({"1": {"用时分": 5.0, "页数": 20}, "2": {"用时分": 3.0, "页数": 12}, "3": {}}) == {"件": 2, "页": 32, "每件分": 4.0, "每页秒": 15.0} and speed({}) == {}))
        z = Path(t) / "重认" / "案件-B0021"
        z.mkdir(parents=True)
        (z / "单据识别-B.json").write_text("{}", encoding="utf-8")
        sick = [stale(z, {"得分": "没报"}, "460"), stale(z, {"得分": "对"}, "460"), stale(z.with_name("案件-B0031"), {"得分": "对"}, "460"), stale(z, {}, "460")]
        (z / "识别版.txt").write_text("460", encoding="utf-8")
        set_aside(z)
        global MARKED
        keep, before = MARKED, whole_new()
        MARKED = b"old"
        ok.append(("464 只换了 考分.py 也会重开", not before and whole_new()))
        MARKED = keep
        ok.append(("460 认法变了：答错的、抽中的对的重认；认过这版的、不算的不重认；旧结果留着", sick == [True, False, True, False] and not stale(z, {"得分": "没报"}, "460") and (z / "旧识别" / "单据识别-B.json").is_file() and recog_ver().isalnum()))
        v = rule_ver()
        RULE_JSON.append(d / "补件原因.json")
        ok.append(("445 规则文件变了，版本就变 → 判过的会重判", v != rule_ver() and len(v) == 8))
        RULE_JSON.pop()
        ok.append(("439/450 考题自动打分：报对的不推图，单数尾号答错的才推；没见到补件的不打分", got["得分"] == "对" and sent == [False, None] and miss["得分"] == "报了别的"))
        ok.append(("考题：跑规则、只报材料这几类、说明只进私有仓库", got["没过的"] == ["C-材料-清单 命中"] and got["补过件"] and "--docs" in seen[0]
                   and json.loads((Path(t) / "repo" / "新案考试2" / "0017" / "结论.json").read_text(encoding="utf-8"))["补件原因"]["原因"] == "缺发票"))
    for name, good in ok:
        print(("  ✓ " if good else "  ✗ ") + name)
    print("自测：%d/%d 通过" % (sum(g for _, g in ok), len(ok)))
    return 0 if all(g for _, g in ok) else 1


if __name__ == "__main__":
    sys.exit(main())
