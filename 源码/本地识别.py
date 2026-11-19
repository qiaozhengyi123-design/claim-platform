# -*- coding: utf-8 -*-
import json
import sys
import time
from pathlib import Path

from rapidocr import RapidOCR


def recognize(image_path):
    started = time.time()
    engine = RapidOCR()
    result = engine(str(image_path))
    items = []
    texts = list(result.txts) if result.txts is not None else []
    scores = list(result.scores) if result.scores is not None else []
    boxes = list(result.boxes) if result.boxes is not None else []
    for index, text in enumerate(texts):
        box = boxes[index] if index < len(boxes) else None
        if hasattr(box, "tolist"):
            box = box.tolist()
        items.append({
            "text": str(text),
            "score": float(scores[index]) if index < len(scores) else None,
            "box": box,
        })
    return {
        "ok": True,
        "image": str(Path(image_path).resolve()),
        "seconds": round(time.time() - started, 2),
        "items": items,
    }


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "请给一张图片的路径"}, ensure_ascii=False))
        return 2
    image_path = Path(sys.argv[1])
    if not image_path.exists():
        print(json.dumps({"ok": False, "error": "图片不存在"}, ensure_ascii=False))
        return 2
    try:
        print(json.dumps(recognize(image_path), ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

