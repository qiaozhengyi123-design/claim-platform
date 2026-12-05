# -*- coding: utf-8 -*-
"""07 初审 · 费用/病历影像云端识别（先本地脱敏，再发平台已配置的图片模型）。

本地识别（影像识别.py）认不准时的补充手段，默认不跑（一键脚本加 -Cloud 才跑）。
模型用平台「接口设置」里的那一套（数据/settings.json：endpoint、key、imageModel），不另接别家。

只处理费用、事故证明、病历、诊断类影像；身份证明、银行卡、税单、申请书、声明书一律不发。
每张图：下载 → 本地 RapidOCR 找字的位置 → 把客户姓名/证件号/电话、病历号/住院号等整块涂黑 →
缩图 → 发图片模型认单据类型、医院、日期、金额 → 汇总。
涂黑后的图存在本机 影像/已脱敏/，发出去的就是这些图，可以随时抽查。

输出（都在案件目录，不进仓库）：
  单据识别-<立案号>.json     每页的识别结果 + 发送记录（与本地识别同名，后跑的覆盖先跑的）
  费用发票明细-<立案号>.json  对比台认的 发票 列表，供 R1 案件分类、发票查重
配置：--settings 指定平台 settings.json；不指定就从脚本目录往上找 数据/settings.json；
      环境变量 VL_ENDPOINT / VL_KEY / VL_MODEL 可临时覆盖
用法：
  python 影像云识别.py --input <接口包.json> --out <案件目录>
  python 影像云识别.py --selftest      # 不联网、不跑 OCR
"""
import argparse
import base64
import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime
from pathlib import Path

SEND_KEYWORDS = ("费用", "事故", "病历", "诊断", "医疗")
NEVER_SEND = ("身份", "银行", "存折", "税", "申请书", "声明")
PII_LABELS = ("姓名", "患者", "病人", "住院号", "病历号", "门诊号", "病案号", "身份证", "证件", "电话",
              "手机", "住址", "地址", "联系人", "卡号", "账号", "医保编号", "个人编号", "社保号", "参保人",
              "社保卡", "保障卡", "医保卡", "就诊卡",   # 真实发票上有「社会保障卡号」「社保卡号」
              # 015 抽查漏涂：发票上的工作人员、病历上的医师签名、报告上的「ID 号」
              "收款人", "复核", "录入", "开票人", "经办", "医师", "医生", "签名", "ID号", "ID:", "ID：", "检查号", "登记号")
ID_RE = re.compile(r"(?<!\d)[1-9]\d{16}[\dXx](?![\dXx])")
PHONE_RE = re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")
MAX_SIDE = 1600
PROMPT = """你是保险理赔初审助手。看这一页理赔影像（个人信息已涂黑），只输出一个 JSON 对象，不要解释：
{"类型":"发票|费用清单|诊断证明|门诊病历|出院小结|入院记录|病案首页|事故证明|其他",
 "清晰":true或false,"医院":"","日期":"YYYY-MM-DD",
 "发票号码":"","金额合计":0,"现金支付":0,"个人账户支付":0,"统筹支付":0,
 "页码":"如 第2页/共3页，没有就空","有合计行":true或false,"诊断":""}
看不清或没有的字段填空字符串或 0，不要猜。金额只填数字。"""


def _text(v):
    return str(v if v is not None else "").strip()


def known_pii(bundle):
    reg = (((bundle.get("registerDetail") or {}).get("data") or {}).get("registerInfoDTO")) or {}
    scan = ((bundle.get("scanDetail") or {}).get("data")) or {}
    values = [reg.get("rgtantname"), scan.get("customername"), reg.get("rgtidno"), scan.get("customeridno"),
              reg.get("rgtantmobile"), reg.get("rgtantphone"), scan.get("phone"), reg.get("assigneename")]
    return sorted({_text(v) for v in values if len(_text(v)) >= 2}, key=len, reverse=True)


