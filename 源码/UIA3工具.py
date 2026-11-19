import json
import sys
import time

import uiautomation as auto

auto.SetGlobalSearchTimeout(4.0)


def find_window(args):
    hwnd = int(args.get("hwnd") or 0)
    title = str(args.get("window") or "").strip()
    if hwnd:
        return auto.ControlFromHandle(hwnd)
    if title:
        return auto.WindowControl(searchDepth=1, Name=title)
    raise ValueError("需要 window 或 hwnd")


def find_control(win, args):
    automation_id = str(args.get("automationId") or "").strip()
    name = str(args.get("name") or "").strip()
    kwargs = {"searchDepth": 30}
    if automation_id:
        kwargs["AutomationId"] = automation_id
    elif name:
        kwargs["Name"] = name
    else:
        raise ValueError("需要 automationId 或 name")
    return auto.Control(searchFromControl=win, **kwargs)


def describe(control):
    return {
        "type": control.ControlTypeName,
        "name": control.Name,
        "automationId": control.AutomationId,
    }


def main():
    action = sys.argv[1] if len(sys.argv) > 1 else "list"
    args = json.loads(sys.argv[2]) if len(sys.argv) > 2 else {}

    win = find_window(args)
    if not win.Exists(0, 0):
        print(json.dumps({"ok": False, "error": "window not found"}, ensure_ascii=False))
        return 1

    if action == "list":
        items = []
        for control in win.GetChildren():
            stack = [control]
            while stack and len(items) < 120:
                node = stack.pop(0)
                if node.Name or node.AutomationId:
                    items.append(describe(node))
                try:
                    stack.extend(node.GetChildren())
                except Exception:
                    pass
        print(json.dumps({"ok": True, "action": "list", "count": len(items), "items": items}, ensure_ascii=False))
        return 0

    control = find_control(win, args)
    if not control.Exists(0, 0):
        print(json.dumps({"ok": False, "error": "control not found"}, ensure_ascii=False))
        return 1

    if action == "invoke":
        control.Invoke()
        time.sleep(0.25)
        result = {"ok": True, "action": "invoke"}
        result.update(describe(control))
        print(json.dumps(result, ensure_ascii=False))
        return 0

    if action == "get":
        result = {"ok": True, "action": "get", "value": control.Name}
        result.update(describe(control))
        print(json.dumps(result, ensure_ascii=False))
        return 0

    if action == "set":
        control.GetValuePattern().SetValue(str(args.get("value") or ""))
        result = {"ok": True, "action": "set", "value": args.get("value")}
        result.update(describe(control))
        print(json.dumps(result, ensure_ascii=False))
        return 0

    print(json.dumps({"ok": False, "error": "unknown action: " + action}, ensure_ascii=False))
    return 1


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as error:
        print(json.dumps({"ok": False, "error": str(error)}, ensure_ascii=False))
        sys.exit(1)
