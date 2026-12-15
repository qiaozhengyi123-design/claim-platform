# -*- coding: utf-8 -*-
"""07 初审 · 情况说明（调查报告）生成：直接出 JPG 传系统，不用打印。

版式照用户的样板：标题、正文（立案号/出险人/申请人/关系/原因）、特此说明、说明人签名、日期。
签名图从本机样板里取（.doc/.docx/图片都行），样板和签名只放本机，不进仓库。
关系和原因每次由用户填写，工具不猜。

用法：
  python 情况说明生成.py --case LA... --insured 出险人 --applicant 申请人 --relation 父子 \
      --sign-from "C:\\...\\样板.doc" --out 输出目录
  可选：--reason "因出生证明丢失，所以无法提供"（默认就是这句）--date 2026-12-01（默认今天）--title 调查报告
  python 情况说明生成.py --selftest
"""
import argparse
import io
import re
import sys
from datetime import date
from pathlib import Path

DPI = 150
PAGE = (1240, 1754)              # A4 @150dpi
LEFT, RIGHT, TOP = 188, 188, 150  # 样板页边距：左右 1.25 英寸，上 1 英寸
TITLE_PT, BODY_PT = 20, 17
DEFAULT_REASON = "因出生证明丢失，所以无法提供"
FONT_CANDIDATES = {
    "song": ["C:/Windows/Fonts/simsun.ttc", "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc"],
    "kai": ["C:/Windows/Fonts/simkai.ttf", "/usr/share/fonts/opentype/noto/NotoSerifCJK-Regular.ttc"],
}


def _px(pt):
    return int(round(pt * DPI / 72))


def _font(kind, pt):
    from PIL import ImageFont
    for path in FONT_CANDIDATES[kind]:
        if Path(path).is_file():
            return ImageFont.truetype(path, _px(pt))
    raise FileNotFoundError("找不到字体：%s" % "、".join(FONT_CANDIDATES[kind]))


def extract_signature(path):
    """从样板里取签名图：图片文件直接用；.doc/.docx 按 JPEG/PNG 文件头在二进制里找第一张图。"""
    from PIL import Image
    data = Path(path).read_bytes()
    if Path(path).suffix.lower() in (".jpg", ".jpeg", ".png"):
        return Image.open(io.BytesIO(data)).convert("RGB")
    if Path(path).suffix.lower() == ".docx":
        import zipfile
        with zipfile.ZipFile(path) as z:
            media = sorted(n for n in z.namelist() if n.startswith("word/media/"))
            if media:
                return Image.open(io.BytesIO(z.read(media[0]))).convert("RGB")
    start = data.find(b"\xff\xd8\xff")
    if start >= 0:
        end = data.find(b"\xff\xd9", start)
        while end >= 0:
            try:
                return Image.open(io.BytesIO(data[start:end + 2])).convert("RGB")
            except Exception:
                end = data.find(b"\xff\xd9", end + 2)
    start = data.find(b"\x89PNG\r\n\x1a\n")
    if start >= 0:
        return Image.open(io.BytesIO(data[start:])).convert("RGB")
    raise ValueError("样板里没找到签名图：%s" % path)


def body_text(case_no, insured, applicant, relation, reason):
    relation = relation if relation.endswith("关系") else relation + "关系"
    reason = reason.rstrip("。")
    return "立案号：%s，出险人：%s，申请人：%s。经核实%s与%s系%s，%s。" % (case_no, insured, applicant, insured, applicant, relation, reason)


def wrap(draw, text, font, width, indent):
    lines, line, first = [], "", True
    for ch in text:
        limit = width - (indent if first else 0)
        # 标点不放行首：超宽也先挂在本行末尾
        if draw.textlength(line + ch, font=font) > limit and ch not in "，。；：！？、）》”":
            lines.append((line, first))
            line, first = ch, False
        else:
            line += ch
    if line:
        lines.append((line, first))
    return lines


