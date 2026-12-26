# -*- coding: utf-8 -*-
import collections
import difflib
import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import 清单金额   # 376
import 单据规则   # 266：名字、号码比对用单据规则里那一份（同一件事只写一份）


def rule_file(name):
    """规则表优先找同目录（旧布局），再找 ../规则/（005 整理后的仓库布局）。"""
    here = Path(__file__).resolve().parent
    for path in (here / name, here.parent / "规则" / name):
        if path.is_file():
            return path
    # 238：本机一键/对比跑在「保单层与理赔层信息对比」（拷过去的脚本），新加的规则表没跟过去 → 往上几层找仓库里的 07初审\规则
    sub = Path("工作流") / "01_自动理赔" / "07初审" / "规则" / name
    for base in [here, *list(here.parents)[:3]]:
        # 239：仓库在 总工作区\工作区\理赔助手\自动理赔平台 这种三层深的地方（DSH 239 实测），往下找到三层
        for path in [base / sub, *(p for d in ("*/", "*/*/", "*/*/*/") for p in base.glob(d + sub.as_posix()))]:
            if path.is_file():
                return path
    return here.parent / "规则" / name


def load_occupations():
    path = rule_file("职业代码表.json")
    records = json.loads(path.read_text(encoding="utf-8-sig"))
    return {str(item.get("代码", "")): item for item in records if item.get("代码")}


OCCUPATIONS = load_occupations()


SPECIAL_PATH = rule_file("特定职业清单.json")


def load_special_occupations():
    """特定职业：工作单位允许填写“无”。来源：特定职业清单.xls。"""
    try:
        data = json.loads(SPECIAL_PATH.read_text(encoding="utf-8-sig"))
    except Exception:
        return set()
    items = data.get("职业") or []
    return {str(item.get("代码", "")).strip() for item in items if item.get("代码")}


SPECIAL_OCCUPATIONS = load_special_occupations()


def is_special_occupation(code):
    return str(code or "").strip() in SPECIAL_OCCUPATIONS


def classify_case(self_pay):
    return "普通案件" if float(self_pay) >= 4500 else "简易案件"


def calc_age(birth_date, today=None):
    today = today or date.today()
    if isinstance(birth_date, str):
        birth_date = datetime.strptime(birth_date.strip(), "%Y-%m-%d").date()
    return today.year - birth_date.year - ((today.month, today.day) < (birth_date.month, birth_date.day))


def occupation_info(code):
    return OCCUPATIONS.get(str(code or "").strip())


def _has_any(text, words):
    text = str(text or "")
    return any(bool(word) and word in text for word in words)


def check_occupation(age, gender, code, work_unit):
    info = occupation_info(code)
    issues = []
    if not info:
        return {"通过": False, "问题": [f"职业代码 {code} 不在职业清单里"], "职业": None}
    title = str(info.get("工作内容", ""))
    category = str(info.get("类别", ""))
    sub_type = str(info.get("细类", ""))
    combined = title + " " + sub_type + " " + category
    work_unit = str(work_unit or "").strip()
    is_farmer = "农民" in combined or "农夫" in combined or "种植" in combined
    is_student = "学生" in combined
    is_preschool = "学龄前" in combined
    is_retired = "离退休" in combined
    is_business = _has_any(combined, ["个体", "营业员", "摊贩"]) or _has_any(work_unit, ["超市", "商店", "个体", "经营"])

    if age <= 7 and not is_preschool:
        issues.append("年龄在0到7岁，职业应为学龄前儿童")
    if 7 < age < 25 and not is_student and not is_farmer and not is_business:
        issues.append("年龄在7到24岁，职业一般应为一般学生")
    if ((gender == "男" and age >= 60) or (gender == "女" and age >= 55)) and not is_retired and not is_farmer and not is_business:
        issues.append("已达到离退休年龄，职业一般应为离退休人员（无兼职）")

    if is_preschool or is_student or is_retired:
        if work_unit and not _has_any(work_unit, ["无", "学校", "退休", "学生", "幼儿园", "托儿所"]):
            issues.append("工作单位与职业身份看不出对应关系")
    elif is_farmer:
        if work_unit and not _has_any(work_unit, ["无", "农", "村", "种植", "养殖"]):
            issues.append("工作单位与农民身份看不出对应关系")
    elif is_business and _has_any(work_unit, ["超市", "商店", "个体", "经营"]):
        pass
    else:
        industry_rules = {
            "餐饮": ["餐", "饭", "酒店", "饭店", "餐厅", "食品", "饮"],
            "保险": ["保险"],
            "银行": ["银行"],
            "证券": ["证券"],
            "学校": ["学校", "学院", "大学", "教育", "培训"],
            "医院": ["医院", "诊所", "卫生", "医疗"],
            "医药": ["医药", "药房", "药业", "制药"],
            "超市": ["超市", "商店", "零售", "商贸"],
            "建筑": ["建筑", "工程", "施工", "建设"],
            "运输": ["运输", "物流", "货运", "客运"],
            "工厂": ["工厂", "制造", "生产", "车间"],
            "农业": ["农业", "种植", "养殖", "农场", "村"],
            "美容": ["美容", "美发", "理发"],
            "物业": ["物业"],
            "快递": ["快递", "配送", "外卖"],
        }
        checked = False
        for industry, words in industry_rules.items():
            if industry in combined:
                checked = True
                if not any(word in work_unit for word in words):
                    issues.append("工作单位与职业类别看不出对应关系")
                break
        if not checked:
            pass

    return {"通过": not issues, "问题": issues, "职业": info}


def check_address(address):
    text = str(address or "").strip()
    if len(text) < 6:
        return {"通过": False, "问题": ["地址过短，无法判断详细程度"]}
    # 077 用户批注：镇/乡地址，镇后面有「几组」「几号」「几区」任一项就算详细（如 某镇3区5号、某镇6组）
    town = re.search(r"(镇|乡)(?!村)", text)
    if town and "村" not in text[town.end():]:
        if re.search(r"[\d一二三四五六七八九十百零〇两]+\s*(组|队|号|区)", text[town.end():]):
            return {"通过": True, "问题": []}
    if "村" in text:
        if re.search(r"(组|队|号)", text):
            return {"通过": True, "问题": []}
        return {"通过": False, "问题": ["农村地址缺组、队或门牌号"]}
    has_road = bool(re.search(r"(街道|路|街|社区|小区|花园|苑|大厦|广场|胡同|巷)", text))
    has_number = bool(re.search(r"(号|栋|幢|单元|室|楼|\d+-\d+)", text))
    if has_road and has_number:
        return {"通过": True, "问题": []}
    missing = []
    if not has_road:
        missing.append("缺街道、社区或小区")
    if not has_number:
        missing.append("缺楼栋、单元、室或门牌号")
    return {"通过": False, "问题": ["；".join(missing)]}


_AREAS = "偃师|孟津|伊川|嵩县|宜阳|新安|汝阳|栾川|洛宁|涧西|西工|老城|瀍河|洛龙|伊滨"
_UNITS = "组|队|栋|幢|号楼|单元|室|号|户"
_PLACE_END = "镇|乡|村|街道|路|街|大道|巷|小区|社区|花园|家园|苑|庄|屯"
# 县名后面带「县/区/市」，或者后面跟着完整的镇名，才是多写的县名；「宜阳镇」「宜阳村」「洛龙路」里的不是（437）
_AREA_HEAD = r"^(?:[\u4e00-\u9fa5]{2,3}省)?(?:[\u4e00-\u9fa5]{2,3}市(?!场|政|民))?(?:嵩县|(?:%s)(?:(?:区|县|市)(?!场|政|民|城(?!关))|$|(?=[\u4e00-\u9fa5]{2,4}(?:镇|乡|街道))(?!镇|乡|村|街|路|大道|社区|小区|花园|家园|县|区|市)))?" % _AREAS


def _dedup(a, b):
    """437：用户 12-25「不能单一的重复，比如西坪镇西坪村2号就不算重复」——整个地名（带镇、村、路、小区这些字）一模一样写了两遍才算重复，只是名字一样不算。
    a、b 是第四、第五段，返回删完的两段。"""
    end = r"(?:%s)$" % _PLACE_END
    whole = lambda x, rest: bool(re.search(end, x)) and not re.match("[镇乡村街路道区巷民委口政坊]", rest)   # 「西坪村」和「西坪村民组」、「花园」和「花园路」不是一个
    head = lambda x: not x or bool(re.search(end, x))                                                         # 前面断在一个地名后面
    a, b = (re.sub(r"([\u4e00-\u9fa5]{2,}?(?:%s))\1(?![镇乡村街路道区巷民委口政坊])" % _PLACE_END, r"\1", x) for x in (a, b))
    if not a or not b:
        return a, b
    if b.startswith(a) and (a == b or whole(a, b[len(a):])):
        return a, b[len(a):]
    k = a.find(b)
    if k >= 0 and head(a[:k]) and (whole(b, a[k + len(b):]) or ((re.search(r"\d", b) or len(b) >= 3) and k + len(b) == len(a))):   # 第五段在第四段里已经写过了
        return (a[:k], b) if k and k + len(b) == len(a) else (a, "")
    k = next((k for k in range(min(len(a), len(b)) - 1, 2, -1) if a.endswith(b[:k]) and head(a[:-k]) and whole(b[:k], b[k:])), 0)   # 第四段末尾、第五段开头是同一个村
    return (a[:-k], b) if k else (a, b)


def _addr(text):
    """一段地址 → (在哪个村/小区, {单位: 数}, 村/小区后面那截原文)。村名只比最后三个字（前面粘着镇名）。"""
    s = re.sub(r"\s|第(?=[\d一二三四五六七八九十])|[-—]", "", str(text or ""))
    ms = list(re.finditer(r"([\u4e00-\u9fa5]{2})(村|小区|花园|家园|社区|苑|庄|屯)", s))
    place, rest = (ms[-1].group(), s[ms[-1].end():]) if ms else ("", s)
    nums = {}
    for n, u in re.findall(r"(\d+|[一二三四五六七八九十]+)(%s)" % _UNITS, rest):
        nums[u] = int(n) if n.isdigit() else _cn_int(n)
    return place, nums, rest


def address_fix(people, evidence, age):
    """427：理赔层地址按现有资料改（用户 12-24）：写重复的删掉重复；缺组、缺门牌的照资料补；同一个村/小区、只有组或门牌不一样的，照资料改成一致；
    不是同一个村镇小区的不动、给过。成年人两处是同一个人，一起改；未成年的受托人跟申请人走。资料 = 系统里另一处地址、身份证、病历、首页、户口本上印的地址。
    返回 {"改": {"申请人信息": [第四段, 第五段], …}, "说明": [...], "人工": [...], "提示": [...]}；省市区没选全、两处号不一样又看不出哪个对的进「人工」；
    缺组/门牌、资料里也没有的只「提示」，不拦（431）。"""
    segs, out = {}, {"改": {}, "说明": [], "人工": [], "提示": []}
    cut = lambda x: re.sub(_AREA_HEAD, "", x)
    for box, who in (("申请人信息", "申请人"), ("客户信息", "出险人")):
        seg = [re.sub(r"\s", "", str(x or "")) for x in ((people or {}).get(who) or {}).get("地址") or []]
        if len(seg) == 5 and any(seg):
            segs[box] = seg
            if not all(seg[:3]):
                out["人工"].append("%s地址的省市区没选全" % box[:-2])
    now = {}
    for box, seg in segs.items():   # ① 重复的删掉
        a, b = seg[3], seg[4]
        a2, b2 = re.sub(r"(镇|乡|村|街道)\1$", r"\1", cut(a)), cut(b)   # 451：「某某镇镇」多打一个字（0866 用户改过）。431：第四段只写了个区县名的，去掉就空了，下面从第五段里拆
        if not a2 + b2:
            a2, b2 = a, b
        a2, b2 = _dedup(a2, b2)
        if [a2, b2] != [a, b]:
            out["说明"].append("%s地址写重复了，删掉重复的" % box[:-2])
        if not (a2 and b2) and a2 + b2:   # 429：整个写在一段里、另一段空着的，按「镇/乡/街道/路/小区」拆成两段
            full = a2 + b2
            town = next((t.group(1) for t in (re.match(r"([\u4e00-\u9fa5]{1,4}(?:镇|乡|街道))(.{3,})", cut(re.sub(r"\s", "", e))) for e in evidence or []) if t and t.group(2)[:3] == full[:3]), "")
            m = re.match(r"((?:(?!路|村)[\u4e00-\u9fa5]){2,4}?(?:街道|镇(?!镇)|乡))(.+)$", town + full) or re.match(r"(.{1,8}?(?:街道|镇(?!镇)|乡|路|街|大道|小区|花园|家园))(.+)$", town + full) or re.match(r"(.{1,8}?村)(.+)$", full)   # 431：没写镇的照资料补上镇；资料也没有就从村名后面拆
            if m:
                a2, b2 = m.groups()
                out["说明"].append("%s地址挤在一段里，拆成第四、第五段" % box[:-2])
        now[box] = [a2, b2]
    info = {box: _addr(v[0] + v[1]) for box, v in now.items()}
    proof = [_addr(x) for x in evidence or []]

    def vote(place, units=None):
        """资料里这个村/小区的组、门牌：都一致才算数，返回 (那截原文, 几处支持)。"""
        hit = [(n, r) for p, n, r in proof if p and p == place and n]
        if not hit:
            return "", 0
        best = max(hit, key=lambda h: (sum(all(h[0].get(u, v) == v for u, v in o.items()) for o, _ in hit), len(h[0])))
        ok = sum(all(best[0].get(u, v) == v for u, v in o.items()) for o, _ in hit)
        return (re.match(r"(?:(?:\d+|[一二三四五六七八九十]+)(?:%s))+" % _UNITS, best[1]) or re.match("", "")).group(), ok if ok * 2 > len(hit) else 0
    for box in list(now):   # ② 缺组、缺门牌的补
        place, nums, rest = info[box]
        if nums or not segs[box][3] + segs[box][4]:
            continue
        other = [i for b, i in info.items() if b != box and i[0] == place and place and i[1]]
        text, n = vote(place)
        if not n and other:
            text, n = other[0][2], 1
        if text and n:
            now[box][1] += text
            info[box] = _addr(now[box][0] + now[box][1])
            out["说明"].append("%s地址缺组或门牌，照资料补上" % box[:-2])
        elif not re.search(r"\d", "".join(now[box])) and not check_address("某省某市某区" + "".join(now[box]))["通过"]:   # 431：有数字就算写了门牌（某某园3-201）
            out["提示"].append("%s地址缺组或门牌，资料里也没找到" % box[:-2])
    if len(now) == 2:   # ③ 同一个地方、数不一样的改一致
        (b1, i1), (b2, i2) = info.items()
        differ = [u for u in i1[1] if u in i2[1] and i1[1][u] != i2[1][u]]
        if i1[0] and i1[0] == i2[0] and differ:
            back = {b: sum(1 for p, n, _ in proof if p == i[0] and any(u in n for u in differ) and all(n.get(u, i[1][u]) == i[1][u] for u in differ)) for b, i in info.items()}
            win, lose = (b1, b2) if back[b1] > back[b2] else (b2, b1)
            if back[win] > back[lose]:
                now[lose] = list(now[win])
                out["说明"].append("两处地址同一个地方、%s不一样，照资料改成一致" % "、".join(differ))
            else:
                out["人工"].append("两处地址同一个地方、%s不一样，资料里看不出哪个对" % "、".join(differ))
    out["改"] = {b: v for b, v in now.items() if v != segs[b][3:] and all(v)}   # 437：改完有一段是空的就不动
    out["原"] = {b: [str(x or "") for x in people["申请人" if b == "申请人信息" else "出险人"]["地址"][3:]] for b in out["改"]}   # 433：页面上还是这个才改，别人改过就不动
    if "申请人信息" in out["改"] and age is not None and age < 18 and (people.get("受托人") or {}).get("姓名"):
        out["改"]["受托人信息"] = list(out["改"]["申请人信息"])
        out["原"]["受托人信息"] = list(out["原"]["申请人信息"])
    return out


def address_shape(text):
    """429：地址的样子（查改得对不对用，看不出是哪儿）：汉字换成〇，只留 省市区县镇乡村组… 这些字；数字换成 #。"""
    return re.sub(r"\d+", "#", re.sub(r"[\u4e00-\u9fa5](?<![省市区县镇乡村组队路街道号栋幢楼单元室户庄屯苑园])", "〇", re.sub(r"[A-Za-z]", "a", str(text or ""))))


def address_plan(bundle, pages, id_home=""):
    """427：接口包 + 这件认出来的单据 → 地址怎么改、受托人有没有问题（一键、夜跑共用）。"""
    people = relation_people(bundle)
    scan = ((bundle or {}).get("scanDetail") or {}).get("data") or (bundle or {}).get("scanDetail") or {}
    try:
        age = calc_age(str(scan.get("custbirthday") or "")[:10])
    except Exception:
        age = None
    proof = [x for p in pages or [] if isinstance(p, dict) for x in p.get("家庭地址") or []] + ([id_home] if id_home else [])
    return dict(address_fix(people, proof, age), 受托人=trustee_issue(people, age), 未成年=age is not None and age < 18)


def address_payload(payload, bundle, out_dir):
    """433：对比前把地址怎么改算好放进 payload（接口对比、对比台-CLI 共用）；改过的认标记 已改地址.json。算不出来不影响别的规则。"""
    try:
        payload["地址计划"] = address_plan(bundle, (payload.get("单据识别") or {}).get("逐页"), str(((payload.get("OCR") or {}).get("字段") or {}).get("住址") or ""))
    except Exception:
        return
    payload["地址计划"]["已改"] = (Path(out_dir) / "已改地址.json").is_file()


def accident_day_issue(day, family, pages):
    """433：用户 12-25 批 0871「出险日期的核对要多加一关，要看发票上的或者病历上的住院日期」。
    至少两页印着同一个入院/就诊日期才算数（一页可能认错字）。看病不会早于出险；出险原因是疾病的，出险日期就是看病那天。返回 (问题, 对上的日期)。"""
    try:
        day = _parse_date(day).isoformat()
    except Exception:
        return "", ""
    votes = collections.Counter(d for p in pages or [] if isinstance(p, dict) for d in set(p.get("就诊日期") or []))
    days = sorted(d for d, n in votes.items() if n >= 2)
    if not days or day in votes:
        return "", day if day in votes else ""
    # 意外可以隔几天才去看，隔一个月以上就不像了（0871：写的日期比住院早了好几个月）
    early = (_parse_date(days[0]) - _parse_date(day)).days
    if early < 0 or family == "疾病" or early > 30:
        return "客户写的出险日期是 %s，发票、病历上印的入院/就诊日期是 %s，出险日期可能写错了，请核对" % (day, "、".join(days[:3])), ""
    return "", ""


IN_WARD = ("入院记录", "出院小结", "病案首页", "住院证", "出院证", "住院病历")


def card_unseen(c):
    """465：交了银行卡照片，但一张都没看到卡号（没拍卡号那面）。
    读到过 8 位以上数字的，多半是卡号没读全；有没下到的图：都不报。"""
    c = c or {}
    return bool(c.get("张")) and not c.get("有卡号") and not c.get("没下到") and max([n for x in c.get("逐张") or [] for n in x.get("数字段") or []] or [0]) < 8


def right_days(family, pages, bill=False, once=False):
    """454：出险日期该填哪天——用户 12-26「生病的按入院日期，受伤的按门诊病历或者发票上就诊日期最早的那一张的日期」。
    日期要两页都有，或者同一页上另一处也印着这天（开票日期）才算数；once=True 印一处也算。
    bill=True：门诊发票没印就诊日期、整张只有一个日期的，那就是开票日期，当天看的（0847）。
    返回按早晚排好的日期（疾病住了几次院就有几个），第一个就是该填的。"""
    def of(p):
        days, printed = set(p.get("就诊日期") or []), {x for x in p.get("指纹") or [] if re.fullmatch(r"20\d{6}", x)}
        if bill and not days and p.get("类型") == "发票" and not p.get("住院") and len(printed) == 1:
            x = printed.pop()
            return {"%s-%s-%s" % (x[:4], x[4:6], x[6:])}
        return days
    pages = [(p, of(p)) for p in pages or [] if isinstance(p, dict)]
    votes = collections.Counter(d for _, ds in pages for d in ds)
    sure = lambda p, d: once or votes[d] >= 2 or d.replace("-", "") in (p.get("指纹") or [])
    pick = lambda ps: sorted({d for p, ds in ps for d in ds if sure(p, d)})
    ward = pick([(p, ds) for p, ds in pages if p.get("类型") in IN_WARD or (p.get("类型") == "发票" and p.get("住院"))])
    return ward if family == "疾病" and ward else pick(pages)


def trustee_issue(people, age):
    """426：未成年的受托人就该是申请人；没有、或不是同一个人 = 领款人录错了，转人工（用户说极少）。接口包没这栏不看。"""
    t, a = (people or {}).get("受托人"), (people or {}).get("申请人") or {}
    if age is None or age >= 18 or t is None:
        return ""
    if not (t.get("姓名") or t.get("证件号")):
        return "未成年件没有受托人：领款人可能录错了，转人工"
    if t.get("姓名") != a.get("姓名") or (t.get("证件号") and a.get("证件号") and t["证件号"] != a["证件号"]):
        return "未成年件受托人和申请人不是同一个人：领款人可能录错了，转人工"
    return ""


def _cn_int(v):
    """一位、两位的中文数字 → 数（三组、十二组、二十一号）。"""
    d = {c: i for i, c in enumerate("零一二三四五六七八九")}
    if "十" in v:
        a, _, b = v.partition("十")
        return d.get(a, 1) * 10 + d.get(b, 0)
    return int("".join(str(d.get(c, 0)) for c in v) or 0)


def check_minor_relationship(age, applicant_is_insured, head_is_parent, has_cover_page, has_child_page, has_birth_cert, has_statement, id_type="户口本"):
    issues = []
    if age >= 18 and not applicant_is_insured:
        issues.append("18岁以上必须由本人申请")
    if age < 16:
        if id_type != "户口本":
            issues.append("16岁以下需提供户口本")
        if not has_cover_page:
            issues.append("缺户口本首页")
        if not has_child_page:
            issues.append("缺孩子本人页")
    elif age < 18:
        if id_type != "身份证":
            issues.append("16岁以上需提供身份证")
    if applicant_is_insured:
        return {"通过": not issues, "问题": issues}
    if age < 18:
        if head_is_parent:
            if age < 16 and has_cover_page and has_child_page:
                return {"通过": not issues, "问题": issues}
        elif not has_birth_cert and not has_statement:
            issues.append("户主不是父母，缺出生证明或情况说明")
    return {"通过": not issues, "问题": issues}


def _parse_date(value):
    if isinstance(value, date):
        return value
    text = str(value or "").strip().replace("/", "-")
    for fmt in ("%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%Y%m%d"):
        try:
            return datetime.strptime(text[:len(fmt) + 2] if fmt != "%Y%m%d" else text, fmt).date()
        except Exception:
            continue
    raise ValueError("日期格式不正确：" + text)


def check_accident_policy(policies, accident_date):
    accident = _parse_date(accident_date)
    issues = []
    for item in policies or []:
        status = str(item.get("状态") or item.get("保单状态") or "")
        rider = str(item.get("险种名称") or item.get("险种") or "")
        start = item.get("生效日期") or item.get("保险起期")
        end = item.get("保险止期") or item.get("保险止日期")
        if "有效" not in status:
            continue
        if "意外伤害医疗" not in rider:
            continue
        try:
            if start and end and _parse_date(start) <= accident <= _parse_date(end):
                return {"通过": True, "问题": [], "匹配保单": item}
        except Exception:
            issues.append("保单日期无法识别")
    reasons = []
    if not policies:
        reasons.append("没有读到保单")
    else:
        if not any("有效" in str(x.get("状态") or x.get("保单状态") or "") for x in policies):
            reasons.append("没有有效保单")
        if not any("意外伤害医疗" in str(x.get("险种名称") or x.get("险种") or "") for x in policies):
            reasons.append("没有意外伤害医疗险种")
        if not reasons:
            reasons.append("出险日期不在有效意外伤害医疗险种的保险期间内")
    return {"通过": False, "问题": reasons}


def _policy_dates(item):
    start = item.get("start") or item.get("生效日期") or item.get("保险起期")
    end = item.get("end") or item.get("保险止期") or item.get("保险止日期")
    if not (start and end):
        period = str(item.get("period") or item.get("保险期间") or "")
        parts = re.split(r"\s*(?:至|~|—|－)\s*", period)
        if len(parts) >= 2:
            start = start or parts[0].strip()
            end = end or parts[-1].strip()
    return start, end


