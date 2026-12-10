"""条款库建索引（171）：把 数据\\条款库\\ 下 DSH 爬来的条款（PDF / Word）抽成文字，写 数据\\条款库\\_索引.json 给平台「条款查询」用。

- 险种名 = 文件名（去掉扩展名），所以爬下来的文件请按险种名命名；子文件夹可以有。
- PDF 用 PyMuPDF（import fitz）抽字，没有就用 pypdf；扫描件（页里没字）用 RapidOCR 认，认过的记在索引里，下次不重认。
- .docx 直接读里面的 XML；老版 .doc 读不了，标出来，平台里只能点「打开原文」。
- 文件没变（大小、修改时间一样）就沿用上次抽的字，只处理新的和改过的。
用法：python 建索引.py        （平台「重新建索引」按钮调的就是它）
"""
import hashlib
import html
import json
import re
import sys
import time
import zipfile
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
LIB = ROOT / "数据" / "条款库"
OUT = LIB / "_索引.json"
STATUS = LIB / "_建索引进度.json"
EXTS = {".pdf", ".docx", ".doc"}
_ocr = None


def status(**kw):
    kw["时间"] = datetime.now().isoformat(timespec="seconds")
    STATUS.write_text(json.dumps(kw, ensure_ascii=False), encoding="utf-8")


def ocr_png(png):
    global _ocr
    if _ocr is None:
        from rapidocr import RapidOCR
        _ocr = RapidOCR()
    import cv2
    import numpy as np
    img = cv2.imdecode(np.frombuffer(png, np.uint8), cv2.IMREAD_COLOR)
    res = _ocr(img)
    txts = getattr(res, "txts", None)
    if txts is None and isinstance(res, tuple):
        txts = [r[1] for r in (res[0] or [])]
    return "\n".join(txts or [])


def pdf_pages(p):
    try:
        import fitz
    except ImportError:
        from pypdf import PdfReader
        return [(pg.extract_text() or "") for pg in PdfReader(str(p)).pages], 0, 0
    pages, ocred, fails = [], 0, 0
    with fitz.open(str(p)) as doc:
        for pg in doc:
            t = pg.get_text() or ""
            if len(t.strip()) < 20:   # 扫描件：页里没字，渲染成图认
                try:
                    t = ocr_png(pg.get_pixmap(dpi=200).tobytes("png"))
                    ocred += 1
                except Exception as exc:
                    t = t or ""
                    fails += 1
                    print("OCR 失败 %s 第%d页：%s" % (p.name, pg.number + 1, exc))
            pages.append(t)
    return pages, ocred, fails


def docx_pages(p):
    with zipfile.ZipFile(str(p)) as z:
        x = z.read("word/document.xml").decode("utf-8", "ignore")
    x = re.sub(r"</w:p>", "\n", x)
    x = re.sub(r"<w:tab/>", "\t", x)
    x = html.unescape(re.sub(r"<[^>]+>", "", x))
    return [x], 0, 0


def main():
    LIB.mkdir(parents=True, exist_ok=True)
    old = {}
    try:
        for f in json.loads(OUT.read_text(encoding="utf-8")).get("文件", []):
            old[f["rel"]] = f
    except Exception:
        pass
    files = sorted(p for p in LIB.rglob("*") if p.is_file() and p.suffix.lower() in EXTS and not p.name.startswith(("_", "~$")))
    out, new_n, ocr_n, bad_n, started = [], 0, 0, 0, time.time()
    for i, p in enumerate(files, 1):
        rel = p.relative_to(LIB).as_posix()
        st = p.stat()
        o = old.get(rel)
        if o and o.get("size") == st.st_size and o.get("mtime") == int(st.st_mtime) and not o.get("错误"):
            o["name"] = re.sub(r"__[0-9A-Za-z]{6,}$", "", p.stem)
            out.append(o)
            continue
        status(进度="%d/%d" % (i, len(files)), 当前=rel)
        # 172：DSH 爬的文件名是「险种全名__attachId前8位.pdf」，显示和搜索时去掉后缀（后缀留在文件名里防重名）
        name = re.sub(r"__[0-9A-Za-z]{6,}$", "", p.stem)
        rec = {"id": hashlib.sha1(rel.encode("utf-8")).hexdigest()[:12], "name": name, "rel": rel,
               "ext": p.suffix.lower(), "size": st.st_size, "mtime": int(st.st_mtime)}
        try:
            if rec["ext"] == ".pdf":
                pages, ocred, fails = pdf_pages(p)
            elif rec["ext"] == ".docx":
                pages, ocred, fails = docx_pages(p)
            else:
                pages, ocred, fails = [], 0, 0
                rec["错误"] = "老版 .doc 读不了字，点「打开原文」看"
            rec["pages"] = pages
            if ocred:
                rec["认图页数"] = ocred
                ocr_n += 1
            if pages and not any(t.strip() for t in pages):
                rec["无文字"] = True
            if fails:
                rec["错误"] = "%d 页是扫描件、认图失败（下次建索引再试）" % fails
        except Exception as exc:
            rec["pages"] = []
            rec["错误"] = "读不了：%s" % str(exc)[:120]
        if rec.get("错误"):
            bad_n += 1
        out.append(rec)
        new_n += 1
    OUT.write_text(json.dumps({"建于": datetime.now().isoformat(timespec="seconds"), "共": len(out), "文件": out},
                              ensure_ascii=False), encoding="utf-8")
    msg = "共 %d 份，这次新抽 %d 份（其中 %d 份扫描件认了图），%d 份读不了，用时 %d 秒" % (len(out), new_n, ocr_n, bad_n, time.time() - started)
    status(进度="完成", 结果=msg)
    print("OK " + msg)


if __name__ == "__main__":
    sys.exit(main())
