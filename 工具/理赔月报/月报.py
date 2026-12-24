# 理赔月报：读结案清单 → 算件数、金额、病种前三 → 出海报 PNG + 朋友圈文案
# 用法：python 月报.py --rows 行.json --out 输出目录      （平台用：server.js 先把 Excel 转成 JSON）
#       python 月报.py --xlsx 2026年11月数据.xlsx --out 输出目录   （本机装了 openpyxl 时可直接读 Excel）
import argparse, collections, csv, datetime, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from 分类 import classify          # noqa: E402
import importlib.util              # noqa: E402
_spec = importlib.util.spec_from_file_location("海报", os.path.join(HERE, "海报.py"))
海报 = importlib.util.module_from_spec(_spec); _spec.loader.exec_module(海报)

COLS = {  # 表头认法：哪一列是什么（按关键词找，表头叫法稍有不同也能认）
    "case": r"立案号|案件号|赔案号",
    "amount": r"赔款总金额|赔付金额|赔款金额|金额",
    "date": r"结案时间|结案日期",
    "disease": r"疾病名称|诊断",
}
TEXT_NAME = {"骨骼/运动系统疾病": "骨骼、运动系统疾病"}   # 文案里用顿号

TEXT_TPL = """【民生保险{org}】
 {period}理赔情况汇总
📊 理赔数据 结案案件｜
{cases}件 赔付金额｜{wan}万元

📋 主要理赔类别
{lines}

每一笔赔付，都是对承诺的兑现。 用专业守护信任，用服务传递温度。
让民生确定，为民生服务 
民生保险，与您同行"""


def read_xlsx(path):
    import openpyxl
    ws = openpyxl.load_workbook(path, read_only=True, data_only=True).worksheets[0]
    return [list(r) for r in ws.iter_rows(values_only=True)]


def pick_cols(header):
    idx = {}
    for key, rx in COLS.items():
        for i, h in enumerate(header):
            if h is not None and re.search(rx, str(h)):
                idx[key] = i
                break
    miss = [k for k in COLS if k not in idx]
    if miss:
        raise SystemExit("表头里找不到这些列：" + "、".join({"case": "立案号", "amount": "赔款总金额", "date": "理赔业务结案时间", "disease": "疾病名称"}[k] for k in miss))
    return idx


def to_date(v):
    if isinstance(v, datetime.datetime):
        return v
    s = str(v or "").strip()
    m = re.match(r"(\d{4})[-/年.](\d{1,2})", s)
    if m:
        return datetime.datetime(int(m.group(1)), int(m.group(2)), 1)
    try:   # Excel 序列号
        return datetime.datetime(1899, 12, 30) + datetime.timedelta(days=float(s))
    except ValueError:
        return None


def to_num(v):
    try:
        return float(str(v).replace(",", "").strip() or 0)
    except ValueError:
        return 0.0