def render(case_no, insured, applicant, relation, reason, day, signature, title="调查报告"):
    from PIL import Image, ImageChops, ImageDraw
    page = Image.new("RGB", PAGE, "white")
    d = ImageDraw.Draw(page)
    song_t, song_b, kai = _font("song", TITLE_PT), _font("song", BODY_PT), _font("kai", BODY_PT)
    lh = int(_px(BODY_PT) * 1.75)
    width = PAGE[0] - LEFT - RIGHT
    indent = int(d.textlength("两字", font=song_b))
    y = TOP
    tw = d.textlength(title, font=song_t)
    d.text(((PAGE[0] - tw) / 2, y), title, font=song_t, fill="black")
    y += int(_px(TITLE_PT) * 1.75) + lh
    for line, first in wrap(d, body_text(case_no, insured, applicant, relation, reason), song_b, width, indent):
        d.text((LEFT + (indent if first else 0), y), line, font=song_b, fill="black")
        y += lh
    d.text((LEFT + indent, y), "特此说明！", font=song_b, fill="black")
    y += lh * 2
    sx = LEFT + int(width * 0.58)
    label = "说明人："
    d.text((sx, y), label, font=song_b, fill="black")
    if signature is not None:
        sig_h = int(lh * 1.6)
        sig = signature.resize((max(1, int(signature.width * sig_h / signature.height)), sig_h))
        ox, oy = int(sx + d.textlength(label, font=song_b)), y - int(lh * 0.45)
        region = page.crop((ox, oy, ox + sig.width, oy + sig.height))
        page.paste(ImageChops.multiply(region, sig), (ox, oy))   # 白底变透明，只留笔迹
    y += lh
    d.text((sx, y), day, font=kai, fill="black")
    return page


def run(args):
    if not re.fullmatch(r"[A-Za-z0-9]{6,30}", args.case):
        raise ValueError("立案号格式不对：%s" % args.case)
    for name, value in (("出险人", args.insured), ("申请人", args.applicant), ("关系", args.relation)):
        if not value.strip():
            raise ValueError("%s不能为空" % name)
    signature = extract_signature(args.sign_from) if args.sign_from else None
    page = render(args.case, args.insured.strip(), args.applicant.strip(), args.relation.strip(),
                  args.reason.strip(), args.date, signature, args.title)
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    file = out / ("情况说明-%s.jpg" % args.case)
    page.save(file, "JPEG", quality=92, dpi=(DPI, DPI))
    print("SM_OK=%s" % file)
    return 0


SEX = {"1": "男", "2": "女", "男": "男", "女": "女"}


def relation_of(applicant_sex, insured_sex):
    """223 用户定：理赔层申请人男+出险人女=父女，男男=父子，女女=母女，女男=母子。"""
    a, i = SEX.get(str(applicant_sex or "").strip()), SEX.get(str(insured_sex or "").strip())
    if not a or not i:
        return ""
    return ("父" if a == "男" else "母") + ("子" if i == "男" else "女")


def _find_rule(obj, code):
    if isinstance(obj, dict):
        if obj.get("编号") == code:
            return obj
        obj = list(obj.values())
    if isinstance(obj, list):
        for x in obj:
            hit = _find_rule(x, code)
            if hit:
                return hit
    return None