def _money(value):
    """178：保额、赔付金额转数字；「1万」「10,000.00」都认；空的或认不出返回 None。"""
    text = str(value if value is not None else "").replace(",", "").replace("，", "").replace("元", "").strip()
    if not text:
        return None
    m = re.match(r"^(-?\d+(?:\.\d+)?)\s*(万)?$", text)
    if not m:
        return None
    return float(m.group(1)) * (10000 if m.group(2) else 1)


MEDICAL_WORDS = ("医疗", "费用补偿", "住院", "意外伤害医疗")


def _claim_family(inputs):
    """187：这次理赔该找哪类险种（用户 12-12 口径字典：出险原因 疾病/意外；理赔类型 疾病=重大疾病、医疗=意外伤害医疗/住院医疗）。
    重疾 → 找「重大疾病」险种；意外 → 意外伤害医疗；疾病 → 住院医疗。认不出返回空串，按原来的「任一医疗险种」。"""
    items = [str(x).strip() for x in (inputs.get("claim_checked") or [])]
    checked = " ".join(items)
    ct = _cmp_text(inputs.get("claim_type"))
    # 187 补：理赔类型只勾「疾病」= 申请重大疾病（DSH 187 查到 claim_checked 取值：['医疗'] / ['疾病','医疗'] / ['疾病']）
    if "疾病" in items and "医疗" not in items:
        return "重疾"
    cause = _cmp_text(inputs.get("accident_cause"))
    mk = _cmp_text(inputs.get("medical_kind"))
    if "重疾" in checked or "重大疾病" in checked or "重疾" in ct or "重大疾病" in ct or ct == "疾病":
        return "重疾"
    # 379：出险原因有一项叫「9--非意外-自杀/自伤」，里面也有「意外」两个字——0849 是阑尾炎，被当成意外去找意外医疗险，报「没有相关险种」
    if re.search(r"(?<!非)意外", cause) or "意外" in mk:
        return "意外"
    if "疾病" in cause or "住院" in mk:
        return "疾病"
    return ""


INJURY_WORDS = r"猫抓|猫爪|狗爪|狗抓|狗咬|犬咬|猫咬|咬伤|抓伤|爪伤|挠伤|划伤|切伤|割伤|裂伤|摔伤|擦伤|挫伤|扭伤|缝针|缝合|外伤|[刺扎戳划割磕磨]破|[刺扎戳磕砸压夹烫烧灼蜇蛰撞碰跌]伤|摔倒|跌倒|滑倒|崴"


def _fix_wrong_cause(inputs, event_rows, pages):
    """380：用户 12-23「自杀/自伤出现的时候就是客户选错了，从来没选过」——出险原因选了这一项的不按它判：
    事故描述、事件名写了受伤就当意外，写了别的当疾病，什么都没写看病历里有没有受伤经过。返回（改好的 inputs, 要写进说明的话）。
    事故描述自己就写着自杀、自伤的不改，让人看。"""
    if not re.search(r"自杀|自伤", _cmp_text(inputs.get("accident_cause"))):
        return inputs, ""
    text = " ".join([_cmp_text(inputs.get("accident_desc"))] + [_cmp_text(r.get("event_name")) for r in event_rows if isinstance(r, dict)]).strip()
    if re.search(r"自杀|自伤|自残|轻生", text):
        return inputs, "事故描述也写着自杀/自伤，请人工看"
    hurt = bool(re.search(INJURY_WORDS, text) or 单据规则.accident_cause(text)) if text else any(isinstance(p, dict) and p.get("事故经过") for p in pages or [])
    fixed = dict(inputs, accident_cause="2--意外" if hurt else "1--疾病")
    if inputs.get("medical_kind"):
        fixed["medical_kind"] = "意外伤害医疗" if hurt else "住院医疗"
    if text:
        fixed["改出险原因"] = "2" if hurt else "1"   # 有事故描述作证的才去内网改；靠病历猜的只提一句
    return fixed, "出险原因客户选成了自杀/自伤，选错了，按%s当%s" % ("事故描述" if text else "病历", "意外" if hurt else "疾病")


FAMILY_LABEL = {"重疾": "重大疾病", "意外": "意外伤害医疗", "疾病": "住院医疗"}


def _rider_fits(name, family=""):
    name = str(name or "")
    if family == "重疾":
        return "重大疾病" in name or "重疾" in name
    if family == "意外":
        return "意外" in name and any(w in name for w in MEDICAL_WORDS)
    if family == "疾病":
        return "意外" not in name and any(w in name for w in MEDICAL_WORDS)
    return any(w in name for w in MEDICAL_WORDS)


def _option_fits(item, family=""):
    """384：主险的【可选】责任里有「意外伤害医疗」，就算有意外医疗险（用户 12-23，0848「民生活力腾腾意外伤害保险」）。"""
    return family in ("意外", "") and any("意外伤害医疗" in str(o) for o in item.get("可选责任") or [])


LIVE_STATUS = ("有效", "满期", "失效")   # 343：出险时在保看保期；退保/终止中途停掉的不算


def _covering_medical(policies, accident_date, family=""):
    """178：出险那天在保的全部医疗类险种（规则同 check_medical_policy：有效/满期、名称像医疗、保期盖住出险日期）。
    187：按 _claim_family 只取对应那类（疾病、意外各算各的保额，用户批 0691/0677）。"""
    try:
        accident = _parse_date(accident_date)
    except Exception:
        return []
    out = []
    for item in policies or []:
        status = str(item.get("status") or item.get("状态") or item.get("保单状态") or "")
        name = str(item.get("rider_name") or item.get("险种名称") or item.get("险种") or "")
        if not any(w in status for w in LIVE_STATUS) or not _rider_fits(name, family):
            continue
        start, end = _policy_dates(item)
        try:
            if start and end and _parse_date(start) <= accident <= _parse_date(end):
                out.append(item)
        except Exception:
            continue
    return out


def _policy_year(item, accident_date):
    """178：出险日期所在的保单年度：从险种生效日起每年一个周年，取盖住出险日期的那一年。"""
    try:
        accident = _parse_date(accident_date)
        start = _parse_date(_policy_dates(item)[0])
    except Exception:
        return None, None
    years = accident.year - start.year - (1 if (accident.month, accident.day) < (start.month, start.day) else 0)
    def shift(d, n):
        try:
            return d.replace(year=d.year + n)
        except ValueError:   # 2 月 29 日
            return d.replace(year=d.year + n, day=28)
    ys = shift(start, max(years, 0))
    return ys, shift(ys, 1) - timedelta(days=1)


def _renewal_hint(policies, accident_date, matched, family=""):
    """187：出险后 60 天内同类险种续了新一年 → 提醒住院可能跨保单年度，要看出院日期（用户批 0687）。"""
    try:
        acc = _parse_date(accident_date)
        m_start = _parse_date(_policy_dates(matched)[0])
    except Exception:
        return ""
    for item in policies or []:
        name = str(item.get("rider_name") or item.get("险种名称") or item.get("险种") or "")
        if not _rider_fits(name, family) or item is matched:
            continue
        start, end = _policy_dates(item)
        try:
            st = _parse_date(start)
        except Exception:
            continue
        if st > m_start and 0 < (st - acc).days <= 60:
            return "（出险后 %d 天同类险种续了新一年 %s~%s：住院跨保单年度的，要看出院日期落在哪一年）" % ((st - acc).days, start, end)
    return ""


def check_medical_policy(policies, accident_date, fallback_date=None,
                         claim_type="", policy_used="", family=""):
    """有效医疗类险种是否覆盖出险日期。

    医疗类：名称含 医疗/费用补偿/住院/意外伤害医疗 任一字样。
    兼容补采两种字段：rider_name/status/start/end 与 险种名称/状态/生效日期/保险止期。
    医疗案件若事件日期早于保单生效，允许按案件立案日期复核一次，并在结果里标注。
    134：状态是采集当天的状态。出险那年在保、现在已「满期」（保期到了自然结束）的险种也算，
    只要保期覆盖出险日期（用户批 0623/0625：续保后旧一年那条显示满期，新一年那条从出险后才生效）；
    退保/终止这类中途停掉的仍不算。
    343：「失效」也算——只要出险日期在这条险种的保期里（用户批 0827：出险 10-28，险种现在失效了，但出险期间保单是有效的）。
    采集拿不到失效日期，按保期判；说明里写「现已失效」。
    """
    try:
        accident = _parse_date(accident_date)
    except Exception:
        return {"通过": False, "原因": "日期无法识别", "问题": ["出险日期无法识别：%s" % accident_date]}

    effective = []
    for item in policies or []:
        status = str(item.get("status") or item.get("状态") or item.get("保单状态") or "")
        if not any(w in status for w in LIVE_STATUS):
            continue
        name = str(item.get("rider_name") or item.get("险种名称") or item.get("险种") or "")
        if not _rider_fits(name, family) and not _option_fits(item, family):
            continue
        effective.append(item)

    if not effective:
        if family:
            # 187：申请的是哪类就找哪类（用户批 0692/0690/0686/0674…：疾病找住院医疗、意外找意外伤害医疗、重疾找重大疾病）
            others = [str(i.get("rider_name") or i.get("险种名称") or i.get("险种") or "") for i in policies or []
                      if any(w in str(i.get("status") or i.get("状态") or i.get("保单状态") or "") for w in LIVE_STATUS)]
            return {"通过": False, "原因": "无对应险种", "问题": ["申请的是%s，没找到有效的「%s」类险种%s" % (
                {"重疾": "重疾", "意外": "意外", "疾病": "疾病"}[family], FAMILY_LABEL[family],
                "（有效险种：%s）" % "、".join(others[:6]) if others else "")], "医疗险种": []}
        return {"通过": False, "原因": "无医疗类", "问题": ["没有有效医疗类险种"], "医疗险种": []}

    # 187：几条都盖住出险日期时取最新一年的（用户批 0676：有最新的 2026-09-07~2027-09-07）
    # 343：有住院医疗的先取住院医疗（用户批 0830：有住院医疗优先读住院医疗的保额），同类里再取最新一年
    def _start_key(item):
        name = str(item.get("rider_name") or item.get("险种名称") or item.get("险种") or "")
        try:
            d = _parse_date(_policy_dates(item)[0])
        except Exception:
            d = date.min
        return ("住院" in name and "医疗" in name, d)
    effective.sort(key=_start_key, reverse=True)
    for item in effective:
        name = str(item.get("rider_name") or item.get("险种名称") or item.get("险种") or "")
        policy_no = str(item.get("policy_no") or item.get("保单号") or item.get("来源保单") or "")
        start, end = _policy_dates(item)
        try:
            if start and end and _parse_date(start) <= accident <= _parse_date(end):
                st = str(item.get("status") or item.get("状态") or item.get("保单状态") or "")
                if "满期" in st or "失效" in st:
                    name += "，现已%s、出险日期在保期内" % ("满期" if "满期" in st else "失效")
                if not _rider_fits(name, family):
                    name += "，可选责任里有意外伤害医疗"
                return {
                    "通过": True,
                    "问题": [],
                    "匹配险种": item,
                    "险种名称": name,
                    "保单号": policy_no,
                    "期间": "%s~%s" % (start, end),
                }
        except Exception:
            continue

    # 医疗案件：事件日期早于保单生效时，按案件立案日期复核一次，明确标注需人工复核。
    if fallback_date and claim_type == "医疗" and policy_used:
        try:
            fallback = _parse_date(fallback_date)
        except Exception:
            fallback = None
        if fallback:
            for item in effective:
                name = str(item.get("rider_name") or item.get("险种名称") or item.get("险种") or "")
                policy_no = str(item.get("policy_no") or item.get("保单号") or item.get("来源保单") or "")
                if policy_no != str(policy_used):
                    continue
                start, end = _policy_dates(item)
                try:
                    if start and end and _parse_date(start) <= fallback <= _parse_date(end):
                        return {
                            "通过": True,
                            "问题": [],
                            "匹配险种": item,
                            "险种名称": name,
                            "保单号": policy_no,
                            "期间": "%s~%s" % (start, end),
                            "按立案日期": True,
                            "核对日期": fallback_date,
                        }
                except Exception:
                    continue

    return {
        "通过": False,
        "原因": "不覆盖",
        "问题": ["出险日期 %s 不在任何有效医疗险种期间内" % accident_date],
        "医疗险种": effective,
    }


def check_prior_claims(claims):
    open_claims = []
    for item in claims or []:
        status = str(item.get("案件状态") or item.get("状态") or "")
        if any(word in status for word in ["理赔中", "未结案", "处理中", "审核中"]):
            open_claims.append(item)
    if open_claims:
        return {"通过": False, "问题": ["存在理赔中或未结案的案件，当前通道被占用"], "未结案件": open_claims}
    return {"通过": True, "问题": [], "未结案件": []}


# ---------------------------------------------------------------------------
# 保单层与理赔层信息对比
# 纯函数：只读 payload，不读写文件、不联网、不修改入参。
# 字段名来自 结构映射-07初审.json；页面列名不在本文件出现。
# ---------------------------------------------------------------------------

def _cmp_text(value):
    return str(value if value is not None else "").strip()


def _org_core(value):
    """机构名归一：去括号补充说明与空白，便于“XX医院（别名）”与“XX医院”相等。"""
    text = _cmp_text(value)
    text = re.sub(r"[（(][^）)]*[）)]", "", text)
    return re.sub(r"\s+", "", text)


# 090：括号别名要像个医疗机构名才拿来比；089 复算发现「XX妇幼保健院」这类不带「医院」字样被漏掉（尾号0550）
_ORG_ALIAS_WORDS = ("医院", "卫生院", "保健院", "保健所", "卫生所", "卫生室", "中心", "诊所", "门诊", "医务室", "防治院", "防治所")


def _org_match(payee, hospital):
    # 089：理赔层「XX医院（别名）」时，发票常用括号里的别名（088 尾号0550），括号内名字也拿来比
    for alias in re.findall(r"[（(]([^）)]*)[）)]", _cmp_text(hospital)):
        alias = re.sub(r"\s+", "", alias)
        if len(alias) >= 4 and any(k in alias for k in _ORG_ALIAS_WORDS) and _org_match(payee, alias):
            return True
    a, b = _org_core(payee), _org_core(hospital)
    if not a or not b:
        return False
    if a == b:
        return True
    if len(a) >= 6 and a in b:
        return True
    if len(b) >= 6 and b in a:
        return True
    # 行政区划改名/加前缀（如 偃师市人民医院 ↔ 洛阳市偃师人民医院）：去掉省市区县后比尾部
    a2 = re.sub(r"[省市区县]", "", a)
    b2 = re.sub(r"[省市区县]", "", b)
    if a2 == b2:
        return True
    if len(b2) >= 5 and a2.endswith(b2):
        return True
    if len(a2) >= 5 and b2.endswith(a2):
        return True
    return False


def _cmp_issues(result):
    if isinstance(result, dict):
        return [str(item) for item in (result.get("问题") or [])]
    return []


def _cmp_verdict(result):
    return "通过" if isinstance(result, dict) and result.get("通过") else "命中"


def _ocr_norm(value):
    return re.sub(r"\s+", "", str(value if value is not None else ""))


def _ocr_gender(value):
    text = _ocr_norm(value)
    text = re.sub(r"^\d+-+", "", text)
    if text in ("男", "男性", "1", "M", "m"):
        return "男"
    if text in ("女", "女性", "2", "F", "f"):
        return "女"
    return text


def _ocr_date(value):
    text = _ocr_norm(value).replace("年", "-").replace("月", "-").replace("日", "")
    text = text.replace("/", "-").replace(".", "-")
    parts = [item for item in text.split("-") if item]
    if len(parts) == 3 and all(item.isdigit() for item in parts):
        return "%04d-%02d-%02d" % tuple(int(item) for item in parts)
    return text


def _ocr_same(kind, left, right):
    """OCR 字段与客户层字段的等值判断；只做格式归一，不做模糊匹配。"""
    if kind == "gender":
        return _ocr_gender(left) == _ocr_gender(right)
    if kind == "birth_date":
        return _ocr_date(left) == _ocr_date(right)
    if kind == "id_no":
        return _ocr_norm(left).upper() == _ocr_norm(right).upper()
    return _ocr_norm(left) == _ocr_norm(right)


def _invoice_amount(value):
    text = str(value if value is not None else "").replace(",", "").strip()
    if not text:
        return 0.0
    try:
        return float(text)
    except ValueError:
        raise ValueError("发票金额不是数值：%s" % value)


def _occ_label(code, name):
    code = _cmp_text(code)
    name = _cmp_text(name)
    if code and name:
        return code + "-" + name
    return code or name or "未知"


def _occ_parts(text):
    raw = _cmp_text(text)
    if "--" in raw:
        code, name = raw.split("--", 1)
        return code.strip(), name.strip()
    return raw, ""


def _odd_gap(inv):
    """420：金额对不上账的票，自付最多还可能多多少（整张算自付）。住院票合计没读到 → 说不准，按很大算。"""
    cash, acct, pool = (_invoice_amount(inv.get(k)) or 0 for k in ("现金支付", "个人账户支付", "统筹支付"))
    face = _invoice_amount(inv.get("金额合计")) or 0
    if not face:
        return 99999.0 if inv.get("住院") else 0.0
    return max(face, cash + acct + pool) - cash - acct


def analyze_invoices(records):
    """按发票号码去重，算真实自费（现金+个人账户）与案件类型。

    纯函数：不读写文件。重复号只算第一张，后续标记“疑似重复”。
    """
    records = records if isinstance(records, list) else []
    seen = set()
    unique = []
    duplicate_numbers = []
    duplicate_pages = []
    detail = []
    blank = []   # 416：一个金额都没读到的票 (页, 是不是住院票)
    short = []   # 411：自付没读全的票 (页, 最多还差多少)
    numberless = []   # 122：票号没认出但有金额的票，循环完再按金额去重计入（120 本机：0494/0571 金额整张丢）
    for index, item in enumerate(records, 1):
        item = item if isinstance(item, dict) else {}
        number = _cmp_text(item.get("发票号码"))
        cash = _invoice_amount(item.get("现金支付"))
        account = _invoice_amount(item.get("个人账户支付"))
        if cash + account == 0 and item.get("统筹支付") == 0 and _invoice_amount(item.get("金额合计")) > 0:
            cash = _invoice_amount(item["金额合计"])   # 417：扫码付的票三项都印 0，钱是客户自己掏的 → 整张算自付（8776 三张，原来和别的票一起算时被当成 0 元）
        payee = _cmp_text(item.get("收款单位"))
        # 065：一张票上常有两个院名（用户批文「治疗医院边上还有一个医院名称」），哪个对上都算
        names = [x for x in dict.fromkeys([payee] + [_cmp_text(c) for c in (item.get("收款单位候选") or [])]) if x]
        duplicated = bool(number) and number in seen
        page = _cmp_text(item.get("来源图片"))
        if not duplicated and not any(_invoice_amount(item.get(k)) for k in ("金额合计", "合计", "金额", "现金支付", "个人账户支付", "统筹支付", "统筹推算")):
            blank.append((page.replace(".jpg", "") or "发票", bool(item.get("住院"))))
        if item.get("自付上限") is not None and not duplicated and _invoice_amount(item["自付上限"]) - cash - account > 0.05:
            short.append((page.replace(".jpg", "") or "发票", round(_invoice_amount(item["自付上限"]) - cash - account, 2)))
        if number and not duplicated:
            seen.add(number)
            unique.append({
                "发票号码": number,
                "现金支付": cash,
                "个人账户支付": account,
                "金额合计": _invoice_amount(item.get("金额合计") or item.get("合计") or item.get("金额")),
                "收款单位": payee,
                "院名": names,
                "图片": page,
            })
        elif duplicated:
            duplicate_numbers.append(number)
            # 133：用户批 0581「判断正确，多余的会删除」——写清是哪两页同号、金额一不一样，方便人直接找多余那页
            first = next((row for row in unique if row["发票号码"] == number), None)
            if first is not None:
                same_money = (first["现金支付"], first["个人账户支付"], first["金额合计"]) == (
                    cash, account, _invoice_amount(item.get("金额合计") or item.get("合计") or item.get("金额")))
                duplicate_pages.append({"尾号": number[-4:], "先见": first.get("图片") or "",
                                        "重复": page, "金额一样": same_money})
            # 089：同一票号的另一张（多是同票重拍/两份影像）认出的院名也留着，别把认对的那张丢了（088 尾号0549）
            for row in unique:
                if row["发票号码"] == number:
                    row["院名"] = [x for x in dict.fromkeys(row["院名"] + names) if x]
                    if not row["收款单位"] and payee:
                        row["收款单位"] = payee
                    break
        elif not number:
            try:
                face = _invoice_amount(item.get("金额合计") or item.get("合计") or item.get("金额"))
            except ValueError:
                face = 0.0
            if cash + account > 0 or face > 0:
                numberless.append((len(detail), {"现金支付": cash, "个人账户支付": account, "金额合计": face}))
        detail.append({
            "序号": item.get("序号", index),
            "发票号码": number,
            "现金支付": cash,
            "个人账户支付": account,
            "收款单位": payee,
            "疑似重复": duplicated,
        })
    # 122：没票号的票，三项金额跟已计入的某张完全一样就当同票重拍（不重复算），否则单独算一张；
    # 只进金额合计，不进院名比对（院名比对口径不变）
    counted = [row for row in unique]
    numberless_used = 0
    for pos, row in numberless:
        key = (row["现金支付"], row["个人账户支付"], row["金额合计"])
        if any((x["现金支付"], x["个人账户支付"], x.get("金额合计") or 0) == key for x in counted):
            detail[pos]["疑似重复"] = True
            continue
        counted.append(row)
        numberless_used += 1
    total = round(sum(row["现金支付"] + row["个人账户支付"] for row in counted), 2)
    # 票面只有现金/账户字段时以二者之和为准；若二者都为 0 而票面合计大于 0
    # （常见于电子支付/移动支付，票据不记现金），退回按票面合计计，并标注口径。
    face = round(sum(row.get("金额合计") or 0 for row in counted), 2)
    if total <= 0 and face > 0:
        total = face
        fare_basis = "票面合计"
    else:
        fare_basis = "现金+个人账户"
    tails = []
    for number in duplicate_numbers:
        tail = number[-4:]
        if tail not in tails:
            tails.append(tail)
    return {
        "张数": len(records),
        "去重后张数": len(counted),
        "无票号计入张数": numberless_used,
        "真实自费": total,
        "对不上账": [_cmp_text(x.get("来源图片")).replace(".jpg", "") or "发票" for x in records if isinstance(x, dict) and x.get("金额自检")],   # 414
        "对不上账最多差": sum(_odd_gap(x) for x in records if isinstance(x, dict) and x.get("金额自检")
                       and not (fare_basis == "票面合计" and _invoice_amount(x.get("金额合计")))),   # 452：已经按票面合计整张算自付了，别再加一遍（0667 两千多的票说成可能过 4500）   # 420
        "没读到金额": blank,
        "自付没读全": short if fare_basis == "现金+个人账户" else [],
        "自费口径": fare_basis,
        # 与 R1 同一口径：≥4500 为普通；119：金额一个都没读到时不分类（不是 0 元）
        "案件类型": classify_case(total) if total > 0 else None,
        "重复尾号": tails,
        "重复发票": sorted(set(duplicate_numbers)),
        "重复页": duplicate_pages,
        "收款单位": [row["收款单位"] for row in unique if row["收款单位"]],
        "院名组": [row["院名"] for row in unique if row["院名"]],
        "逐张": detail,
    }


RECORD_TYPES = ("诊断证明", "门诊病历", "出院小结", "入院记录", "病案首页", "住院病历")
INPATIENT_TYPES = ("出院小结", "入院记录", "病案首页", "住院病历")
# 092：091 拆因——云端「清晰=false」的 38 页里 35 页本地 OCR 能抠出几十到两千多字，只 3 页真读不出。
# 云端说看不清、本地却认出 ≥ 这么多字的页按能看清算（门槛取保守值，几十字的仍待核）
LOCAL_READABLE_CHARS = 200
NO_PAGE_CHECK = ("其他", "未识别", "空白页", "申请声明类", "发票", "出生证明", "户口本", "身份证", "银行卡")   # 467：证件不查缺页（8782 出生证明）；这些类别混了多种单据，不查缺页；199：发票一张一页，票上印的页码是所附清单的，不查（用户批 0688）
# 定点医院关键字：与网页插件默认值一致（插件设置页改过的话两边要同步）
HOSPITAL_DESIGNATED = ("人民", "附属", "附院", "妇幼", "中医", "正骨", "989", "九八九", "150", "中心")
HOSPITAL_BASIC = ("卫生所", "卫生室", "卫生院", "卫生服务中心", "服务站", "诊所", "门诊部", "疾控")


