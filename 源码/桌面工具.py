import json
import sys
import time
from pathlib import Path

import pyautogui
import pyperclip

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.15


def main():
    action = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        args = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}
    except Exception:
        args = {}

    if action == "screenshot":
        path = args.get("path")
        if not path:
            base = Path(__file__).resolve().parent.parent / "数据" / "桌面截图"
            base.mkdir(parents=True, exist_ok=True)
            path = str(base / ("desktop-" + time.strftime("%Y%m%d-%H%M%S") + ".png"))
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        image = pyautogui.screenshot()
        image.save(path)
        print(json.dumps({"ok": True, "path": path, "width": image.width, "height": image.height}, ensure_ascii=False))
        return

    if action == "click":
        x = int(args.get("x", 0))
        y = int(args.get("y", 0))
        button = args.get("button", "left")
        clicks = int(args.get("clicks", 1))
        pyautogui.click(x=x, y=y, clicks=clicks, button=button)
        print(json.dumps({"ok": True, "x": x, "y": y, "clicks": clicks}, ensure_ascii=False))
        return

    if action == "move":
        x = int(args.get("x", 0))
        y = int(args.get("y", 0))
        pyautogui.moveTo(x, y, duration=0.2)
        print(json.dumps({"ok": True, "x": x, "y": y}, ensure_ascii=False))
        return

    if action == "scroll":
        amount = int(args.get("amount", -500))
        pyautogui.scroll(amount)
        print(json.dumps({"ok": True, "amount": amount}, ensure_ascii=False))
        return

    if action == "type":
        text = str(args.get("text", ""))
        pyperclip.copy(text)
        pyautogui.hotkey("ctrl", "v")
        print(json.dumps({"ok": True, "length": len(text)}, ensure_ascii=False))
        return

    if action == "set_text":
        import ctypes
        from ctypes import wintypes
        import pygetwindow as gw

        title = str(args.get("title", "")).strip()
        text = str(args.get("text", ""))
        if not title:
            raise ValueError("缺少窗口标题")
        matches = gw.getWindowsWithTitle(title)
        if not matches:
            raise ValueError("没有找到窗口：" + title)
        hwnd = int(matches[0]._hWnd)
        user32 = ctypes.windll.user32
        user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        user32.SendMessageW.restype = ctypes.c_ssize_t
        children = []
        callback_type = ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)

        def collect(child, _):
            name = ctypes.create_unicode_buffer(256)
            user32.GetClassNameW(child, name, 256)
            if "EDIT" in name.value.upper():
                children.append(child)
            return True

        user32.EnumChildWindows(hwnd, callback_type(collect), 0)
        if not children:
            raise ValueError("窗口里没有找到 Edit 控件")
        edit = children[0]
        buffer = ctypes.create_unicode_buffer(text)
        sent = user32.SendMessageW(edit, 0x000C, 0, ctypes.addressof(buffer))
        time.sleep(0.3)
        read_buffer = ctypes.create_unicode_buffer(4096)
        user32.SendMessageW(edit, 0x000D, 4096, ctypes.addressof(read_buffer))
        print(json.dumps({"ok": True, "title": title, "edit": edit, "sent": sent, "text": read_buffer.value}, ensure_ascii=False))
        return

    if action == "close":
        import ctypes
        from ctypes import wintypes
        import pygetwindow as gw

        title = str(args.get("title", "")).strip()
        if not title:
            raise ValueError("缺少窗口标题")
        matches = gw.getWindowsWithTitle(title)
        if not matches:
            raise ValueError("没有找到窗口：" + title)
        hwnd = int(matches[0]._hWnd)
        user32 = ctypes.windll.user32
        user32.SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        user32.SendMessageW(hwnd, 0x0010, 0, 0)
        print(json.dumps({"ok": True, "title": title, "hwnd": hwnd}, ensure_ascii=False))
        return

    if action == "key":
        key = str(args.get("key", "enter"))
        pyautogui.press(key)
        print(json.dumps({"ok": True, "key": key}, ensure_ascii=False))
        return

    if action == "hotkey":
        keys = args.get("keys") or []
        if not isinstance(keys, list) or not keys:
            raise ValueError("keys 必须是数组")
        pyautogui.hotkey(*[str(k) for k in keys])
        print(json.dumps({"ok": True, "keys": keys}, ensure_ascii=False))
        return

    if action == "windows":
        import pygetwindow as gw

        titles = []
        details = []
        for window in gw.getAllWindows():
            value = str(window.title or "").strip()
            if not value:
                continue
            titles.append(value)
            details.append({
                "title": value,
                "handle": int(window._hWnd),
                "left": int(window.left),
                "top": int(window.top),
                "width": int(window.width),
                "height": int(window.height),
                "active": bool(window.isActive),
            })
        print(json.dumps({"ok": True, "titles": titles[:80], "details": details[:80]}, ensure_ascii=False))
        return

    if action == "activate":
        import ctypes
        import pygetwindow as gw

        title = str(args.get("title", "")).strip()
        if not title:
            raise ValueError("缺少窗口标题")
        matches = gw.getWindowsWithTitle(title)
        if not matches:
            raise ValueError("没有找到窗口：" + title)
        window = matches[0]
        hwnd = int(window._hWnd)
        user32 = ctypes.windll.user32
        kernel32 = ctypes.windll.kernel32
        user32.ShowWindow(hwnd, 9)
        user32.AllowSetForegroundWindow(-1)
        foreground = user32.GetForegroundWindow()
        foreground_thread = user32.GetWindowThreadProcessId(foreground, None)
        current_thread = kernel32.GetCurrentThreadId()
        attached = False
        try:
            attached = bool(user32.AttachThreadInput(current_thread, foreground_thread, True))
            user32.BringWindowToTop(hwnd)
            user32.SetForegroundWindow(hwnd)
            user32.SetFocus(hwnd)
        finally:
            if attached:
                user32.AttachThreadInput(current_thread, foreground_thread, False)
        time.sleep(0.6)
        print(json.dumps({"ok": True, "title": window.title, "hwnd": hwnd}, ensure_ascii=False))
        return

    raise ValueError("未知桌面操作：" + action)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        sys.exit(1)