def from_case(case_dir, sign_from, day=None, force=False):
    """223：值守用。对比结果里「孙辈缺出生证明/情况说明」才生成；名字性别取接口包。
    输出最后一行 SM_OK=<文件> / SM_SKIP <原因> / SM_FAIL <原因>。"""
    import json
    d = Path(case_dir)
    if not force and (d / "已传情况说明.json").is_file():
        return "SM_SKIP 已传过"
    try:
        res = json.loads((d / "对比结果.json").read_text(encoding="utf-8"))
    except Exception:
        return "SM_SKIP 没有对比结果"
    rule = _find_rule(res, "C-材料-关系") or {}
    # 259：孙辈、不同户（户口本上没有被保人）都证明不了父母子女关系，都要出情况说明（用户批 0721）
    # 296：用户批 0746「缺少关系证明没有生成情况说明」——未成年一份关系证明都没有（命中「缺关系证明」）也出
    need = (rule.get("状态") == "待核" and any(k in str(rule.get("说明", "")) for k in ("孙辈", "不同户"))) \
        or (rule.get("状态") == "命中" and "缺关系证明" in str(rule.get("说明", "")))
    if (not force) and not need:
        return "SM_SKIP 不需要情况说明"
    bundles = sorted(d.glob("接口包-*.json"), key=lambda p: p.stat().st_mtime)
    if not bundles:
        return "SM_FAIL 没有接口包"
    b = json.loads(bundles[-1].read_text(encoding="utf-8"))
    data = lambda k: ((b.get(k) or {}).get("data") if isinstance(b.get(k), dict) else None) or {}
    reg = data("registerDetail").get("registerInfoDTO") or {}
    scan = data("scanDetail")
    case = str(reg.get("rgtno") or scan.get("rgtno") or "").strip()
    applicant, insured = str(reg.get("rgtantname") or "").strip(), str(scan.get("customername") or "").strip()
    relation = relation_of(reg.get("rgtantsex"), scan.get("customersex"))
    if not (case and applicant and insured and relation):
        return "SM_FAIL 接口包缺立案号/申请人/出险人/性别"
    if applicant == insured:
        return "SM_SKIP 申请人是本人"
    ns = argparse.Namespace(case=case, insured=insured, applicant=applicant, relation=relation, reason=DEFAULT_REASON,
                            date=day or date.today().isoformat(), title="调查报告", sign_from=sign_from, out=str(d))
    run(ns)
    return "SM_OK=%s" % (d / ("情况说明-%s.jpg" % case))


