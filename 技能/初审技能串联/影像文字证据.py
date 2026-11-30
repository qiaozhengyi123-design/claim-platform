"""按页生成供影像目录核验的 OCR 证据。材料类别与必读片段由调用方指定。"""
import hashlib
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "源码"))
from 本地识别 import recognize


def inspect_page(directory, relative, material, expected):
    base = Path(directory).resolve()
    page = (base / relative).resolve()
    if not page.is_relative_to(base) or not page.is_file():
        raise ValueError("影像路径不在本案目录中")
    digest = hashlib.sha256(page.read_bytes()).hexdigest()
    entry = {"file": page.relative_to(base).as_posix(), "sha256": digest,
             "type": material, "readable": False}
    result = recognize(page)
    if hashlib.sha256(page.read_bytes()).hexdigest() != digest:
        raise ValueError("识别期间影像已变化")
    # 每个指定片段须完整命中一行，避免跨行拼出不存在的内容。
    lines = {item["text"].strip() for item in result["items"]}
    entry["readable"] = bool(material and expected and
                             all(isinstance(text, str) and text.strip() and
                                 text.strip() in lines for text in expected))
    entry["recognizedLines"] = len(lines)
    return entry