_SMALL_FEES = ("挂号费", "诊察费", "诊查费", "一般诊疗费", "其他门诊费")   # 142：票面只收这些的小票，项目本身就写明了，不用另配清单（141 DSH 抽查 0536）


def _list_sums(pages):
    return [float(x) for p in pages or [] if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单" for x in (p.get("清单合计") or [])[:1] if isinstance(x, (int, float))]


def _list_copies(pages):
    """141/142：费用清单有几份、有没有「发票明细清单」。宁可多算清单份数，少误报（141 DSH 抽查 6 件 4 件误报）：
    带「第X页/共Y页」（Y>1）的：第 1 页的个数和（医院, 共Y页）组数取大的（同院几份都是「共2页」也不并成 1 份，0519）；
    没页码的每页算 1 份（门诊清单多是一页一份，合计行常认不出，0571/0627）；
    标题有「发票明细」的是按结算时间列多张发票的明细，一份对多张（0595）。"""
    starts, groups, loose, detail = 0, {}, 0, False
    for p in pages or []:
        if not isinstance(p, dict) or _cmp_text(p.get("类型")) != "费用清单":
            continue
        detail = detail or "发票明细" in _cmp_text(p.get("标题"))
        m = re.search(r"第\s*(\d+)\s*页.*?共\s*(\d+)\s*页", _cmp_text(p.get("页码")))
        if m and int(m.group(2)) > 1:
            groups.setdefault(m.group(2), set()).add(_cmp_text(p.get("医院")))
            starts += m.group(1) == "1"
        else:
            loose += 1
    # 452：后几页没读到医院名的，跟同样「共Y页」的是一份；原来当成另一份，缺门诊清单就放过去了（9563）
    return max(starts, sum(max(1, len(h - {""})) for h in groups.values())) + loose, detail


VISIT_FREE = 30.0   # 435：用户 12-25「要看这个费用的项目是什么，诊查费 30 以下可以不要，西药费这些几块钱也要，我们所说不要的是挂号费，仅用金额大小卡会漏掉很多」
WITH_EXAM = 20.0    # 434：检查、化验时顺带的采血、耗材（只认治疗费、材料费，药费不算），加起来不超过这个数


def _list_free(fees):
    """435：这几项是不是都不用清单——挂号费不论多少；诊查费、一般诊疗费加起来 30 元以下。别的项目再少也要。"""
    visit = sum(_invoice_amount(v) or 0 for k, v in fees.items() if "挂号" not in str(k))
    return bool(fees) and all(any(w in str(k) for w in _SMALL_FEES) for k in fees) and visit <= VISIT_FREE


def _vaccine_ticket(inv):
    """432：疾控中心开的门诊票就是打疫苗的钱，知道花在哪（8233 六张都是，备注栏糊了没认全）。"""
    return isinstance(inv, dict) and not inv.get("住院") and bool(re.search("疾病预防控制|疾控中心", " ".join([_cmp_text(inv.get("收款单位"))] + [_cmp_text(x) for x in inv.get("收款单位候选") or []])))


def _invoices_needing_list(invs):
    """142/143：要配清单的发票 [(页, 票面合计或 None)]——按票号去重（没票号按金额），金额都是 0 的不算（0564 等），
    写明具体项目的（明细）和只收挂号/诊察费的小票不算（用户 12-01 口径：写明具体项目可以不要清单）。"""
    out, keys = [], set()
    for inv in invs or []:
        if not isinstance(inv, dict):
            continue
        amounts = tuple(_invoice_amount(inv.get(k)) for k in ("金额合计", "现金支付", "个人账户支付"))
        if not any(amounts) or inv.get("明细") or _vaccine_ticket(inv):
            continue
        fees = inv.get("费用构成") or {}
        got = sum(_invoice_amount(v) or 0 for v in fees.values())
        # 365：只认出诊察费、但离票面还差一截 = 别的项目没认出来，不能当「只收诊费」免掉
        if (_list_free(fees) and not (amounts[0] and got and got < amounts[0] - 0.5)) or (not fees and inv.get("只收诊费") and max(a or 0 for a in amounts) <= VISIT_FREE):
            continue   # 152：费用构成没抠到、但票面只有诊察/挂号费的也免（0626）
        little = {k: v for k, v in fees.items() if any(w in str(k) for w in _SMALL_FEES)}
        small = sum(_invoice_amount(v) or 0 for v in little.values()) if _list_free(little) else 0
        if small and amounts[0] and small >= amounts[0] - 0.5:
            continue   # 356：诊查费/挂号费已经占满整张票的钱，别的项目名是认字带出来的（用户 12-22 批 0840：12 块诊查费就是挂号费）
        key = _cmp_text(inv.get("发票号码")) or amounts
        if key in keys:
            continue
        keys.add(key)
        out.append((_cmp_text(inv.get("来源图片")).replace(".jpg", "") or "发票", amounts[0] or None))
    return out


def _unmatched_invoices(need, totals):
    """143：发票票面合计和清单合计逐张对（差 0.5 元或 0.5% 内算对上，一份清单只对一张）；
    剩下没对上的，几张加起来等于某份清单合计的也算对上（一份汇总清单/发票明细清单对多张，0595/0626 汇总表）。
    没读到票面合计的发票没法对，不算没对上。"""
    tol = lambda v: max(0.5, v * 0.005)
    used, left = set(), []
    for name, amt in need:
        if amt is None:
            continue
        j = next((k for k, t in enumerate(totals) if k not in used and abs(amt - t) <= tol(amt)), None)
        if j is None:
            left.append((name, amt))
        else:
            used.add(j)
    for k, t in enumerate(totals):
        if k in used or not left or len(left) > 12:
            continue
        for mask in range(1, 1 << len(left)):
            if abs(sum(left[i][1] for i in range(len(left)) if mask >> i & 1) - t) <= tol(t):
                left = [x for i, x in enumerate(left) if not mask >> i & 1]
                used.add(k)
                break
    # 467：一份清单把已经对上的票也印在一起（0636：同一天两张票的清单）→ 减掉一张对上的票，正好是没对上的那张
    done = [a for n, a in need if a and (n, a) not in left]
    return [(n, a) for n, a in left if not any(k not in used and any(abs(t - a - b) <= 0.02 for b in done) for k, t in enumerate(totals))]


def _rx_covers(name, invs, rx):
    """467：门诊票上的药费分别印在几张处方笺上（0686：中药一张、西药一张），每样药费都有处方笺对得上，剩下的只是 30 元以下的诊查费 → 不用清单。"""
    inv = next((i for i in invs or [] if isinstance(i, dict) and (_cmp_text(i.get("来源图片")).replace(".jpg", "") or "发票") == name), {})
    fees = {k: _invoice_amount(v) or 0 for k, v in (inv.get("费用构成") or {}).items()}
    total = _invoice_amount(inv.get("金额合计")) or 0
    if inv.get("住院") or not total or abs(sum(fees.values()) - total) > 0.5:
        return False
    left = {k: v for k, v in fees.items() if not any(abs(v - x) <= 0.01 for x in rx)}
    return len(left) < len(fees) and (not left or _list_free(left))


def _match_more(miss, pages, invs, n_need):
    """356：清单合计没对上的发票，再用平台给清单编号（server.js labelImages）的那几种依据对一遍——
    原来平台标着「费用清单1-1」、这里却说没交清单（用户 12-22 批 0838/0837/0834/0833/0829），因为这里只看清单合计。
    依据：清单上印着的票号；小计（单个、相加）；金额列合计（单页、相加）；页上最大的 3 个金额。"""
    lists = [p for p in pages or [] if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单"]
    # 425：原来「只有一张要配清单的发票、有清单」就直接算对上，不看金额 → 清单换成别人的也通过。现在清单金额基本读得准了，一样要对
    if not lists or not miss:
        return miss
    nums = lambda k: [[float(x) for x in (p.get(k) if isinstance(p.get(k), list) else [p.get(k)])
                       if isinstance(x, (int, float)) and x > 0] for p in lists]
    subs, cols, tops = nums("小计"), nums("金额列合计"), nums("金额候选")
    rows = [sum(x for x in (p.get("清单金额") or {}).get("明细") or [] if isinstance(x, (int, float))) for p in lists]   # 425：每行金额加起来（单页、几页一起）
    pool = [x for g in subs + cols + tops for x in g] + rows + [sum(rows)] + [sum(g) for g in subs] + [sum(x for g in subs for x in g), sum(x for g in cols for x in g)]
    # 434：洛阳几家医院的清单每页表头印「甲类 5000.00」「乙类 1200.00」，丙类（自费）只在最后一页 → 甲+乙（+发票上的自费）就是合计。
    # 末页拍暗了、总金额读不出时靠它对（0474）。两个都得是大数，差几分钱才算
    big, own = sorted({x for g in tops for x in g}), {round(a, 2): [_invoice_amount(i.get("自费")) or 0 for i in invs or [] if isinstance(i, dict) and abs((_invoice_amount(i.get("金额合计")) or 0) - a) < 0.01] for _, a in miss}
    classed = lambda a: n_need == 1 and any(x >= a * 0.1 and y >= a * 0.1 and abs(a - x - y - z) <= 0.02 for i, x in enumerate(big) for y in big[i + 1:] for z in [0] + own[round(a, 2)])
    digits = lambda v: re.sub(r"\D", "", str(v or ""))
    linked = {digits(p.get("关联票号")) for p in lists} - {""}
    ticket = {_cmp_text(i.get("来源图片")).replace(".jpg", "") or "发票": digits(i.get("发票号码")) for i in invs or [] if isinstance(i, dict)}
    return [(n, a) for n, a in miss
            if not (len(ticket.get(n, "")) >= 8 and ticket[n] in linked) and not any(abs(a - x) <= max(0.5, a * 0.005) for x in pool) and not classed(a)]


def ward_of(invs):
    """住院发票的图名。"""
    return {_cmp_text(i.get("来源图片")).replace(".jpg", "") or "发票" for i in invs or [] if isinstance(i, dict) and i.get("住院")}


def _list_alike(miss, pages, invs):
    """425：只有一张发票、清单合计没读到时，还看得出是不是它的清单：每行金额加起来在发票的八成到一点二倍，或者发票上三种以上的费用清单里都有。"""
    lists = [p for p in pages if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单"]
    got = sum(x for p in lists for x in (p.get("清单金额") or {}).get("明细") or [] if isinstance(x, (int, float)))
    inv = next((i for i in invs or [] if isinstance(i, dict) and (_cmp_text(i.get("来源图片")).replace(".jpg", "") or "发票") == miss[0]), {})
    fees = {k for k, v in (inv.get("费用构成") or {}).items() if _invoice_amount(v) and k in 单据规则.LIST_CATS}
    return 0.8 * miss[1] <= got <= 1.2 * miss[1] or (len(fees) >= 3 and not got > 1.2 * miss[1] and fees <= {x for p in lists for x in p.get("清单大类") or []})


def _page_dates(p):
    """页上印的日期（识别时存的「指纹」里那些）。老记录没有就是空。"""
    out = set()
    for x in p.get("指纹") or []:
        m = re.fullmatch(r"(20\d{2})(\d{2})(\d{2})", str(x))
        if m:
            try:
                out.add(date(*map(int, m.groups())))
            except ValueError:
                pass
    return out


_EXAM_FEES = {"检查费": False, "放射费": False, "化验费": True}   # 值 = 要的是不是化验单


def _spent_on_exam(name, invs, pages):
    """419：用户 12-24 批 0302「我会去事故证明里翻一下发票诊察日期那天的检查报告有没有」——门诊发票只收检查费、化验费（可以带挂号诊察费），
    票上那天的报告在（检查费要检查报告，化验费要化验单）→ 知道钱花在哪，不用清单。返回那几张报告的图名；有别的收费、对不上日期、金额没读全都返回空。"""
    inv = next((i for i in invs or [] if isinstance(i, dict) and (_cmp_text(i.get("来源图片")).replace(".jpg", "") or "发票") == name), {})
    total = _invoice_amount(inv.get("金额合计"))
    fees = {k: _invoice_amount(v) or 0 for k, v in (inv.get("费用构成") or {}).items()}
    little = {k: v for k, v in fees.items() if any(w in str(k) for w in _SMALL_FEES)}
    if not little or _list_free(little):
        fees = {k: v for k, v in fees.items() if k not in little}
    extra = [k for k in fees if k not in _EXAM_FEES]   # 434：检查时顺带的几块钱材料、治疗费（采血、铺巾）不算（0151 材料、0460 治疗 5 元）
    if 0 < sum(fees[k] for k in extra) <= WITH_EXAM and len(extra) < len(fees) and all(re.search("治疗费|材料费", str(k)) for k in extra):
        fees = {k: v for k, v in fees.items() if k in _EXAM_FEES}
    if inv.get("住院") or not total or not fees or set(fees) - set(_EXAM_FEES) or abs(sum(_invoice_amount(v) or 0 for v in inv["费用构成"].values()) - total) > 0.5:
        return []
    days = set().union(*[_page_dates(p) for p in pages if _cmp_text(p.get("图片")).replace(".jpg", "") == name] or [set()])
    days |= {d + timedelta(days=n) for d in days for n in (1, 2, 3)}   # 434：交了钱隔一两天才做、才出报告（0460：26 号的票，27 号的报告）
    out = []
    for lab in {_EXAM_FEES[k] for k in fees}:
        hit = next((p for p in pages if p.get("页日期") and bool(p.get("化验单")) == lab and _page_dates({"指纹": p["页日期"]}) & days), None)
        if not hit:
            return []
        out.append(_cmp_text(hit.get("图片")).replace(".jpg", ""))
    return sorted(out)


def _other_stay(need, totals, pages, invs):
    """410：只有一张住院发票要配清单时，有清单不等于是它的清单（0854：发票是 7 月那次住院、清单是 11 月那次，平台却给了通过，用户和审核都没看出来）。
    金额对不上，返回 (发票, 清单合计, 日期)：两边都读到两个以上日期、最近的也隔了 3 天以上 → 日期是 (发票最早日, 清单最早日)；
    日期没读全或对得上 → 日期是 None（只在说明里提醒，不拦：清单合计常读错）。金额对得上返回 None。"""
    if len(need) != 1 or not totals or not _unmatched_invoices(need, totals):
        return None
    if not _match_more(need, pages, invs, 2):   # 小计、金额列、页上最大的几个数里有这张票的钱 → 是它的清单
        return None
    name = need[0][0]
    if not next((i for i in invs or [] if isinstance(i, dict) and i.get("住院") and (_cmp_text(i.get("来源图片")).replace(".jpg", "") or "发票") == name), None):
        return None
    inv_days = set().union(*[_page_dates(p) for p in pages if _cmp_text(p.get("图片")).replace(".jpg", "") == name] or [set()])
    list_days = set().union(*[_page_dates(p) for p in pages if _cmp_text(p.get("类型")) == "费用清单"] or [set()])
    far = len(inv_days) >= 2 and len(list_days) >= 2 and min(abs((a - b).days) for a in inv_days for b in list_days) > 3
    return need[0], max(totals), (min(inv_days), min(list_days)) if far else None


def analyze_docs(pages):
    """云识别逐页结果 → 单据层面的结论。纯函数。AI 认出来的东西只给待核，不直接判命中。"""
    pages = [p for p in (pages or []) if isinstance(p, dict)]
    types = {}
    unclear = []
    unclear_types = []   # 187：跟 unclear 一一对应的单据类型
    ocr_rescued = []   # 092：云端标看不清、本地 OCR 认出够多字的页（按能看清算）
    page_sets = {}
    unmarked = {}
    invoice_hospitals = set()
    record_hospitals = set()
    has_total_list = False
    causes = []
    diagnoses = []   # 233
    evidence, evidence_known = set(), False   # 237
    hukou_ids, hukou_births, hukou_read = set(), set(), False   # 259
    stamps = []   # 266：医保结算单每页有没有红章（True/False；老数据没这个字段就不记）
    hukou_runs, hukou_cards_unread = set(), 0   # 260：没过校验的号码串（跟被保人比）、登记卡页一个人都没读出的页数
    birthcert_births, birthcert_read, birthcert_names, birthcert_text = set(), False, set(), ""
    hukou_pages_people = []
    grandchild = False
    rabies = False
    for p in pages:
        t = _cmp_text(p.get("类型")) or "未识别"
        types[t] = types.get(t, 0) + 1
        hospital = _cmp_text(p.get("医院"))
        local_chars = p.get("本地字数") if isinstance(p.get("本地字数"), int) else -1
        if t == "空白页" or (p.get("清晰") is False and local_chars < LOCAL_READABLE_CHARS):
            unclear.append(_cmp_text(p.get("图片")) or t)
            unclear_types.append(t)
        elif p.get("清晰") is False:
            ocr_rescued.append(_cmp_text(p.get("图片")) or t)
        if t == "发票" and hospital:
            # 103：一张票常认出两个院名（收款章 + 治疗医院，065 C-医院-1 已都拿来比），对应病历时也都算；章认错时另一个名字还能对上
            others = tuple(n for n in (_cmp_text(c) for c in (p.get("医院候选") or [])) if n and n != hospital)
            invoice_hospitals.add((hospital,) + others)
        if t in RECORD_TYPES and hospital:
            record_hospitals.add(hospital)
        if t == "费用清单" and p.get("有合计行"):
            has_total_list = True
        if p.get("事故经过"):
            causes.append(p["事故经过"])
        if p.get("诊断") and not 单据规则.dx_junk(p["诊断"]):   # 467：「收住」「（皮肤」这种半截话不是诊断，往下一种单据找（0770、0063）
            diagnoses.append((t, _cmp_text(p["诊断"])))
        if isinstance(p.get("证据"), list):   # 237：新认的图才有这个字段（老数据没有就不按证据卡）
            evidence_known = True
            evidence.update(str(x) for x in p["证据"])
        grandchild = grandchild or bool(p.get("孙辈"))
        if "出生证明出生日期" in p:
            birthcert_read = True
            birthcert_births.update(p.get("出生证明出生日期") or [])
            birthcert_names.update(p.get("出生证明姓名") or [])
            birthcert_text += _cmp_text(p.get("出生证明文本"))
        if t == "医保结算单" and p.get("红章") is not None:
            stamps.append(bool(p.get("红章")))
        if "户口本证件号" in p:   # 259：新认的户口本页才有，老数据没有就不按「户口本上有没有被保人」判
            hukou_read = True
            hukou_ids.update(p.get("户口本证件号") or [])
            hukou_births.update(p.get("户口本出生日期") or [])
            hukou_runs.update(p.get("户口本号码串") or [])
            hukou_pages_people.append({"证件号": p.get("户口本证件号") or [], "出生日期": p.get("户口本出生日期") or [],
                                       "号码串": p.get("户口本号码串") or [], "关系": _cmp_text(p.get("户口本关系"))})   # 278：每页一个人+他跟户主的关系
            if p.get("户口本登记卡") and not (p.get("户口本证件号") or p.get("户口本出生日期") or p.get("户口本号码串")):
                hukou_cards_unread += 1
        rabies = rabies or bool(p.get("狂犬"))
        m = re.search(r"第\s*(\d+)\s*页.*?共\s*(\d+)\s*页", _cmp_text(p.get("页码")))
        if t in NO_PAGE_CHECK:
            continue
        if not m:
            unmarked[t] = unmarked.get(t, 0) + 1
        if m:
            key = t   # 只按单据类型分组：同一份单据各页认出的院名常有出入
            seen, total = page_sets.get(key, (set(), 0))
            seen.add(int(m.group(1)))
            page_sets[key] = (seen, max(total, int(m.group(2))))
    gaps = []
    for n, (_, miss) in list_missing(pages).items():
        if miss:
            gaps.append("费用清单 缺第 %s 页" % "、".join(map(str, miss[:10])) + "（共 %d 页）" % n)
    for t, (seen, total) in page_sets.items():
        if t == "费用清单":
            continue   # 366：清单按「共 N 页」分份算，见 list_missing
        missing = [n for n in range(1, min(total, 200) + 1) if n not in seen]
        # 真实样本：页码常只印在后几页（第 1 页没印），同类没印页码的页先拿来补缺
        missing = missing[unmarked.get(t, 0):]
        if missing:
            gaps.append("%s 缺第 %s 页" % (t, "、".join(map(str, missing[:10]))))
    def same_hospital(a, b):
        # OCR 认出的院名常长短不一、带错字（真实样本：「××县医院」对「××县人民医院」），相似度 ≥0.6 就算同一家
        return _org_match(a, b) or _org_match(b, a) or difflib.SequenceMatcher(None, a, b).ratio() >= 0.6
    no_record = sorted({names[0] for names in invoice_hospitals
                        if not any(same_hospital(h, r) for h in names for r in record_hospitals)})
    return {"类型计数": types, "模糊页": unclear, "模糊类型": unclear_types, "本地能读页": ocr_rescued, "缺页": gaps, "有发票无病历": no_record,
            "有总清单": has_total_list, "页数": len(pages), "事故经过": causes, "孙辈": grandchild,
            "结算单红章": stamps,
            "户口本人": {"读过": hukou_read, "证件号": sorted(hukou_ids), "出生日期": sorted(hukou_births),
                     "号码串": sorted(hukou_runs), "户主": sorted({p["户口本户主"] for p in pages if p.get("户口本户主")}), "登记卡没读出": hukou_cards_unread, "每页": hukou_pages_people},
            "出生证明": {"读过": birthcert_read, "出生日期": sorted(birthcert_births), "姓名": sorted(birthcert_names), "文本": birthcert_text}, "证据": sorted(evidence) if evidence_known else None,
            # 234：用户——有出院记录就以出院记录为准（95% 跟诊断证明/病案首页一样）；没有再看诊断证明、病案首页、入院记录
            "诊断": [d for k in ("出院小结", "诊断证明", "病案首页", "入院记录", "住院病历", "门诊病历") for t, d in diagnoses if t == k][:1],
            "诊断来源": next((k for k in ("出院小结", "诊断证明", "病案首页", "入院记录", "住院病历", "门诊病历") if any(t == k for t, _ in diagnoses)), ""),
            "狂犬": rabies}


_GENERIC = ("省", "市", "县", "区", "人民", "医院", "中医", "中心", "卫生院", "卫生", "第", "附属", "大学", "医科")


def _fuzzy_in(hospital, raws):
    """201：理赔层医院名去掉通用字后，任意连续 2 个字出现在糊图认出的字里就算对上。"""
    core = _cmp_text(hospital)
    for g in _GENERIC:
        core = core.replace(g, "|")
    parts = [x for x in core.split("|") if len(x) >= 2]
    text = "".join(raws)
    return any(x[i:i + 2] in text for x in parts for i in range(len(x) - 1))


def relation_people(bundle):
    """266/272：接口包 → 申请人、出险人（222 摸清：申请人=立案 rgtant*，出险人=扫描概况 customer*）。
    接口对比.py 和 对比台-CLI.py 都用这一个（272：原来只加在接口对比，一键/回归走对比台-CLI，关系证明新逻辑没生效）。"""
    def data(key):
        v = (bundle or {}).get(key) or {}
        return v.get("data") if isinstance(v, dict) and "data" in v else v
    reg = ((data("registerDetail") or {}).get("registerInfoDTO")) or {}
    scan = data("scanDetail") or {}
    t = lambda x: str(x or "").strip()
    five = lambda src, *keys: [t(src.get(k)) for k in keys]   # 426：五段地址
    return {"申请人": {"姓名": t(reg.get("rgtantname")), "证件号": t(reg.get("rgtidno")).upper(),
                       "职业代码": t(reg.get("rgtoccupation")).split("-")[0],
                       "地址": five(reg, "rgtprovince", "rgtcity", "rgtcounty", "rgtstreet", "rgtantaddress")},
            "出险人": {"姓名": t(scan.get("customername")), "证件号": t(scan.get("customeridno")).upper(),
                       "地址": five(scan, "postalprovince", "postalcity", "postalcounty", "street", "postaladdress")},
            "受托人": {"姓名": t(reg.get("assigneename")), "证件号": t(reg.get("assigneeidno")).upper()} if "assigneename" in reg else None}


def doc_pages_of(payload):
    return [p for p in ((payload or {}).get("单据识别") or {}).get("逐页") or [] if isinstance(p, dict)]


def list_missing(pages):
    """366：费用清单齐不齐——用户 12-22「一个案子里的清单有一张能看出总页数，总共几页就明了了」：
    按「共 N 页」分份，N 减去读到的页号 = 缺的号；没读到页码的清单页先拿来补（页码常常没印/太淡），补完还缺才是真缺。
    标题写着「门诊」的清单是另一份单页小清单，不拿来补。返回 {N: (读到的页号, 真缺的页号)}。"""
    got, blank = {}, 0
    paged = {t for p in pages or [] if isinstance(p, dict) and re.search(r"共\s*\d+\s*页", _cmp_text(p.get("页码"))) for t in p.get("清单合计") or []}
    for p in pages or []:
        if not isinstance(p, dict) or _cmp_text(p.get("类型")) != "费用清单":
            continue
        m = re.search(r"第\s*(\d+)\s*页.*?共\s*(\d+)\s*页", _cmp_text(p.get("页码")))
        if m:
            got.setdefault(int(m.group(2)), set()).add(int(m.group(1)))
        elif p.get("清单合计") and paged and not set(p["清单合计"]) & paged:
            continue   # 425：自己印着另一个合计的是另一份清单（多半是门诊的），不能拿来补这份缺的页（用户 12-24：正常三页、客户传了两页，最怕判过）
        elif "门诊" not in _cmp_text("".join(str(x) for x in ([p.get("标题")] if isinstance(p.get("标题"), str) else p.get("标题") or []))):
            blank += 1
    out = {}
    for n, have in sorted(got.items(), reverse=True):   # 页数多的那份先补
        miss = [k for k in range(1, min(n, 200) + 1) if k not in have]
        use = min(blank, len(miss))
        blank -= use
        out[n] = (sorted(have), miss[use:])
    # 425：只印「第2页」、没印共几页的（0851）→ 前面的页号得有
    bare = {int(m.group(1)) for p in pages or [] if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单"
            for m in [re.fullmatch(r"第\s*(\d+)\s*页", _cmp_text(p.get("页码")))] if m}
    if bare and not got and max(bare) <= 50:
        spare = sum(1 for p in pages if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单" and not p.get("页码") and not p.get("清单合计"))   # 没印页码、也没印合计的才可能是漏读页码的那页
        lack = sorted(set(range(1, max(bare))) - bare)[spare:]
        if lack:
            out[max(bare)] = (sorted(bare), lack)
    # 425：几份清单页数一样（7008 三份都是「共2页」）→ 同一个页号下内容不同的有几张就是几份，哪个页号的张数不够，那份就缺页

    def kinds(ps):   # 内容不同的张数：合计一样、或页上最大的几个金额有两个一样的，算同一页拍了两遍
        seen = []
        for p in ps:
            t, c = set(p.get("清单合计") or []), set(p.get("金额候选") or [])
            if (t or c) and not any((t & a) or len(c & b) >= 2 for a, b in seen):
                seen.append((t, c))
        return len(seen)
    for n in out:
        mine = [p for p in pages if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单" and re.search(r"共\s*%d\s*页" % n, _cmp_text(p.get("页码")))]
        num = lambda p: int((re.search(r"第\s*(\d+)\s*页", _cmp_text(p.get("页码"))) or re.match(r"()", "")).group(1) or 0)
        copies = max([kinds([p for p in mine if num(p) == k]) for k in {num(p) for p in mine}] or [0])
        if copies > 1 and n > 1 and not blank:
            out[n] = (out[n][0], sorted(set(out[n][1]) | {k for k in range(1, min(n, 200) + 1) if sum(num(p) == k for p in mine) < copies}))
    return out


# 350：没过的规则归到用户说的几种
_MATERIAL_CODES = ("C-材料-", "C-医保-", "C-单据-", "R4")
_CUSTOMER_CODES = ("B-保单层-必填", "B-理赔层-必填", "B-一致-", "R3", "C-影像-1", "C-职业-1", "C-证件-年龄")


def _problem_kind(rule):
    code = str(rule.get("编号") or "")
    st = rule.get("状态")
    if code == "R5":
        # 362：险种没采到（DSH 350：0844/0817 保单表是空的）不能说成「没有相关险种」——那是信息没取全
        return "客户信息不完整" if re.search(r"缺输入|不是列表|无法判定", str(rule.get("说明") or "")) else "没有相关险种"
    # 351：用户 12-22——同保单年度赔过不算疑点，只看保额用没用完；用完了单列「保额已用完」；保额/既往赔案没取到算信息不完整
    if code == "R7":
        return "保额已用完" if st == "命中" else "客户信息不完整"
    # 351：R1 待核只会是金额没读到（没交发票清单、或票上金额认不出）→ 缺资料
    if code == "R1":
        return "缺资料"
    # 351：医院核对待核只剩「理赔层医院缺失」（发票认不出时已退到病历/清单上的医院名去对）→ 理赔层信息不完整
    if code == "C-医院-1":
        return "客户信息不完整"
    if code.startswith(_MATERIAL_CODES):
        return "缺资料"
    if code.startswith(_CUSTOMER_CODES):
        return "客户信息不完整"
    return "有疑点" if rule.get("状态") == "命中" else "待人工核对"


def _problem_level(problems):
    order = ["缺资料", "没有相关险种", "保额已用完", "客户信息不完整", "有疑点", "待人工核对"]
    groups = {}
    for r in problems:
        groups.setdefault(_problem_kind(r), []).append(r)
    kinds = [k for k in order if k in groups]
    parts = []
    for k in kinds:
        items = groups[k]
        if k == "客户信息不完整":
            def side(r):
                code = str(r.get("编号") or "")
                return "保单层" if "保单层" in code else "理赔层" if "理赔层" in code else (r.get("层级") if r.get("层级") in ("保单层", "理赔层") else "")
            text = "；".join("%s%s：%s" % (side(r) + " " if side(r) else "", r.get("规则", ""), str(r.get("说明", ""))[:60]) for r in items)
        else:
            text = "；".join("%s：%s" % (r.get("规则", ""), str(r.get("说明", ""))[:60]) for r in items)
        parts.append("【%s】%s" % (k, text))
    return "、".join(kinds), " ".join(parts)


def only_hospital_pending(waits, gaps):
    """067：除了「发票收款单位与理赔层医院一致」待核，别的全过了（没有命中、没有缺项）。"""
    return bool(waits) and not gaps and all(r.get("编号") == "C-医院-1" for r in waits)


# 233/237：重疾按病种要的影像证据——表在 规则\重疾证据.json（用户 12-13：条款不写心梗要看心肌酶、病历叫法和条款不一样，
# 要把条款转成图里该有的东西）。出院小结/病案首页可代替诊断证明书，保险合同不用进影像。
try:
    CRITICAL = json.loads(rule_file("重疾证据.json").read_text(encoding="utf-8"))
except Exception:
    CRITICAL = {"病种": [], "证据关键词": {}}

# 332：五类资料审查标准（用户 12-17 定的表：规则\资料审查标准-五类.xlsx → 规则\资料标准.json）。
# 简易意外医疗/普通意外医疗/简易住院医疗/普通住院医疗/重疾 五类，每类每种资料「要不要」「清晰要求」不一样；
# 材料齐全性和清晰度按这张表放宽或卡住，不再一处处单写特例（187/296 那些）
try:
    STANDARD = json.loads(rule_file("资料标准.json").read_text(encoding="utf-8"))
except Exception:
    STANDARD = {"资料": {}}
MATERIAL_OF_TYPE = {t: k for k, row in (STANDARD.get("资料") or {}).items() for t in row.get("单据类型") or []}
# 已有的材料规则各管表里哪一行资料
MATERIAL_OF_RULE = {"C-材料-发票": "发票", "C-材料-清单": "费用清单", "C-材料-病历": "门诊病历", "C-材料-住院病历": "住院病历全套",
                    "C-材料-事故证明": "受伤经过", "C-医保-分割单": "医保结算单", "C-材料-关系": "关系证明", "C-材料-身份": "证件"}


def material_class(family, kind, case_type):
    """332：按用户表的定义分五类；缺金额或分不出意外/疾病就返回 ""（未分类，按老规则审）。
    368：简易意外 = 意外、医疗、金额不超 4500，住没住院都算（用户 12-22：如果住院了要出院记录）。"""
    if not STANDARD.get("资料"):   # 表没读到就别分类，按老规则审
        return ""
    if family == "重疾":
        return "重疾"
    if case_type not in ("简易案件", "普通案件") or kind not in ("意外伤害医疗", "住院医疗"):
        return ""
    simple = case_type == "简易案件"
    if kind == "住院医疗":
        return "简易住院医疗" if simple else "普通住院医疗"
    return "简易意外医疗" if simple else "普通意外医疗"


def material_need(cls, material):
    """这一类对这种资料的要求：{"要不要":..,"清晰":..}；表里没有返回 {}。"""
    return ((STANDARD.get("资料") or {}).get(material) or {}).get(cls) or {}


def stricter(a, b):
    """400：两类标准取严的那个（重疾、医疗都申请的，两套都要满足）。"""
    if not a or not b:
        return a or b
    pick = lambda k, order: max(a.get(k), b.get(k), key=lambda x: order.index(x) if x in order else -1)
    return dict(a, 要不要=pick("要不要", ["不看", "有最好", "条件", "必须"]), 清晰=pick("清晰", ["不卡", "关键清晰"]))


def critical_kind(diagnoses):
    """诊断文字 → 病种条目（重疾证据.json 里的一项）；对不上返回 None。"""
    text = " ".join(str(d or "") for d in diagnoses or [])
    for item in CRITICAL.get("病种") or []:
        if any(w in text for w in item.get("病历写法") or []):
            if item["名称"] == "恶性肿瘤" and "良性" in text and "恶性" not in text:
                continue
            return item
    return None


def _is_simple(rules):
    """R1 判了简易案件（有的分支只写在说明里、没设 案件类型）。"""
    r1 = next((r for r in rules if r["编号"] == "R1"), None)
    return bool(r1) and r1["状态"] == "通过" and (r1.get("案件类型") == "简易案件" or ("简易案件" in r1["说明"] and "普通" not in r1["说明"]))


def compare(payload):
    """把标准 payload 做一次保单层/理赔层对比。

    返回：规则明细、统计、规则命中项、待核项、结论。
    数据不足时记「待核」，页面缺列/缺行/缺表时记「缺项」，不猜值。
    """
    payload = payload if isinstance(payload, dict) else {}
    tables = payload.get("表结构") or {}
    case_info = payload.get("案件信息") or {}
    policy_rows = payload.get("保单层") or []
    event_rows = payload.get("理赔层") or []
    counts = payload.get("计数") or {}
    inputs, cause_note = _fix_wrong_cause(payload.get("规则输入") or {}, event_rows, (payload.get("单据识别") or {}).get("逐页"))
    config = payload.get("对比配置") or {}
    labels = payload.get("字段中文") or {}
    customer_view = payload.get("客户信息补充") or {}
    ocr = payload.get("OCR") or {}
    invoice_records = (payload.get("发票证据") or {}).get("发票") or []
    invoice_analysis = analyze_invoices(invoice_records) if invoice_records else None
    policy_occ = payload.get("保单职业") or {}

    rules = []

    def label(field):
        return labels.get(field) or field

    def add(code, layer, name, status, detail, evidence=None):
        rules.append({
            "编号": code,
            "层级": layer,
            "规则": name,
            "状态": status,
            "说明": detail,
            "证据": list(evidence or []),
        })

    # ---- 一、结构：三张表是否读到、表头是否对上、有没有行数据 ----
    for key, name in (("列表", "列表页"), ("保单表", "保单表"), ("事件表", "事件表")):
        table = tables.get(key) or {}
        if table.get("来源") == "接口":
            # 接口直取的数据没有页面表头，只看采没采到、有没有行
            if table.get("未采集"):
                add("S-%s-1" % key, "结构", name + "接口数据", "缺项", name + "这一项接口还没采集")
                continue
            add("S-%s-1" % key, "结构", name + "接口数据", "通过", "接口直取，不依赖页面表头")
            rows = table.get("行数") or 0
            add("S-%s-2" % key, "结构", name + "行数据", "通过" if rows else "缺项",
                "%d 行可读" % rows if rows else "接口返回 0 行")
            continue
        if not table.get("定位"):
            add("S-%s-1" % key, "结构", name + "是否读到", "缺项",
                name + "没读到，无法核对表头")
            continue
        columns = table.get("列") or []
        missing = [c.get("列名原文") for c in columns if not c.get("存在")]
        extra = table.get("未识别列") or []
        if missing:
            add("S-%s-1" % key, "结构", name + "表头映射", "缺项",
                "缺列：" + "、".join(missing) + "；相关判断不做")
        elif extra:
            add("S-%s-1" % key, "结构", name + "表头映射", "缺项",
                "有多余列未映射：" + "、".join(str(x) for x in extra))
        else:
            add("S-%s-1" % key, "结构", name + "表头映射", "通过",
                "%d 列全部对得上" % len(columns))

        row_count = table.get("行数") or 0
        if not table.get("有行数据"):
            if row_count:
                add("S-%s-2" % key, "结构", name + "行数据", "缺项",
                    "有 %d 行，但快照只给了行数，没有单元格内容" % row_count)
            else:
                add("S-%s-2" % key, "结构", name + "行数据", "缺项",
                    "0 行，未取到明细行")
        else:
            add("S-%s-2" % key, "结构", name + "行数据", "通过",
                "%d 行可读" % row_count)

    # ---- 二、分页覆盖 ----
    total = counts.get("列表分页总数")
    captured = counts.get("列表行数")
    if counts.get("来源") == "接口":
        pass  # 单案接口直取，不存在列表分页覆盖问题
    elif isinstance(total, int) and isinstance(captured, int) and total >= 0:
        if total > captured:
            add("C-分页", "案件", "列表分页覆盖", "命中",
                "分页总数 %d，当前只取到 %d 行，还有 %d 行没抓" % (total, captured, total - captured))
        elif total == captured and total:
            add("C-分页", "案件", "列表分页覆盖", "通过",
                "分页总数 %d，当前页 %d 行，已覆盖" % (total, captured))
        else:
            add("C-分页", "案件", "列表分页覆盖", "待核",
                "分页总数 %s、当前行数 %s，无法核对覆盖" % (total, captured))
    else:
        add("C-分页", "案件", "列表分页覆盖", "待核", "快照里没有分页总数")

    # ---- 三、两层是否都有数据 ----
    if not policy_rows and not event_rows:
        add("B-覆盖", "保单层/理赔层", "两层是否都有数据", "缺项",
            "保单层和理赔层都没有明细行，无法做实质对比")
    elif not policy_rows:
        add("B-覆盖", "保单层/理赔层", "两层是否都有数据", "命中",
            "理赔层有 %d 条事件，但保单层没有保单记录" % len(event_rows))
    elif not event_rows and (tables.get("事件表") or {}).get("未采集"):
        add("B-覆盖", "保单层/理赔层", "两层是否都有数据", "缺项",
            "保单层有 %d 条保单；理赔层事件接口还没采集，不能据此判断" % len(policy_rows))
    elif not event_rows:
        add("B-覆盖", "保单层/理赔层", "两层是否都有数据", "命中",
            "保单层有 %d 条保单，但理赔层没有事件记录" % len(policy_rows))
    else:
        add("B-覆盖", "保单层/理赔层", "两层是否都有数据", "通过",
            "保单 %d 条、事件 %d 条，两层都有数据" % (len(policy_rows), len(event_rows)))

    # 237：初审只允许一个事件（用户 12-13，0693：上传理赔时加了事件一/二/三，初审要把影像都归到事件一、删掉理赔层事件二三）
    ev_cats = sorted({int(m.group(1)) for g in ((payload.get("影像") or {}).get("分类明细") or []) if isinstance(g, dict)
                      for m in [re.match(r"事件(\d+)", _cmp_text(g.get("分类") or g.get("名称")))] if m})
    n_events = max(len(event_rows), max(ev_cats or [0]))
    if n_events > 1:
        add("C-事件-单一", "理赔层", "初审只能有一个事件", "命中",
            "有 %d 个事件（理赔层 %d 条%s）：初审不允许多个事件，要把影像都归到事件一，再删掉理赔层的事件二%s" % (
                n_events, len(event_rows), "，影像分到了事件 %s" % "、".join(map(str, ev_cats)) if ev_cats else "",
                "到事件%d" % n_events if n_events > 2 else ""))

    # ---- 四、必填字段 ----
    required = config.get("必填字段") or {}
    for layer_key, rows in (("保单层", policy_rows), ("理赔层", event_rows)):
        fields = required.get(layer_key) or []
        if not rows:
            add("B-%s-必填" % layer_key, layer_key, layer_key + "必填字段", "待核",
                "没有明细行，无法检查必填字段")
            continue
        problems = []
        for index, row in enumerate(rows, 1):
            absent = [label(field) for field in fields if not _cmp_text(row.get(field))]
            if absent:
                problems.append("第%d行缺 %s" % (index, "、".join(absent)))
        if problems:
            add("B-%s-必填" % layer_key, layer_key, layer_key + "必填字段", "命中",
                "；".join(problems[:5]), problems)
        else:
            add("B-%s-必填" % layer_key, layer_key, layer_key + "必填字段", "通过",
                "%d 行的必填字段都有值" % len(rows))

    # 179：用户删掉「事件日期先后」「保单号、事件号是否重复」两条（看案用不上）

    # ---- 七、案件层与保单层姓名一致性 ----
    for index, item in enumerate(config.get("一致性") or [], 1):
        left_value = _cmp_text(case_info.get(item.get("左侧字段")))
        if item.get("右侧层") == "理赔层":
            right_rows = event_rows
        else:
            right_rows = policy_rows
        right_values = [_cmp_text(row.get(item.get("右侧字段"))) for row in right_rows]
        right_values = [value for value in right_values if value]
        name = item.get("说明") or (label(item.get("左侧字段")) + "与" + label(item.get("右侧字段")))
        if not left_value or not right_values:
            add("B-一致-%d" % index, "案件/保单层", name, "待核",
                "左侧或右侧没有值，无法比对")
        elif left_value not in right_values:
            add("B-一致-%d" % index, "案件/保单层", name, "命中",
                "案件「%s」不在保单被保险人的姓名里（%s）" % (
                    left_value, "、".join(right_values[:5])), right_values)
        else:
            add("B-一致-%d" % index, "案件/保单层", name, "通过",
                "案件「%s」能在保单被保险人里找到" % left_value)

    # ---- 八、复用现有规则（数据来自 规则输入，07 页面没有的字段不臆造） ----
    input_labels = {
        "self_pay": "自付金额",
        "age": "年龄",
        "gender": "性别",
        "occupation_code": "职业代码",
        "work_unit": "工作单位",
        "address": "地址",
        "applicant_is_insured": "投保人是否被保险人",
        "head_is_parent": "户主是否父母",
        "has_cover_page": "户口本首页",
        "has_child_page": "孩子本人页",
        "has_birth_cert": "出生证明",
        "has_statement": "情况说明",
        "policies": "保单险种",
        "accident_date": "事故日期",
        "prior_claims": "既往赔案",
    }

    def need(keys):
        return [key for key in keys if key not in inputs]

    def shown(keys):
        return "、".join(input_labels.get(key, key) for key in keys)

    miss = need(["self_pay"])
    expense = payload.get("费用证据") or {}
    expense_total = expense.get("合计")
    # 119：117 本机查到 0575 认出发票但现金/账户/合计全没读到，按 0 元判「简易」通过，
    # 还会被一键脚本拿去内网设简易案件。金额一个都没读到 ≠ 0 元，不能拿来分类
    invoice_ok = bool(invoice_analysis) and invoice_analysis["真实自费"] > 0
    if not miss:
        try:
            case_type = classify_case(inputs["self_pay"])
            add("R1", "案件", "案件分类（自付金额）", "通过",
                "自付金额 %s 元，判为%s" % (inputs["self_pay"], case_type))
        except Exception as exc:
            add("R1", "案件", "案件分类（自付金额）", "待核", "无法判定：%s" % exc)
    elif invoice_ok:
        total = invoice_analysis["真实自费"]
        case_type = invoice_analysis["案件类型"]
        if invoice_analysis.get("自费口径") == "票面合计":
            detail = "票面自费合计 %.2f 元（现金/账户字段为 0，疑电子支付） → %s" % (total, case_type)
        else:
            detail = "现金+个人账户 %.2f 元 → %s" % (total, case_type)
        if invoice_analysis.get("无票号计入张数"):
            detail += "（含 %d 张没认出票号的票，按金额去重计入）" % invoice_analysis["无票号计入张数"]
        # 411：有票的自付没读全（被章盖住）时，以前当 0 元算。按最多可能的算会到 4500 → 不敢定简易；到不了就只提一句
        short = invoice_analysis.get("自付没读全") or []
        unsure = case_type == "简易案件" and total + sum(x for _, x in short) >= 4500
        if short:
            detail += "；%s 的自付金额没读全，最多还差 %.2f 元%s" % ("、".join(n for n, _ in short), sum(x for _, x in short), "，可能是普通案件，请看一眼" if unsure else "，不影响分类")
        # 416：老式套打票印得太淡，金额一个都没读到（7325）——以前悄悄少算一张。住院票可能差很多，待核；门诊票只提一句
        blank = invoice_analysis.get("没读到金额") or []
        if blank:
            unsure = unsure or (case_type == "简易案件" and any(w for _, w in blank))
            detail += "；%s 没读到金额，没算进去，请看一眼" % "、".join(n for n, _ in blank)
        odd = [n for n in invoice_analysis.get("对不上账") or [] if n not in [x for x, _ in short]]
        if odd:
            # 420：把对不上账的票整张都算自付，会到 4500（或住院票连合计都没读到）→ 可能分错简易、普通，待核；到不了只提一句
            unsure = unsure or (case_type == "简易案件" and total + (invoice_analysis.get("对不上账最多差") or 0) >= 4500)
            detail += "；%s 的统筹、账户、现金和合计凑不上，可能有数读错，请看一眼" % "、".join(odd)
        add("R1", "案件", "案件分类（发票自费）", "待核" if unsure else "通过", detail)
        rules[-1].update(dict({} if unsure else {"案件类型": case_type}, 费用合计=total, 自费口径=invoice_analysis.get("自费口径")))
    elif expense_total not in (None, ""):
        try:
            total = float(expense_total)
            case_type = classify_case(total)
            add("R1", "案件", "案件分类（影像费用）", "通过",
                "影像费用合计 %.2f 元（%s 发票+%s 清单），判为%s" % (
                    total, expense.get("发票数", 0), expense.get("清单数", 0), case_type))
            rules[-1].update({"案件类型": case_type, "费用合计": total})
        except Exception as exc:
            add("R1", "案件", "案件分类（自付金额）", "待核", "无法判定：%s" % exc)
    elif invoice_analysis and not any(isinstance(i, dict) and i.get("住院") for i in invoice_records) and 0 < sum(
            _list_sums((payload.get("单据识别") or {}).get("逐页"))) < 4500:
        # 432：老式套打的门诊票淡得一个数都读不出（7325），旁边的清单、小票读到了合计，都加起来也不到 4500 → 就是简易
        gross = sum(_list_sums((payload.get("单据识别") or {}).get("逐页")))
        add("R1", "案件", "案件分类（费用总额）", "通过", "发票印得太淡没读到金额，清单合计 %.2f 元，不到 4500，判为简易案件" % gross)
        rules[-1].update({"案件类型": "简易案件", "费用合计": gross})
    elif invoice_analysis:
        add("R1", "案件", "案件分类（发票自费）", "待核",
            "发票看不清：认出发票 %d 张，但现金/个人账户/票面合计都没读到金额，没法分类" % invoice_analysis["张数"])
    else:
        # 129：117 本机拆 R1 缺输入 16 件——13 件影像根本没认图（没下载）、3 件认了图但没交费用票。
        # 说明分开写，省得人去猜「补采什么」；状态仍待核
        doc_pages = [p for p in ((payload.get("单据识别") or {}).get("逐页") or []) if isinstance(p, dict)]
        fee_pages = [p for p in doc_pages if _cmp_text(p.get("类型")) in ("发票", "费用清单")]
        if not doc_pages:
            why = "影像还没认图（多半影像没下载），补下载认图后再判"
        elif not fee_pages:
            why = "缺发票：影像认了 %d 页，没见发票/费用清单" % len(doc_pages)
        else:
            why = "07 初审页不含该字段，需补采集"
        # 198：自付没读到，但发票票面/清单合计读到了且总额都不到 4500 → 自付更不到，直接简易（用户批 0622：总额才 900）
        inv_sum = sum(float(p.get("金额合计") or 0) for p in fee_pages if _cmp_text(p.get("类型")) == "发票")
        list_max = max([float(x) for p in fee_pages for x in (p.get("清单合计") or []) if isinstance(x, (int, float))] or [0])
        gross = inv_sum or list_max
        if fee_pages and 0 < gross < 4500:
            add("R1", "案件", "案件分类（费用总额）", "通过",
                "自付没读到，但%s %.2f 元，总额都不到 4500，判为简易案件" % ("发票票面合计" if inv_sum else "费用清单合计", gross))
            rules[-1].update({"案件类型": "简易案件", "费用合计": gross})
        else:
            add("R1", "案件", "案件分类（自付金额）", "待核",
                "缺输入：%s；%s" % (shown(miss), why))

    # 067：R2 职业与年龄匹配整条删掉（用户三次批文：初审页本来就没工作单位，不要判这条）

    miss = need(["address"])
    if miss:
        add("R3", "案件", "地址详细程度", "待核",
            "缺输入：%s；07 初审页不含该字段" % shown(miss))
    else:
        try:
            outcome = check_address(inputs["address"])
            add("R3", "案件", "地址详细程度", _cmp_verdict(outcome),
                "；".join(_cmp_issues(outcome)) or "地址详细程度正常", _cmp_issues(outcome))
        except Exception as exc:
            add("R3", "案件", "地址详细程度", "待核", "无法判定：%s" % exc)

    material = payload.get("影像材料识别") or {}
    images = payload.get("影像") or {}
    age_text = _cmp_text(inputs.get("age"))
    try:
        age_val = int(float(age_text)) if age_text else None
    except Exception:
        age_val = None
    if age_val is not None and age_val >= 18:
        add("R4", "案件", "未成年申请关系与证件", "通过",
            "成年（%s 岁）本人申请，无需关系证明" % age_val)
    elif material.get("R4结论") or material.get("R4可判定"):
        text = str(material.get("R4结论") or "").strip()
        if not text:
            parts = []
            for key, value in (material.get("R4可判定") or {}).items():
                parts.append("%s=%s" % (key, value))
            text = "；".join(parts)
        add("R4", "案件", "未成年申请关系与证件", "待核", "影像已核：" + text)
    elif images.get("分类数") and images.get("总页数") is not None:
        add("R4", "案件", "未成年申请关系与证件", "待核",
            "需看影像：%s 页/%s 类；其中 4 项需 OCR/人工看图（户口本首页、孩子本人页、出生证明、情况说明），"
            "2 项影像中无此字段（投保人是否被保险人、户主是否父母）" % (
                images.get("总页数"), images.get("分类数")))
    else:
        minor_keys = ["age", "applicant_is_insured", "head_is_parent", "has_cover_page",
                      "has_child_page", "has_birth_cert", "has_statement"]
        miss = need(minor_keys)
        if miss:
            add("R4", "案件", "未成年申请关系与证件", "待核",
                "缺输入：%s；07 初审页不含这些字段" % shown(miss))
        else:
            try:
                outcome = check_minor_relationship(
                    inputs["age"], inputs["applicant_is_insured"], inputs["head_is_parent"],
                    inputs["has_cover_page"], inputs["has_child_page"], inputs["has_birth_cert"],
                    inputs["has_statement"], inputs.get("id_type", "户口本"))
                add("R4", "案件", "未成年申请关系与证件", _cmp_verdict(outcome),
                    "；".join(_cmp_issues(outcome)) or "未发现问题", _cmp_issues(outcome))
            except Exception as exc:
                add("R4", "案件", "未成年申请关系与证件", "待核", "无法判定：%s" % exc)

    family = _claim_family(inputs)   # 187
    miss = need(["policies", "accident_date"])
    case_date = None
    date_match = re.search(r"LA\d{6}(\d{4})(\d{2})(\d{2})", _cmp_text(case_info.get("case_no")))
    if date_match:
        case_date = "%s-%s-%s" % date_match.groups()
    # 128：多事件案件（如 0544）理赔层有几个不同出险日期、取不到唯一事故日期。
    # 逐个日期核对：全部都在有效医疗险种期间内才通过；有任何一个不在或认不出→仍待核（不判命中、不按立案日期兜底）
    multi_dates = []
    if "accident_date" not in inputs:
        multi_dates = sorted({_cmp_text(r.get("accident_date")) for r in event_rows
                              if isinstance(r, dict) and _cmp_text(r.get("accident_date"))})
    if len(multi_dates) >= 2 and "policies" in inputs and isinstance(inputs["policies"], list):
        try:
            outs = [(d, check_medical_policy(inputs["policies"], d, family=family)) for d in multi_dates]
            bad = [d for d, o in outs if not o.get("通过")]
            if not bad:
                add("R5", "保单层", "医疗险种覆盖出险日期", "通过",
                    "多事件 %d 个出险日期都在有效医疗险种期间内：%s" % (len(outs), "；".join(
                        "%s 在「%s（%s）」%s" % (d, o.get("险种名称"), o.get("保单号"), o.get("期间"))
                        for d, o in outs)),
                    [o.get("匹配险种") for _, o in outs])
            elif any(o.get("原因") == "无医疗类" for _, o in outs):
                add("R5", "保单层", "医疗险种覆盖出险日期", "待核", "没有有效医疗类险种")
            else:
                add("R5", "保单层", "医疗险种覆盖出险日期", "待核",
                    "多事件 %d 个出险日期，%s 不在有效医疗险种期间内或认不出，需人工看理赔的是哪次" % (
                        len(outs), "、".join(bad)))
        except Exception as exc:
            add("R5", "保单层", "医疗险种覆盖出险日期", "待核", "无法判定：%s" % exc)
    elif miss:
        add("R5", "保单层", "医疗险种覆盖出险日期", "待核",
            "缺输入：%s；07 初审页保单表没有险种/状态/保期，需补采集" % shown(miss))
    elif not isinstance(inputs["policies"], list):
        add("R5", "保单层", "医疗险种覆盖出险日期", "待核", "保单险种不是列表，无法匹配")
    else:
        try:
            outcome = check_medical_policy(
                inputs["policies"], inputs["accident_date"],
                fallback_date=case_date, claim_type=inputs.get("claim_type", ""),
                policy_used=inputs.get("policy_used", ""), family=family)
            # 190：理赔类型 疾病+医疗 都勾了 → 医疗那类没找到时，重大疾病险种盖住也算（用户批 0675：附加额外给付重大疾病）
            # 227：用户 12-13 更正——看「理赔类型」：勾了疾病找重大疾病、勾了医疗找医疗；出险原因疾病不等于重疾（撤 226）
            if not outcome.get("通过") and family != "重疾" and "疾病" in [str(x).strip() for x in (inputs.get("claim_checked") or [])]:
                alt = check_medical_policy(inputs["policies"], inputs["accident_date"], family="重疾")
                if alt.get("通过"):
                    outcome, family = alt, "重疾"
                elif outcome.get("问题"):
                    outcome["问题"] = [outcome["问题"][0].replace("类险种", "类险种，也没有盖住出险日期的「重大疾病」类", 1)] + outcome["问题"][1:]
            if outcome.get("通过") and not family and not outcome.get("按立案日期"):
                # 299：用户批 0741「出险原因是疾病，又把疾病所需的险种认错了」——出险原因没取到（采集「综合信息查询打不开」），
                # 原来兜底「任一医疗险种」挑到了意外医疗。现在疾病、意外两类各查一遍：两类都在保才通过，只有一类在保就待核说清楚
                # 住院医疗疾病、意外住院都管，在保就通过（按它报）；只有意外医疗在保 → 疾病的话不赔，待核
                fit = {k: check_medical_policy(inputs["policies"], inputs["accident_date"], family=k) for k in ("疾病", "意外")}
                if fit["疾病"].get("通过"):
                    outcome = dict(fit["疾病"], 出险原因不明=True)
                elif fit["意外"].get("通过"):
                    outcome = dict(outcome, 通过=False, 原因="出险原因不明",
                                   问题=["出险原因没取到；出险那天只有意外伤害医疗类险种在保（%s），出险原因要是疾病就没有对应险种，人工看出险原因" % fit["意外"].get("险种名称")])
            if outcome.get("通过"):
                if outcome.get("按立案日期"):
                    detail = ("出险日期 %s 不在原期间；按案件立案日期 %s 核对，"
                              "在有效医疗险种「%s（%s）」期间 %s 内（事件日期需人工复核）" % (
                                  inputs["accident_date"], outcome.get("核对日期"),
                                  outcome.get("险种名称"), outcome.get("保单号"),
                                  outcome.get("期间")))
                else:
                    detail = "%s出险日期 %s 在有效险种「%s（%s）」期间 %s 内" % (
                        "出险原因没取到，按住院医疗看：" if outcome.get("出险原因不明") else
                        "申请%s → 找「%s」：" % (family, FAMILY_LABEL[family]) if family else "",
                        inputs["accident_date"], outcome.get("险种名称"),
                        outcome.get("保单号"), outcome.get("期间"))
                    detail += _renewal_hint(inputs["policies"], inputs["accident_date"], outcome.get("匹配险种"), family)
                    # 391：理赔类型「疾病」「医疗」都勾了 → 两类都要交代；以前医疗找到就不说重疾了（0831）
                    if family != "重疾" and "疾病" in [str(x).strip() for x in (inputs.get("claim_checked") or [])]:
                        ill = check_medical_policy(inputs["policies"], inputs["accident_date"], family="重疾")
                        detail += "；也勾了「疾病」（重大疾病）：" + ("有「%s」在保" % ill.get("险种名称") if ill.get("通过") else "没有出险那天在保的重大疾病险")
                add("R5", "保单层", "医疗险种覆盖出险日期", "通过", detail,
                    [outcome.get("匹配险种")])
            elif outcome.get("原因") == "无医疗类":
                add("R5", "保单层", "医疗险种覆盖出险日期", "待核",
                    "没有有效医疗类险种")
            elif outcome.get("原因") == "出险原因不明":
                add("R5", "保单层", "医疗险种覆盖出险日期", "待核", "；".join(outcome["问题"]))
            elif outcome.get("原因") == "无对应险种":
                text = "；".join(_cmp_issues(outcome))
                if family == "意外":
                    # 190：意外医疗责任常附在主险「××意外伤害保险」里，不单列险种（用户批 0531：点开主险详情附加了意外伤害医疗）
                    seen_opts = [i for i in inputs["policies"] if isinstance(i.get("可选责任"), list) and any(w in str(i.get("保单状态") or "") for w in LIVE_STATUS)]
                    main = [str(i.get("险种名称") or i.get("rider_name") or "") for i in inputs["policies"] if i not in seen_opts
                            if "意外" in str(i.get("险种名称") or i.get("rider_name") or "")
                            and any(w in str(i.get("保单状态") or i.get("状态") or i.get("status") or "") for w in LIVE_STATUS)]
                    if main:
                        text = "没有单列的意外伤害医疗险种，但有「%s」：意外医疗责任可能附在主险里，点开主险详情看保障责任" % "、".join(main[:3])
                    elif seen_opts:   # 384：可选责任已经读过，里面没有就是没有
                        text = "没有意外伤害医疗：%s" % "；".join("「%s」的可选责任里没有（%s）" % (i.get("险种名称"), "只有 " + "、".join(i["可选责任"]) if i["可选责任"] else "没选可选责任") for i in seen_opts[:3])
                add("R5", "保单层", "医疗险种覆盖出险日期", "待核", text)
            else:
                add("R5", "保单层", "医疗险种覆盖出险日期", "命中",
                    "；".join(_cmp_issues(outcome)))
        except Exception as exc:
            add("R5", "保单层", "医疗险种覆盖出险日期", "待核", "无法判定：%s" % exc)

    r5 = next((r for r in rules if r["编号"] == "R5"), None)
    if cause_note and r5:   # 380
        if payload.get("已改出险原因"):
            cause_note = cause_note.replace("选错了，按", "已在内网改过来：按", 1)
        elif inputs.get("改出险原因"):
            r5["改出险原因"] = inputs["改出险原因"]   # 一键照这个去内网改（修改+保存，不提交）
        r5["说明"] = "%s（%s）" % (r5["说明"], cause_note)
        if "人工看" in cause_note:
            r5["状态"] = "待核"

    # 既往赔案：空列表是有效结论（没有既往赔案），只有字段缺失才记待核
    if "prior_claims" not in inputs:
        add("R6", "案件", "既往赔案是否占用通道", "待核",
            "缺输入：prior_claims；07 初审页只看到入口按钮，未取到数据")
    elif not isinstance(inputs["prior_claims"], list):
        add("R6", "案件", "既往赔案是否占用通道", "待核", "既往赔案不是列表，无法判断")
    else:
        try:
            outcome = check_prior_claims(inputs["prior_claims"])
            add("R6", "案件", "既往赔案是否占用通道", _cmp_verdict(outcome),
                "；".join(_cmp_issues(outcome)) or "没有未结案占用", _cmp_issues(outcome))
        except Exception as exc:
            add("R6", "案件", "既往赔案是否占用通道", "待核", "无法判定：%s" % exc)

    # ---- 178：保额（用户 12-11：有效险种保额 4500 以下直接判简易）、同保单年度既往赔付（赔了多少、超没超保额） ----
    # 400：理赔类型重疾、医疗都勾了，两类险种出险那天也都在保 → 资料按两套标准一起核，也不是简易案件（用户 12-23 批 0819）
    both = False
    if family and family != "重疾" and "疾病" in [str(x).strip() for x in (inputs.get("claim_checked") or [])] and isinstance(inputs.get("policies"), list):
        try:
            both = all(check_medical_policy(inputs["policies"], inputs.get("accident_date"), family=k).get("通过") for k in (family, "重疾"))
        except Exception:
            both = False
    cover = _covering_medical(inputs.get("policies"), inputs.get("accident_date"), family)
    # 343：有住院医疗就只读住院医疗的保额（用户批 0830），不跟别的医疗险种混加
    inpat = [c for c in cover if "住院" in str(c.get("险种名称") or c.get("rider_name") or "") and "医疗" in str(c.get("险种名称") or c.get("rider_name") or "")]
    if inpat:
        cover = inpat
    if cover and len(cover) > 1:   # 187：同类几条都盖住时，保单年度按最新一年那条算（用户批 0690）
        def _ck(c):
            try:
                return _parse_date(_policy_dates(c)[0])
            except Exception:
                return date.min
        cover.sort(key=_ck, reverse=True)
    if cover:
        amounts = [_money(c.get("保额")) for c in cover]
        cover_total = sum(a for a in amounts if a is not None) if all(a is not None for a in amounts) else None
        names = "、".join("%s（保额 %s）" % (c.get("险种名称") or c.get("rider_name") or "", c.get("保额") or "没取到") for c in cover)
        if cover_total is not None and cover_total < 4500:
            r1 = next((r for r in rules if r["编号"] == "R1"), None)
            text = "出险时有效「%s」险种保额合计 %.2f 元，低于 4500，最多赔不到 4500，直接判简易案件：%s" % (FAMILY_LABEL.get(family, "医疗"), cover_total, names)
            if r1 is None:
                add("R1", "案件", "案件分类（保额）", "通过", text)
                r1 = rules[-1]
            else:
                text += "（按费用原本：%s）" % r1["说明"]
                r1.update({"规则": "案件分类（保额）", "状态": "通过", "说明": text})
            r1.update({"案件类型": "简易案件", "保额合计": cover_total})
        claims = inputs.get("prior_claims")
        if family == "重疾":
            # 277：用户批 0733「重大疾病不看既往病，而且重疾的保额不要和医疗的混为一谈」——重疾一次给付，不按本年度已赔多少卡
            add("R7", "案件", "同保单年度既往赔付", "通过", "申请重疾：不看既往赔付（重疾保额和医疗分开，不混算）")
        elif isinstance(claims, list):
            start, end = _policy_year(cover[0], inputs.get("accident_date"))
            me = _cmp_text(case_info.get("case_no"))
            same, unknown = [], []
            for c in claims:
                no = _cmp_text(c.get("来源案号"))
                if me and no == me:
                    continue
                try:
                    d = _parse_date(c.get("出险日期"))
                except Exception:
                    unknown.append(no[-4:] or "?")
                    continue
                if start and end and start <= d <= end:
                    same.append(c)
            year = "%s~%s" % (start, end) if start else "认不出"
            if not same:
                add("R7", "案件", "同保单年度既往赔付", "待核" if unknown else "通过",
                    "本保单年度（%s）没有别的赔案%s" % (year, "；%s 件日期认不出：%s" % (len(unknown), "、".join(unknown)) if unknown else ""))
            else:
                paid = [_money(c.get("最终赔付金额")) for c in same]
                paid_total = sum(x or 0 for x in paid)
                listing = "；".join("尾号%s %s 赔 %s（%s）" % (_cmp_text(c.get("来源案号"))[-4:], _cmp_text(c.get("出险日期"))[:10],
                                                     c.get("最终赔付金额") or "未定", c.get("案件状态") or "") for c in same)
                if cover_total is None:
                    add("R7", "案件", "同保单年度既往赔付", "待核",
                        "本保单年度（%s）有 %d 件既往赔案，已赔 %.2f 元；保额没取到，没法比：%s" % (year, len(same), paid_total, listing))
                elif paid_total >= cover_total:
                    add("R7", "案件", "同保单年度既往赔付", "命中",
                        "本保单年度（%s）已赔 %.2f 元，已到保额 %.2f 元：%s" % (year, paid_total, cover_total, listing))
                else:
                    add("R7", "案件", "同保单年度既往赔付", "通过",
                        "本保单年度（%s）已赔 %.2f 元，保额 %.2f 元，还剩 %.2f 元：%s" % (year, paid_total, cover_total, cover_total - paid_total, listing))
        else:
            add("R7", "案件", "同保单年度既往赔付", "待核", "既往赔案没取到")

    # ---- 八B、影像 OCR 字段与客户层信息一致性（仅有 --ocr 时产生） ----
    ocr_fields = (ocr.get("字段") if isinstance(ocr, dict) else None) or {}
    if ocr_fields:
        # 身份证上的「住址」是户籍地，客户层的是联系地址，本来就常不一样（013 反馈 4/4 件住址不一致）。
        # 所以住址只做提示，不计入一致性判断。
        pairs = [
            ("姓名", "客户姓名", "name"),
            ("性别", "性别", "gender"),
            ("出生日期", "出生日期", "birth_date"),
            ("身份证号", "证件号码", "id_no"),
        ]
        matched = []
        mismatched = []
        missing = []
        for ocr_key, view_key, kind in pairs:
            left = _cmp_text(ocr_fields.get(ocr_key))
            right = _cmp_text(customer_view.get(view_key))
            if not left:
                missing.append(ocr_key + "（OCR）")
            elif not right:
                missing.append(ocr_key + "（客户层）")
            elif _ocr_same(kind, left, right):
                matched.append(ocr_key)
            else:
                mismatched.append(ocr_key)
        total = len(pairs)
        consistent = len(matched)
        note = "%d/%d 一致" % (consistent, total)
        ocr_addr = _cmp_text(ocr_fields.get("住址"))
        view_addr = _cmp_text(customer_view.get("联系地址"))
        if ocr_addr and view_addr and not _ocr_same("address", ocr_addr, view_addr):
            note += "（身份证住址与联系地址不同，户籍地与现住址常不一致，仅提示）"
        if mismatched:
            note += "；不一致：" + "、".join(mismatched)
        if missing:
            note += "；缺字段：" + "、".join(missing)
        # 065 反馈（用户批文「是一致的」「不缺」）：OCR 常认错名字/日期，未成年案还常认到监护人的身份证。
        # 身份证号对上了就算同一个人；对不上或认不全只给待核（AI/OCR 认出的东西不直接判命中）
        # 106：105 拆因 9/12 件待核是未成年案上传了投保人（监护人）身份证，用户批注「影像里申请人名字与理赔层一致」「是一致的」。
        # 被保人未成年、OCR 号和保单投保人证件号完全一样，就按一致算（号码只比对，不写进说明）
        holder_id = _cmp_text((policy_occ.get("投保人") or {}).get("证件号码"))
        try:
            minor = float(inputs.get("age")) < 18
        except (TypeError, ValueError):
            minor = False
        ocr_id = _cmp_text(ocr_fields.get("身份证号"))
        holder_ocr = (minor and "身份证号" in mismatched and holder_id and ocr_id
                      and _ocr_same("id_no", ocr_id, holder_id))
        if "身份证号" in matched:
            status = "通过"
            if mismatched or missing:
                note = "身份证号一致，按同一人算；" + note
        elif holder_ocr:
            status = "通过"
            note = "被保人未成年，影像身份证是投保人（监护人）的，号码与保单投保人一致，按一致算；" + note
        elif mismatched or missing:
            status = "待核"
            if "身份证号" in mismatched:
                note += "（认到的可能是别人的身份证，如监护人/申请人的，或 OCR 认错，人工看一眼）"
        else:
            status = "通过"
        add("C-影像-1", "案件", "影像与页面客户信息一致性", status, note)
        rules[-1].update({
            "一致项数": consistent,
            "总项数": total,
            "不一致字段": mismatched,
            "缺失字段": missing,
        })

    # ---- 八B2、定点医院：口径照搬用户网页插件（工具/外部工具/网页自动识别，默认关键字 1.7.12）----
    # 基层机构优先判非定点（社区卫生服务中心带“中心”也算非定点），再看定点关键字，都不中算非定点
    # 070：治疗医院选了「本代码表中不存在的其他医院」，真名在旁边「医院名称」框里（用户截图），用它
    typed_hospital = _cmp_text(inputs.get("hospital_name"))

    def claim_hospital(value):
        value = _cmp_text(value)
        if value and (("其他医院" in value) or ("不存在" in value)) and typed_hospital:
            return typed_hospital
        return value

    claim_hospitals = []
    for row in event_rows:
        value = claim_hospital(row.get("hospital"))
        if value and value not in claim_hospitals and "其他医院" not in value:
            claim_hospitals.append(value)
    source = "理赔层"
    if not claim_hospitals and invoice_analysis:
        # 022 反馈：2 件理赔层没抓到医院，规则直接不出现。退一步用发票收款单位
        claim_hospitals = [h for h in dict.fromkeys(_cmp_text(x) for x in invoice_analysis.get("收款单位") or []) if h]
        source = "发票"
    if claim_hospitals:
        # 187：「地名+第几+(人民)医院/X院」也是定点（用户批 0686：第二人民医院、二院）
        numbered = re.compile(r"第[一二三四五六七八九十\d]+(人民)?医院|[一二三四五六七八九十]院$")
        non = [h for h in claim_hospitals if any(k in h for k in HOSPITAL_BASIC)
               or not (any(k in h for k in HOSPITAL_DESIGNATED) or numbered.search(h))]
        if non:
            # 187：非定点备注即可，不存在通过还是待定（用户批 0685）
            add("C-医院-定点", source, "就诊医院是否定点", "通过",
                "非定点：%s；备注“同意非定点医院就医”即可" % "、".join(non))
        else:
            add("C-医院-定点", source, "就诊医院是否定点", "通过", "均为定点医院（医院取自%s）" % source)

    # ---- 八C、发票：医院核对与号码查重（仅有 --invoices 时产生） ----
    if invoice_analysis:
        payees = invoice_analysis["收款单位"]
        hospitals = []
        for row in event_rows:
            value = claim_hospital(row.get("hospital"))
            if value and value not in hospitals:
                hospitals.append(value)
        if not payees:
            # 200：电子票据有的认不出收款单位（0669 OCR 全文没有），退一步拿病历/清单上的医院名对理赔层
            rec_h = [h for h in dict.fromkeys(_cmp_text((p or {}).get("医院")) for p in ((payload.get("单据识别") or {}).get("逐页") or [])
                                          if isinstance(p, dict) and _cmp_text(p.get("类型")) != "发票") if h]
            hit = [h for h in rec_h if any(_org_match(h, x) or _org_match(x, h) for x in hospitals)]
            raws = [_cmp_text((p or {}).get("左下角原文")) for p in ((payload.get("单据识别") or {}).get("逐页") or [])
                    if isinstance(p, dict) and _cmp_text(p.get("类型")) == "发票" and p.get("左下角原文")]
            blur = [h for h in hospitals if _fuzzy_in(h, raws)]
            if blur and not hit:
                # 201：左下角糊得认不全，但认出的字里有理赔层医院名的特征字（0669：「文阳市偃师人」↔ 洛阳市偃师人民医院）
                add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "通过",
                    "发票左下角收款单位很糊，认出「%s」，跟理赔层「%s」对得上" % (raws[0].replace("\n", " ")[:30], blur[0]))
            elif hit:
                add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "通过",
                    "发票上没认出收款单位（电子票据左下角），病历/清单上的医院「%s」跟理赔层一致" % hit[0])
            else:
                # 266：用户批 0727「这个问题不再待核，因为有些病去好几个医院看」、0725「两个名字是一家」——名字对不上只提示，不待核
                add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "通过",
                    "提示：发票上没认出收款单位（电子票据在左下角「收款单位」右边），理赔层是「%s」%s" % ("、".join(hospitals[:2]), 
                        "，病历上是「%s」" % "、".join(rec_h[:2]) if rec_h else ""))
            rules[-1].update({"匹配张数": 0, "总张数": 0})
        elif not hospitals:
            add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "待核",
                "理赔层医院缺失，无法核对")
            rules[-1].update({"匹配张数": 0, "总张数": len(payees)})
        else:
            placeholder = any(("其他医院" in h) or ("不存在" in h) for h in hospitals)
            groups = invoice_analysis.get("院名组") or [[p] for p in payees]
            matched = sum(1 for names in groups if any(_org_match(n, item) for n in names for item in hospitals))
            total_payees = len(groups)
            if placeholder and not matched:
                # 198：发票收款单位就是医院真名，理赔层「其他医院」只是代码表没有（用户批 0669）
                add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "通过",
                    "理赔层是“其他医院”占位（代码表没有这家），以发票收款单位为准：%s" % "、".join(payees[:3]))
            elif matched:
                add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "通过",
                    "%d/%d 张一致" % (matched, total_payees))
            else:
                # 198：客户填的常是简称/别名（如「某市二院」= 某大学附属医院），名字对不上不直接判不符（用户批 0669）
                # 266：用户批 0727/0725——不再待核（有些病去好几家医院看、两个名字是一家），只提示
                add("C-医院-1", "理赔层", "发票收款单位与理赔层医院一致", "通过",
                    "提示：0/%d 张名字对得上：发票收款单位「%s」，理赔层「%s」——简称/别名或去了几家医院，不用核" % (
                        total_payees, "、".join(payees[:2]), "、".join(hospitals[:2])))
            rules[-1].update({"匹配张数": matched, "总张数": total_payees})

        duplicates = invoice_analysis["重复发票"]
        if duplicates:
            pages = []
            for d in invoice_analysis.get("重复页") or []:
                if d.get("先见") and d.get("重复"):
                    pages.append("%s 和 %s 同号（尾号 %s）%s" % (
                        d["重复"], d["先见"], d["尾号"],
                        "金额一样，像同一张重拍/重复上传" if d.get("金额一样") else "但金额不一样，先看是不是票号认错"))
            # 341：用户批 0680/0783/0780/0799/0804/0831——同号、金额也一样就是重复上传的同一张，删了只算一张就行，别再提示；
            # 只有同号但金额不一样（可能票号认错）才待核
            odd = [d for d in invoice_analysis.get("重复页") or [] if d.get("先见") and d.get("重复") and not d.get("金额一样")]
            # 351：用户 12-22「重复发票金额怎么可能不一样」——同号就是同一张，金额不一样是认字读错了，照样只算一张、通过
            add("C-发票重复-1", "案件", "发票号码查重", "通过",
                ("重复上传的同一张发票 %d 张（尾号 %s），只算一张；其中 %d 张两次读出的金额不一样（认字读错），按清楚的那张算" % (
                     len(duplicates), "、".join(invoice_analysis["重复尾号"]), len(odd)) if odd else
                 "重复上传的同一张发票 %d 张（尾号 %s），只算一张，内网重复的那张自动删" % (
                     len(duplicates), "、".join(invoice_analysis["重复尾号"])))
                + (("：" + "；".join(pages[:5])) if pages else ""))
        else:
            add("C-发票重复-1", "案件", "发票号码查重", "通过",
                "%d 张，无重复" % invoice_analysis["张数"])

    # ---- 八D、保单职业与理赔层职业一致性（仅有 --policy-occ 时产生） ----
    if policy_occ:
        holder_policy = policy_occ.get("投保人") or {}
        insured_policy = policy_occ.get("被保人") or {}
        # 386：比的是保单上写的职业。193 用「客户档案当前职业」盖掉了它，而理赔层的职业本来就是从客户档案带出来的，自己跟自己比永远一致
        #（用户批 0849：保单层建材商、理赔层经理人员，应该改成建材商，系统却判一致；0846 反过来，保单=理赔层=农民却报不一致）
        snap = re.match(r"(\d+)-+(.+?)(?:\([^()]*\))?$", _cmp_text(insured_policy.get("职业快照")))
        if snap:
            insured_policy = dict(insured_policy, 职业代码=snap.group(1), 职业名称=snap.group(2))
        # 389：采到的保单被保人不是出险人（0831：出险人是投保人，拿了别人的「中药剂师」）→ 不比、更不能去内网改
        someone, sufferer = _cmp_text(insured_policy.get("姓名")), _cmp_text(customer_view.get("客户姓名"))
        wrong_person = bool(someone and sufferer and someone != sufferer)
        claim_insured = policy_occ.get("理赔层职业") or {}
        claim_insured_code = _cmp_text(inputs.get("occupation_code"))
        claim_insured_name = _cmp_text(claim_insured.get("名称")) if isinstance(claim_insured, dict) else ""
        if not claim_insured_code and isinstance(claim_insured, dict):
            claim_insured_code = _cmp_text(claim_insured.get("代码"))
        view_code, view_name = _occ_parts(customer_view.get("职业"))
        if not claim_insured_code and view_code:
            claim_insured_code = view_code
        if not claim_insured_name and view_code == claim_insured_code:
            claim_insured_name = view_name

        holder_claim = policy_occ.get("理赔层投保人职业")
        if not isinstance(holder_claim, dict):
            nested = policy_occ.get("理赔层职业")
            holder_claim = nested.get("投保人") if isinstance(nested, dict) and isinstance(nested.get("投保人"), dict) else None
        # 395：理赔层有两个职业框——申请人信息、客户信息（被保人），各比各的。申请人是投保人（家长替孩子申请）→ 申请人的职业要和保单投保人的一致
        #（用户 12-23 批 0836：理赔层 1020203 企业经理、保单投保人 4030110 经理人员 → 改成保单层的）
        who = payload.get("关系人") or {}
        app, app_name = who.get("申请人") or {}, _cmp_text((who.get("申请人") or {}).get("姓名"))
        app_is_insured = bool(app_name) and app_name == _cmp_text((who.get("出险人") or {}).get("姓名"))
        app_is_holder = bool(app_name) and not app_is_insured and app_name == _cmp_text(holder_policy.get("姓名"))
        if app_is_holder and _cmp_text(app.get("职业代码")):
            code = _cmp_text(app.get("职业代码"))
            holder_claim = {"代码": code, "名称": str((occupation_info(code) or {}).get("工作内容", ""))}
        if not isinstance(holder_claim, dict):
            holder_name = _cmp_text(holder_policy.get("姓名"))
            if holder_name and _cmp_text(customer_view.get("客户姓名")) == holder_name:
                code, name = _occ_parts(customer_view.get("职业"))
                holder_claim = {"代码": code, "名称": name}
        if not isinstance(holder_claim, dict):
            holder_claim = {}
        claim_holder_code = _cmp_text(holder_claim.get("代码")) or _cmp_text(inputs.get("holder_occupation_code"))
        claim_holder_name = _cmp_text(holder_claim.get("名称")) or _cmp_text(inputs.get("holder_occupation_name"))

        missing = []
        insured_same = None
        holder_same = None
        if not _cmp_text(insured_policy.get("职业代码")) and _cmp_text(insured_policy.get("职业名称")) and claim_insured_name:
            # 193：当前职业从客户档案取，可能只有名称没代码 → 按名称比
            insured_same = _cmp_text(insured_policy.get("职业名称")) in claim_insured_name or claim_insured_name in _cmp_text(insured_policy.get("职业名称"))
        elif not _cmp_text(insured_policy.get("职业代码")):
            missing.append("被保人职业（保单缺）")
        elif not claim_insured_code:
            missing.append("被保人职业（理赔层缺）")
        else:
            insured_same = _cmp_text(insured_policy.get("职业代码")) == claim_insured_code
        # 386：保单上还是投保时的「学龄前儿童 / 学生」，人已经长大了（0828、0829、0822）→ 理赔层的才对，不能改回去
        grown = ""
        try:
            age_now = int(inputs.get("age"))
        except (TypeError, ValueError):
            age_now = None
        pname = _cmp_text(insured_policy.get("职业名称"))
        if insured_same is False and age_now is not None and (("学龄前" in pname and age_now >= 6) or ("学生" in pname and age_now >= 18)):
            insured_same = True
            grown = "；保单上是投保时的「%s」，现在 %d 岁，按理赔层「%s」，不改" % (pname, age_now, claim_insured_name or claim_insured_code)
        # 投保人只在理赔层确有投保人职业数据时比对；理赔层只登记被保人职业时不记缺项
        if claim_holder_code:
            if not _cmp_text(holder_policy.get("职业代码")):
                missing.append("投保人职业（保单缺）")
            else:
                holder_same = _cmp_text(holder_policy.get("职业代码")) == claim_holder_code

        clauses = []
        if insured_same is False:
            clauses.append("被保人职业 %s ≠ 理赔层 %s" % (
                _occ_label(insured_policy.get("职业代码"), insured_policy.get("职业名称")),
                _occ_label(claim_insured_code, claim_insured_name)))
        if holder_same is False:
            clauses.append(("申请人就是投保人，保单上职业 %s ≠ 理赔层申请人职业 %s" if app_is_holder else "投保人保单职业 %s ≠ 理赔层 %s") % (
                _occ_label(holder_policy.get("职业代码"), holder_policy.get("职业名称")),
                _occ_label(claim_holder_code, claim_holder_name)))

        if clauses:
            status = "命中"
            detail = "；".join(clauses)
        elif missing:
            status = "待核"
            detail = "缺数据：" + "、".join(missing)
        else:
            status = "通过"
            checked = 2 if holder_same is not None else 1
            detail = "被保人与理赔层职业一致（%d/%d）" % (checked, checked) if not grown else "职业不用改" + grown
        # 141：年龄和职业明显对不上只提醒、不改判（用户批 0623：8 岁了还是学龄前儿童；067 删掉的工作单位不带回来）
        occ_names = " ".join([_cmp_text(insured_policy.get("职业名称")), claim_insured_name])
        try:
            occ_age = int(inputs.get("age"))
        except (TypeError, ValueError):
            occ_age = None
        # 227：用户 12-13——职业对不上就把理赔层职业改成保单层的（0680：经理人员→出租车、救护车司机），不改过不了；
        # 保单层职业代码在现行职业表里才自动改（值守 -FixOcc），老代码/没代码待核（撤 192 的「简易不卡」）
        fix = []
        if insured_same is False:
            pcode = _cmp_text(insured_policy.get("职业代码"))
            if pcode and occupation_info(pcode):
                fix.append({"谁": "被保人", "代码": pcode, "名称": _cmp_text(insured_policy.get("职业名称")) or str(occupation_info(pcode).get("工作内容", ""))})
            else:
                status = "待核"
                detail += "；保单层职业%s不在现行职业表（老代码或只有名称），人工看" % ("代码 " + pcode if pcode else "没有代码")
        if holder_same is False:
            hcode = _cmp_text(holder_policy.get("职业代码"))
            if hcode and occupation_info(hcode):
                # 348：投保人和被保人是同一个人、保单上被保人那栏没职业代码（只写了名称）→ 理赔层两个框都是这个人，
                # 按投保人那栏的代码改（用户批 0824「直接改成保单层的」；0733/0710 同样）。被保人有自己的代码就不按投保人改
                hn, inn = _cmp_text(holder_policy.get("姓名")), _cmp_text(insured_policy.get("姓名"))
                same_person = bool(hn) and hn == inn and not _cmp_text(insured_policy.get("职业代码"))
                fix.append({"谁": "投保人", "代码": hcode, "名称": _cmp_text(holder_policy.get("职业名称")) or str(occupation_info(hcode).get("工作内容", "")),
                            "同一人": same_person, "申请人": app_is_holder})
            else:
                status = "待核"
                detail += "；投保人保单职业%s不在现行职业表，人工看" % ("代码 " + hcode if hcode else "没有代码")
        # 395：每个框该改成什么。被保人的职业只进「客户信息」，申请人就是被保人本人时才两个框都进；申请人是投保人时「申请人信息」用投保人的
        #（以前两个框都改成被保人的，家长的职业会被改成孩子的）
        boxes = {}
        for f in fix:
            if f["谁"] == "被保人" or f.get("同一人"):
                boxes.setdefault("客户信息", f["代码"])
                if app_is_insured:
                    boxes.setdefault("申请人信息", f["代码"])
            elif f.get("申请人"):
                boxes["申请人信息"] = f["代码"]
        done = payload.get("已改职业")
        if isinstance(done, dict):   # 改过哪几个框、改成什么；老标记只有一个代码，当时是两个框都改的
            was = done.get("boxes") or {"客户信息": done.get("code"), "申请人信息": done.get("code")}
            done = all(str(was.get(k) or "") == v for k, v in boxes.items())
        if fix and done:
            status, detail = "通过", "理赔层职业已改成保单层的：" + "、".join("%s %s %s" % (f["谁"], f["代码"], f["名称"]) for f in fix) + "（值守自动改）"
            fix = []
        elif fix and status == "命中":
            detail += " → 理赔层职业改成保单层的：" + "、".join("%s %s %s" % (f["谁"], f["代码"], f["名称"]) for f in fix)
        if occ_age is not None and 7 <= occ_age <= 17 and "学生" not in occ_names:
            # 187：上学年纪的孩子职业就该是一般学生，不是就不通过（用户批 0681：9 岁就应该是一般学生）
            status = "命中"
            detail = "被保人 %d 岁，职业应为一般学生，现在是「%s」" % (occ_age, _cmp_text(insured_policy.get("职业名称")) or claim_insured_name or "没取到") + (
                "；" + clauses[-1] if holder_same is False else "")
        elif occ_age is not None and (("学龄前" in occ_names and occ_age >= 7) or ("学生" in occ_names and occ_age < 6)):
            detail += "（提醒：被保人 %d 岁，职业写的是「%s」，可能保单职业没随年龄更新）" % (
                occ_age, "学龄前儿童" if "学龄前" in occ_names else "学生")
        if wrong_person:
            status, detail, fix, boxes = "待核", "采到的保单被保人不是出险人本人，职业没法比，要重新采集（只看他做被保人的保单）", [], {}
        add("C-职业-1", "案件", "保单职业与理赔层职业一致性", status, detail)
        rules[-1].update({
            "被保人一致": insured_same,
            "投保人一致": holder_same,
            "是否一致": "否" if clauses else ("待核" if missing else "是"),
            "缺数据": missing,
            "改职业": fix,
            "改职业框": boxes if fix else {},
        })

    if "accident_date" in inputs and family != "重疾":
        wrong, hit = accident_day_issue(inputs["accident_date"], family, (payload.get("单据识别") or {}).get("逐页"))
        if wrong or hit:
            add("C-出险日期", "案件", "出险日期和发票、病历对得上", "待核" if wrong else "通过", wrong or "发票、病历上也有 %s" % hit)

    # 433：理赔层地址（用户 12-24 授权改，点修改+保存）；说明里不写地址原文
    plan = payload.get("地址计划") or {}
    if plan:
        ask = list(plan.get("人工") or []) + ([plan["受托人"]] if plan.get("受托人") else [])
        fix = plan.get("改") or {}
        say = "；".join(plan.get("说明") or [])
        if fix and not plan.get("已改"):
            ask.append(say + "（平台自动改，改完这条就通过；还是待核说明没改成）")
        add("C-地址-1", "案件", "理赔层地址", "待核" if ask else "通过",
            "；".join(ask) if ask else ("地址已改好：" + say) if fix else "；".join(plan.get("提示") or []) or "地址没有明显错误")
        rules[-1].update({"改地址": {} if plan.get("已改") else fix, "原地址": plan.get("原") or {}})

    # ---- 八E、材料齐全性（只做医疗：意外伤害医疗 / 住院医疗。用户口径 2026-11-30） ----
    # 意外伤害医疗：发票、费用清单、门诊病历；住了院再加住院病历；病历里要写明受伤经过（即事故证明）
    # 住院医疗：发票、费用清单、住院病历；简易案件住院病历可以只有出院记录
    material_case_type = None
    if invoice_ok:
        material_case_type = invoice_analysis["案件类型"]
    elif inputs.get("self_pay") not in (None, ""):
        try:
            material_case_type = classify_case(inputs["self_pay"])
        except (TypeError, ValueError):
            material_case_type = None
    elif expense_total not in (None, ""):
        try:
            material_case_type = classify_case(expense_total)
        except (TypeError, ValueError):
            material_case_type = None

    image_items = (payload.get("影像") or {}).get("分类明细") or []
    image_names = [str(item.get("分类") or "") for item in image_items]

    def image_has(*words):
        return any(any(word in name for word in words) for name in image_names)

    docs = analyze_docs((payload.get("单据识别") or {}).get("逐页"))
    doc_types = docs["类型计数"]

    def seen(*types):
        return [t for t in types if doc_types.get(t)]

    def seen_text(types):
        return "、".join("%s %d 页" % (t, doc_types[t]) for t in types)

    has_images = bool(image_items) or bool(docs["页数"])
    hospitalized = (bool(seen(*INPATIENT_TYPES, "住院证", "出院证"))   # 338：住院证/入院证说明住了院（不算住院病历全套）
                    or any("住院" in _cmp_text(row.get("treatment_status")) for row in event_rows)
                    or any(isinstance(inv, dict) and inv.get("住院") for inv in invoice_records))
    # 067：理赔层（出险原因、事件名）写了猫抓狗咬/划伤割伤裂伤摔伤/缝针这类，直接按意外（用户批文：看意外大多从理赔层就能判断）
    claim_text = " ".join([_cmp_text(inputs.get("accident_desc")), _cmp_text(inputs.get("accident_cause"))] + [_cmp_text(r.get("event_name")) for r in event_rows])
    # 070：事故描述常写「猫爪了」（爪不是抓），也算
    obvious_injury = bool(re.search(INJURY_WORDS, claim_text))
    # 065：打狂犬疫苗/免疫球蛋白 = 猫抓狗咬 = 意外（用户 2026-12-03）
    rabies = docs["狂犬"] or any(isinstance(inv, dict) and (inv.get("狂犬") or any("狂犬" in str(k) for k in (inv.get("明细") or [])))
                                for inv in invoice_records) or any(_vaccine_ticket(inv) for inv in invoice_records)
    traffic = "交通" in docs["事故经过"] or 单据规则.accident_cause(claim_text) == "交通"   # 369：理赔层写了车祸、骑车摔的也算
    kind_raw = _cmp_text(inputs.get("medical_kind"))
    if rabies and "住院" not in kind_raw:
        kind, kind_note = "意外伤害医疗", "（打了狂犬疫苗/免疫球蛋白，按猫抓狗咬算意外）" if "意外" not in kind_raw else ""
    elif obvious_injury and "住院" not in kind_raw:
        kind, kind_note = "意外伤害医疗", "（理赔层写明了受伤，按意外）" if "意外" not in kind_raw else ""
    elif "意外" in kind_raw:
        kind, kind_note = "意外伤害医疗", ""
    elif "住院" in kind_raw:
        kind, kind_note = "住院医疗", ""
    elif docs["事故经过"]:
        kind, kind_note = "意外伤害医疗", "（申请责任未取到，按病历写有受伤经过推断）"
    elif hospitalized:
        kind, kind_note = "住院医疗", "（申请责任未取到，按已住院且病历无受伤经过推断）"
    else:
        kind, kind_note = "", ""

    doc_failed = int((payload.get("单据识别") or {}).get("没认出页数") or 0)

    def put(code, name, status, detail):
        if not has_images:
            status, detail = "待核", "无影像清单，无法核对：" + name
        elif status == "命中" and not docs["页数"]:
            # 017 反馈：接口包没取到时影像没逐页识别，只看分类名（如「事件1-事故证明」）认不出里面有没有病历，
            # 判「缺」会误报，改待核
            status, detail = "待核", detail + "（影像没逐页识别，只看了分类名，无法确认）"
        elif status == "命中" and doc_failed:
            # 115：有几页下载/认字失败，缺的那份可能就在里面，同 017 不判缺
            status, detail = "待核", detail + "（有 %d 页影像没下载或没认出来，可能就在里面，无法确认）" % doc_failed
        add(code, "材料", "材料齐全性-" + name, status, detail)
        if code == "C-材料-发票":
            rules[-1]["医疗类型"] = (kind or "未定") + kind_note

    if both:
        r1 = next((r for r in rules if r["编号"] == "R1"), None)
        text = "重疾、医疗都申请了，两类险种都在保：资料按两套标准一起核，不是简易案件"
        if r1 is None:
            add("R1", "案件", "案件分类（重疾+医疗）", "通过", text)
            r1 = rules[-1]
        else:
            text += "（按医疗原本：%s）" % r1["说明"]
        r1.update({"规则": "案件分类（重疾+医疗）", "状态": "通过", "说明": text, "案件类型": "普通案件"})
        material_case_type = material_case_type and "普通案件"

    # 1. 发票
    if invoice_analysis and invoice_analysis.get("张数"):
        put("C-材料-发票", "发票", "通过", "已见：发票 %d 张" % invoice_analysis["张数"])
    elif seen("发票"):
        put("C-材料-发票", "发票", "通过", "已见（逐页识别）：" + seen_text(["发票"]))
    elif docs["页数"]:   # 467：逐页认过了、一张发票都没有，费用类里只有清单也不能算见过发票（9977、0228 没有发票却给了通过）
        odd = [p for p in doc_pages_of(payload) if "费用" in _cmp_text(p.get("分类")) + _cmp_text(p.get("类别")) and (_cmp_text(p.get("类型")) in ("", "未识别", "空白页") or p.get("清晰") is False)] or (
            docs["模糊页"] or doc_types.get("未识别"))
        put("C-材料-发票", "发票", "待核" if odd else "命中", "没认出发票" + ("，有几页没认出来或看不清，看一眼是不是发票" if odd else "：缺发票"))
    elif image_has("费用"):
        put("C-材料-发票", "发票", "通过", "已见费用类影像（未逐页确认）")
    else:
        put("C-材料-发票", "发票", "命中", "缺：发票")

    if doc_failed:   # 421：有一页根本没认出来，材料却都齐时照样给通过——那页可能是另一张发票。用户 12-24「我们怕的是错」
        lost = (payload.get("单据识别") or {}).get("没认出的页") or []
        add("C-单据-没认出", "材料", "有影像没认出来", "待核", "%s没下载到或没认出来（试过两次），平台不知道里面是什么，请看一眼" % ("、".join(lost[:8]) or "有 %d 页影像" % doc_failed))

    # 434：只看发票、清单（钱的事）；病案首页的名字常被公章盖住，读错了就冤枉（0415、9553）
    other_man = [p for p in doc_pages_of(payload) if p.get("本人") == "不是" and _cmp_text(p.get("类型")) in ("发票", "费用清单")]
    if other_man:   # 425
        add("C-单据-本人", "材料", "发票和病历是不是被保人本人的", "待核", "%s 上读出来的姓名不是被保人，请看是不是传错了人" % "、".join(
            "%s（%s）" % (_cmp_text(p.get("图片")).replace(".jpg", ""), _cmp_text(p.get("类型"))) for p in other_man[:6]))

    # 2. 费用清单（门诊发票也要配门诊清单）
    expense = payload.get("费用证据") or {}
    invs = (payload.get("发票证据") or {}).get("发票") or []
    doc_pages = (payload.get("单据识别") or {}).get("逐页") or []
    # 400：门诊发票有金额一样的处方笺 → 处方笺就是它的清单（用户 12-23 批 0815「处方笺1就是54.84发票的清单」）
    need = _invoices_needing_list(invs)
    rx = [p[k] for p in doc_pages if isinstance(p, dict) for k in ("处方金额", "申请单金额") if isinstance(p.get(k), (int, float))]
    all_rx, by_rx = list(rx), []
    if rx:
        ward = ward_of(invs)
        for n in list(need):
            hit = next((x for x in rx if n[0] not in ward and n[1] and abs(n[1] - x) <= 0.01), None)
            if hit is not None:
                rx.remove(hit); need.remove(n); by_rx.append("%s %.2f 元" % n)
        for n in [n for n in need if _rx_covers(n[0], invs, all_rx)]:
            need.remove(n); by_rx.append("%s %.2f 元" % n)
    by_exam = []
    for n in list(need):   # 419：钱花在检查上、当天的报告也在
        got = _spent_on_exam(n[0], invs, [p for p in doc_pages if isinstance(p, dict)])
        if got:
            need.remove(n); by_exam.append("%s 只收检查、化验费，票上那天的报告有（%s）" % (n[0], "、".join(got)))
    if (by_rx or by_exam) and not need:
        put("C-材料-清单", "费用清单", "通过", "；".join((["处方笺、检查申请单写着项目和金额，和发票对得上，当清单用：%s" % "、".join(by_rx)] if by_rx else [])
                                                 + (["%s，知道钱花在哪，不用清单" % "；".join(by_exam)] if by_exam else [])))
    elif seen("费用清单"):
        # 141→143：一张发票配一份清单（用户批 0626：有一张发票没清单却判通过）。按金额对：清单页读出的「合计」和发票票面合计逐张对，
        # 对不上的发票 → 待核。清单上一个合计都没读到（老案件没重新认图、或认不出）就按份数粗看，只在说明里提醒、不改判
        # （141/142 试算按份数误报多、还会漏真缺）
        totals = [float(t) for p in doc_pages if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单"
                  for t in (p.get("清单合计") or []) if isinstance(t, (int, float))]
        # 467：读成「合计」的数还不到发票的一成，那不是合计（0774：总金额被章盖住，读到个零头），当没读到
        totals = [t for t in totals if t >= 0.1 * min([a for _, a in need if a] or [0])]
        if totals:
            miss = _match_more(_unmatched_invoices(need, totals), doc_pages, invs, len(need))
            if rabies:   # 467：打狂犬疫苗的门诊票，小票、接种单在就知道钱花在哪（0678 一张票五张小票、0627），和没读到合计时一样
                miss = [m for m in miss if m[0] in ward_of(invs)]
            other = _other_stay(need, totals, [p for p in doc_pages if isinstance(p, dict)], invs)
            # 396：简易案件，住院那张有清单、只是门诊清单的金额和门诊发票对不上 → 不卡，给过（用户 12-23 批 0851）。门诊清单根本没交的还是待核
            inp = ward_of(invs)
            if miss and material_case_type == "简易案件" and inp & {n for n, _ in need} and not inp & {n for n, _ in miss} and _list_copies(doc_pages)[0] >= len(need):
                put("C-材料-清单", "费用清单", "通过", "住院清单有、门诊清单也交了，但金额对不上（%s）；简易案件不卡，给过" % "、".join("%s %.2f 元" % m for m in miss))
            elif other and other[2]:
                put("C-材料-清单", "费用清单", "待核", "清单和发票不是同一次住院：%s 是 %s 那次（%.2f 元），清单是 %s 那次（%.2f 元）；发票那次缺清单，清单那次缺发票" % (
                    other[0][0], other[2][0].isoformat(), other[0][1], other[2][1].isoformat(), other[1]))
            elif miss:
                put("C-材料-清单", "费用清单", "待核", "这几张发票找不到金额对得上的清单：%s；请看是不是没交清单" % "、".join(
                    "%s（%.2f 元）" % m for m in miss))
            else:
                put("C-材料-清单", "费用清单", "通过", ("有清单，但金额和发票对不上（发票 %.2f 元、清单 %.2f 元），扫一眼是不是同一次的：" % (other[0][1], other[1])
                                                  if other else "每张发票都有金额对得上的清单：") + seen_text(["费用清单"]))
        else:
            # 425：清单上一个合计都没读到，原来直接给过、只在说明里提一句。现在再拿小计、每行金额、最大的几个数去对，都对不上就待核（打疫苗的除外：接种单上本来就没金额）
            lost = _match_more([n for n in need if n[1] and not (rabies and n[0] not in ward_of(invs))], doc_pages, invs, len(need))
            if len(need) == 1 and lost and _list_alike(lost[0], doc_pages, invs):
                lost = []
            copies, detail_list = _list_copies(doc_pages)
            hint = ("（清单上没读到合计金额，按份数粗看可能有 %d 张发票没配清单，请扫一眼）" % (len(need) - copies)
                    if len(need) > copies and not detail_list else "")
            if lost:
                put("C-材料-清单", "费用清单", "待核", "有清单，但没读到能和发票对上的金额（%s），请看是不是这张发票的清单" % "、".join("%s %.2f 元" % m for m in lost))
            else:
                put("C-材料-清单", "费用清单", "通过", "已见（逐页识别）：" + seen_text(["费用清单"]) + hint)
    elif expense.get("清单数"):
        put("C-材料-清单", "费用清单", "通过", "已见：费用清单 %s 张" % expense.get("清单数"))
    elif image_has("费用") and not docs["页数"]:
        put("C-材料-清单", "费用清单", "通过", "已见费用类影像（未逐页确认）")
    else:
        # 用户 2026-12-01：必须要清单（补件）。例外：每张发票备注都写明了具体项目（如狂犬疫苗）可以不要；
        # 只写医药费/检查费这类大类不行。缺清单时把发票费用构成带出来供参考
        parts = {}
        for inv in invs:
            for name, amount in (inv.get("费用构成") or {}).items():
                parts[name] = round(parts.get(name, 0) + float(amount or 0), 2)
        if invs and all(inv.get("明细") for inv in invs):
            named = sorted({k for inv in invs for k in inv["明细"]})
            put("C-材料-清单", "费用清单", "通过", "没清单，但发票已写明具体项目（%s），不用清单" % "、".join(named))
        elif invs and not need and all(_invoice_amount(inv.get("金额合计")) for inv in invs):   # 432
            put("C-材料-清单", "费用清单", "通过", "没清单，但每张票都看得出钱花在哪（写明了项目、疾控中心打疫苗、只收挂号费或 %g 元以下的诊查费），不用清单" % VISIT_FREE)
        else:
            note = ("；发票费用构成：" + "、".join("%s %.2f" % kv for kv in sorted(parts.items(), key=lambda kv: -kv[1]))) if parts else ""
            put("C-材料-清单", "费用清单", "命中", "缺：费用清单，需补件（发票只写大类看不出具体项目）" + note)
            if parts:
                rules[-1]["费用构成"] = parts

    # 3. 病历
    # 467：申请的是住院医疗，但发票全是门诊票、也没有一页住院的资料（0646 打针、0778 肿瘤门诊检查，用户都直接过了）→ 看门诊病历或诊断证明，不要出院记录
    only_clinic = bool(invs) and all(isinstance(i, dict) and i.get("门诊票") and not i.get("住院") for i in invs) and not seen(*INPATIENT_TYPES) and not seen("住院证", "出院证", "医嘱单", "医保结算单")
    inpatient_full = seen("入院记录", "病案首页", "住院病历")
    if kind == "意外伤害医疗":
        if seen(*RECORD_TYPES):
            put("C-材料-病历", "门诊病历", "通过", "已见（逐页识别）：" + seen_text(seen(*RECORD_TYPES)))
        elif rabies:
            put("C-材料-病历", "门诊病历", "通过", "猫抓狗咬：有打疫苗的单据就行")
        elif image_has("病历", "诊断", "事故证明") and not docs["页数"]:
            put("C-材料-病历", "门诊病历", "通过", "已见病历/事故证明类影像（未逐页确认）")
        else:
            put("C-材料-病历", "门诊病历", "命中", "缺：门诊病历")
        if hospitalized:
            if seen(*INPATIENT_TYPES):
                put("C-材料-住院病历", "住院病历", "通过", "已见（逐页识别）：" + seen_text(seen(*INPATIENT_TYPES)))
            else:
                put("C-材料-住院病历", "住院病历", "命中", "已住院，缺：住院病历")
    elif kind == "住院医疗":
        if only_clinic:
            pass
        elif inpatient_full:
            put("C-材料-住院病历", "住院病历", "通过", "已见（逐页识别）：" + seen_text(seen(*INPATIENT_TYPES)))
        elif seen("出院小结"):
            if material_case_type == "简易案件":
                put("C-材料-住院病历", "住院病历", "通过", "简易案件，有出院记录即可：" + seen_text(["出院小结"]))
            elif material_case_type == "普通案件":
                put("C-材料-住院病历", "住院病历", "待核", "普通住院案件要住院病历，现只见出院记录")
            else:
                put("C-材料-住院病历", "住院病历", "待核", "案件类型未定：简易有出院记录即可，普通要住院病历")
        elif image_has("住院", "出院", "病历") and not docs["页数"]:
            put("C-材料-住院病历", "住院病历", "通过", "已见住院/出院病历类影像（未逐页确认）")
        else:
            put("C-材料-住院病历", "住院病历", "命中", "缺：住院病历")
    else:
        put("C-材料-病历", "病历", "待核", "申请责任未取到，也无法从病历推断是意外伤害医疗还是住院医疗")

    # 4. 事故证明（只意外伤害医疗）：入/出院记录或门诊病历开头写的受伤经过
    if kind == "意外伤害医疗":
        if rabies:
            put("C-材料-事故证明", "事故证明", "通过", "打了狂犬疫苗/免疫球蛋白，是猫抓狗咬，算意外，不用看意外经过")
        elif traffic:
            # 369：用户 12-22 交通事故门诊、住院都要提示；排在「理赔层写明受伤」前面，不然写了「摔伤」就不提示了
            put("C-材料-事故证明", "事故证明", "待核",
                "病历或理赔层写明交通事故：按理要事故认定书和三方赔付批单，多数没上传，需电话核实")
        elif obvious_injury:
            put("C-材料-事故证明", "事故证明", "通过", "理赔层写明了受伤（%s），一看就是意外，不用再看意外经过" % claim_text.strip()[:30])
        elif docs["事故经过"]:
            put("C-材料-事故证明", "事故证明", "通过", "病历写明了受伤经过" + kind_note)
        elif seen(*RECORD_TYPES):
            put("C-材料-事故证明", "事故证明", "待核",
                "申请意外伤害医疗，但病历没写受伤经过：可能应为住院医疗（常见腰突住院选了意外），请核对申请责任")
        else:
            put("C-材料-事故证明", "事故证明", "待核", "病历没逐页识别，无法确认受伤经过")

    # 5. 医保：住院发票医保报了就行；没报要分割单；都没有就电话核实（门诊发票一般医保不报，不查）
    inpatient_invoices = [inv for inv in invoice_records if isinstance(inv, dict) and inv.get("住院")]
    if not inpatient_invoices and hospitalized:
        inpatient_invoices = [inv for inv in invoice_records if isinstance(inv, dict) and not inv.get("门诊票")]   # 432：看得出是门诊票的不查医保报没报（9396 三张全是门诊票）
    if inpatient_invoices:
        pool_of = lambda inv: inv.get("统筹推算") if inv.get("统筹支付") is None else inv.get("统筹支付")   # 369：统筹那行没认出来就用 合计−现金−账户
        pooled = sum(_invoice_amount(pool_of(inv)) for inv in inpatient_invoices)
        stamps = docs.get("结算单红章") or []
        if seen("医保结算单") and stamps and not any(stamps):
            # 454：用户 12-26「没有章且发票上能看出医保报了多少，就把医保结算单删了，如果不删，总公司会让客户去补盖章」（删由 07初审-删重复影像 做）
            n = doc_types["医保结算单"]
            if len(单据规则.unsealed(doc_pages_of(payload))) == n:
                add("C-医保-分割单", "材料", "医保报销或分割单", "通过", "医保结算单 %d 页没盖章，发票上看得出医保报了多少、和结算单一样：平台把结算单删掉，免得总公司让客户补盖章" % n)
            else:
                add("C-医保-分割单", "材料", "医保报销或分割单", "待核", "有医保结算单 %d 页没见红章，%s" % (n, "发票上医保报了，但章看不准或金额没对上，没敢自动删：请看一眼，真没章就删掉" if pooled > 0
                    else "发票上也看不出医保报了多少：要补盖了章的结算单"))
                rules[-1]["都要看"] = True
        elif seen("医保结算单"):
            # 187：医保结算单是单独票据，有就行、看红章，核金额没意义（用户批 0685/0682）
            add("C-医保-分割单", "材料", "医保报销或分割单", "通过", "有医保结算单 %d 页%s（金额不用核）" % (doc_types["医保结算单"], "，有红章" if stamps else "（看有没有红章）"))
        elif pooled > 0:
            add("C-医保-分割单", "材料", "医保报销或分割单", "通过", "发票上显示医保已报销（没见单独的医保结算单）")
        elif seen("分割单"):
            add("C-医保-分割单", "材料", "医保报销或分割单", "通过", "医保没报，有分割单")
        elif seen("医保结算单"):
            # 097：用户 12-03 批文「2 就是医保结算单，你自己都识别到了」——有医保结算单就能看医保报了多少，不用再电话核实
            add("C-医保-分割单", "材料", "医保报销或分割单", "通过", "发票上没看到统筹支付，但有医保结算单 %d 页（医保报销情况看结算单）" % doc_types["医保结算单"])
        elif any(str(pool_of(inv) if pool_of(inv) is not None else "").strip() == "" for inv in inpatient_invoices):
            # 127：统筹金额没抠到 ≠ 医保没报，说明分开写，人看时先看发票统筹栏，不用先打电话（状态不变，仍待核）
            add("C-医保-分割单", "材料", "医保报销或分割单", "待核", "住院发票没读到统筹支付金额、也没见分割单/结算单：先看发票统筹栏，确实没报再电话核实")
        else:
            # 369：用户台账里意外件医保没报的，一直是先问三方赔付（0795、0787）
            add("C-医保-分割单", "材料", "医保报销或分割单", "待核", "住院发票医保没报、也没见分割单：" + (
                "是否有三方赔付？没有的话要说明医保为什么没报" if kind == "意外伤害医疗" else "需电话核实医保为何没报"))

    # 5B. 重疾（067，用户 0542 批文）：申请了重疾，癌症这类必须有出入院记录和病理报告；病理报告单独认出来列明
    checked = [str(x) for x in (inputs.get("claim_checked") or [])]
    if any(("重疾" in x or "重大疾病" in x or x.strip() == "疾病") for x in checked):   # 187 补：勾了「疾病」= 申请重疾
        # 233：按诊断对重疾病种要材料（以前一律要病理报告，心梗这类根本没有病理 → 误报，0675）
        need_parts = []
        if not seen("出院小结", "入院记录", "病案首页", "住院病历", "诊断证明"):
            need_parts.append("出入院记录或诊断证明")
        dx = [d for d in docs.get("诊断") or [] if d]
        item = critical_kind(dx)
        if not item and not dx and seen("病理报告"):   # 235：读到了诊断就按诊断（0542 良性肿瘤别当癌）
            item = dict(next((x for x in CRITICAL.get("病种") or [] if x["名称"] == "恶性肿瘤"), {"要的证据": [["病理报告"]]}),
                        名称="恶性肿瘤（没读到诊断，按有病理报告算）")
        src = docs.get("诊断来源") or ""
        dx_text = "%s诊断「%s」" % ({"出院小结": "出院记录", "": ""}.get(src, src), dx[0]) if dx else "出院记录/诊断证明/病案首页里都没读到诊断"
        have = docs.get("证据")
        if item:
            # 404/405：按病种要的单据、出险满多少天（公司《理赔申请资料》PPT：出/入院记录都要；中风后遗症要出险 180 天后的复查资料）
            if need_parts:
                need_parts = []   # 上面那句笼统的「出入院记录或诊断证明」换成按病种的
            need_parts += ["/".join({"出院小结": "出院记录"}.get(t, t) for t in g) for g in item.get("要的单据") or [] if not seen(*g)]
            if item.get("满天数"):
                try:
                    past = (_parse_date(case_date) - _parse_date(inputs.get("accident_date"))).days
                    if 0 <= past < item["满天数"]:
                        need_parts.append("出险 %d 天后的复查资料（立案时出险才 %d 天）" % (item["满天数"], past))
                except Exception:
                    pass
            groups = item.get("要的证据") or []
            if have is None:   # 老数据没认证据：病理按单据类型看，其他只要有检查报告
                lack = [] if (seen("病理报告") if ["病理报告"] in groups else (seen("检查报告") or seen("病理报告"))) else (
                    ["病理报告"] if ["病理报告"] in groups else ["检查报告"])
            else:
                lack = ["/".join(g) for g in groups if not any(k in have or (k == "病理报告" and seen("病理报告")) for k in g)]
            if lack:
                need_parts.append("、".join(lack) + "（图里没找到）")
        tip = ("；提醒：" + item["提醒"]) if item and item.get("提醒") else ""
        shown = seen_text(seen("出院小结", "入院记录", "病案首页", "住院病历", "诊断证明", "病理报告", "检查报告"))
        if need_parts:
            put("C-材料-重疾", "重疾资料", "待核", "申请了重疾，%s%s：缺 %s%s" % (
                dx_text, "→ 病种「%s」" % item["名称"] if item else "", "、".join(need_parts), tip))
        elif not item:
            put("C-材料-重疾", "重疾资料", "待核", "申请了重疾，%s，对不上常见重疾病种，人工对照条款附表看是哪一种、要什么材料；已见：%s" % (dx_text, shown))
        else:
            got = "、".join(k for g in item.get("要的证据") or [] for k in g)
            put("C-材料-重疾", "重疾资料", "通过", "%s → 病种「%s」，要 %s：%s%s" % (
                dx_text, item["名称"], got, "图里都看到了" if have is not None else "已见 " + shown, tip))

    # 6. 银行卡
    if card_unseen(payload.get("银行卡")) and not seen("银行卡"):   # 465：台账「缺少卡号面照片」；补传在别的类里的银行卡照片算有
        put("C-材料-银行卡", "银行卡", "待核", "银行卡照片 %d 张，都没看到卡号：看一眼是不是没拍卡号那面，没拍就要补卡号面照片" % payload["银行卡"]["张"])
    elif image_has("银行卡", "存折") or seen("银行卡"):
        put("C-材料-银行卡", "银行卡", "通过", "已见：银行卡/存折")
    else:
        put("C-材料-银行卡", "银行卡", "命中", "缺：银行卡/存折")

    # 7. 身份证明 + 证件与年龄（卡得严）
    if image_has("身份证明") or seen("身份证", "户口本"):
        put("C-材料-身份", "被保人身份证明", "通过", "已见：身份证明")
    else:
        put("C-材料-身份", "被保人身份证明", "命中", "缺：被保人身份证明")
    id_type = _cmp_text(inputs.get("id_type"))
    if age_val is None or not id_type:
        add("C-证件-年龄", "案件", "证件类型与年龄相符", "待核", "证件类型或年龄没取到")
    else:
        is_id = "身份证" in id_type
        is_hukou = "户口" in id_type
        if age_val <= 1 and (is_id or is_hukou or "出生" in id_type):
            add("C-证件-年龄", "案件", "证件类型与年龄相符", "通过", "%d 岁，%s 可用" % (age_val, id_type))
        elif age_val < 16 and is_hukou and docs["页数"] and doc_types.get("户口本", 0) < 2:
            # 297：用户批 0747「孩子的证件是户口本时，有效证件是户口本首页和被保人页」——只见 0~1 页不算齐
            n_hk = doc_types.get("户口本", 0)
            add("C-证件-年龄", "案件", "证件类型与年龄相符", "待核",
                "%d 岁，证件是户口簿，要户口本首页和被保人页：%s" % (age_val, "只见 1 页" if n_hk == 1 else "影像里没认出户口本页"))
        elif age_val < 16:
            status = "通过" if (is_id or is_hukou) else "命中"
            add("C-证件-年龄", "案件", "证件类型与年龄相符", status,
                "%d 岁，%s%s" % (age_val, id_type, ("可用" + ("（户口本 %d 页）" % doc_types.get("户口本", 0) if is_hukou and docs["页数"] else "")) if status == "通过" else "不可用：16 岁以下用户口簿或身份证"))
        elif age_val < 18:
            if is_id:
                add("C-证件-年龄", "案件", "证件类型与年龄相符", "通过", "%d 岁，用身份证" % age_val)
            elif is_hukou:
                add("C-证件-年龄", "案件", "证件类型与年龄相符", "待核", "%d 岁原则上要身份证，确实提供不了才可用户口簿" % age_val)
            else:
                add("C-证件-年龄", "案件", "证件类型与年龄相符", "命中", "%d 岁，%s 不可用：16–18 岁用身份证" % (age_val, id_type))
        else:
            status = "通过" if is_id else "命中"
            add("C-证件-年龄", "案件", "证件类型与年龄相符", status,
                "成年，%s%s" % (id_type, "可用" if is_id else "不可用：成年人须用居民身份证或临时身份证（中国护照不行）"))

    # 8. 关系证明（未成年）：户口本首页+被保人页，或出生证明；被保人是孙辈要出生证明，实际补情况说明
    if age_val is not None and age_val >= 18:
        add("C-材料-关系", "材料", "材料齐全性-关系证明", "通过", "成年（%s 岁），无需关系证明" % age_val)
    else:
        hukou_pages = doc_types.get("户口本", 0)
        # 259：户口本上到底有没有被保人——按被保人身份证号或出生日期在户口本页上找（只认新认过的图；读不出人就不下结论）
        hp = docs.get("户口本人") or {}
        # 266：被保人=出险人、申请人分开核（客户信息补充是申请人优先混在一起的）；接口包老数据没「关系人」就用客户信息补充
        who = payload.get("关系人") or {}
        ins_id = re.sub(r"\s", "", _cmp_text((who.get("出险人") or {}).get("证件号")) or _cmp_text(customer_view.get("证件号码"))).upper()
        app_id = re.sub(r"\s", "", _cmp_text((who.get("申请人") or {}).get("证件号"))).upper()
        ins_name, app_name = _cmp_text((who.get("出险人") or {}).get("姓名")), _cmp_text((who.get("申请人") or {}).get("姓名"))
        ins_birth = ("%s-%s-%s" % (ins_id[6:10], ins_id[10:12], ins_id[12:14])) if len(ins_id) == 18 else ""

        def _on_hukou(pid):
            """这个人在不在户口本上：号码一样、出生日期一样，或读不全的号码按读出的位数比差 ≤1~2 位。"""
            b = ("%s-%s-%s" % (pid[6:10], pid[10:12], pid[12:14])) if len(pid) == 18 else ""
            return (pid in (hp.get("证件号") or []) or (b and b in (hp.get("出生日期") or []))
                    or any(单据规则.near_id(r, pid) for r in (hp.get("号码串") or [])))
        absent_from_hukou = ""
        # 260：「不同户」会触发自动传情况说明（内网写），只在把握够的时候下：号码差一两位（OCR 认错）也算在；
        # 户口本里有登记卡页一个人都没读出来，被保人可能就在那页上 → 不下不同户，交人工
        cards_unread = int(hp.get("登记卡没读出") or 0)
        unsure_hukou = ""
        on_hukou = _on_hukou(ins_id) if ins_id else False
        # 266：用户批 0724「申请人那页写的是长女，说明和出险人不是一个户口本」——户口本要证明关系，申请人和被保人都得在上面
        app_other = bool(app_id) and app_id != ins_id
        # 396：没交申请人那一页、但首页户主就是申请人，也算在（用户 12-23 批 0851「户口本首页就是申请人，关系很明确」）
        app_head = app_other and any(单据规则.same_name(app_name, h) for h in hp.get("户主") or [])
        app_on = (_on_hukou(app_id) or app_head) if app_other else True
        people_read = hp.get("读过") and (hp.get("证件号") or hp.get("出生日期") or hp.get("号码串"))
        people = max(len(hp.get("证件号") or []), len(hp.get("号码串") or []), len(hp.get("出生日期") or []))
        missing = [n for n, ok in (("被保人", on_hukou if (ins_id or ins_birth) else True), ("申请人", app_on)) if not ok]
        # 278：用户批 0724「申请人那页写的是长女，说明和出险人不是一个户口本，需要生成情况说明」——申请人在户口本上是户主的子女，
        # 这本是申请人父母的户，证明不了申请人和孩子的父母子女关系
        app_rel = ""
        if app_other and app_on:
            for pg in hp.get("每页") or []:
                hit = (app_id in pg["证件号"] or any(单据规则.near_id(r, app_id) for r in pg["号码串"]))
                if hit and pg.get("关系"):
                    app_rel = pg["关系"]
                    break
        if app_rel and 单据规则.is_child_relation(app_rel) and people_read and not cards_unread:
            absent_from_hukou = "申请人在户口本上是户主的「%s」（这本是申请人父母的户）" % app_rel
        if people_read and missing and not absent_from_hukou:
            if cards_unread:
                unsure_hukou = "户口本读到 %d 个人，没有%s；但还有 %d 页登记卡一个人都没读出来，可能在那几页，人工看" % (people, "、".join(missing), cards_unread)
            else:
                absent_from_hukou = "户口本上读到 %d 个人，没有%s" % (people, "、".join(missing))
        birth = bool(seen("出生证明")) or image_has("出生")
        bc = docs.get("出生证明") or {}
        birth_mismatch = ""
        if birth and bc.get("读过") and (bc.get("文本") or bc.get("姓名")) and (ins_name or app_name):
            # 266：用户批 0728「出生证明上要看被保人的名字以及申请人的名字在不在上面」
            # 278：按「姓名：」抠名字常抠不到（0728 两页都 0 个）→ 拿已知的被保人、申请人名字去出生证明的字里找
            text = bc.get("文本") or "".join(bc.get("姓名") or [])
            lack = [n for n, nm in (("被保人", ins_name), ("申请人", app_name if app_other else ""))
                    if nm and not 单据规则.name_in_text(nm, text)]
            if lack:
                birth = False
                birth_mismatch = "出生证明上没找到%s的名字" % "、".join(lack)
        elif birth and bc.get("读过") and bc.get("出生日期") and ins_birth and ins_birth not in bc["出生日期"]:
            # 259：出生证明上的出生日期对不上被保人 → 不是被保人的出生证明，不能当关系证明
            birth = False
            birth_mismatch = "出生证明上的出生日期不是被保人的"
        statement = bool(seen("情况说明")) or bool(payload.get("已传情况说明"))   # 223：值守自动传过的（传在补充资料类，认图认不出类型）
        if docs["孙辈"] and not birth and not statement:
            put("C-材料-关系", "关系证明", "待核",
                "户口本上被保人是孙辈，要出生证明；没有就用 情况说明生成.py 出一份情况说明")
        elif birth:
            put("C-材料-关系", "关系证明", "通过", "已见：出生证明")
        elif docs["孙辈"] and statement:
            put("C-材料-关系", "关系证明", "通过", "被保人是孙辈，已附情况说明" + ("（值守自动生成并上传）" if payload.get("已传情况说明") else ""))
        elif hukou_pages and absent_from_hukou and not birth and not statement:
            # 259：用户批 0721——申请人那页写的是子女辈、孩子不在这个户口本上：户口本证明不了父母子女关系，要出生证明或情况说明
            put("C-材料-关系", "关系证明", "待核", "%s（不同户），户口本证明不了申请人和孩子的关系：要出生证明，没有就用情况说明" % absent_from_hukou)
        elif hukou_pages and absent_from_hukou:
            put("C-材料-关系", "关系证明", "通过", "申请人和被保人不在一个户口本上（不同户），已附%s" % ("出生证明" if birth else "情况说明" + ("（值守自动生成并上传）" if payload.get("已传情况说明") else "")))
        elif hukou_pages and statement:   # 433：说明传了，户口本没读清、只有一页也不卡
            put("C-材料-关系", "关系证明", "通过", "已附情况说明" + ("（值守自动生成并上传）" if payload.get("已传情况说明") else ""))
        elif hukou_pages and unsure_hukou:
            put("C-材料-关系", "关系证明", "待核", unsure_hukou)
        elif hukou_pages and hp.get("读过") and not (hp.get("证件号") or hp.get("出生日期") or hp.get("号码串")):
            put("C-材料-关系", "关系证明", "待核", "户口本 %d 页，但一个人的号码/出生日期都没读出来，看不出被保人在不在上面，人工看" % hukou_pages)
        elif hukou_pages >= 2:
            put("C-材料-关系", "关系证明", "通过", "已见：户口本 %d 页%s" % (hukou_pages, ("，申请人和被保人都在户口本上" if app_other else "，被保人在户口本上") if hp.get("读过") else ""))
        elif hukou_pages == 1:
            put("C-材料-关系", "关系证明", "待核", "户口本只见 1 页，要首页和被保人那一页")
        elif image_has("户口") and not docs["页数"]:
            put("C-材料-关系", "关系证明", "通过", "已见户口本类影像（未逐页确认首页和被保人页）")
        else:
            put("C-材料-关系", "关系证明", "命中" if age_val is not None else "待核",
                "未成年缺关系证明（户口本首页+被保人页，或出生证明）" if age_val is not None else "年龄没取到，无法判断要不要关系证明")
        if birth_mismatch:
            rel = next((r for r in rules if r["编号"] == "C-材料-关系"), None)
            if rel:
                rel["说明"] = birth_mismatch + "；" + rel["说明"]

        # 065：R4 跟关系证明走（用户批文）——孙辈一律待核（爷爷有几个儿子就证明不了是谁的孩子）；
        # 有出生证明能看清被保人和父母→通过；户口本上被保人是子女辈→通过
        r4 = next((r for r in rules if r["编号"] == "R4"), None)
        if r4 and r4["状态"] == "待核" and docs["页数"]:
            if birth and bc.get("读过") and (bc.get("文本") or bc.get("姓名")) and (ins_name or app_name):
                # 298：用户批 0744「要么户口本能看出关系，要么有出生证明」——出生证明上找到了被保人（和申请人）的名字，
                # 孙辈也好、不同户也好，关系就清楚了（DSH 296：原来孙辈那条排前面，出生证明在也待核）
                r4.update({"状态": "通过", "说明": "有出生证明，上面有被保人%s的名字" % ("和申请人" if app_other else "")})
            elif statement and not birth:
                # 433：用户 12-25 批 0869「不要再把这个列为待核，而是标注绿色的情况说明已传」——孙辈、不同户、户口本没读清都一样，说明传了就过（396 只管了不同户）
                r4.update({"状态": "通过", "说明": "已补情况说明（%s）" % ("被保人是孙辈" if docs["孙辈"] else "申请人和被保人不在一个户口本上" if absent_from_hukou else "户口本证明不了关系")})
            elif docs["孙辈"]:
                r4["说明"] = "户口本上被保人是孙辈：爷爷/外公可能不止一个子女，证明不了是谁的孩子，人工看"
            elif absent_from_hukou and not birth:
                r4["说明"] = "申请人和被保人不在一个户口本上（不同户），户口本证明不了关系，人工看"
            elif birth:
                r4.update({"状态": "通过", "说明": "有出生证明，能看清被保人和父母"})
            elif hukou_pages >= 2:
                r4.update({"状态": "通过", "说明": "户口本 %d 页，%s被保人是子女辈（不是孙辈）" % (hukou_pages, "首页户主就是申请人，" if app_head else "")})

    # 332：按五类资料审查标准（规则\资料标准.json）放宽/补齐材料、定清晰度；分不出类的按老规则（187/296）
    cls = material_class(family, kind, material_case_type)
    std = lambda m: stricter(material_need(cls, m), material_need("重疾", m)) if both and cls else material_need(cls, m)
    accident_text = "".join(docs.get("事故经过") or [])

    # 369：用户 12-22「看发票：有住院发票就要出院记录，只有门诊发票就要门诊病历，两种都有出院记录就够」；没读到发票才看别的迹象
    inp_inv = any(isinstance(inv, dict) and inv.get("住院") for inv in invoice_records) if invoice_records else hospitalized
    simple_acc = cls == "简易意外医疗"

    def cond_ok(material):
        if material in ("出院记录", "住院病历全套"):
            return inp_inv if simple_acc else hospitalized
        if material == "医保结算单":   # 369：简易的，发票看得出医保报了就不用结算单
            return not (cls.startswith("简易") and inpatient_invoices and pooled > 0)
        if material.startswith("交通事故"):
            return "交通" in accident_text
        return True

    if cls:
        for r in rules:
            mat = MATERIAL_OF_RULE.get(r["编号"])
            need = std(mat).get("要不要") if mat else None
            if not need or r["状态"] == "通过":
                continue
            if mat == "受伤经过" and (traffic or (inp_inv and not docs["事故经过"])):
                continue   # 368/369：交通事故都提示；住了院、病历没写怎么受伤的多半是腰突这类选错了申请责任，也提示（用户 12-22 定）
            if mat == "门诊病历" and simple_acc and inp_inv:
                r.update({"状态": "通过", "说明": "有住院发票，看出院记录就行，不要门诊病历"})
                continue
            if need == "按病种":   # 404：重疾要什么资料看病种，不统一要出院记录/住院病历（用户 12-23 批 0716）
                r.update({"状态": "通过", "说明": "重疾按病种看资料，见「重疾资料」那条（原：%s）" % r["说明"]})
                continue
            if not r.get("都要看") and need in ("不看", "必须没有") or not r.get("都要看") and (need == "条件" and not cond_ok(mat)):
                r.update({"状态": "通过", "说明": "%s不看%s（原：%s）" % (cls, mat, r["说明"])})
            elif need == "有最好":
                r.update({"状态": "通过", "说明": "%s：%s非必须，没有不卡（原：%s）" % (cls, mat, r["说明"])})
        if docs["页数"]:
            codes = {r["编号"] for r in rules}
            need_of = lambda m: std(m).get("要不要")
            if need_of("出院记录") == "必须" or (need_of("出院记录") == "条件" and cond_ok("出院记录")):
                if only_clinic:
                    ok = seen("门诊病历", "诊断证明", "处方笺", "检查报告", "病理报告")
                    put("C-材料-病历", "门诊病历", "通过" if ok else "命中", "发票全是门诊票、没住院，看门诊病历就行，不要出院记录：" + ("已见 " + seen_text(ok) if ok else "缺门诊病历"))
                elif seen("出院小结"):
                    tails = [p.get("出院尾") for p in doc_pages_of(payload)]
                    if any(p.get("出院尾") is False and _cmp_text(p.get("类型")) == "出院小结" for p in doc_pages_of(payload)) and True not in tails:   # 467
                        put("C-材料-出院记录", "出院记录", "待核", "出院记录只见到前半截：没看到出院诊断、出院医嘱和医师签字，看一眼是不是少传了后一页")
                    else:
                        put("C-材料-出院记录", "出院记录", "通过", "已见：" + seen_text(["出院小结"]))
                elif seen("入院记录", "病案首页", "住院病历"):
                    put("C-材料-出院记录", "出院记录", "待核", "%s要出院记录：见到 %s，没认出出院记录（也叫出院小结），人工看一眼"
                        % (cls, seen_text(seen("入院记录", "病案首页", "住院病历"))))
                else:
                    put("C-材料-出院记录", "出院记录", "命中", "%s要出院记录（出院小结），缺" % cls)
            if "C-材料-住院病历" not in codes and need_of("住院病历全套") == "必须" and not only_clinic:
                if seen("入院记录", "病案首页", "住院病历"):
                    put("C-材料-住院病历", "住院病历", "通过", "已见（逐页识别）：" + seen_text(seen("入院记录", "病案首页", "住院病历")))
                else:
                    put("C-材料-住院病历", "住院病历", "命中", "%s要住院病历全套（入院记录、病案首页、病程记录等），缺" % cls)
            if "C-材料-重疾" not in codes and need_of("检查报告") == "必须" and not seen("检查报告", "病理报告"):
                put("C-材料-检查报告", "检查报告", "待核", "%s要检查报告（按条款对病种看要哪种），影像里没认出检查报告" % cls)

    elif kind in ("住院医疗", "意外伤害医疗") and docs["页数"] and seen("出院证", "住院证", *INPATIENT_TYPES) and not seen("出院小结"):
        # 467：金额不知道、分不出是哪一类时，住了院照样要出院记录；出院证不算（用户：「只交了出院证没交出院记录的件就是应该报缺出院记录」，0061）
        put("C-材料-出院记录", "出院记录", "待核", "住了院，没见到出院记录（出院小结）" + ("；出院证不是出院记录" if seen("出院证") else ""))

    # 368：用户 12-22「很多影像传上去都不是必须的」——简易的发票、清单、出院记录/门诊病历都齐了，认不出的杂页看不清、缺页都不提
    simple_full = cls.startswith("简易") and all(r["状态"] == "通过" for r in rules if r["编号"] in (
        "C-材料-发票", "C-材料-清单", "C-材料-病历", "C-材料-出院记录"))
    # 432：普通案件也一样——该有的都齐了，夹在里面的空白页、一两页看不清的病历（同一类还有看得清的）不卡（考题 0311 一百多页里一页只有两行字、7926 一张糊的化验单）；
    # 发票、清单、出院记录看不清还是要看
    core_full = bool(cls) and cls != "重疾" and all(r["状态"] == "通过" for r in rules if r["编号"] in (
        "C-材料-发票", "C-材料-清单", "C-材料-病历", "C-材料-出院记录", "C-材料-住院病历"))
    blurred = collections.Counter(docs.get("模糊类型") or [])
    # 434：出院记录有两页以上看得清，跟着的一页看不清也不卡（0308 是一张淡得没字的心电图，跟着前一页认成了出院记录）
    spare = lambda t: core_full and t not in ("发票", "费用清单") and (t != "出院小结" or doc_types.get(t, 0) - blurred[t] >= 2) and (not std(MATERIAL_OF_TYPE.get(t, "")) or doc_types.get(t, 0) > blurred[t])
    # 187：住院/意外医疗里检查报告、医嘱单看不清没关系，只有申请重疾才要检查报告（用户批 0689/0688/0669）——没分出类时用
    relaxed = []
    if cls and docs.get("模糊类型"):
        keep = []
        for n, t in zip(docs["模糊页"], docs["模糊类型"]):
            req = std(MATERIAL_OF_TYPE.get(t, ""))
            # 352：出院证用户不要（12-22），看不清也不卡
            (relaxed if t == "出院证" or (simple_full and not req) or spare(t) or (req and (req.get("清晰") == "不卡" or req.get("要不要") in ("不看", "必须没有"))) else keep).append((n, t))
        docs = dict(docs, 模糊页=[n for n, _ in keep], 模糊类型=[t for _, t in keep])
    elif family != "重疾" and docs.get("模糊类型"):
        pairs = [(n, t) for n, t in zip(docs["模糊页"], docs["模糊类型"]) if t not in ("检查报告", "医嘱单", "出院证")]
        docs = dict(docs, 模糊页=[n for n, _ in pairs], 模糊类型=[t for _, t in pairs])
    # 187：简易的住院医疗，出院记录完整清晰就算通过（用户批 0680）
    simple_case = _is_simple(rules)
    if not cls and docs["页数"] and docs["模糊页"] and simple_case and hospitalized and seen("出院小结") \
            and "出院小结" not in (docs.get("模糊类型") or []):
        docs = dict(docs, 模糊页=[], 简易住院放行=True)
    if docs["页数"]:
        relaxed_note = ("（%s不卡清晰度的：%s）" % (cls, "、".join(sorted({t for _, t in relaxed})))) if relaxed else ""
        if cls:
            add("C-单据-清晰", "材料", "影像清晰度", "待核" if docs["模糊页"] else "通过",
                (("%d 页看不清：%s" % (len(docs["模糊页"]), "、".join(docs["模糊页"][:5]))) if docs["模糊页"] else "%s要卡清晰的资料都能看清" % cls)
                + relaxed_note
                + ("（%d 页识别标看不清、本地认出 ≥%d 字，按能看清算）" % (len(docs["本地能读页"]), LOCAL_READABLE_CHARS) if docs["本地能读页"] else ""))
        elif docs.get("简易住院放行"):
            add("C-单据-清晰", "材料", "影像清晰度", "通过", "简易住院医疗：出院记录清晰完整就行，其他页偏模糊不卡")
        elif (rabies or obvious_injury) and hospitalized:
            # 296：用户批 0740「只有门诊才是有就行，这个涉及住院……最基本需要出院记录」
            ok = seen("出院小结") and "出院小结" not in (docs.get("模糊类型") or [])
            add("C-单据-清晰", "材料", "影像清晰度", "通过" if ok else "待核",
                "涉及住院：出院记录清晰完整就行" if ok else ("涉及住院，至少要清晰完整的出院记录：" + ("出院记录看不清" if seen("出院小结") else "没见出院记录")))
        elif rabies or obvious_injury:
            add("C-单据-清晰", "材料", "影像清晰度", "通过",
                ("猫抓狗咬" if rabies else "理赔层写明受伤的意外") + "：材料有就行，不卡清晰度" + ("（%d 页偏模糊）" % len(docs["模糊页"]) if docs["模糊页"] else ""))
        else:
            add("C-单据-清晰", "材料", "影像清晰度", "待核" if docs["模糊页"] else "通过",
                (("%d 页看不清：%s" % (len(docs["模糊页"]), "、".join(docs["模糊页"][:5]))) if docs["模糊页"] else "%d 页都能看清" % docs["页数"])
                + ("（%d 页识别标看不清、本地认出 ≥%d 字，按能看清算：%s）" % (len(docs["本地能读页"]), LOCAL_READABLE_CHARS, "、".join(docs["本地能读页"][:5])) if docs["本地能读页"] else ""))
        # 356：这一类不看、非必须的资料缺页不提示（用户 12-22 批 0841：医嘱单不全不提示）
        def page_matters(gap):
            t = gap.split(" ")[0]
            need = std(MATERIAL_OF_TYPE.get(t, "")).get("要不要") if cls else ""
            if cls and cls != "重疾" and t == "出院小结" and doc_types.get(t, 0) >= 2:
                return False   # 432：出院记录见到两页以上不卡（7015 页码是后面那张清单露出来的）；入院记录这些少一页还是待核——用户按「病历不完整」要过补件（9553）
            return t not in ("医嘱单", "出院证") and (need or not simple_full) and need not in ("不看", "有最好", "必须没有")
        docs = dict(docs, 缺页=[g for g in docs["缺页"] if page_matters(g)])
        add("C-单据-缺页", "材料", "多页单据是否缺页", "待核" if docs["缺页"] else "通过",
            "；".join(docs["缺页"][:5]) if docs["缺页"] else "带页码的单据页码连续")
        # 179：用户删掉「发票与病历对应」（看案用不上）；单据类型计数挂在缺页这条上
        rules[-1]["单据类型"] = docs["类型计数"]
        # 230：清单缺页时「费用清单」那条别再说已见几页就通过（用户批 0688：第1页/共3页 + 第3页/共3页，真缺第 2 页）
        # 只认「中间断了」（有第1页、第3页却没第2页）；只有第1页/共2页的不算（用户批 0519 那种通过）
        # 366：没读到页码的页先补缺号（0829 共 3 页交了 3 页、只有 1 页读到页码，原来报缺第 1 页）
        list_gaps = ["费用清单（共 %d 页）缺第 %s 页" % (n, "、".join(str(k) for k in miss if k < max(have)))
                     for n, (have, miss) in list_missing((payload.get("单据识别") or {}).get("逐页")).items() if any(k < max(have) for k in miss)]
        cl = next((r for r in rules if r["编号"] == "C-材料-清单"), None)
        if list_gaps and cl and cl["状态"] == "通过":
            cl.update({"状态": "待核", "说明": "；".join(list_gaps[:3]) + "（要补缺的那页）；" + cl["说明"]})

        # 366：一页都没写总页数的清单——拿发票的费用大类对：发票收了西药费、清单里一处西药都没有，大概率缺页（用户 12-22）。
        # 只在发票各项加起来等于票面（大类读全了）、清单每页都认过大类时才对；真件 9 份：8 份齐的没误报，1 份缺页的抓到
        lists = [p for p in (payload.get("单据识别") or {}).get("逐页") or [] if isinstance(p, dict) and _cmp_text(p.get("类型")) == "费用清单"]
        # 376：先看金额（用户 12-23：4 页传了 3 页、中间漏一页）——每页明细加起来和住院发票比：对得上 = 齐，不到八成 = 漏页；
        # 看不准再比大类。只有一张住院发票（没住院的：只有一张发票）时才比，免得清单和票配错
        # 总页数读到了也比：只看到第1、2页/共3页的，最后一页是不是真没传，金额能说清楚
        gap = list_missing(lists)
        rows = [p.get("清单金额") for p in lists if "门诊" not in str(p.get("标题") or "")]
        tot = {_invoice_amount(i.get("金额合计")) for i in invoice_records if isinstance(i, dict) and i.get("住院")} or {
            _invoice_amount(i.get("金额合计")) for i in invoice_records if isinstance(i, dict)}
        full = ""
        if cl and cl["状态"] == "通过" and rows and len(tot) == 1 and all(tot) and (not gap or any(m for _, m in gap.values())):
            full, got = 清单金额.complete(rows, max(tot))
            if full == "缺":
                cl.update({"状态": "待核", "说明": "清单 %d 页的明细加起来约 %.0f 元，发票是 %.2f 元，差得多，可能漏了页；" % (len(rows), got, max(tot)) + cl["说明"]})
        if full != "齐" and cl and cl["状态"] == "通过" and lists and not gap and all(isinstance(p.get("清单大类"), list) for p in lists):
            have = {x for p in lists for x in p["清单大类"]}
            for inv in invoice_records:
                if not (inv or {}).get("住院") and "金额对得上" in cl["说明"]:
                    continue   # 396：门诊的，清单合计和发票对得上就是齐的，不再比大类（用户 12-23 批 0836「293.09 这个金额对得上呀」）
                fees = {k: _invoice_amount(v) for k, v in ((inv or {}).get("费用构成") or {}).items() if _invoice_amount(v)}
                if len(fees) < 4 or abs(sum(fees.values()) - (_invoice_amount(inv.get("金额合计")) or 0)) > 0.02:
                    continue   # 四项以上才是住院那种大票
                lack = [k for k in fees if k in 单据规则.LIST_CATS and k not in have]
                if lack:
                    cl.update({"状态": "待核", "说明": "清单没印总页数，发票上有%s、清单里没见到，可能缺页；" % "、".join(lack) + cl["说明"]})
                    break

    # 187：申请重疾——按保额给付，不需要发票、费用清单，不算自付金额，也不是简易案件（用户批 0675/0668）
    if family == "重疾":
        for r in rules:
            if r["编号"] in ("C-材料-发票", "C-材料-清单") and r["状态"] != "通过":
                r.update({"状态": "通过", "说明": "申请重疾：不需要%s" % ("发票" if r["编号"] == "C-材料-发票" else "费用清单")})
        r1 = next((r for r in rules if r["编号"] == "R1"), None)
        text = "申请重疾：按保额给付，不看发票、不算自付金额，不是简易案件"
        if r1 is None:
            add("R1", "案件", "案件分类（重疾）", "通过", text)
            r1 = rules[-1]
        r1.update({"规则": "案件分类（重疾）", "状态": "通过", "说明": text, "案件类型": "普通案件"})
        r1.pop("保额合计", None)

    # 179：用户删掉「页面读取情况」——采集正常（通过）的结构/分页检查不再列；没读到、缺列这类异常仍留着，免得采集坏了没人知道
    rules[:] = [r for r in rules if not ((r["编号"].startswith("S-") or r["编号"] == "C-分页") and r["状态"] == "通过")]

    # ---- 九、统计与结论 ----
    hits = [rule for rule in rules if rule["状态"] == "命中"]
    passes = [rule for rule in rules if rule["状态"] == "通过"]
    waits = [rule for rule in rules if rule["状态"] == "待核"]
    gaps = [rule for rule in rules if rule["状态"] == "缺项"]
    stats = {
        "规则总数": len(rules),
        "命中": len(hits),
        "通过": len(passes),
        "待核": len(waits),
        "缺项": len(gaps),
        "数据缺项": len(payload.get("缺项") or []),
    }

    has_rows = bool(policy_rows or event_rows)
    if not has_rows:
        level = "无法实质对比"
        conclusion = (
            "已核对页面结构：列表 %s 列、保单表 %s 列、事件表 %s 列；但保单层和理赔层都没有明细行。"
            "规则 %d 条中命中 %d、通过 %d、待核 %d、缺项 %d，另有数据缺项 %d 条。"
            "本轮只能确认表头，不能给出业务结论；请先补采两张明细表的逐行数据再跑。"
        ) % (
            counts.get("列表列数", 0), counts.get("保单表列数", 0), counts.get("事件表列数", 0),
            stats["规则总数"], stats["命中"], stats["通过"], stats["待核"],
            stats["缺项"], stats["数据缺项"],
        )
    elif not hits and only_hospital_pending(waits, gaps):
        # 067：用户口径「如果全部维度只有这一条（医院核对）是待定，那结论是通过」
        level = "通过"
        conclusion = ("保单 %d 条、事件 %d 条；%d 条规则只剩「发票收款单位与理赔层医院一致」待核，按口径判通过"
                      "（医院名多半在发票左下角章里没认出来，抽空扫一眼）。") % (len(policy_rows), len(event_rows), stats["规则总数"])
    elif hits or waits or gaps:
        # 350：用户 12-22「不要再有基本通过但信息不全」——没过的说清是哪种：缺资料 / 没有相关险种 / 客户信息不完整（分保单层、理赔层）；
        # 都不是这三种的：命中的叫「有疑点」，待核的叫「待人工核对」。结论里逐条列出来
        level, conclusion = _problem_level(hits + waits + gaps)
        conclusion = "保单 %d 条、事件 %d 条。%s" % (len(policy_rows), len(event_rows), conclusion)
    else:
        level = "通过"
        conclusion = "保单 %d 条、事件 %d 条；%d 条规则全部通过，未发现疑点。" % (
            len(policy_rows), len(event_rows), stats["规则总数"])

    return {
        "规则": rules,
        "统计": stats,
        "规则命中项": hits,
        "待核项": waits,
        "缺项": payload.get("缺项") or [],
        "结论": conclusion,
        "结论级别": level,
        "发票分析": invoice_analysis,
        "资料类别": cls or "未分类",
    }
