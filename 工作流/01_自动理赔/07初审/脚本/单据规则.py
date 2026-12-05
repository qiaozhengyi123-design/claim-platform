# -*- coding: utf-8 -*-
"""07 初审 · 单据分类与发票字段抽取（纯规则，吃 OCR 文字）。

规则按 5 件真实案件（194 页）的版式校准（2026-11-30）：分类 85/87，发票金额字段 6/6。
校准时发现的坑都写在规则旁边。样本本身不入库。
自测：python 单据规则.py --selftest   （全部是编造的文字，不含真实数据）
"""
import re
import sys

_PATHO = ("病理诊断", "病理报告", "病理检查", "病理号", "组织病理", "免疫组化")
_RECORD_TITLES = ("出院记录", "出院小结", "入院记录", "病案首页", "诊断证明", "病程记录", "门诊病历")   # 病历里引用化验结果的不算化验单
_MEDREC = ("主诉", "现病史", "既往史", "住院号", "床号", "入院日期", "入院时间", "病史陈述")   # 099：病历才有的字，证件照上不会有
_LAB = ("标本号", "标本种类", "标本类型", "送检医师", "送检医生", "参考范围", "参考区间", "参考值", "检验者", "检验医师",
        "KB法单位", "MIC法单位", "核收日期", "核收时间")   # 100：药敏报告的图例和检验科「核收」时间（12-03 批注 0552 单据-25 用户改成检查报告）

# 顺序即优先级
TYPE_RULES = [
    # 申请书、声明书、授权、受益人签字页对理赔判断没区别，合成一类
    ("申请声明类", lambda s: any(k in s for k in ("理赔申请", "税收居民", "声明书", "授权", "委托"))
                         or ("声明" in s and "本人" in s) or ("受益人" in s and "签字" in s)),
    # 情况说明/调查报告：孙辈缺出生证明时用户自己出的说明（情况说明生成.py）
    ("情况说明", lambda s: ("情况说明" in s or "调查报告" in s) and "特此说明" in s),
    ("出生证明", lambda s: "出生医学证明" in s),
    ("分割单", lambda s: "分割单" in s or ("报销" in s and "分割" in s)),
    # 病案首页里有「户口地址」，必须排在户口本前面
    ("病案首页", lambda s: "病案首页" in s),
    ("户口本", lambda s: "常住人口" in s or "户口簿" in s or ("户主" in s and "关系" in s) or ("户口" in s and "派出所" in s)),
    # 099：入院记录首页常写「证件类型：居民身份证」，会被抢成身份证（12-03 批注 0552 单据-09 用户改成入院记录）；带病历字的不算身份证
    ("身份证", lambda s: ("公民身份号码" in s or "居民身份证" in s or "签发机关" in s) and not any(k in s for k in _MEDREC)),
    ("银行卡", lambda s: any(k in s for k in ("银联", "UnionPay", "借记卡", "储蓄卡"))),
    ("医保结算单", lambda s: "结算" in s and any(k in s for k in ("个人支付", "个人现金", "报销合计", "先行自付"))),
    # 098：化验单（检验报告）有一行行数值+单位，会被下面的清单表头/金额行抢走（12-03 批注 0542 单据-14~17 用户改成检查报告）。
    # 只认化验单才有的字：标本号/标本种类/送检医师/参考范围…；病理报告也写送检医师，留给后面的病理报告规则
    ("检查报告", lambda s: (any(k in s for k in _LAB) or ("英文名称" in s and ("结果" in s or "参考" in s)))
                         and not any(k in s for k in _PATHO + _RECORD_TITLES)),
    # 065：电子票据的明细页、缴费明细小票（用户批文：「材料 7.8 就是费用清单」「上面写清钱花在啥项目上可以当清单」）
    # 有项目明细表头（数量+单价/规格）就算清单；真发票有现金/账户/统筹三个金额，在 classify 开头已先认成发票
    ("费用清单", lambda s: any(k in s for k in ("缴费明细", "收费明细", "费用明细", "项目明细", "处方明细", "明细清单", "费用账单", "费用帐单"))
                         or ("数量" in s and ("单价" in s or "规格" in s) and ("项目" in s or "名称" in s))),
    ("发票", lambda s: any(k in s for k in ("票据代码", "收费票据", "电子票据", "医疗收费", "发票"))),
    # 020 反馈：长期/临时医嘱单（带住院号、床号，要排在住院病历前面）
    # 出院记录里也有「出院医嘱」，所以只认「长期医嘱/临时医嘱」字样，且不是出院记录
    ("医嘱单", lambda s: ("长期医嘱" in s or "临时医嘱" in s) and "出院记录" not in s and "出院小结" not in s),
    # 费用清单经常没有标题，靠表头组合认
    ("费用清单", lambda s: any(k in s for k in ("费用清单", "费用明细", "明细清单", "收费明细"))
                         or ("项目名称" in s and "单价" in s and "数量" in s)),
    ("诊断证明", lambda s: any(k in s for k in ("诊断证明", "疾病证明", "诊断书"))),
    ("出院小结", lambda s: "出院记录" in s or "出院小结" in s),
    ("入院记录", lambda s: "入院记录" in s),
    ("门诊病历", lambda s: any(k in s for k in ("门诊病历", "门急诊病历", "门(急)诊病历", "就诊记录"))),
    # 067：病理报告单独一类（重疾/癌症必须要，原来混在检查报告里）
    ("病理报告", lambda s: any(k in s for k in _PATHO)),
    ("检查报告", lambda s: any(k in s for k in ("报告单", "检查报告", "检验报告", "影像诊断", "图文报告",
                                                        "成像", "检查所见", "超声所见", "影像所见", "检查结论"))),
    ("住院病历", lambda s: "住院号" in s and any(k in s for k in ("床号", "病区", "记录", "医师"))),
    ("事故证明", lambda s: any(k in s for k in ("事故证明", "事故认定", "事故经过", "受伤经过"))),
]
RECORD_TYPES = ("诊断证明", "门诊病历", "出院小结", "入院记录", "病案首页", "住院病历")
INPATIENT_TYPES = ("出院小结", "入院记录", "病案首页", "住院病历")

