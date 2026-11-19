import json
import os
import sys
import time
from pathlib import Path

from playwright.sync_api import sync_playwright

try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

base = Path(__file__).resolve().parent.parent
os.environ["TEMP"] = str(base / "数据" / "临时")
os.environ["TMP"] = str(base / "数据" / "临时")
(base / "数据" / "临时").mkdir(parents=True, exist_ok=True)

args = json.loads(sys.argv[1]) if len(sys.argv) > 1 else {}
url = str(args.get("url") or "http://127.0.0.1:8772")
screenshot = str(args.get("screenshot") or base / "数据" / "浏览器截图" / ("webapp-" + time.strftime("%Y%m%d-%H%M%S") + ".png"))
Path(screenshot).parent.mkdir(parents=True, exist_ok=True)

errors = []
with sync_playwright() as p:
    browser = p.chromium.launch(channel="chrome", headless=True)
    page = browser.new_page(viewport={"width": 1440, "height": 1000})
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.goto(url, wait_until="domcontentloaded", timeout=30000)
    try:
        page.wait_for_load_state("networkidle", timeout=8000)
    except Exception:
        pass
    page.screenshot(path=screenshot, full_page=True)
    title = page.title()
    body = page.locator("body").inner_text(timeout=5000)[:2000]
    browser.close()

print(json.dumps({
    "ok": True,
    "url": url,
    "title": title,
    "screenshot": screenshot,
    "consoleErrors": errors[:20],
    "body": body,
}, ensure_ascii=False))