def is_pii_line(text, known):
    t = text.replace(" ", "")
    return (any(k in t for k in known) or bool(ID_RE.search(t)) or bool(PHONE_RE.search(t))
            or any(label in t for label in PII_LABELS))


def pick_images(bundle, host):
    sub = (((bundle.get("images") or {}).get("data") or {}).get("subInfo")) or []
    picks = []
    for item in sub:
        cat = _text(item.get("subTypeName"))
        if any(n in cat for n in NEVER_SEND) or not any(k in cat for k in SEND_KEYWORDS):
            continue
        for other in item.get("otherInfos") or []:
            for info in (other or {}).get("urlInfos") or []:
                url = _text(info.get("url") or info.get("tifUrl"))
                if url:
                    picks.append((cat, url if url.startswith("http") else host.rstrip("/") + url))
    return picks


def mask_image(engine, data, known):
    """本地 OCR 定位 → 个人信息所在行整块涂黑（标签行连同右侧紧挨的一块）→ 缩图后返回 JPEG 字节、涂黑块数、本地认出的字数。"""
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return None, 0, 0
    result = engine(img)
    boxes = [np.array(b, dtype=np.int32) for b in (result.boxes if result.boxes is not None else [])]
    texts = [str(t) for t in (result.txts or [])]
    chars = sum(len(re.sub(r"\s", "", t)) for t in texts)   # 092：本地认出的字数，给「清晰」做第二意见
    hit = set()
    for i, text in enumerate(texts):
        if is_pii_line(text, known):
            hit.add(i)
            if len(text.replace(" ", "")) <= 6 and i + 1 < len(texts):
                hit.add(i + 1)   # 「姓名：」单独一块时，值在紧挨的下一块
    for i in hit:
        if i < len(boxes):
            cv2.fillPoly(img, [boxes[i]], (0, 0, 0))
    h, w = img.shape[:2]
    scale = MAX_SIDE / max(h, w)
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 85])
    return (buf.tobytes() if ok else None), len(hit), chars


def load_config(settings_path=None):
    """读平台接口设置。返回 (endpoint, key, model)；没 key 返回 None。"""
    data = {}
    candidates = [Path(settings_path)] if settings_path else []
    if os.environ.get("CLAIMS_SETTINGS"):
        candidates.append(Path(os.environ["CLAIMS_SETTINGS"]))
    here = Path(__file__).resolve().parent
    candidates += [d / "数据" / "settings.json" for d in [here, *here.parents]]
    for c in candidates:
        if c.is_file():
            data = json.loads(c.read_text(encoding="utf-8-sig"))
            break
    endpoint = os.environ.get("VL_ENDPOINT") or data.get("endpoint") or "https://api.deepseek.com"
    key = os.environ.get("VL_KEY") or data.get("key") or ""
    model = os.environ.get("VL_MODEL") or data.get("imageModel") or data.get("textModel") or "deepseek-flash"
    return (endpoint.rstrip("/"), key, model) if key else None