# 事故证明 = 入/出院记录或门诊病历开头写的受伤经过（用户口径，2026-11-30）
_ACCIDENT = ("车祸", "交通事故", "撞", "电动车", "摩托", "骑车", "驾驶", "摔伤", "摔倒", "跌倒", "跌伤", "扭伤",
             "砸伤", "割伤", "切伤", "烫伤", "烧伤", "咬伤", "抓伤", "不慎", "外伤", "意外")
_TRAFFIC = ("车祸", "交通事故", "撞", "电动车", "摩托", "骑车", "驾驶", "汽车")

_AMT = r"[:：;；]?\s*([0-9][0-9,]*\.?[0-9]{0,2})"
# 标签允许 OCR 错一个字（真实样本里有「现全支付」「个人际户支册」「医保统芳基全支付」）
_FIELDS = {
    "现金支付": r"现.支付",
    "个人账户支付": r"个人.户支.",
    "统筹支付": r"统.基.支付",
    "自费": r"(?<![全先])自费",
    "按比例自付": r".比例自付",
}


def _flat(text):
    return re.sub(r"\s", "", text or "")


def invoice_amounts(text):
    s = _flat(text)
    out = {}
    for key, label in _FIELDS.items():
        m = re.search(label + _AMT, s)
        if m:
            try:
                out[key] = float(m.group(1).replace(",", ""))
            except ValueError:
                pass
    return out


def classify(text):
    s = _flat(text)
    if len(s) < 10:
        return "空白页"
    if len(invoice_amounts(s)) >= 3 and "结算" not in s:
        return "发票"   # 标题扫糊了，但现金/账户/统筹这些字段在，就是发票
    for name, test in TYPE_RULES:
        if test(s):
            return name
    if _looks_like_list(text or ""):   # 用原文：去掉空格后相邻金额会粘在一起
        return "费用清单"   # 020 反馈：清单续页没表头，只剩一行行药名+规格+金额
    return "未识别"


_UNITS = ("mg", "ml", "g*", "片", "粒", "支", "盒", "瓶", "袋", "次", "项", "组")


