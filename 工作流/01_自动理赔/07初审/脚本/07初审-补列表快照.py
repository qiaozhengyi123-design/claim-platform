# -*- coding: utf-8 -*-
"""把 07 列表清单并入每案的「真实」快照，补上分页总数与整页行，
让 C-分页 能核对覆盖（此前每案快照只有 1 行、无 pagination，恒待核）。
用法：python 07初审-补列表快照.py [--list <案件清单-07-*.json>] [--base <对比目录>] [--case <立案号>]
只改 Ego-07-真实-*.json 的 listSnapshot 与 counts；detailSnapshot 不动；首次改前留 .bak。
"""
import argparse
import glob
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def newest_list(base):
    files = glob.glob(os.path.join(base, "原始", "案件清单-07-*.json"))
    if not files:
        return None
    return max(files, key=os.path.getmtime)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--list", default=None)
    ap.add_argument("--base", default=HERE)
    ap.add_argument("--case", default=None)
    a = ap.parse_args()
    list_file = a.list or newest_list(a.base)
    if not list_file or not os.path.exists(list_file):
        print("没有案件清单，先跑 07初审-采集列表.mjs")
        return 1
    with open(list_file, encoding="utf-8") as f:
        lst = json.load(f)
    headers = lst.get("headers") or []
    rows = [c.get("raw") for c in (lst.get("cases") or []) if c.get("raw")]
    total = lst.get("total")
    if not rows or not headers:
        print("案件清单缺 headers/rows")
        return 2

    dirs = sorted(glob.glob(os.path.join(a.base, "原始", "案件-*")))
    touched = 0
    for d in dirs:
        case_no = os.path.basename(d).replace("案件-", "")
        if a.case and case_no != a.case:
            continue
        files = glob.glob(os.path.join(d, "Ego-07-真实-*.json"))
        if not files:
            continue
        path = max(files, key=os.path.getmtime)
        with open(path, encoding="utf-8") as f:
            snap = json.load(f)
        bak = path + ".bak-listsnap"
        if not os.path.exists(bak):
            shutil.copy2(path, bak)
        ls = snap.get("listSnapshot") or {}
        # 对比台把列表第 1 行当作“本案”：必须把本案那一行排在最前，其余行只用于证明整页覆盖
        own = [r for r in rows if any(str(cell).strip() == case_no for cell in r)]
        if not own:
            if os.path.exists(bak):
                shutil.copy2(bak, path)
                print("restore (not in list)", case_no)
            else:
                print("skip (not in list)", case_no)
            continue
        rest = [r for r in rows if r not in own]
        ordered = own + rest
        ls["headers"] = headers
        ls["tables"] = [{"k": "el-table:0", "headers": headers, "rows": ordered}]
        ls["pagination"] = [{"total": total, "page": 1}]
        ls["source_note"] = "整页列表来自 07初审-采集列表.mjs 的快照 %s；本案行已置首" % os.path.basename(list_file)
        snap["listSnapshot"] = ls
        counts = snap.get("counts") or {}
        counts["listCols"] = len(headers)
        counts["listRows"] = len(rows)
        counts["listTables"] = 1
        snap["counts"] = counts
        with open(path, "w", encoding="utf-8") as f:
            json.dump(snap, f, ensure_ascii=False, indent=1)
        touched += 1
        print("patched", case_no, "rows=%d total=%s" % (len(rows), total))
    print("done touched=%d list=%s" % (touched, os.path.basename(list_file)))
    return 0


if __name__ == "__main__":
    sys.exit(main())