def ask_model(jpeg, key, model, endpoint):
    body = json.dumps({
        "model": model,
        "temperature": 0,
        "messages": [{"role": "user", "content": [
            {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + base64.b64encode(jpeg).decode()}},
            {"type": "text", "text": PROMPT}]}],
    }).encode("utf-8")
    req = urllib.request.Request(endpoint + "/chat/completions", data=body,
                                 headers={"Authorization": "Bearer " + key, "Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=90) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["choices"][0]["message"]["content"], data.get("usage") or {}


def parse_reply(text):
    m = re.search(r"\{.*\}", text or "", re.S)
    if not m:
        return {}
    try:
        return json.loads(m.group(0))
    except ValueError:
        return {}


def to_invoices(pages):
    rows = []
    for p in pages:
        r = p.get("识别") or {}
        if r.get("类型") != "发票":
            continue
        rows.append({"序号": len(rows) + 1, "发票号码": _text(r.get("发票号码")), "收款单位": _text(r.get("医院")),
                     "金额合计": r.get("金额合计") or 0, "现金支付": r.get("现金支付") or 0,
                     "个人账户支付": r.get("个人账户支付") or 0, "来源图片": p.get("图片")})
    return rows


def run(bundle, out_dir, host, key, model, endpoint):
    case_no = _text((((bundle.get("registerDetail") or {}).get("data") or {}).get("registerInfoDTO") or {}).get("rgtno")) or "未知"
    picks = pick_images(bundle, host)
    if not picks:
        print("NO_EXPENSE_IMAGE")
        return 2
    from rapidocr import RapidOCR
    engine = RapidOCR()
    known = known_pii(bundle)
    masked_dir = Path(out_dir) / "影像" / "已脱敏"
    masked_dir.mkdir(parents=True, exist_ok=True)
    pages, tokens, started = [], 0, time.time()
    for index, (cat, url) in enumerate(picks, 1):
        page = {"序号": index, "类别": cat}
        try:
            jpeg, n_mask, n_chars = mask_image(engine, urllib.request.urlopen(url, timeout=30).read(), known)
            if not jpeg:
                raise ValueError("图片解不开")
            name = "%02d-%s.jpg" % (index, re.sub(r"[^\w一-鿿-]", "", cat))
            (masked_dir / name).write_bytes(jpeg)
            reply, usage = ask_model(jpeg, key, model, endpoint)
            tokens += int(usage.get("total_tokens") or 0)
            page.update({"图片": name, "涂黑块数": n_mask, "本地字数": n_chars, "识别": parse_reply(reply)})
        except Exception as exc:
            page["错误"] = str(exc)[:200]
        pages.append(page)
    invoices = to_invoices(pages)
    out = Path(out_dir)
    (out / ("单据识别-%s.json" % case_no)).write_text(json.dumps({
        "模型": model, "识别时间": datetime.now().isoformat(timespec="seconds"),
        "张数": len(picks), "失败": sum(1 for p in pages if "错误" in p), "用时秒": round(time.time() - started),
        "tokens": tokens, "发送说明": "只发费用/事故/病历/诊断类，发前已本地涂黑个人信息；发出的图在 影像/已脱敏/",
        "逐页": pages}, ensure_ascii=False, indent=2), encoding="utf-8")
    inv_file = out / ("费用发票明细-%s.json" % case_no)
    other_source = False
    if inv_file.is_file():
        try:
            other_source = not str(json.loads(inv_file.read_text(encoding="utf-8-sig")).get("来源", "")).startswith("影像云识别")
        except ValueError:
            other_source = True
    if invoices and not other_source:   # 别的采集脚本写过的发票明细不覆盖
        inv_file.write_text(json.dumps(
            {"来源": "影像云识别.py（%s）" % model, "发票": invoices}, ensure_ascii=False, indent=2), encoding="utf-8")
    types = {}
    for p in pages:
        t = (p.get("识别") or {}).get("类型") or ("失败" if "错误" in p else "未识别")
        types[t] = types.get(t, 0) + 1
    print("CLOUD_OK=%s 张数=%d 发票=%d 用时=%ds tokens=%d 类型=%s" % (
        case_no, len(picks), len(invoices), time.time() - started, tokens, json.dumps(types, ensure_ascii=False)))
    return 0


def _cfg_ok():
    import tempfile
    with tempfile.TemporaryDirectory() as tmp:
        f = Path(tmp) / "settings.json"
        f.write_text(json.dumps({"endpoint": "https://api.example.com/", "key": "k1", "imageModel": "m1"}), encoding="utf-8")
        saved = {k: os.environ.pop(k, None) for k in ("VL_ENDPOINT", "VL_KEY", "VL_MODEL", "CLAIMS_SETTINGS")}
        try:
            got = load_config(str(f))
            f.write_text(json.dumps({"endpoint": "https://x"}), encoding="utf-8")
            none = load_config(str(f))
        finally:
            for k, v in saved.items():
                if v is not None:
                    os.environ[k] = v
        return got == ("https://api.example.com", "k1", "m1") and none is None


def selftest():
    bundle = {
        "registerDetail": {"data": {"registerInfoDTO": {"rgtno": "LA1", "rgtantname": "张三", "rgtidno": "11010119900101001X", "rgtantmobile": "13800000000"}}},
        "images": {"data": {"subInfo": [
            {"subTypeName": "身份证明类", "otherInfos": [{"urlInfos": [{"url": "/id"}]}]},
            {"subTypeName": "事件1-费用类", "otherInfos": [{"urlInfos": [{"url": "/fee1"}, {"url": "/fee2"}]}]},
            {"subTypeName": "转账银行卡/存折", "otherInfos": [{"urlInfos": [{"url": "/bank"}]}]},
            {"subTypeName": "事件1-事故证明", "otherInfos": [{"urlInfos": [{"url": "/acc"}]}]},
            {"subTypeName": "理赔申请书", "otherInfos": [{"urlInfos": [{"url": "/app"}]}]}]}},
    }
    known = known_pii(bundle)
    picks = [u for _, u in pick_images(bundle, "https://h")]
    reply = '好的：```json\n{"类型":"发票","医院":"某市人民医院","发票号码":"0012","金额合计":820.5,"现金支付":300,"个人账户支付":20}\n```'
    pages = [{"图片": "01.jpg", "识别": parse_reply(reply)}, {"图片": "02.jpg", "识别": {"类型": "费用清单"}}]
    inv = to_invoices(pages)
    checks = [
        ("只挑费用/事故类，不碰身份证、银行卡、申请书", picks == ["https://h/fee1", "https://h/fee2", "https://h/acc"]),
        ("已知姓名所在行要涂", is_pii_line("患者 张 三", known) and is_pii_line("缴款人张三", known)),
        ("证件号、手机号要涂", is_pii_line("11010119900101001X", []) and is_pii_line("联系13912345678", [])),
        ("住院号等标签行要涂", is_pii_line("住院号：A12345", [])),
        ("工作人员、医师、ID 号要涂", is_pii_line("收款人：某某", []) and is_pii_line("主治医师", []) and is_pii_line("ID号 0012", [])),
        ("金额、医院、日期不涂", not is_pii_line("合计 820.50", known) and not is_pii_line("某市人民医院", known) and not is_pii_line("2026-11-01", known)),
        ("发票号码不当手机号涂", not is_pii_line("发票号码 00123456789012345678", [])),
        ("模型回复里夹杂文字也能取出 JSON", pages[0]["识别"].get("金额合计") == 820.5),
        ("读平台接口设置", _cfg_ok()),
        ("只把发票转成发票明细", len(inv) == 1 and inv[0]["收款单位"] == "某市人民医院" and inv[0]["现金支付"] == 300),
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
    parser = argparse.ArgumentParser(description="07 初审：费用/病历影像云端识别（先脱敏）")
    parser.add_argument("--input")
    parser.add_argument("--out")
    parser.add_argument("--host", default="https://core.minshenglife.com")
    parser.add_argument("--settings", help="平台 数据/settings.json 路径")
    parser.add_argument("--selftest", action="store_true")
    args = parser.parse_args(argv)
    if args.selftest:
        return selftest()
    if not args.input or not args.out:
        parser.error("需要 --input 和 --out")
    config = load_config(args.settings)
    if not config:
        print("NO_API_KEY：平台接口设置里没有 key（数据/settings.json）")
        return 4
    endpoint, key, model = config
    bundle = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
    return run(bundle, args.out, args.host, key, model, endpoint)


if __name__ == "__main__":
    raise SystemExit(main())