# 069：用户口径「图片转正后，页面中间上方的标题就能直接读出是什么材料」。标题区的字按这张表定类型，排在前面的先认。
TITLE_RULES = [
    ("费用清单", ("清单", "明细", "费用汇总", "费用总表", "账单", "帐单")),   # 094：0531/0536「门诊费用帐单/账单」
    ("病案首页", ("病案首页",)),
    ("诊断证明", ("诊断证明", "疾病证明", "诊断书")),   # 072：「出院诊断证明书」算诊断证明，排在出院前面
    ("出院小结", ("出院记录", "出院小结", "出院证")),
    ("入院记录", ("入院记录", "入院病历")),
    ("住院病历", ("病程记录", "首次病程", "手术记录", "护理记录", "住院病历")),
    ("医嘱单", ("医嘱",)),
    ("病理报告", ("病理",)),
    ("发票", ("票据", "发票")),
    ("门诊病历", ("门诊病历", "急诊病历", "门诊记录", "门(急)诊", "门（急）诊", "病历")),
    ("出生证明", ("出生医学证明",)),
    ("户口本", ("常住人口", "户口")),
    ("情况说明", ("情况说明",)),
    ("事故证明", ("事故认定", "事故证明")),
    ("分割单", ("分割单",)),
    ("医保结算单", ("结算单", "结算表")),
    ("申请声明类", ("申请书", "声明", "授权委托")),
    # 072：用户批注把体温单、心电图、化验单都归检查报告；「体格检查」「辅助检查」是病历里的小标题，不能当检查报告
    ("检查报告", ("报告单", "检查报告", "检验报告", "诊断报告", "检验单", "化验单", "心电图", "体温单", "血糖", "彩超", "超声", "影像", "CT", "DR", "MRI")),
]
DOC_TITLE = re.compile(r"(单|表|页|记录|报告|证明|书|清单|小结|首页|证)$")   # 长得像单据标题的行


def looks_like_title(line):
    t = _flat(line)
    return 3 <= len(t) <= 20 and bool(DOC_TITLE.search(t)) and not re.search(r"[:：]", t)


def title_type(titles):
    """标题区的几行字 → 类型；认不出返回空串。只看标题，不看正文。"""
    for line in titles or []:
        t = _flat(line)
        for kind, keys in TITLE_RULES:
            if any(k in t for k in keys):
                return kind
    return ""


def _looks_like_list(s):
    money = len(re.findall(r"\d+\.\d{2}(?!\d)", s))
    units = sum(s.lower().count(u) for u in _UNITS)
    return money >= 4 and units >= 2   # 065：付款小票只有几行，原来要 8 个金额太严


# 医疗收费票据上的费用大类（用户 2026-12-01：没清单的案子，至少从发票看钱花在哪类上）
FEE_ITEMS = ("西药费", "中成药费", "中药饮片", "中草药费", "检查费", "化验费", "治疗费", "手术费", "床位费",
             "护理费", "诊察费", "一般诊疗费", "挂号费", "卫生材料费", "材料费", "放射费", "输血费", "输氧费", "麻醉费",
             "其他费", "其他门急诊收费", "其他住院费用")


# 用户 2026-12-01：发票备注写明了具体项目（如西药费备注「狂犬疫苗」）可以不要清单；只写医药费/检查费这类大类必须要清单
SPECIFIC_ITEMS = ("狂犬", "疫苗", "破伤风", "免疫球蛋白")


def specific_items(text):
    s = _flat(text)
    return [k for k in SPECIFIC_ITEMS if k in s]


def fee_items(text):
    """发票费用构成：{大类: 金额}。大类后面可能隔一个数量列，取紧跟的第一个两位小数。"""
    out = {}
    raw = text or ""
    for name in sorted(FEE_ITEMS, key=len, reverse=True):   # 先长后短，「卫生材料费」不被「材料费」抢走
        for m in re.finditer(re.escape(name), raw):
            if any(m.start() >= a and m.end() <= b for a, b in out.get("_spans", [])):
                continue
            n = re.match(r"[^\d\n]{0,4}\s*(?:\d{1,3}\s+)?(\d[\d,]*\.\d{2})(?!\d)", raw[m.end():])
            if n:
                out.setdefault(name, round(float(n.group(1).replace(",", "")), 2))
                out.setdefault("_spans", []).append((m.start(), m.end()))
                break
    out.pop("_spans", None)
    return out