def period_of(a, b):
    """422：起止日期 → 标题写法：整月「2026年1月」、整年「2026年」、几个整月「2026年1-3月」、别的写到日。第二个返回值是月份（只有整月才有）"""
    whole = a.day == 1 and (b + datetime.timedelta(days=1)).day == 1
    if whole and (a.year, a.month) == (b.year, b.month):
        return "%d年%d月" % (a.year, a.month), a.month
    if whole and a.year == b.year:
        return ("%d年" % a.year if (a.month, b.month) == (1, 12) else "%d年%d-%d月" % (a.year, a.month, b.month)), 0
    end = "%d月%d日" % (b.month, b.day)
    if a.year != b.year:
        end = "%d年" % b.year + end
    return "%d年%d月%d日" % (a.year, a.month, a.day) + ("" if a == b else "-" + end), 0


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows"); ap.add_argument("--xlsx"); ap.add_argument("--out", required=True)
    ap.add_argument("--year", action="store_true", help="403：全年的，标题不写月份")
    ap.add_argument("--from", dest="start"); ap.add_argument("--to", dest="end"); ap.add_argument("--org", default="", help="422：选了起止日期、机构的（行已经筛好）")
    a = ap.parse_args(argv)
    table = json.load(open(a.rows, encoding="utf-8")) if a.rows else read_xlsx(a.xlsx)
    # 找表头行：前 10 行里第一个能认出全部列的
    for hi in range(min(10, len(table))):
        try:
            idx = pick_cols(table[hi]); break
        except SystemExit:
            if hi == min(10, len(table)) - 1:
                raise
    body = [r for r in table[hi + 1:] if len(r) > idx["case"] and str(r[idx["case"]] or "").strip()]
    seen, rows = set(), []
    for r in body:   # 同一立案号只算一件
        no = str(r[idx["case"]]).strip()
        if no in seen:
            continue
        seen.add(no)
        rows.append({"立案号": no, "金额": to_num(r[idx["amount"]]), "结案": to_date(r[idx["date"]]), "疾病": str(r[idx["disease"]] or "").strip(),
                     "类别": classify(r[idx["disease"]])})
    if not rows:
        raise SystemExit("表里没有数据行")
    ym = collections.Counter((x["结案"].year, x["结案"].month) for x in rows if x["结案"]).most_common(1)
    year, month = ym[0][0] if ym else (datetime.date.today().year, datetime.date.today().month)
    if a.year:
        month = 0
    period = "%d年%d月" % (year, month) if month else "%d年" % year
    if a.start and a.end:
        d1, d2 = (datetime.date.fromisoformat(x) for x in (a.start, a.end))
        (period, month), year = period_of(d1, d2), d1.year
    cases = len(rows)
    wan = "%.2f" % (round(sum(x["金额"] for x in rows) / 10000 + 1e-9, 2))
    cnt = collections.Counter(x["类别"] for x in rows)
    ranked = [(k, v) for k, v in cnt.most_common() if k != "其他"]
    top3 = ranked[:3]

    os.makedirs(a.out, exist_ok=True)
    poster = os.path.join(a.out, "理赔海报-%s%s.png" % (a.org, period))
    海报.render(os.path.join(HERE, "底板.png"), poster, period, month, cases, wan, top3, a.org)
    lines = "\n".join("%s｜%d件 " % (TEXT_NAME.get(k, k), v) for k, v in top3).rstrip()
    text = TEXT_TPL.format(org=a.org or "洛阳中支", period=period, cases=cases, wan=wan, lines=lines)
    with open(os.path.join(a.out, "文案.txt"), "w", encoding="utf-8") as f:
        f.write(text)
    with open(os.path.join(a.out, "分类明细.csv"), "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f); w.writerow(["立案号", "赔款金额", "疾病名称", "归到"])
        for x in rows:
            w.writerow([x["立案号"], x["金额"], x["疾病"], x["类别"]])
    res = {"ok": True, "year": year, "month": month, "period": period, "org": a.org, "cases": cases, "wan": wan, "top3": top3, "all": cnt.most_common(),
           "other": [x["疾病"] for x in rows if x["类别"] == "其他"], "poster": poster, "text": text,
           "monthsMixed": not a.start and len({(x["结案"].year, x["结案"].month) for x in rows if x["结案"]}) > 1}
    print("RESULT=" + json.dumps(res, ensure_ascii=False))


if __name__ == "__main__" and "--selftest" in sys.argv:
    D = datetime.date
    want = [((2026, 1, 1), (2026, 1, 31), ("2026年1月", 1)), ((2026, 1, 1), (2026, 12, 31), ("2026年", 0)), ((2026, 1, 1), (2026, 3, 31), ("2026年1-3月", 0)),
            ((2024, 2, 1), (2024, 2, 29), ("2024年2月", 2)), ((2026, 1, 5), (2026, 2, 10), ("2026年1月5日-2月10日", 0)), ((2025, 12, 5), (2026, 1, 3), ("2025年12月5日-2026年1月3日", 0)), ((2026, 1, 5), (2026, 1, 5), ("2026年1月5日", 0))]
    bad = [x for x in want if period_of(D(*x[0]), D(*x[1])) != x[2]]
    print("自测：%d/%d 通过" % (len(want) - len(bad), len(want)), bad or "")
    sys.exit(1 if bad else 0)

if __name__ == "__main__":
    main()