def selftest():
    import tempfile
    from PIL import Image, ImageDraw
    sig = Image.new("RGB", (400, 200), "white")
    ImageDraw.Draw(sig).line([(20, 150), (380, 40)], fill="black", width=12)
    checks = []
    text = body_text("LA0000000000000001", "张小明", "张大明", "父子", DEFAULT_REASON + "。")
    checks.append(("正文拼装与样板一致", text == "立案号：LA0000000000000001，出险人：张小明，申请人：张大明。经核实张小明与张大明系父子关系，因出生证明丢失，所以无法提供。"))
    checks.append(("关系已带「关系」不重复", "父子关系关系" not in body_text("A1", "甲", "乙", "父子关系", "x")))
    with tempfile.TemporaryDirectory() as tmp:
        sig_file = Path(tmp) / "sig.jpg"
        sig.save(sig_file)
        blob = Path(tmp) / "样板.doc"
        blob.write_bytes(b"\xd0\xcf\x11\xe0header" + sig_file.read_bytes() + b"tail")
        got = extract_signature(blob)
        checks.append(("从 .doc 二进制里抠出签名图", got.size == (400, 200)))
        ns = argparse.Namespace(case="LA0000000000000001", insured="张小明", applicant="张大明", relation="父子",
                                reason=DEFAULT_REASON, date="2026-12-01", title="调查报告", sign_from=str(blob), out=tmp)
        run(ns)
        img = Image.open(Path(tmp) / "情况说明-LA0000000000000001.jpg")
        checks.append(("出 A4 JPG", img.size == PAGE))
        dark = sum(1 for p in img.convert("L").tobytes() if p < 128)
        checks.append(("页面上有字和签名", dark > 3000))
        from PIL import ImageDraw as _D
        lines = wrap(_D.Draw(img), "一" * 30 + "，二", _font("song", BODY_PT), 500, 0)
        checks.append(("标点不落行首", all(not l.startswith("，") for l, _ in lines)))
        try:
            run(argparse.Namespace(**dict(vars(ns), relation=" ")))
            checks.append(("关系为空要报错", False))
        except ValueError:
            checks.append(("关系为空要报错", True))
        # 223：关系按性别拼；--from-case 只在孙辈待核时出
        checks.append(("性别拼关系", [relation_of(*x) for x in (("1", "2"), ("1", "1"), ("2", "2"), ("2", "1"), ("", "1"))] == ["父女", "父子", "母女", "母子", ""]))
        import json
        cd = Path(tmp) / "案件"
        cd.mkdir()
        (cd / "对比结果.json").write_text(json.dumps({"材料": [{"编号": "C-材料-关系", "状态": "通过", "说明": "已见：户口本 2 页"}]}, ensure_ascii=False), encoding="utf-8")
        checks.append(("不缺就不出", from_case(cd, None) == "SM_SKIP 不需要情况说明"))
        (cd / "对比结果.json").write_text(json.dumps({"材料": [{"编号": "C-材料-关系", "状态": "待核", "说明": "户口本上被保人是孙辈，要出生证明"}]}, ensure_ascii=False), encoding="utf-8")
        (cd / "接口包-X.json").write_text(json.dumps({"registerDetail": {"code": "0", "data": {"registerInfoDTO": {"rgtno": "LA0000000000000001", "rgtantname": "张大明", "rgtantsex": "1"}}},
                                                      "scanDetail": {"code": "0", "data": {"customername": "张小红", "customersex": "2"}}}, ensure_ascii=False), encoding="utf-8")
        line = from_case(cd, str(blob), "2026-12-13")
        checks.append(("孙辈缺证明就出一张（父女）", line.startswith("SM_OK=") and (cd / "情况说明-LA0000000000000001.jpg").is_file()))
        (cd / "对比结果.json").write_text(json.dumps({"材料": [{"编号": "C-材料-关系", "状态": "命中", "说明": "未成年缺关系证明（户口本首页+被保人页，或出生证明）"}]}, ensure_ascii=False), encoding="utf-8")
        checks.append(("296 一份关系证明都没有（0746）也出", from_case(cd, str(blob), "2026-12-13").startswith("SM_OK=")))
        (cd / "已传情况说明.json").write_text("{}", encoding="utf-8")
        checks.append(("传过就不再出", from_case(cd, None) == "SM_SKIP 已传过"))
    passed = 0
    for name, ok in checks:
        print(("  ✓ " if ok else "  ✗ ") + name)
        passed += bool(ok)
    print("\n自测：%d/%d 通过" % (passed, len(checks)))
    return 0 if passed == len(checks) else 1


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
    p = argparse.ArgumentParser(description="生成情况说明 JPG")
    p.add_argument("--case")
    p.add_argument("--insured", default="")
    p.add_argument("--applicant", default="")
    p.add_argument("--relation", default="", help="如 父子、母女、祖孙；必填，工具不猜")
    p.add_argument("--reason", default=DEFAULT_REASON)
    p.add_argument("--date", default=date.today().isoformat())
    p.add_argument("--title", default="调查报告")
    p.add_argument("--sign-from", dest="sign_from", help="本机样板（.doc/.docx）或签名图片")
    p.add_argument("--out", default=".")
    p.add_argument("--selftest", action="store_true")
    p.add_argument("--force", action="store_true", help="229：试传用，不管要不要都出一张（用户 12-13 让随便找件试）")
    p.add_argument("--from-case", dest="from_case", help="223：案件目录；按对比结果和接口包自动判断要不要、自动填")
    a = p.parse_args(argv)
    if a.selftest:
        return selftest()
    if a.from_case:
        try:
            line = from_case(a.from_case, a.sign_from, force=a.force)
        except Exception as exc:
            line = "SM_FAIL %s" % exc
        print(line)
        return 0 if line.startswith(("SM_OK", "SM_SKIP")) else 1
    if not a.case:
        p.error("需要 --case")
    try:
        return run(a)
    except Exception as exc:
        print("失败：%s" % exc, file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