def invoice_fields(text):
    """发票上抠：号码（查重用）、合计、医院、各支付项。抠不到的不写。"""
    s = _flat(text)
    out = dict(invoice_amounts(s))
    m = re.search(r"据号码[:：]?([A-Z]?\d{6,20})", s)   # 「柔据号码」「车据号码」都是 OCR 把「票」认错
    if m:
        out["发票号码"] = m.group(1)
    m = re.search(r"[（(]小写[)）][:：]?[¥￥]?(\d[\d,]*\.\d{2})", s)
    if m:
        out["金额合计"] = float(m.group(1).replace(",", ""))
    names = hospitals(s)
    if names:
        out["医院"] = names[0]
    if len(names) > 1:
        out["医院候选"] = names
    items = fee_items(text)
    if items:
        out["费用构成"] = items
    detail = specific_items(text)
    if detail:
        out["明细"] = detail
    return out


_ORG = r"[\u4e00-\u9fff]{2,20}?(?:社区卫生服务中心|卫生服务中心|卫生服务站|疾病预防控制中心|疾控中心|医院|卫生院|卫生室|诊所|医疗中心|门诊部|保健院)"


_ORG_NOISE = ("票据", "发票", "收款单位", "单位", "名称", "机构", "收费", "备注", "章")


def hospitals(text):
    """票面上所有医疗机构名（去重）。收款单位（章）后面那个排第一。
    065：用户批文「治疗医院边上还有一个医院名称」——一张票上常有两个名字，原来只取第一个，对不上就判不一致。"""
    s = _flat(text)
    out = []

    def keep(name):
        for noise in _ORG_NOISE:   # 没标点隔开时会把前面的标题字连进来，如「医疗收费票据某县医院」
            if noise in name:
                name = name.split(noise)[-1]
        if len(name) >= 4 and name not in out:
            out.append(name)

    m = re.search(r"收款单位[（(]?章?[)）]?[:：]?(" + _ORG + ")", s)
    if m:
        keep(m.group(1))
    for m in re.finditer("(" + _ORG + ")", s):
        keep(m.group(1))
    return out


def hospital(text):
    names = hospitals(text)
    return names[0] if names else ""


def rabies(text):
    """猫抓狗咬：打狂犬疫苗或免疫球蛋白（用户 2026-12-03：这类必定是意外，材料有就行）。"""
    return bool(re.search(r"狂犬|免疫球蛋白", _flat(text)))


def accident_cause(text):
    """病历里有没有写受伤经过：返回 交通 / 意外 / 空。交通事故按理要认定书和三方批单，但多半不传，要电话核实。"""
    s = _flat(text)
    if any(k in s for k in _TRAFFIC):
        return "交通"
    if any(k in s for k in _ACCIDENT):
        return "意外"
    return ""


def grandchild_on_hukou(text):
    """户口本被保人页写的是孙子/孙女/外孙这一辈：按理要出生证明，实际补情况说明。"""
    s = _flat(text)
    # 065：「与户主关系」那一栏常常只认出一个「孙」字
    return bool(re.search(r"(外?孙子|外?孙女|孙媳|外孙)", s) or re.search(r"户主关系[:：]?外?孙", s))


def page_marker(text):
    m = re.search(r"第\s*(\d+)\s*页.{0,6}?共\s*(\d+)\s*页", _flat(text))
    return "第%s页/共%s页" % m.groups() if m else ""


