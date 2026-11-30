# -*- coding: utf-8 -*-
"""07 初审 · 身份证影像识别（本地 OCR，只读取图）。

从接口包的 queryImage.urlInfos 取「身份证明类」图片地址，直接 GET 拿 JPEG（010 反馈：签名地址，
不用点下载），缩图后用 RapidOCR 识别，找出身份证正面，提取 姓名/性别/出生日期/住址/身份证号，
写成对比台认的 影像OCR字段-<立案号>.json，供 C-影像-1「影像与客户信息一致性」使用。

图片和识别结果只落在本机案件目录，不进仓库。
用法：
    python 影像识别.py --input <接口包.json> --out <案件目录>
    python 影像识别.py --selftest     # 只测字段解析，不联网、不跑 OCR
"""
import argparse
import json
import re
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

ID_CATEGORY = "身份证明"     # 影像类别名包含这几个字就算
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


def ocr_lines(engine, data):
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return []
    h, w = img.shape[:2]
    scale = MAX_SIDE / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    result = engine(img)
    return [str(t).strip() for t in (result.txts or []) if str(t).strip()]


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


def run(bundle, out_dir, host):
    reg = ((bundle.get("registerDetail") or {}).get("data") or {}).get("registerInfoDTO") or {}
    known_name = str(reg.get("rgtantname") or "").strip()
    case_no = str(((bundle.get("registerDetail") or {}).get("data") or {}).get("registerInfoDTO", {}).get("rgtno") or "未知")
    urls = id_image_urls(bundle, host)
    if not urls:
        print("NO_ID_IMAGE")
        return 2
    from rapidocr import RapidOCR
    engine = RapidOCR()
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
        lines = ocr_lines(engine, data)
        if not is_front(lines):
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
        return 0
    print("NO_ID_FRONT 共%d张，用时%.0fs" % (len(urls), time.time() - started))
    return 3


def selftest():
    lines = ["姓名张三", "性别男民族汉", "出生1990年1月1日", "住址河南省洛阳市偃师区", "某村1号", "公民身份号码", "110101199001010015"]
    f = parse_id_card(lines)
    bundle = {"images": {"data": {"subInfo": [
        {"subTypeName": "身份证明类", "otherInfos": [{"urlInfos": [{"url": "/download/api/v1/download/file?objectKey=a"}, {"tifUrl": "https://x/b"}]}]},
        {"subTypeName": "事件1-费用类", "otherInfos": [{"urlInfos": [{"url": "/c"}]}]}]}}}
    urls = id_image_urls(bundle, "https://core.example")
    checks = [
        ("姓名", f.get("姓名") == "张三"),
        ("性别", f.get("性别") == "男"),
        ("出生日期补零", f.get("出生日期") == "1990-01-01"),
        ("住址跨行拼接", f.get("住址") == "河南省洛阳市偃师区某村1号"),
        ("身份证号校验通过才收", f.get("身份证号") == "110101199001010015" and "身份证号" not in parse_id_card(["110101199001010018"])),
        ("校验码 X 大写", id_checksum_ok("11010519491231002x")),
        ("正面判定", is_front(lines) and not is_front(["中华人民共和国", "居民身份证", "签发机关"])),
        ("只取身份证明类、补全地址", urls == ["https://core.example/download/api/v1/download/file?objectKey=a", "https://x/b"]),
        ("缺字段不臆造", parse_id_card(["性别女"]) == {"性别": "女"}),
        ("姓名标签认丢时按名字原样出现兜底", parse_id_card(["张三", "性别男"], "张三").get("姓名") == "张三"),
        ("证件上没这个名字就不顶替", "姓名" not in parse_id_card(["居民身份证", "性别男"], "张三")),
        ("出生标签认丢也能取日期", parse_id_card(["1990年1月1日"]).get("出生日期") == "1990-01-01"),
    ]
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
    parser = argparse.ArgumentParser(description="07 初审：身份证影像识别")
    parser.add_argument("--input", help="接口包 JSON")
    parser.add_argument("--out", help="案件目录")
    parser.add_argument("--host", default="https://core.minshenglife.com", help="图片相对地址的前缀")
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args(argv)
    if args.selftest:
        return selftest()
    if not args.input or not args.out:
        parser.error("需要 --input 和 --out")
    bundle = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
    return run(bundle, args.out, args.host)


if __name__ == "__main__":
    raise SystemExit(main())