def selftest():
    invoice = "医疗住院收费票据\n票据代码：410000\n柔据号码：0012345678\n金额合计(大写)壹仟元整\n(小写)1000.00\n现全支付：300.00 个人际户支册：0\n医保统芳基全支付：700.00\n自费：0\n按比例自付：120.50\n收款单位(章)：某县人民医院"
    no_title = "某某\n现金支付：50.00\n个人账户支付：0\n医保统筹基金支付：80.00"
    settle = "门诊费用结算单\n先行自付：12.00\n个人支付总额：300.00"
    checks = [
        ("发票：错字标签也能抠金额", invoice_amounts(invoice) == {"现金支付": 300.0, "个人账户支付": 0.0, "统筹支付": 700.0, "自费": 0.0, "按比例自付": 120.5}),
        ("发票：号码、小写合计、医院", invoice_fields(invoice).get("发票号码") == "0012345678" and invoice_fields(invoice).get("金额合计") == 1000.0 and invoice_fields(invoice).get("医院") == "某县人民医院"),
        ("标题扫糊的发票靠字段认", classify(no_title) == "发票"),
        ("结算单不当发票", classify(settle) == "医保结算单"),
        ("无标题费用清单靠表头认", classify("项目名称 规格 单价 数量 金额") == "费用清单"),
        ("病案首页不被「户口地址」带偏", classify("住院病案首页 户口地址 某省某县") == "病案首页"),
        ("户口本", classify("常住人口登记卡 户主或与户主关系 子") == "户口本"),
        ("申请/声明/受益人签字页合一类", classify("受益人（签字）： 日期： 年 月 日") == "申请声明类" and classify("个人税收居民身份声明文件") == "申请声明类"),
        ("住院病程记录", classify("住院号 ZY01 医师 签名 病程记录") == "住院病历"),
        ("发票费用构成", fee_items("项目名称 数量 金额\n西药费 1 125.30\n卫生材料费 36.00\n检查费\n300.00\n治疗费 2 88.50")
                         == {"西药费": 125.3, "卫生材料费": 36.0, "检查费": 300.0, "治疗费": 88.5}),
        ("发票备注写了狂犬疫苗", invoice_fields("医疗收费票据 西药费 1 98.00 备注：人用狂犬病疫苗").get("明细") == ["狂犬", "疫苗"]),
        ("只有检查费没有明细", "明细" not in invoice_fields("医疗收费票据 检查费 300.00")),
        ("长期医嘱单", classify("长期医嘱单 住院号 ZY01 床号 3 开始时间 停止时间") == "医嘱单"),
        ("出院医嘱不算医嘱单", classify("出院记录 住院号 出院医嘱 长期医嘱 继续口服") == "出院小结"),
        ("三维成像图文报告", classify("三维彩色成像图文报告 超声所见 胎儿") == "检查报告"),
        ("病理报告单独认", classify("病理诊断报告单 病理号 B999 镜下所见 免疫组化") == "病理报告"),
        ("标题定类型：病案首页", title_type(["某县人民医院", "住院病案首页"]) == "病案首页"),
        ("标题定类型：住院费用清单算清单不算病历", title_type(["住院费用清单"]) == "费用清单"),
        ("标题定类型：电子票据明细算清单", title_type(["医疗收费电子票据（明细）"]) == "费用清单"),
        ("标题定类型：门诊费用帐单算清单", title_type(["门诊费用帐单"]) == "费用清单" and title_type(["门诊费用账单"]) == "费用清单"),
        ("正文费用账单不被页脚发票/成像抢先", classify("门诊费用账单 项目名称 数量 金额 磁共振成像 1 电子发票扫码") == "费用清单"),
        ("标题定类型：门诊收费票据算发票", title_type(["河南省医疗门诊收费票据"]) == "发票"),
        ("标题定类型：只有医院名认不出", title_type(["某县第六人民医院"]) == ""),
        ("标题：出院诊断证明书算诊断证明", title_type(["出院诊断证明书"]) == "诊断证明"),
        ("标题：体温单、心电图报告算检查报告（用户批注）", title_type(["体温单"]) == "检查报告" and title_type(["某医院心电图报告"]) == "检查报告"),
        ("标题：血糖记录单算检查报告（077 用户批注）", title_type(["血糖记录单"]) == "检查报告"),
        ("标题：病历里的「体格检查」不算检查报告", title_type(["体格检查"]) == "" and title_type(["辅助检查"]) == ""),
        ("像标题：医用高值耗材黏贴页", looks_like_title("医用高值耗材黏贴页") and not looks_like_title("某县第六人民医院") and not looks_like_title("姓名：某某")),
        ("无表头清单续页", classify("头孢呋辛钠 1.5g*1支 2 12.50 25.00 氯化钠 100ml 1瓶 3.20 3.20 "
                                    "布洛芬片 0.2g*20片 1盒 8.60 8.60 换药 1次 15.00 15.00 "
                                    "输液器 1支 2.00 2.00 注射费 1次 4.00 4.00") == "费用清单"),
        ("普通文字不算清单", classify("患者自诉 3 天前不慎摔倒 左腕疼痛 查体 压痛 12.50") != "费用清单"),
        ("空白页", classify("  ") == "空白页"),
        ("页码", page_marker("第 2 页 / 共 3 页") == "第2页/共3页" and page_marker("没有页码") == ""),
        ("情况说明不当事故证明", classify("调查报告 立案号：LA1，出险人：甲，申请人：乙。特此说明！") == "情况说明"),
        ("出生医学证明", classify("出生医学证明 新生儿姓名 性别 出生时间") == "出生证明"),
        ("分割单", classify("医疗费用报销分割单 已报销金额 剩余金额") == "分割单"),
        ("病历里的受伤经过", accident_cause("患者于2小时前骑电动车与汽车相撞") == "交通" and accident_cause("不慎摔伤右腕") == "意外" and accident_cause("反复腰痛3年加重1周") == ""),
        ("户口本孙辈", grandchild_on_hukou("户主或与户主关系 孙女") and not grandchild_on_hukou("户主或与户主关系 长女")),
        ("户口本关系栏只认出一个孙字", grandchild_on_hukou("户主或与户主关系 孙") and not grandchild_on_hukou("户主或与户主关系 子")),
        ("一张票两个医院名都留着", invoice_fields("医疗收费票据 某县第六人民医院 门诊 西药费 10.00 收款单位(章)：某县中医院").get("医院候选") == ["某县中医院", "某县第六人民医院"]),
        ("卫生室/社区中心也认", hospital("收款单位：某村卫生室") == "某村卫生室" and hospital("某区某街道社区卫生服务中心 收费") == "某区某街道社区卫生服务中心"),
        ("狂犬/免疫球蛋白", rabies("人用狂犬病疫苗 1 支") and rabies("狂犬病人免疫球蛋白") and not rabies("破伤风")),
        ("电子票据明细页当清单", classify("医疗收费电子票据 项目名称 规格 数量 单价 金额 头孢 1盒 12.00") == "费用清单"),
        ("缴费明细小票当清单", classify("门诊缴费明细 挂号费 1.00 狂犬疫苗 98.00 合计 99.00") == "费用清单"),
        ("付款小票几行也算清单", classify("阿莫西林 0.25g*24粒 1盒 15.00 15.00 布洛芬 0.2g*20片 1盒 8.60 8.60") == "费用清单"),
        ("化验单不被数值行当清单（098 批注 0542）", classify("姓名 某某 科室 消化内科 标本号 常 送检医师 某某 "
                                    "谷丙转氨酶 35.20 U/L 总蛋白 68.50 g/L 白蛋白 40.10 g/L 肌酐 70.30 umol/L 1次 2盒") == "检查报告"),
        ("化验单表头：项目名称+英文名称+结果", classify("序号 项目名称 英文名称 结果 单位 数量 规格 白细胞 WBC 6.50") == "检查报告"),
        ("病理报告写送检医师仍归病理", classify("病理检查报告单 病理号 B9 送检医师 某某 镜下所见") == "病理报告"),
        ("出院记录里引用参考值仍是出院记录", classify("出院记录 住院号 9 血钾 3.2 参考值 3.5-5.5 出院医嘱") == "出院小结"),
        ("入院记录写了证件类型居民身份证不算身份证（099 批注 0552）", classify("姓名 某某 性别 男 证件类型 居民身份证 住院号 ZY01 床号 5 主诉 摔伤 现病史 患者于") == "住院病历"),
        ("真身份证照仍认身份证", classify("姓名 某某 性别 男 民族 汉 出生 住址 某省某县 公民身份号码 410000") == "身份证" and classify("中华人民共和国 居民身份证 签发机关 某县公安局 有效期限") == "身份证"),
        ("药敏报告靠 KB法/MIC法单位 和核收日期认检查报告（100 批注 0552）", classify("细菌培养及药敏 抗生素 结果 敏感 耐药 备注：敏感：S 耐药：R KB法单位：mm 细菌MIC法单位ug/ml 核收日期：2026/1/1 审核日期：2026/1/1 床号 9 临床诊断 骨折") == "检查报告"),
        ("清单里的药敏试验项目不算化验单", classify("住院费用清单 项目名称 规格 数量 单价 金额 细菌药敏试验(MIC法) 1次 60.00 60.00") == "费用清单"),
        ("清单里的标本采集费不算化验单", classify("住院费用清单 项目名称 规格 数量 单价 金额 标本采集费 1次 5.00 5.00") == "费用清单"),
    ]
    passed = 0
    for name, ok in checks:
        print(("  ✓ " if ok else "  ✗ ") + name)
        passed += bool(ok)
    print("\n自测：%d/%d 通过" % (passed, len(checks)))
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(selftest() if "--selftest" in sys.argv else 0)
