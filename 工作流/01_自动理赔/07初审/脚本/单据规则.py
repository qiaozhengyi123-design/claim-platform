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
_IDFORM = ("婚姻", "职业", "联系人", "工作单位", "籍贯", "科别")   # 112：入院记录/病案首页的登记栏，身份证照上不会有（0552 单据-09 入院记录第二页）
_EXAM = ("体格检查", "面色", "皮肤", "淋巴结", "头颅", "颈部", "胸部", "腹部", "呼吸", "心率", "血压", "体温", "脉搏")   # 113：入院记录体格检查页（112 本机抠字 0552 单据-09）
_VISIT = ("就诊号", "就诊时间", "门诊号", "就诊科室")   # 113：门诊记录的证件类型栏写居民身份证（112 本机抠字 0571 单据-07 狂犬疫苗门诊记录）
_BILL = ("票据代码", "票据号码", "收费票据", "电子票据", "医疗收费", "交款人", "收款单位", "发票")   # 140：发票上印了交款人证件号会被抢成身份证（139 DSH 查 0622 唯一一张发票页）


def _not_idcard(s):
    """身份证照上只有 姓名/性别/民族/出生/住址/公民身份号码（反面 签发机关/有效期限），带病历、登记栏、门诊字的都不是身份证照。
    体格检查字单个可能撞上住址，要 2 个以上才算。"""
    return any(k in s for k in _MEDREC + _IDFORM + _VISIT + _BILL) or sum(k in s for k in _EXAM) >= 2
_ROUTE = ("静脉点滴", "静脉滴注", "静滴", "静推", "静脉注射", "肌注", "肌肉注射", "皮下注射", "口服", "雾化吸入", "换药")   # 101：医嘱执行单上的给药途径
_NOT_ORDER = ("病程", "手术记录", "护理记录", "麻醉记录", "出院记录", "出院小结", "入院记录")   # 这些病历正文也会写「遵医嘱予静滴」


def _orders(s):
    """101：没写「长期/临时医嘱」的医嘱执行单（12-03 批注 0552 单据-18 用户改成医嘱单，原来落到住院病历）。
    去掉「遵医嘱」「出院医嘱」后还有「医嘱」、有给药途径、又不是病程/手术/护理等记录，就算医嘱单。"""
    t = s.replace("遵医嘱", "").replace("出院医嘱", "")
    return "医嘱" in t and any(k in t for k in _ROUTE) and not any(k in s for k in _NOT_ORDER)


_LAB = ("标本号", "标本种类", "标本类型", "送检医师", "送检医生", "参考范围", "参考区间", "参考值", "检验者", "检验医师",
        "KB法单位", "MIC法单位", "核收日期", "核收时间")   # 100：药敏报告的图例和检验科「核收」时间（12-03 批注 0552 单据-25 用户改成检查报告）

# 顺序即优先级
def _APPLY_TEST(s):
    return bool(any(k in s for k in ("理赔申请", "税收居民", "声明书", "授权", "委托"))
                                 or ("声明" in s and "本人" in s) or ("受益人" in s and "签字" in s))


TYPE_RULES = [
    # 434：乡镇卫生院的老式套打票「河南医疗机构住院收费统一发票」，上面印着逐项金额，被当成费用清单（0591：少认一张发票，也就没发现那次住院没交清单）
    ("发票", lambda s: "收费统一发" in s and not any(k in s for k in ("单价", "规格"))),
    # 434：出院结账的小票（起付标准、统筹金额、预交金，下面只有大类合计）看不出钱花在哪，不是费用清单（0161：用户要了补件）
    ("医保结算单", lambda s: "统筹金额" in s and "起付标准" in s and any(k in s for k in ("预交金", "电子发票请扫", "退：微信")) and not any(
        k in s for k in ("单价", "规格", "数量", "票据代码", "交款人", "票据号码"))),
    # 304：用户 12-16「统一收据不属于发票」（0746 单据-03 复印费收据，被交款人/收款单位当成发票）→ 归支付凭证，不进发票金额、不拿清单去对
    ("支付凭证", lambda s: "统一收据" in s and "收费票据" not in s),
    # 277：用户批 0734「除了发票外，剩下三张都可以当做费用清单，上面有用的什么疫苗有的还有金额」——
    # 疫苗接种证明、接种计划、接种知情告知书写着打的什么疫苗（有的带单价金额），当费用清单用；排在申请声明类前面（告知书里也有「本人」「签字」）
    ("费用清单", lambda s: "疫苗" in s and "接种" in s and not any(k in s for k in ("票据代码", "交款人", "收费票据", "主诉", "现病史", "病历", "诊断"))),
    # 申请书、声明书、授权、受益人签字页对理赔判断没区别，合成一类
    # 345：病历页（主诉/现病史/体格检查）里出现「授权」「委托」不算申请书（DSH 342：0769-14 入院记录被认成申请声明类）
    ("申请声明类", lambda s: not any(k in s for k in ("现病史", "主诉", "体格检查", "既往史")) and _APPLY_TEST(s)),
    ("情况说明", lambda s: ("情况说明" in s or "调查报告" in s) and "特此说明" in s),
    ("出生证明", lambda s: "出生医学证明" in s),
    ("分割单", lambda s: "分割单" in s or ("报销" in s and "分割" in s)),
    # 病案首页里有「户口地址」，必须排在户口本前面
    ("病案首页", lambda s: "病案首页" in s),
    # 345：病案首页标题没认出时，按它独有的栏目认（DSH 342：0799-26 被「入院记录」字样抢、0808-06 被「病理诊断/病理号」抢）
    ("病案首页", lambda s: sum(k in s for k in ("离院方式", "入院途径", "损伤、中毒", "损伤中毒", "医疗付费方式", "健康卡号", "实际住院", "血型", "Rh")) >= 3),
    # 348：病历页（主诉/现病史/体格检查）里的「户主」「关系」不算户口本（DSH 345：0769-14 入院记录落到户口本）
    ("户口本", lambda s: "常住人口" in s or "户口簿" in s or (("户主" in s and "关系" in s) or ("户口" in s and "派出所" in s))
                       and not any(k in s for k in ("现病史", "主诉", "体格检查", "既往史",
                                                    "诊断", "病案", "疾病编码", "住院", "入院", "出院", "医疗付费", "结算", "统筹"))),   # 361：病案首页有「户口地址」「关系」，OCR 把口认成主就凑成户口本
    # 099：入院记录首页常写「证件类型：居民身份证」，会被抢成身份证（12-03 批注 0552 单据-09 用户改成入院记录）；带病历字的不算身份证
    # 112：入院记录第二页只有登记栏（婚姻/职业/联系人…）没病历字，099 没拦住（111 拆因 0552 单据-09）
    # 113：入院记录体格检查页（0552 单据-09）、门诊记录（0571 单据-07）只写了公民身份号码/证件类型，也没拦住，见 _not_idcard
    ("住院病历", lambda s: "会诊目的" in s or ("会诊科室" in s and ("会诊时间" in s or "会诊人" in s))),   # 418：会诊单上抄着一堆检查结果，被认成病理报告、检查报告（9399）
    ("支付凭证", lambda s: "我的医疗保障" in s or ("参保状态" in s and "使用记录" in s)),   # 467：手机上医保页面的截图，只有总费用、没有项目，不是清单（0406）
    ("支付凭证", lambda s: any(k in s for k in ("微信支付电子凭证", "支付宝电子凭证", "支付成功", "交易单号")) and "发票" not in s and "票据" not in s),   # 252：0609 微信支付凭证截图
    ("身份证", lambda s: ("公民身份号码" in s or "居民身份证" in s or "签发机关" in s) and not _not_idcard(s)),
    ("银行卡", lambda s: any(k in s for k in ("银联", "UnionPay", "借记卡", "储蓄卡"))),
    ("医保结算单", lambda s: "结算" in s and any(k in s for k in ("个人支付", "个人现金", "报销合计", "先行自付"))),
    # 467：清单末页，表头在前一页，只剩几行「××费」和合计（0136）
    ("费用清单", lambda s: "合计" in s and "打印日期" in s and re.search(r"(?:诊断|处理|治疗|护理|检查|材料)费", s) and not re.search(RECORD_WORDS + r"|报告|票据|发票|统筹", s)),
    # 098：化验单（检验报告）有一行行数值+单位，会被下面的清单表头/金额行抢走（12-03 批注 0542 单据-14~17 用户改成检查报告）。
    # 只认化验单才有的字：标本号/标本种类/送检医师/参考范围…；病理报告也写送检医师，留给后面的病理报告规则
    # 112：化验单底部常印「仅供参考、不作诊断证明」，化验单专属字认到 2 个以上时「诊断证明」不算病历（111 拆因 0552 单据-25 药敏报告）
    ("检查报告", lambda s: (any(k in s for k in _LAB) or ("英文名称" in s and ("结果" in s or "参考" in s)))
                         and not any(k in s for k in _PATHO + _RECORD_TITLES
                                     if not (k == "诊断证明" and sum(x in s for x in _LAB) >= 2))),
    # 113：发票标题扫糊、统筹/个人支付金额又没按 _FIELDS 抠到时，会被下面的清单表头抢走（0575 单据-01）。
    # 收款单位 + 统筹/个人支付/个人账户 + 合计 同页 → 发票；结算单在上面已认走，带明细/清单字样的仍留给清单
    ("发票", lambda s: "收款单位" in s and "合计" in s and any(k in s for k in ("统筹", "个人支付", "个人账户"))
                     and not any(k in s for k in ("费用清单", "明细清单", "缴费明细", "费用明细", "收费明细", "(明细)", "（明细）"))),
    # 266：病案首页第二页（手术及操作、麻醉方式、住院费用分项），会被「费用」「清单」字样抢成费用清单（0725 单据-08 用户改成病案首页）
    ("病案首页", lambda s: ("麻醉方式" in s or "切口愈" in s) and any(k in s for k in ("手术及操作", "及操作医师", "麻醉医师")) and "费用" in s),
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
    # 418：出院记录第 2 页写着「复查时带诊断证明」，被认成诊断证明（0310）
    ("出院小结", lambda s: "出院情况" in s and ("出院诊断" in s or "出院医嘱" in s) and "诊断证明书" not in s),
    ("诊断证明", lambda s: any(k in s for k in ("诊断证明", "疾病证明", "诊断书"))),
    ("出院小结", lambda s: "出院记录" in s or "出院小结" in s or "出院通知单" in s),
    # 345：出院记录没写标题时，有 出院诊断/出院医嘱/出院情况 里两样就算（DSH 342：0769-16/17、0801-18 被检查报告/住院病历抢）
    ("出院小结", lambda s: sum(k in s for k in ("出院诊断", "出院医嘱", "出院情况", "出院时情况")) >= 2),
    ("入院记录", lambda s: "入院记录" in s or "入院病史" in s or "病史采集" in s),   # 266：「入院病史采集表」（0728 单据-17/18）
    # 281：手术记录、病程记录算住院病历（DSH 276：0723 的「冠状动脉介入诊疗术手术记录」只有病案号没有住院号，下面的住院病历规则认不出）
    ("住院病历", lambda s: any(k in s for k in ("手术记录", "病程记录", "首次病程", "麻醉记录"))),
    ("处方笺", lambda s: "处方笺" in s or ("处方编号" in s and "Rp" in s) or ("处方" in s and "药师" in s and "调配" in s)),   # 259：用户批 0721 单据-07/09（原来认成门诊病历）
    ("门诊病历", lambda s: any(k in s for k in ("门诊病历", "门急诊病历", "门(急)诊病历", "就诊记录"))),
    # 067：病理报告单独一类（重疾/癌症必须要，原来混在检查报告里）
    ("病理报告", lambda s: any(k in re.sub(r"病理.{0,14}?费|病理(?:标|样)[本木]", "", s) for k in _PATHO)),   # 467：清单末页只剩「病理标本处理费」「病理诊断费」几行，不是病理报告（0136）
    # 411：感染病原体测序报告的说明页、检测范围页（0858-44/46/47），没有「报告单」这类字
    ("检查报告", lambda s: not re.search(r"查房|病程|主诉|医嘱", s) and (sum(k in s for k in ("测序", "耐药基因", "毒力基因", "病原体", "序列数", "相对丰度")) >= 2
                                                              or (s.count("菌") >= 15 and s.count("病毒") >= 3))),
    # 345：费用明细里的项目名「X线摄影成像」「计算机体层成像（CT）」不算检查报告（DSH 342：0815-06）——有数量/单价+金额表头的不认
    ("检查报告", lambda s: not (("数量" in s or "单价" in s) and "金额" in s) and any(k in s for k in ("报告单", "检查报告", "检验报告", "影像诊断", "图文报告",
                                                        "成像", "检查所见", "超声所见", "影像所见", "检查结论"))),
    ("医嘱单", _orders),   # 101：排在住院病历前面；诊断证明/出院/入院/门诊病历在上面已先认走
    # 266：心电图打印页常认不出「心电图」三个字（0725 单据-19 只认出「率:99bpm」+ 打印时间 + 住院号床号，被抢成住院病历）——
    # 「数字+bpm」是心电图机打印的，病程里写心率用「次/分」，所以有 bpm 再带心率/导联/间期类的字就算检查报告，排在住院病历前面
    ("检查报告", lambda s: re.search(r"\d+\s*bpm", s, re.I) and any(k in s for k in ("心电", "率:", "率：", "心率", "QRS", "QT", "P-R", "PR间期", "mm/mV", "mV", "导联"))),
    # 272：「心电图」+ 只有心电图机才打的刻度（mm/mV、mm/s、数字bpm）也排在住院病历前（0725 单据-19 有「心电图」证据却还是住院病历）；
    # 病程里写心电图结果用不到这些刻度单位，QRS/QT 这类病程里也会写的字不算
    ("检查报告", lambda s: "心电图" in s and (any(k in s for k in ("mm/mV", "mmV", "mm/s", "mm/S", "25mm", "10mm")) or re.search(r"\d+\s*bpm", s, re.I))),
    # 345：下面三条排在「住院号+床号 → 住院病历」前（DSH 342：6 页被它抢）
    ("检查报告", lambda s: "体温" in s and "脉搏" in s and any(k in s for k in ("住院天数", "住院日数", "手术后天数", "术后天数", "入量", "出量"))),   # 体温单（0725-23、0797-28，用户归检查报告）
    ("检查报告", lambda s: "QRS" in s and any(k in s for k in ("P-R", "PR间期", "QT", "P-R间期"))),   # 心电图没认出「bpm」（0725-19）
    ("入院记录", lambda s: "住院号" in s and "初步诊断" in s and any(k in s for k in ("体格检查", "辅助检查", "专科检查")) and "出院" not in s
                         and "沟通" not in s),   # 入院记录后几页（0769-15）；348：医患沟通记录也有这些字（DSH 345：0781-13 被抢）
    ("住院病历", lambda s: "住院号" in s and any(k in s for k in ("床号", "病区", "记录", "医师"))),
    # 255（排在住院病历后，病程里写心电图不抢）：心电图打印页只有「心电图」+ 波形刻度（10mm/mV、bpm），没有「报告单」字样（0688 单据-32，回归抓到）
    ("检查报告", lambda s: any(k in s for k in ("心电图", "Holter", "动态心电")) and any(k in s for k in ("mm/mV", "mmV", "mV", "bpm", "QRS", "QT", "P-R", "心率"))),
    ("事故证明", lambda s: any(k in s for k in ("事故证明", "事故认定", "事故经过", "受伤经过"))),
]
RECORD_TYPES = ("诊断证明", "门诊病历", "出院小结", "入院记录", "病案首页", "住院病历")
INPATIENT_TYPES = ("出院小结", "入院记录", "病案首页", "住院病历")

# 事故证明 = 入/出院记录或门诊病历开头写的受伤经过（用户口径，2026-11-30）
# 447：看 246 张真病历重定的。原来只认十几个词（「刺破手指」不认，7325 冤枉），又把「否认外伤史」「若为意外伤害请24小时内办理」「烧伤整形科」都当成写了受伤
_ACCIDENT = re.compile(r"外伤|不慎|意外|[摔跌撞扭崴砸压挤夹碰磕戳扎刺划割切烫烧灼咬抓挠蜇蛰刮擦挫绊裂冻](?:了|到|倒|破|伤|断)(?!口|科|史)|[刺扎撞砸割](?:入|中)|滑倒|滑落|坠落|坠楼|高处坠|触电|电击|溺水|骨折|脱位|缝针|清创"
                       r"|(?:手|指|趾|足|脚|踝|膝|腕|肩|肘|腰部|胸部|腹部|头部|颌|鼻|面部|腿|臂|软组织|皮肤|关节)(?:浅表|多发|急性|闭合性|开放性)*损伤")
_NOT_ACCIDENT = re.compile(r"(?:否认|无|未见|不详)[^。；;:：]{0,30}外伤史?|(?:手术|输血|中毒)[、，及和]?外伤史?[^。；;]{0,6}|外伤[、，及和]?(?:手术|输血|中毒)|外伤史|(?:若|如|因|属|系|提供)[^。；;]{0,4}意外(?:伤害|受伤)|意外(?:伤害)?(?:保险|险|事件|情况|风险)|防(?:止|范)?[^。；;，]{0,4}意外"
                           r"|外伤患者|(?:烧伤|创伤|外伤)[^。；;，]{0,3}科|防(?:止|范)?(?:外伤|跌倒|摔倒|坠床|碰撞|烫伤|压伤)|(?:跌倒|坠床|压伤|烫伤)[、/]?(?:坠床|跌倒)?[:：]?(?:风险|评分|评估|高危)|损伤[、，]中毒|外伤审批|无骨折|(?:未见|排除|曲张)[^。；;]{0,20}(?:骨折|脱位)|既往[^。；;]{0,30}(?:骨折|外伤|意外)|避免[^。；;，]{0,8}[伤倒撞]")
_TRAFFIC = ("车祸", "交通事故", "撞", "电动车", "摩托", "骑车", "驾驶", "汽车")   # 骑电动车自己摔的、被人撞倒的也算：用户 12-22 台账 0765 要认定书和三方批单、0795 问三方赔付

# 120：金额前常印人民币符号（「现金支付：¥12.00」），以前 ¥ 一挡就抠不到
_AMT = r"[:：;；]?\s*[¥￥]?\s*([0-9][0-9,]*\.?[0-9]{0,2})"
# 标签允许 OCR 错一个字（真实样本里有「现全支付」「个人际户支册」「医保统芳基全支付」）
_FIELDS = {
    "现金支付": r"(?<!电子)现(?:.支|金.)付",   # 374：「电子钱包支付」认成「电子现包支付」不是现金（0731）
    "个人账户支付": r"个人.户支.|(?:个人账户|账户支付)(?=[:：]\d)",   # 374：普通发票备注里写「账户支付：」「个人账户：」
    "统筹支付": r"(?:统.基|筹基).支付|基本统筹|(?:医保统筹|统筹记账)(?=[:：]\d)",   # 369：「优筹基金支付」（0688）、军队医院票「基本统筹2000.50」（0696）
    "自费": r"(?<![全先])自费",
    "按比例自付": r".比例自付",
}


def _flat(text):
    return re.sub(r"\s", "", text or "")


# 140：金额只在同一行里抠，不跨行粘数字（139 DSH 查 0617/0626：「个人账户支付：0」下一行是流水号，整页压平后粘成七位数，
# R1 把自费多算、简易判成普通）。标签在行尾、值在下一行开头时才跨一行
_AMT_LINE = r"[:：;；]?\n?[¥￥]?([0-9][0-9,]*\.?[0-9]{0,2})"


# 315：清单「合计」这一栏的写法统一放这里——文字读（list_totals）和按位置读（影像识别.row_amounts）用同一份（原来两边各写一份，
# 按位置那份没有「费用总额」，0694 门诊结算清单「费用总额 | 21」就读不到）
TOTAL_LABEL = r"(?<!小)(合\s*计|总\s*计|费用总额|费用合计|总\s*金\s*额|总费用|合计金额)"


RECORD_WORDS = r"主诉|现病史|初步诊断|辅助检查[:：]|体格检查[:：]|既往史|手术经过|术中所见|术后诊断"


def sheet_serial(text):
    """315：清单纸上印的流水编号（天津住院费用清单右上角「№F」后面的编号，一份几页连号）。最上面 12 行里单独一行的 6~8 位数（前面可带 No/№/字母）。"""
    for ln in (text or "").splitlines()[:12]:
        m = re.fullmatch(r"\s*(?:(?:N[oO0o9]?|№)\.?\s*)?[A-Z]?\s*(\d{6,8})\s*", ln)
        if m:
            return int(m.group(1))
    return None


def doc_fingerprint(text):
    """315：这张纸是哪一张——页上印的日期 + 门诊号/住院号/交易单号这类号码。重拍的同一张纸这些都一样，
    不同的两次看病（金额碰巧一样，0694 五张门诊清单都是 21 元）日期/门诊号不一样。认重复时和合计一起用。"""
    flat = re.sub(r"\s+", "", str(text or ""))
    dates = {"%s%02d%02d" % (y, int(m), int(d)) for y, m, d in re.findall(r"(20\d{2})[-./年](\d{1,2})[-./月](\d{1,2})", flat)
             if 1 <= int(m) <= 12 and 1 <= int(d) <= 31}
    ids = {"%s:%s" % (k[:2], v) for k, v in re.findall(
        r"(门诊号|住院号|病历号|就诊号|流水号|交易单号|订单号|商户单号|交易号|支付单号|商户订单号)[:：]?([A-Za-z0-9]{5,})", flat)}
    return sorted(dates | ids)


_VISIT_RE = re.compile(r"(?:入院|住院|就诊|就医)(?:日期|时间)[:：]?[^\d年]{0,8}(20\d{2})[-./年](\d{1,2})[-./月](\d{1,2})")


def visit_dates(text):
    """433：页上印的入院、就诊日期（用户批 0871：出险日期要拿发票、病历上的住院日期再核一遍）。"""
    return sorted({"%s-%02d-%02d" % (y, int(m), int(d)) for y, m, d in _VISIT_RE.findall(re.sub(r"\s", "", str(text or ""))) if 1 <= int(m) <= 12 and 1 <= int(d) <= 31})


TRADE_ID_RE = re.compile(r"(?:交易单号|订单号|商户单号|交易号|支付单号|商户订单号|流水号)[:：]?([A-Za-z0-9]{10,})")


def trade_id(text):
    """315：支付凭证（微信/支付宝/银行付款截图）上的交易单号——同一笔付款截了几次图，单号一样（主脑看图：0609 三张是同一笔）。"""
    m = TRADE_ID_RE.search(re.sub(r"\s+", "", str(text or "")))
    return m.group(1) if m else ""


def thousands(text):
    """463：千位逗号认成了点（0661：「1,234.56」认成「1.234.56」，取成了 1.23）→ 换回逗号。一到三位（不是 0 开头）+ 点 + 三位 + 点 + 两位才算；日期、「0」和后面的数粘在一起（0.123.45）的不动。"""
    return re.sub(r"(?<![\d.,])([1-9]\d{0,2})\.(\d{3})\.(\d{2})(?![\d.])", r"\1,\2.\3", str(text or ""))


def list_totals(text):
    """143：费用清单页上每个「合计/总计」的金额（一页可能印几份清单，0498/0531），按出现顺序去重。
    取那一行里最大的带小数金额（合计行常带数量、统筹/自付几列），这一行没有就看下一行；不读「小计」，不把日期当金额。"""
    lines = re.sub(r"(^|\n)[ ]*([合总])[ ]*\n[ ]*(?=计[:：])", r"\1\2", thousands(text)).splitlines()   # 415：「合」「计：1556.77元」拆成两行（7013）
    num = r"(?<![\d.])(\d[\d,]*\.\d{1,2})(?![\d.])"
    pure = lambda x: re.fullmatch(r"\s*[¥￥]?\s*\d[\d,]*(?:\.\d{1,2})?\s*元?\s*", x)
    # 152：OCR 把合计和右边一列粘成一串（「合计：1234.5678.90」，0626），取开头那个数到两位小数（对发票有 0.5 元容差）；
    # 中段要 3 位以上，日期「2026.12.08」不算
    glued = r"(?<![\d.])(\d[\d,]*)\.(\d{3,})\.\d{1,2}(?![\d.])"
    out = []
    for i, ln in enumerate(lines):
        if not re.search(TOTAL_LABEL, ln):
            continue
        vals = [float(x.replace(",", "")) for x in re.findall(num, ln)] + \
               [float(a.replace(",", "") + "." + b[:2]) for a, b in re.findall(glued, ln)]
        if not vals:
            # 280：合计是整数、不带小数（0709「合计：97」这种），紧跟在标签后面的整数也算
            m = re.search(TOTAL_LABEL + r"[:：]?\s*[¥￥]?(\d{1,7})(?![\d.])", ln)
            if m:
                vals = [float(m.group(m.lastindex))]
        if not vals and i + 1 < len(lines):
            vals = [float(x.replace(",", "")) for x in re.findall(num, lines[i + 1])]
            # 415：合计那一行有好几格，认字后一格一行（6307「总金额：/19/4.37/480.00/3228.04」）→ 后面连着的纯数字都看，取最大的带小数的
            run = []
            for x in lines[i + 1:i + 7]:
                if not pure(x):
                    break
                run += [float(v.replace(",", "")) for v in re.findall(num, x)]
            vals = run or vals
            if not vals and re.fullmatch(r"\s*(合\s*计|总\s*计|总\s*金\s*额)\s*[:：]?\s*", ln):   # 「金额合计（大写）」是旁边露出来的发票（0731），不算。415：金额认在「总计：」前面一行（7013「￥4494.25/总计：」）——得是整页最大的数才算
                top = page_amounts(text, top=1)
                back = [float(v.replace(",", "")) for x in lines[max(0, i - 2):i] if pure(x) for v in re.findall(num, x)]
                vals = [v for v in back if top and v == top[0]]
            # 315：「费用总额/总金额」下一格只有一个整数（0694「费用总额」下一格「21」）也算；「合计」下一格常是数量（0740 读成 2、0749 读到章上的字），不算
            if not vals and re.search(r"费用总额|总\s*金\s*额|总费用|费用合计", ln) and re.fullmatch(r"\s*[¥￥]?\d{1,6}\s*(元)?\s*", lines[i + 1]):
                vals = [float(re.sub(r"[^\d]", "", lines[i + 1]))]
        if vals and max(vals) > 0 and max(vals) not in out:
            out.append(max(vals))
    # 415：一页只有一个合计，却比页上别的金额还小 → 读到别的格子了；页上最大的数印了两遍（0806「丙类 2578.43 … 总金额 2578.43」）就是它
    if len(out) == 1 and sum(bool(re.search(TOTAL_LABEL, x)) for x in lines) == 1:
        top = page_amounts(text, top=1)
        if top and out[0] < top[0] and len(re.findall(r"(?<![\d.])%s(?!\d)" % re.escape("%.2f" % top[0]), (text or "").replace(",", ""))) >= 2:
            out = top
    return out


def fees_total(r):
    """467：合计认错一个数（0627一个 6 认成 8），可是各项费用加起来、几样付款加起来是同一个数 → 两处对一处，改成它。"""
    if r.get("类型") != "发票" or not r.get("金额合计") or not r.get("费用构成") or r.get("现金支付") is None or r.get("有其他报销"):
        return r
    fees = round(sum(float(v or 0) for v in r["费用构成"].values()), 2)
    paid = round(sum(float(r.get(k) or 0) for k in ("统筹支付", "个人账户支付", "现金支付")), 2)
    if fees > 0 and abs(fees - paid) < 0.011 and abs(fees - r["金额合计"]) > 0.011:
        r.update({"金额对账": "合计读成 %.2f，各项费用、付款加起来都是另一个数，按加起来的算" % r["金额合计"], "金额合计": fees})
        r.pop("金额自检", None)
    return r


def unsealed(pages):
    """454：没盖章、可以删的医保结算单 → [(结算单图名, [发票图名…])]。要全都占上才算：标题就写着结算单、住院的、看得清、页上没有费用明细、
    一点红章的影子都没有；住院发票的统筹金额读得准（几个数凑得上），和结算单上的报销金额一分不差。"""
    out = []
    for p in pages:
        if p.get("类型") != "医保结算单" or p.get("红章") is not False or p.get("章存疑") or p.get("清晰") is False:
            continue
        if p.get("类型依据") != "标题" or "门诊" in str(p.get("标题") or "") or p.get("清单表头") or p.get("兼清单"):
            continue
        money = [float(x) for x in list(p.get("清单合计") or []) + list(p.get("金额候选") or []) if isinstance(x, (int, float))]
        inv = [q.get("图片") for q in pages if q.get("类型") == "发票" and q.get("住院") and isinstance(q.get("统筹支付"), (int, float)) and q["统筹支付"] > 0
               and q.get("金额合计") and not q.get("金额自检") and any(abs(q["统筹支付"] - x) <= 0.01 for x in money)]
        if inv:
            out.append((p.get("图片"), inv))
    return out


def whole_total(lines):
    """436：小清单金额不带小数、「合计」两个字被章盖住（0868）→ 表里前面几个整数加起来正好等于最后一个，它就是合计。
    一位数的是数量，不算；有带小数的金额就不用这招。"""
    if re.search(r"\d\.\d{2}(?!\d)", "\n".join(lines)) or not any(re.fullmatch(r"\s*金\s*额.{0,3}", x) for x in lines):
        return []
    nums = [int(x) for x in lines if re.fullmatch(r"\s*[1-9]\d{1,4}\s*", x)]
    return next(([float(nums[i])] for i in range(2, len(nums)) if sum(nums[:i]) == nums[i]), [])


def page_amounts(text, extra=(), top=3):
    """290：页上最大的几个金额（两位小数的，日期 2026.12.08 不算）+ 按位置读到的合计/小计。合计一般是整页最大的那个数，
    合计行、金额列都没读对时，平台拿这几个去对还没配上清单的发票。"""
    vals = {float(x.replace(",", "")) for x in re.findall(r"(?<![\d.])(\d[\d,]*\.\d{2})(?![\d.])", text or "")}
    vals |= {float(x) for x in extra or ()}
    return sorted((v for v in vals if v > 0), reverse=True)[:top]


def list_subtotals(text):
    """279：清单上每个「小计」的金额（同一行没有就看下一行——0729：「小计：」在上、金额在下一行）。整份清单的合计 = 这些加起来。"""
    lines = (text or "").splitlines()
    num = r"(?<![\d.])(\d[\d,]*\.\d{1,2})(?![\d.])"
    out = []
    for i, ln in enumerate(lines):
        if "小计" not in ln:
            continue
        vals = re.findall(num, ln.split("小计", 1)[1])
        if not vals and i + 1 < len(lines):
            vals = re.findall(num, lines[i + 1])
        if vals:
            out.append(float(vals[0].replace(",", "")))
    return out


def invoice_amounts(text):
    s = "\n".join(re.sub(r"\s", "", ln) for ln in (text or "").splitlines())
    s = re.sub(r"(?<=\d)，(?=\d)", ",", s)   # 374：「22，45」中文逗号也是小数点认错的（0834）
    out = {}
    for key, label in _FIELDS.items():
        # 374：先找一字不差的，找不到再容错字（「自费」前面要挡「全/先」，不走这步）
        m = (key != "自费" and re.search(key + _AMT_LINE, s)) or re.search("(?:" + label + ")" + _AMT_LINE, s)
        if m:
            try:
                out[key] = float(re.sub(r",(\d{2})$", r".\1", m.group(1)).replace(",", ""))   # 369：「1000,47」是小数点认成了逗号
            except ValueError:
                pass
    if "账户共济" in s or "钱包支付" in s:
        # 385：普通电子发票的备注把医保几项挤在一行、没冒号：「起付线20统筹记账30.25…个人账户44.75账户共济0…现金0其他支付0」（0848 五张全没读到）
        for key, label in (("统筹支付", "统筹记账"), ("个人账户支付", "个人账户"), ("现金支付", "现金")):
            m = re.search(label + r"(\d+(?:\.\d{1,2})?)(?!\d)", s)
            if m and key not in out:
                out[key] = float(m.group(1))
    return out


# 267：发票、清单各自才有的字。清单最后一页常印「统筹支付/个人账户/现金」小计（0729 单据-03 清单第 2 页），
# 原来见到三个支付金额就直接判发票，清单被认成发票——有清单表头、又没有票头（票据代码/交款人…）的不算发票
INVOICE_MARKS = ("票据代码", "票据号码", "交款人", "财政部监制", "校验码", "收款单位", "收费票据", "电子票据", "发票代码", "发票号码")
LIST_MARKS = ("规格", "单价", "国家编码", "自付比例", "清单", "明细", "项目编码", "医保编码", "医保类别", "甲类", "乙类")


def looks_list_not_invoice(s):
    """267：有清单表头、没有票头 → 是清单不是发票。s 是 _flat 过的。"""
    return any(k in s for k in LIST_MARKS) and not any(k in s for k in INVOICE_MARKS)


def anchor_hits(s, words):
    """305：认固定格式的单据靠「锚字」（票据代码、收款单位、预缴金额…）。OCR 常错一个字（预缴→预版、退费→提费），
    原来是见一个错字补一条规则。改成一条通用规则：4 个字以上的锚字允许错 1 个字（同长度、只替换），3 个字以下的要一字不差。
    每处字只算给一个锚字（「补缴金额」不会同时算成预缴、补缴两个）。返回对上的锚字。"""
    used, got = set(), {}
    free = lambda i, n: not any(k in used for k in range(i, i + n))
    for exact in (True, False):   # 先一字不差的，再错 1 字的（「补缴金额」先给补缴，不被预缴抢走）
        for w in words:
            n = len(w)
            if w in got or (not exact and n < 4):
                continue
            hit = None
            for i in range(len(s) - n + 1):
                if free(i, n) and (s[i:i + n] == w if exact else sum(a != b for a, b in zip(s[i:i + n], w)) <= 1):
                    hit = i
                    break
            if hit is not None:
                used.update(range(hit, hit + n))
                got[w] = hit
    return [w for w in words if w in got]


INVOICE_ANCHORS = ("票据代码", "交款人", "收款单位", "校验码", "财政部监制", "开票日期")
SETTLE_ANCHORS = ("预缴金额", "补缴金额", "退费金额", "医院负担", "超限价", "先行自付")


def invoice_list_evidence(text, qr=""):
    """268：发票、清单各自「硬」的证据，按条数算，不看先后顺序。
    发票格式是固定的（票头：票据代码、票据号码、交款人、收款单位、校验码、财政监制；电子票据有二维码），
    清单也是固定的（表头：项目名称/规格/单价/数量一起出现、国家编码，一行行项目，印第几页）。原来的做法是一长串关键字规则谁先对上算谁，
    两边共用的字（医疗收费、合计、统筹、项目、金额）一多就被抢。这里两边各数各的，谁的证据多算谁。返回 (发票条数, 清单条数, 证据)。"""
    s = _flat(text)
    raw = text or ""
    inv, lst = [], []
    if qr:
        inv.append("二维码")
    inv += anchor_hits(s, INVOICE_ANCHORS)   # 305：锚字统一允许 OCR 错 1 个字
    if re.search(r"(票据|发票)号码[:：]?\d{8,}", s) or re.search(r"(?<!\d)\d{20}(?!\d)", s):
        inv.append("票号")
    if len(invoice_amounts(s)) >= 3:
        inv.append("三个支付金额")   # 清单末页也常有，只算一条
    # 301/302：住院收费票据的结算栏；305 起错字由 anchor_hits 统一兜（原来按 0694 的错字写死「预.金额」「.费金额」）
    if len(anchor_hits(s, SETTLE_ANCHORS)) >= 3 and "清单" not in s:
        inv.append("住院票结算栏")   # 301：DSH 297/299——河南住院收费票据印预缴/补缴/退费/医院负担金额（0694 单据-01 认成清单）；清单写「预交/补交」
    if "数量" in s and ("单价" in s or "规格" in s) and ("项目" in s or "名称" in s):
        lst.append("清单表头")
    for k in ("国家编码", "医保编码", "项目编码", "自付比例"):
        if k in s:
            lst.append(k)
            break
    if re.search(r"清单|费用明细|明细单|收费明细", s):
        lst.append("清单字样")
    rec_words = re.search(RECORD_WORDS, s)   # 315：病历页也印页码、也有一行行检查数值（0723 入院记录第3页），有病历字样就不算清单证据
    if page_marker(raw) and not rec_words:
        lst.append("页码")
    if _looks_like_list(raw) and not rec_words:
        lst.append("一行行金额")
    return len(inv), len(lst), inv + lst


def list_invoice_no(text):
    """271：清单/明细页上印的票据号码（电子票据明细页、有的医院清单页眉会印）——票号唯一，按它对发票比按金额准。"""
    m = re.search(r"(?:据|票)号码[:：]?([A-Z]?\d{8,20})", _flat(text))
    return m.group(1) if m else ""


def invoice_or_list(text, qr=""):
    """268：这页是发票还是清单，拿不准返回空串。发票证据≥2 且清单证据≤1 → 发票；清单证据≥2 且发票证据≤1 → 清单；
    电子票据明细页（有票头、又是一行行项目+清单表头）按用户口径算清单（065）。
    271：用户 12-15「发票抬头就是固定的 xxx收费票据，还有票据号码、票据代码，这个是唯一的」——
    抬头「收费票据」、或票据代码+票号都读到，就是发票，只有明细页（清单表头 + 一行行金额）例外。"""
    ni, nl, why = invoice_list_evidence(text, qr)
    s = _flat(text)
    # 319：明细页也可能没「数量/规格」列（只有 项目编码/单价/金额），有项目编码也算（DSH 319：0759 门诊票据明细页被「票据代码+票号」带成发票）
    detail = ("清单表头" in why or "项目编码" in why) and "一行行金额" in why
    if ("收费票据" in s or ("票据代码" in why and "票号" in why)) and not detail:
        return "发票", why + ["收费票据抬头" if "收费票据" in s else "票据代码+票号"]
    # 315：全电发票（「电子发票（普通发票）」+ 20 位发票号码 + 价税合计）也是固定票头（主脑看图：0709 单据-12、0718 单据-01），
    # 它一行行印着项目/规格/数量，被当成了电子票据明细页 → 清单
    if re.search(r"(普通|专用)发票|电子发票[（(]?(普通|专用)", s) and "票号" in why and "明细" not in s:
        return "发票", why + ["全电发票抬头"]
    if ni >= 2 and nl <= 1:
        return "发票", why
    if nl >= 2 and ni <= 1:
        return "费用清单", why
    if ni >= 2 and nl >= 2:
        return ("费用清单" if detail else "发票"), why
    return "", why


def classify_why(text):
    """267：（类型, 依据）——依据写是哪条规则认的，认错了一眼看出是哪条抢的。"""
    s = _flat(text)
    if len(s) < 10:
        return "空白页", "字太少"
    # 349：清单最后一页只印小计（统筹/个人支付/现金）、没清单表头，原来被当成发票（用户 12-22）——
    # 页脚印着「第2页」以后的页码（发票是单张）、又没有票头字的，不按三个支付金额判发票
    # 351：用户 12-22「费用清单最后一页的特点是有总金额」——印着「总金额/费用总额」又没票头字的，也不按三个支付金额判发票
    late_page = (re.search(r"第\s*([2-9]|\d{2,})\s*页", s) or re.search(r"总金额|费用总额|总费用", s)) and not any(k in s for k in INVOICE_MARKS)
    if len(invoice_amounts(s)) >= 3 and "结算" not in s and not looks_list_not_invoice(s) and not late_page:
        return "发票", "三个支付金额"   # 标题扫糊了，但现金/账户/统筹这些字段在，就是发票
    for i, (name, test) in enumerate(TYPE_RULES):
        if test(s):
            if name == "发票" and looks_list_not_invoice(s):
                continue   # 267：清单页带「医疗收费」「合计」「统筹」这类字也会被发票规则抢，有清单表头没票头的跳过
            return name, "正文规则%d" % i
    # 315：病历页上的检查数值（「2.5 III 4.0」）也像一行行金额+单位（主脑看图：0723 入院记录第3页）——有病历字样的不算
    # 315：检查报告上的测量值（0753 动脉硬化检测 ABI/baPWV）也不算
    if _looks_like_list(text or "") and not re.search(RECORD_WORDS + r"|检查日期|检查所见|诊断意见|报告医师|报告日期|检查结论|结论[:：]", s):   # 用原文：去掉空格后相邻金额会粘在一起
        return "费用清单", "一行行金额+单位"   # 020 反馈：清单续页没表头，只剩一行行药名+规格+金额
    return "未识别", "没有规则认得出"


def classify(text):
    return classify_why(text)[0]


_UNITS = ("mg", "ml", "g*", "片", "粒", "支", "盒", "瓶", "袋", "次", "项", "组")


# 069：用户口径「图片转正后，页面中间上方的标题就能直接读出是什么材料」。标题区的字按这张表定类型，排在前面的先认。
TITLE_RULES = [
    ("支付凭证", ("微信支付电子凭证", "支付宝电子凭证", "支付电子凭证", "统一收据")),   # 253：标题表也要有，不然被「陌生标题」兜底成未识别（0609）
    # 315：单写「明细」太宽——「血压测量值明细表」（主脑看图：0723）也被当成清单；明细要带上钱/收费的字才算
    ("费用清单", ("清单", "费用明细", "收费明细", "缴费明细", "项目明细", "处方明细", "记账", "记帐", "病人费用", "患者费用", "结算明细", "明细单", "电子票据（明细）", "电子票据(明细)", "费用汇总", "费用总表", "账单", "帐单", "接种证明", "接种计划", "接种记录", "接种知情")),   # 094：0531/0536「门诊费用帐单/账单」；277：疫苗接种单（0734）
    ("病案首页", ("病案首页",)),
    ("诊断证明", ("诊断证明", "疾病证明", "诊断书")),   # 072：「出院诊断证明书」算诊断证明，排在出院前面
    # 352：用户 12-22「出院证这个东西我们不要」——出院证（出院证明书）单独一类，不算出院记录；出院记录/出院小结才是
    ("出院证", ("出院证", "出院征明", "出院正明", "出院须知", "出院指导", "出院告知")),   # 415：患者出院须知（7013），不是出院记录
    ("出院小结", ("出院记录", "出院小结", "出院通知")),   # 279：出院通知单（0728 单据-11）
    # 385：新案考试认错的——「狂犬病疫苗球蛋白使用知情同意书」标题被拆成两行（0847），同 277 当费用清单；「结算告知单」上有结算明细、逐项金额（0847），也是清单
    ("费用清单", ("疫苗", "结算告知单")),
    # 338：用户批注 7 页改成「住院证」、2 页「入院证」（0691/0689/0684/0781/0772/0797/0765/0801）——原来没这一类，怎么认都是错的
    ("住院证", ("住院证", "入院证", "住院通知", "入院通知", "住院登记")),
    ("入院记录", ("入院记录", "入院病历", "入院病史", "病史采集")),   # 266：0728「入院病史采集表」原来是陌生标题 → 未识别
    ("住院病历", ("病程记录", "首次病程", "手术记录", "护理记录", "住院病历", "麻醉记录", "沟通记录", "操作记录", "会诊记录", "会诊单", "会诊申请")),   # 315：麻醉记录单（主脑看图：0719）；339：医患沟通记录（用户批 0781-13/14）
    ("医嘱单", ("医嘱", "临时医", "长期医")),   # 339：「临时医嘱单」OCR 成「临时医鹏单」（0799-14）
    ("高值耗材粘贴单", ("耗材粘贴", "高值耗材", "耗材使用登记", "器械使用登记", "高值医用耗材", "高值医疗耗材")),   # 339：用户批 0799-33
    ("病理报告", ("病理",)),
    ("发票", ("票据", "发票")),
    ("处方笺", ("处方笺", "处方单")),
    ("门诊病历", ("门诊病历", "急诊病历", "门诊病例", "急诊病例", "门诊记录", "门(急)诊", "门（急）诊", "病历")),
    ("出生证明", ("出生医学证明",)),
    # 361：原来标题区有「户口」两字就算——病案首页的「户口地址」会中招（用户 12-22：0823 单据-05 病案首页认成户口本）
    ("户口本", ("常住人口", "户口簿", "户口本", "居民户口")),
    ("情况说明", ("情况说明", "调查报告")),   # 416：补关系证明的说明有时题目写「调查报告」（8238），原来认成检查报告
    ("事故证明", ("事故认定", "事故证明")),
    ("分割单", ("分割单",)),
    ("医保结算单", ("结算单", "结算表")),
    ("申请声明类", ("申请书", "声明", "授权委托")),
    # 072：用户批注把体温单、心电图、化验单都归检查报告；「体格检查」「辅助检查」是病历里的小标题，不能当检查报告
    ("检查报告", ("报告单", "检查报告", "检验报告", "诊断报告", "检验单", "化验单", "心电图", "体温单", "血糖", "彩超", "超声", "影像", "CT", "DR", "MRI")),
    # 315：标题以「报告」结尾的其余检查（主脑看图：0700「肺功能报告」原来是陌生标题 → 未识别）；排最后，前面具体的先认
    ("检查报告", ("报告", "血压", "趋势图")),   # 0723 动态血压总结报告/血压测量值明细表/血压趋势图
]
DOC_TITLE = re.compile(r"(单|表|页|记录|报告|证明|书|清单|小结|首页|证|笺|凭证|单据|卡|明细)$")   # 259：加笺/凭证/单据/卡   # 长得像单据标题的行


def looks_like_title(line):
    t = _flat(line)
    return 3 <= len(t) <= 24 and bool(DOC_TITLE.search(t)) and not re.search(r"[:：]", t)


def title_type(titles):
    """标题区的几行字 → 类型；认不出返回空串。只看标题，不看正文。
    315：标题中间夹的括号注一律去掉再对（主脑看图：0677「疾病（住院）证明」对不上「疾病证明」）。"""
    # 317：「票据号码：9999…」「校验码：…」这种「字段名：值」的行不是标题（DSH 317：0759 门诊清单页上这行带「票据」把整页认成了发票）
    # 418：「2.完善必要辅助检查（血常规…」这种编了号的长句子是正文，不是标题（0310 出院记录第 2 页认成检查报告）
    titles = [x for x in (titles or []) if not re.search(r"[:：]\s*[\w\-*]{2,}", str(x or "")) and not (len(str(x or "")) > 15 and re.match(r"\s*\d{1,2}[.、．]\s*[^\d\s]", str(x)))
              and not (len(str(x or "")) > 15 and re.search("[，。；]", str(x)))]   # 423：带逗号句号的长句子也是正文（0311 手术记录第 2 页认成检查报告）
    titles = titles + [re.sub(r"[（(][^）)]{1,8}[）)]", "", x or "") for x in titles]
    # 352：用户 12-22「很多医院出院证和诊断证明在一页上，同时出现就认成诊断证明」
    flat_all = [_flat(x) for x in titles]
    if any(any(k in t for k in ("诊断证明", "疾病证明", "诊断书")) for t in flat_all) and any("出院证" in t for t in flat_all):
        return "诊断证明"
    # 433：题目就叫「普通住院结算」「出院医保结算」，没有「单」字（用户批 0870：认成了户口本）
    if any(re.fullmatch(r".{0,16}(?:普通|住院|出院|门诊|医保|医疗保险).{0,4}结算", t) for t in flat_all):
        return "医保结算单"
    # 433：「出院证（出院记录单）」就是出院记录（用户批 0867「有些医院是这样的」；0765、0815、0840、0844 也是），不是只有几行字的出院证
    # 438：括号里认错一个字的也算（「出院证（出院记泉）」），后面还跟着一个「出院记/出院小」就是两个名字写在一起
    if any(re.search("出院证.{0,4}出院(记|小结|.录)|出院(记录|小结).{0,4}出院证", t) for t in flat_all):
        return "出院小结"
    for line in titles or []:
        t = _flat(line)
        for kind, keys in TITLE_RULES:
            if any(k in (re.sub("病理科|送病理|病理.{0,14}费|病理(?:标|样)[本木]", "", t) if kind == "病理报告" else t) for k in keys):   # 411：病理科也出感染检测（0858 四页），「病理科」三个字不算
                return kind
    # 309：标题里带「结算」、长得像单据标题（以 凭证/单/表… 结尾）的，都是结算类（DSH 308：「出院结算凭证」不在词表，被正文金额带成清单）
    for line in titles or []:
        if "结算" in _flat(line) and looks_like_title(line):
            return "医保结算单"
    return ""


_NOT_NAME = set("性别年龄科号住院出入床区室民族职业婚电话男女岁日期时间病历案诊断医保类型费单位身份证名称统一社会信用代码签字核对制表项目疫苗针次")


def owner_check(lines, who):
    """425：这页是不是这个人的。原来整套规则没有一处拿发票、病历上的姓名和被保人比——别人的发票传上来也照样通过（主脑拿考题对调着试出来的）。
    "是" = 名字在页上（错一个字也算）；"不是" = 读出了别的名字；"" = 没读到姓名，不下结论。"""
    who, flat = re.sub(r"\s", "", who or ""), [re.sub(r"\s", "", str(x)) for x in lines or []]
    if len(who) < 2:
        return ""
    names = []
    for i, x in enumerate(flat):
        m = re.search(r"(?:姓名|交款人)[:：]?([\u4e00-\u9fa5·]{2,})", x)
        n = re.split("性别|年龄|科|住院|病区|床号|民族|统一", m.group(1))[0] if m else \
            flat[i + 1] if re.fullmatch(r"(?:患者|病人)?姓名[:：]?|交款人[:：]?", x) and i + 1 < len(flat) and re.fullmatch(r"[\u4e00-\u9fa5·]{2,4}", flat[i + 1]) else ""
        if 2 <= len(n) <= 4 and not set(n) & _NOT_NAME:
            names.append(n)
    if who in "\n".join(flat) or any(set(n) & set(who[1:]) for n in names):
        return "是"
    if not names or ("交款人" in "".join(flat) and max(map(names.count, names)) < 2):   # 434：发票上「交款人」「姓名」印着两遍，两处读成一样的才算数（0464 票拍得远，读出来的是乱字）
        return ""
    alike = any(n[0] == who[0] and len(n) == len(who) for n in names)   # 同姓、字数一样：多半是名字认错；同一个别名在页上印了两遍才算是家里别人的
    return "不是" if not alike or (len(who) > 2 and any(names.count(n) > 1 for n in names)) else "是"


def home_addresses(lines):
    """427：病历、首页、户口本、证明上印着的家庭地址（只存本机，给理赔层地址缺组、缺门牌时当依据）。医院自己的地址不要。"""
    out, flat = [], [re.sub(r"\s", "", str(x)) for x in lines or []]
    for i, x in enumerate(flat):
        m = re.search(r"(?<!医院)(?<!单位)(?:现住址|家庭住址|家庭地址|户口地址|联系地址|通讯地址|住址|单位/住址)[:：]?(.*)", x)
        if not m or re.search("本院地址|医院地址|科室|门诊楼", x):
            continue
        s = m.group(1)
        if len(s) < 6 or not re.search(r"\d|组|号", s):   # 太长折成两行的，把下一行接上
            nxt = flat[i + 1] if i + 1 < len(flat) else ""
            s += nxt if re.match(r"[\u4e00-\u9fa5\d\-号组]", nxt) and not re.search(r"[:：]|姓名|性别|电话|邮编", nxt) else ""
        s = re.split(r"电话|联系电|邮编|邮政|性别|职业|费别|科别|入院|工作|联系人|年龄|身份证|[:：]", s)[0].replace("·", "").replace("-市", "市")
        if len(s) >= 5 and re.search("村|组|小区|街|路|镇|乡|区|号", s) and not re.search("医院|卫生院", s):
            out.append(s)
    return list(dict.fromkeys(out))[:4]


def head_titles(lines, n=6):
    """309：页面最上面几行里长得像单据标题的行（3~20 字、以 证/单/记录/报告… 结尾、不带冒号）。
    版面按字号挑的标题会漏（DSH 308：0728「××医院出院证」上面有个更大的宣传字，出院证没进标题区，被正文规则带成住院病历），
    标题区 = 版面标题 + 这几行。"""
    return [x for x in (lines or [])[:n] if looks_like_title(x)]


def _looks_like_list(s):
    money = len(re.findall(r"\d+\.\d{2}(?!\d)", s))
    units = sum(s.lower().count(u) for u in _UNITS)
    return money >= 4 and units >= 2   # 065：付款小票只有几行，原来要 8 个金额太严


# 医疗收费票据上的费用大类（用户 2026-12-01：没清单的案子，至少从发票看钱花在哪类上）
FEE_ITEMS = ("西药费", "中成药费", "中药饮片", "中草药费", "检查费", "化验费", "治疗费", "手术费", "床位费",
             "护理费", "诊察费", "一般诊疗费", "挂号费", "卫生材料费", "材料费", "放射费", "输血费", "输氧费", "麻醉费",
             "其他费", "其他门诊费", "其他门急诊收费", "其他住院费用")


SMALL_FEES = ("挂号费", "诊察费", "诊查费", "一般诊疗费", "其他门诊费")   # 452：乡镇卫生院的「其他门诊费」5 元、10 元就是挂号（9751、8234 用户都没要清单），一样卡 30 元。 只收这些的小票不用配清单（142）


# 用户 2026-12-01：发票备注写明了具体项目（如西药费备注「狂犬疫苗」）可以不要清单；只写医药费/检查费这类大类必须要清单
SPECIFIC_ITEMS = ("狂犬", "狂苗", "狂免", "疫苗", "破伤风", "免疫球蛋白")   # 432：备注栏常简写「狂苗」「狂免」（8233）


def specific_items(text):
    s = _flat(text)
    return [k for k in SPECIFIC_ITEMS if k in s]


# 366：发票上的费用大类 → 清单里会怎么写（用户 12-22：看不到页码时，发票写了西药费、清单大类里没有西药费，大概率缺页）
LIST_CATS = {"西药费": "西药", "中成药费": "成药", "中药饮片": "草药|饮片|中药费", "中草药费": "草药|饮片|中药费", "检查费": "检查|CT|超声|放射|磁共振|心电|彩超|摄影",
             "化验费": "化验|检验|测定", "治疗费": "治疗|注射|理疗|针灸|换药|处置|输液", "手术费": "手术", "床位费": "床位", "护理费": "护理", "诊察费": "诊察|诊查",
             "卫生材料费": "材料|耗材", "材料费": "材料|耗材", "输氧费": "氧", "麻醉费": "麻醉", "放射费": "放射|摄影|CT"}


def list_categories(text):
    """366：这页清单里见得到哪些费用大类。"""
    s = _flat(text)
    return [k for k, v in LIST_CATS.items() if re.search(v, s)]


def fee_items(text):
    """发票费用构成：{大类: 金额}。大类后面可能隔一个数量列，取紧跟的第一个两位小数。"""
    out = {}
    raw = text or ""
    for name in sorted(FEE_ITEMS, key=len, reverse=True):   # 先长后短，「卫生材料费」不被「材料费」抢走
        for m in re.finditer(re.escape(name), raw):
            if any(m.start() >= a and m.end() <= b for a, b in out.get("_spans", [])):
                continue
            if raw[max(0, m.start() - 2):m.start()] == "产前":
                continue   # 365：「产前检查费」是票底固定印的一栏，不是这张票收的检查费
            # 365：数量栏印成「1/1」「1/元」「1/项」「1//」的也跳过去（DSH 356：0840/0844「诊察费 1/1 12.00」读不到 → 诊察费免清单没生效）
            n = re.match(r"[^\d\n]{0,4}\s*(?:\d{1,3}(?:\.\d)?\s*(?:/\s*[^\s.]{0,3})?\s+)?(\d[\d,]*\.\d{2})(?!\d)", raw[m.end():])
            if n:
                out.setdefault(name, round(float(n.group(1).replace(",", "")), 2))
                out.setdefault("_spans", []).append((m.start(), m.end()))
                break
    out.pop("_spans", None)
    return out


_CN_DIG = {"零": 0, "壹": 1, "贰": 2, "叁": 3, "肆": 4, "伍": 5, "陆": 6, "柒": 7, "捌": 8, "玖": 9,
           "貳": 2, "參": 3, "叄": 3, "陸": 6}   # 252：票面/OCR 常出繁体（0693「叁佰贰拾貳元整」）
_CN_UNIT = {"拾": 10, "佰": 100, "仟": 1000}
_CN_ALL = "".join(_CN_DIG) + "拾佰仟万亿元圆角分整正"


def cn_upper_amount(text):
    """大写金额 → 数字（「壹仟贰佰零伍元叁角整」→ 1205.3）。读不通（两个数字连着、单位乱、没有元角分）返回 None，不猜。"""
    t = re.sub(r"[整正]+$", "", text or "")
    if not t or not any(c in t for c in "元圆角分"):
        return None
    parts = re.split(r"[元圆]", t, maxsplit=1)
    head, tail = parts if len(parts) == 2 else ("", t)
    total, section, digit, last = 0, 0, None, 10000
    for c in head:
        if c in _CN_DIG:
            if digit not in (None, 0) and _CN_DIG[c] != 0:
                return None   # 两个非零数字连着，读不通
            digit = _CN_DIG[c]
        elif c in _CN_UNIT:
            if _CN_UNIT[c] >= last:
                return None   # 单位要从大到小（「壹拾壹佰」读不通）
            section += (1 if digit is None else digit) * _CN_UNIT[c]
            digit, last = None, _CN_UNIT[c]
        elif c in "万亿":
            section += digit or 0
            total = (total + section) * (10000 if c == "万" else 100000000)
            section, digit, last = 0, None, 10000
        else:
            return None
    total += section + (digit or 0)
    # 125（123 本机：0575 单据-01 票面「X元零角Y分」）：角位/分位写「零角」「零分」也认（=0）
    m = re.fullmatch(r"零?(?:([零壹贰叁肆伍陆柒捌玖])角)?零?(?:([零壹贰叁肆伍陆柒捌玖])分)?", tail)
    if not m:
        return None
    cents = (_CN_DIG[m.group(1)] * 10 if m.group(1) else 0) + (_CN_DIG[m.group(2)] if m.group(2) else 0)
    value = round(total + cents / 100, 2)
    return value if value > 0 else None


_PAY = ("统筹支付", "个人账户支付", "现金支付")
# 411：不是这三项、但也替病人付了钱的栏目。这些不是 0 就不能用「合计减另外两项」
_OTHER_FUND = r"(?:大病补充保险报销|大额[（(]病[)）]保险报销|其他医保支付|医疗救助|公务员补助|师职补助|医院负担)[:：]?(\d+(?:\.\d{1,2})?)"


def fix_payments(out, text):
    """411：三项支付没读准的，用票面合计对账改过来（新案考试 0851~0859：6 张错的都是这几种）。只改对得上账的，改了记在「金额对账」。"""
    s = "\n".join(re.sub(r"\s", "", ln) for ln in (text or "").splitlines())
    total = out.get("金额合计")
    if any(float(x) > 0 for x in re.findall(_OTHER_FUND, s)):
        out["有其他报销"] = True
    if not total:
        return out
    # 普通电子发票的备注「统筹：0 账户：130.54 现金：50.96」（0851-03）：三个数加起来正好是合计才用
    n = r"[:：](\d+(?:\.\d{1,2})?)\s*"
    m = re.search("统筹" + n + "账户" + n + "现金" + n, s)
    if m and abs(sum(map(float, m.groups())) - total) < 0.011:
        out.update(zip(_PAY, map(float, m.groups())))
        out["金额对账"] = "备注里的统筹、账户、现金"
        return out
    # 老式套打发票字印低了一行（0851-04）：「统筹记帐：/现金支付：」两个栏目挨着，后面第一个数是统筹的。票上另有一个数 = 合计减它，才算对上
    m = re.search(r"统筹记[帐账][:：]?\n现金支付[:：]?\n?(\d+\.\d{1,2})", s)
    if m:
        out.pop("现金支付", None)
        own = [float(x) for x in re.findall(r"(?<![\d.,])(\d+\.\d{2})(?![\d.])", s) if abs(total - float(m.group(1)) - float(x)) <= 0.1]
        if own:
            out.update({"统筹支付": round(total - own[0], 2), "现金支付": own[0], "个人账户支付": 0.0, "金额对账": "套打错行，按栏目顺序和合计对出来的"})
        return out
    # 现金被红章盖住，只读出开头几位（0854-01「2872.44」读成「2」，后面跟着乱字）：应付的数正好以它开头，才换
    pool, acct, cash = (out.get(k) for k in _PAY)
    # 郑大一附院这类票，门诊报的印在下面一行小字里「门诊统筹金：678.96」，正栏的统筹印 0（7013）
    m = re.search(r"门诊统筹金[^\d]{0,6}(\d+\.\d{1,2})", re.sub(r"\s", "", s))
    if m and None not in (out.get("个人账户支付"), out.get("现金支付")) and not out.get("统筹支付") and abs(float(m.group(1)) + out["个人账户支付"] + out["现金支付"] - total) < 0.011:
        out.update({"统筹支付": float(m.group(1)), "金额对账": "统筹印在备注里（门诊统筹金）"})
        return out
    m = re.search(r"现金支付[:：]?\n?(\d+)([^\d.,\n个大其退人账])", s)
    if m and pool is not None and cash == float(m.group(1)) and not out.get("有其他报销"):
        due = round(total - pool - (acct or 0), 2)
        if due > cash and ("%.2f" % due).startswith(m.group(1)):
            out.update({"现金支付": due, "个人账户支付": acct or 0.0, "金额对账": "现金被章盖住只读出开头，按合计减统筹算"})
            return out
    # 417：全自费的票三项该印 0，「现金支付：0」反光认成 1（8776）→ 自费一栏等于合计，钱全是自己掏的
    if pool == 0 and not acct and cash in range(1, 10) and total > 10 and abs((out.get("自费") or 0) - total) < 0.011:
        out.update({"现金支付": total, "金额对账": "自费等于合计，现金栏认错"})
        return out
    # 三项都读到了、加起来却不等于合计：多半是认错一位数字（老发票 19 张不平里 12 张是这样）。拿大写金额当裁判
    pay = {k: out.get(k) for k in _PAY}
    if None in pay.values() or abs(sum(pay.values()) - total) < 0.011 or out.get("有其他报销"):
        return out
    m = re.search(r"大写[)）]?[:：]?\n?([" + _CN_ALL + r"]{2,})", s)
    upper = (cn_upper_amount(m.group(1)) if m else None) or next((v for v in (cn_upper_amount(x) for x in s.split("\n") if len(x) >= 3 and re.fullmatch("[" + _CN_ALL + "]+", x)) if v), None)
    if upper and abs(sum(pay.values()) - upper) < 0.011:
        out.update({"金额合计": upper, "金额对账": "小写合计认错，按大写"})
    elif upper and abs(upper - total) < 0.011:
        fix = []
        for k, v in pay.items():
            want = round(total - sum(pay.values()) + v, 2)
            x, y = "%.2f" % v, "%.2f" % want
            if v > 0 and want > 0 and len(x) == len(y) and sum(c != d for c, d in zip(x, y)) == 1:
                fix.append((k, want))
        if len(fix) > 1:   # 417：两项都说得通时，看哪个数票上别处也印着（预缴、补缴、结算平台那几栏常和现金一样，8776：现金 2829 应是 2629，预缴印着 2629）
            seen = [float(x) for x in re.findall(r"(?<![\d.,])(\d+\.\d{2})(?![\d.])", s)]
            # 418：改完的数哪儿都没印时，倒过来看——现在这个数别处也印着的就没认错（0313：现金和预缴一样，错的是统筹）
            fix = [f for f in fix if f[1] in seen] or [f for f in fix if seen.count(pay[f[0]]) < 2]
        if len(fix) == 1:   # 还是分不清是哪个错，不改
            out.update({fix[0][0]: fix[0][1], "金额对账": "%s认错一位数，按合计（大写小写一致）改" % fix[0][0]})
    return out


def self_pay_cap(r):
    """411：现金或个人账户没读到、或者三项加起来不够合计 → 自付最多可能是 合计 − 统筹；都读全、对得上账的返回 None。"""
    pay = [r.get(k) for k in _PAY]
    if not r.get("金额合计") or (None not in pay and r["金额合计"] - sum(pay) < 0.05):
        return None
    return round(r["金额合计"] - (pay[0] if pay[0] is not None else r.get("统筹推算") or 0), 2)


def fill_payment(out):
    """411：合计和另外两项都读到、只缺一项 → 缺的 = 合计 − 另外两项（0858 三张：个人账户被红章盖住）。所有认字都试完了才调。
    有别的报销（大病、救助…）不算；住院票账户缺、现金又不是 0 时，差出来的钱说不准是现金读错还是账户，不算。"""
    miss = [k for k in _PAY if out.get(k) is None]
    if out.get("类型") != "发票" or not out.get("金额合计") or len(miss) != 1 or miss[0] == "统筹支付" or out.get("有其他报销"):
        return out   # 缺统筹的走原来的「统筹推算」
    left = round(out["金额合计"] - sum(out[k] for k in _PAY if k != miss[0]), 2)
    if left < -0.05 or (miss[0] == "个人账户支付" and left > 0.05 and out["现金支付"] > 0):
        return out
    out[miss[0]] = max(left, 0.0)
    out["金额对账"] = "%s没读到，按合计减另外两项算" % miss[0]
    return out


def invoice_fields(text):
    """发票上抠：号码（查重用）、合计、医院、各支付项。抠不到的不写。"""
    text = thousands(text)
    s = _flat(text)
    out = dict(invoice_amounts(text))   # 140：用原文按行抠，别用压平的 s
    # 「柔据号码」「车据号码」都是 OCR 把「票」认错；121：全电/增值税票的标签是「发票号码」（不带「据」），原来抠不到 → 票号全空、去重时整张被跳过
    m = re.search(r"(?:据|票)号码[:：]?([A-Z]?\d{6,20})", s)
    if m:
        out["发票号码"] = m.group(1)
    elif "发票号码" in s:
        # 121：标签和号码被认成两块、中间夹了别的栏（如「发票号码：开票日期：…」）——全电发票号是 20 位，整页只有一个 20 位数才用
        cands = set(re.findall(r"(?<!\d)(\d{20})(?!\d)", s))
        if len(cands) == 1:
            out["发票号码"] = cands.pop()
    # 299：DSH 297——0694 票面「(小写)」和金额中间夹了个「·」，原来只容冒号/¥，读不到；放宽到中间隔 3 个以内非数字
    m = re.search(r"[（(]?小写[)）]?[^\d大]{0,3}?(\d[\d,]*\.\d{2})", s)
    if m:
        out["金额合计"] = float(m.group(1).replace(",", ""))
    else:
        # 123：票面只有「合计(大写)」没有「(小写)」（119/120/121 本机：0575 单据-01），按大写金额读；读不通的不写
        m = re.search(r"大写[)）]?[:：]?([" + _CN_ALL + r"]{2,})", s)
        v = cn_upper_amount(m.group(1)) if m else None
        if not v:   # 252：OCR 连「大写」标签都没认到（0693 单据-05/06）也按整行大写金额读，同样只认唯一值
            # 124（122 本机：0575 单据-01）：大写标签和大写金额被 OCR 拆到相隔很远的两行——整页只有一个「整行都是大写金额」读得通的值才用，多个不一样就不写
            vals = {cn_upper_amount(x) for x in (re.sub(r"\s", "", ln) for ln in (text or "").splitlines())
                    if len(x) >= 3 and re.fullmatch("[" + _CN_ALL + "]+", x)} - {None}
            v = vals.pop() if len(vals) == 1 else None
        if v:
            out["金额合计"] = v
    if not out.get("金额合计") and all(out.get(k) is not None for k in ("统筹支付", "个人账户支付", "现金支付")):
        # 303：总金额栏读不到（DSH 302：0694 三张），统筹+个人账户+现金三项都读到 → 相加记「金额推算」，只给清单对发票用，不当票面金额
        out["金额推算"] = round(out["统筹支付"] + out["个人账户支付"] + out["现金支付"], 2)
    fix_payments(out, text)
    if out.get("统筹支付") is None and re.search(r"医保.{0,2}型[:：]?(?:普通|全)?自费", re.sub(r"\s", "", s)):
        out["统筹推算"] = 0.0   # 374：票上写着「医保类型：自费」就是医保没报
    elif out.get("统筹支付") is None and out.get("金额合计") and out.get("现金支付") is not None and (
            out.get("个人账户支付") is not None or abs(out["金额合计"] - out["现金支付"]) < 0.05):   # 385：先看是不是自费票；账户也读到了（或现金就是全额）才推（0731：现金 97 误读成 3，自费票推出医保报了 94）
        # 369：用户 12-22「发票上明明有统筹支付，确认的是没有」——那一行常被整行漏认（住院票 78 页漏 20 页）。
        # 合计 − 现金 − 个人账户 = 医保报的（真票验证：两边都读到的基本一致）。只用来看医保报没报，不当票面金额
        left = round(out["金额合计"] - out["现金支付"] - (out.get("个人账户支付") or 0), 2)
        if left > -0.05:
            out["统筹推算"] = max(left, 0.0)
    names = hospitals(s)
    if names:
        out["医院"] = names[0]
    if len(names) > 1:
        out["医院候选"] = names
    items = fee_items(text)
    if items:
        out["费用构成"] = items
    elif any(w in s for w in SMALL_FEES) and not any(k in s.replace("产前检查费", "") for k in FEE_ITEMS if k not in SMALL_FEES):
        out["只收诊费"] = True   # 152：诊察费后面隔「1/项」金额抠不到（0626 单据-02/04），费用构成空就靠这个免清单
    detail = specific_items(text)
    if not detail and not items and re.search("磁卡|就诊卡费|病历本|工本费", s) and not any(k in s for k in FEE_ITEMS if k not in SMALL_FEES):
        detail = ["就诊卡、病历本"]   # 435：看项目是什么，不看钱多少（8778 病历磁卡 1 元）
    total = out.get("金额合计")
    if total and out.get("统筹支付") is None and out.get("个人账户支付") is None:
        # 434：没走医保的票，统筹、账户两栏空着不印 0（0195），卫生院老式统一发票连现金栏都空、只在「结算形式」写着现金（9791、0453）→ 就是全自费，不用反复重读、不报没读全
        if out.get("现金支付") is None and "收费统一发" in s and any(re.sub(r"\s", "", x) in ("现金", "结算形式：现金", "结算形式:现金") for x in (text or "").splitlines()):
            out["现金支付"] = total
        if out.get("现金支付") is not None and abs(out["现金支付"] - total) <= 0.01:
            out["统筹支付"] = out["个人账户支付"] = 0.0
    if not detail and "病预防控" in s and "住院号" not in s:
        detail = ["疾控中心打疫苗"]   # 434：432 按收款单位认，可收款单位常常读不出来（0141 八张票，备注「狂苗」也读成「红苗」）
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
    # 198：只认「狂犬」——外伤打的破伤风免疫球蛋白不算（用户批 0681：头部裂伤被说成猫抓狗咬）
    return bool(re.search("狂犬|狂苗|狂免", _flat(text)))   # 432：票上备注的简写


def accident_cause(text):
    """病历里有没有写受伤经过：返回 交通 / 意外 / 空。交通事故按理要认定书和三方批单，但多半不传，要电话核实。"""
    s = _NOT_ACCIDENT.sub("。", _flat(text))
    if any(k in s for k in _TRAFFIC):
        return "交通"
    if _ACCIDENT.search(s):
        return "意外"
    return ""


def _rule_json(name):
    """规则 目录下的表（重疾证据、单据类型别名…）：同目录 → ../规则 → 跑在拷贝目录时往上找仓库（238/239）。找不到返回 {}。"""
    import json
    from pathlib import Path
    here = Path(__file__).resolve().parent
    sub = Path("工作流") / "01_自动理赔" / "07初审" / "规则" / name
    cands = [here / name, here.parent / "规则" / name]
    for base in [here, *list(here.parents)[:3]]:   # 238：跑在拷贝目录时往上找仓库
        cands += [base / sub, *(p for d in ("*/", "*/*/", "*/*/*/") for p in base.glob(d + sub.as_posix()))]   # 239：仓库可能三层深
    for f in cands:
        if f.is_file():
            return json.loads(f.read_text(encoding="utf-8-sig"))
    return {}


EVIDENCE = _rule_json("重疾证据.json").get("证据关键词") or {}
_ALIAS = _rule_json("单据类型别名.json")


def doc_type_of(said):
    """272：用户在平台写的图片名称 → 规则认的类型（表在 规则\单据类型别名.json，server.js 的 docTypeOf 读同一份）。对不上原样返回。"""
    t = str(said or "").strip()
    if not t or t in (_ALIAS.get("类型") or []):
        return t
    for kind, pattern in _ALIAS.get("别名") or []:
        if re.search(pattern, t):
            return kind
    return t


def evidence(text):
    """237：这页上有哪些重疾证据（心电图、肌钙蛋白、头颅CT…，表在 规则\重疾证据.json）。"""
    s = _flat(text).upper()
    return sorted(k for k, words in EVIDENCE.items() if any(w.upper() in s for w in words))


# 234：病案首页「出院诊断」后面常跟表头（疾病编码、入院病情、治愈好转情况）、费用栏（病理诊断费）——这些不是诊断
_DX_JUNK = re.compile(r"编码|编号|缩码|代码|ICD|费|意见|好转|治愈|情况|入院病情|^[:：]|[:：]$|^[\d\s.:：()（）]+$|^[A-Za-z]\d{2}(\.\d+)?\s*$")   # 235：ICD 编码（D12.600）也不是诊断


def dx_junk(d):
    """467：抠出来的「诊断」其实是病历里的半截话（「以××收住」「患者自发病以来」）、括号开了没关、只有「疾病」两个字 → 不算诊断。"""
    d = re.sub(r"\s", "", str(d or ""))
    if re.match(r"N?STEMI|COPD|T2DM|DVT|AMI(?![A-Za-z])", d):
        return False   # 医生常写的英文缩写病名
    return bool(re.search(r"收住|收入(?:院|我科|住院)|自?发病以?来|伤后神志|专用章|病区|转科|就诊时间|^时间[:：]", d)) or len(re.findall(r"[\u4e00-\u9fa5]", d)) < 2 or d in ("疾病", "诊断", "病情") \
        or (re.match(r"[（(]", d) is not None and not re.search(r"[）)]", d))


def diagnosis(text):
    """233：病历里的诊断（出院诊断 > 主要诊断 > 入院诊断 > 诊断），取标签后面一段（去掉序号），给重疾按病种查材料用。"""
    lines = [l.strip() for l in str(text or "").splitlines()]
    for label in ("出院诊断", "主要诊断", "入院诊断", "临床诊断", "诊断"):
        for i, l in enumerate(lines):
            m = re.search(label + r"\s*[:：]?\s*(.*)", l)
            if not m:
                continue
            body = m.group(1).strip()
            if len(body) < 2 and i + 1 < len(lines):   # 标签单独一行，诊断在下一行
                body = lines[i + 1]
            body = re.sub(r"^[0-9一二三四五六七八九十]+[\.、．]\s*", "", body)
            if len(body) >= 2 and not body.startswith(("证明", "书")) and not _DX_JUNK.search(body) and not dx_junk(body):
                return body[:60]
    return ""


_IDW = (7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2)


def _id_ok(n):
    n = str(n).upper()
    return len(n) == 18 and n[:17].isdigit() and "10X98765432"[sum(int(a) * w for a, w in zip(n[:17], _IDW)) % 11] == n[17]


def hukou_people(text):
    """259：户口本这页上登记的人——身份证号（过校验的）和出生日期。关系证明要看户口本上到底有没有被保人，不能只数页数。"""
    flat = _flat(text)
    ids = sorted({m.upper() for m in re.findall(r"(?<!\d)\d{17}[\dXx](?![\dXx])", flat) if _id_ok(m)})
    # 260：出生日期也认 2016.01.01 / 2016-1-1 / 20160101（只认「出生」后面紧跟的，别把登记日期当成）
    births = sorted({"%s-%02d-%02d" % (y, int(m), int(d)) for y, m, d in re.findall(r"出生(?:日期|时间)?[:：]?(\d{4})[年.\-/]?(\d{1,2})[月.\-/]?(\d{1,2})日?", flat)
                     if 1 <= int(m) <= 12 and 1 <= int(d) <= 31})
    births = sorted(set(births) | {"%s-%s-%s" % (i[6:10], i[10:12], i[12:14]) for i in ids})
    # 262：号码常只读出前 14~17 位（0721 登记卡：读出前 14 位就断了）——前 6 位地区、接着 8 位就是出生日期，照样能认出这个人
    births = sorted(set(births) | {_id_birth(r) for r in id_runs(text) if _id_birth(r)})
    return ids, births


def _id_birth(run):
    """262：号码串（全的或只读出前 14 位以上）里的出生日期，不像日期就空。"""
    if len(run) < 14:
        return ""
    y, m, d = int(run[6:10]), int(run[10:12]), int(run[12:14])
    return "%04d-%02d-%02d" % (y, m, d) if 1900 <= y <= 2100 and 1 <= m <= 12 and 1 <= d <= 31 else ""


def birth_names(text):
    """266：出生证明上的人名（新生儿、母亲、父亲）——用户批 0728「出生证明上要看被保人的名字以及申请人的名字在不在上面」。"""
    flat = _flat(text)
    return sorted({m for m in re.findall(r"(?:新生儿|母亲|父亲)?姓名[:：]?([\u4e00-\u9fa5]{2,4}?)(?=性别|出生|年龄|国籍|民族|身份|证件|健康|$|[^\u4e00-\u9fa5])", flat)})


_REL = r"户主|妻子?|丈夫|夫|配偶|[长次三四五六]?[子女]|儿子|女儿|外?孙子|外?孙女|养子|养女|继子|继女|儿媳|女婿|父亲|母亲|[兄弟姐妹]"
_CHILD_REL = re.compile(r"^([长次三四五六]?[子女]|儿子|女儿|养子|养女|继子|继女)$")


def hukou_relation(text):
    """278：户口本这页的人跟户主是啥关系（户主、妻、长女、孙子…），读不出返回空串。
    282：登记卡是表格，OCR 常把「户主或与户主关系」标签和「长女」分到不挨着的两行（DSH 279：0724 五页一个都没读出）——
    标签后面紧跟的没有，就找单独成一行的关系词（两个字以上的，单个「女」「子」可能是性别栏，不算）。"""
    m = re.search(r"与户主关系[:：]?(" + _REL + ")", _flat(text))
    if m:
        return m.group(1)
    # 286：原来要先见到「户主」二字才找——DSH 283：0724 缩图下「户主或与户主关系」被认成「户户/主主/或关」，「户主」没了、「长女」还在。
    # 这个函数只给户口本页用（影像识别 page_record 里 kind == 户口本 才调），不用再拿「户主」把关
    for ln in (text or "").splitlines():
        t = re.sub(r"\s", "", ln)
        if len(t) >= 2 and re.fullmatch("(" + _REL + ")", t):
            return t
    return ""


def is_child_relation(rel):
    """278：长女、次子、女儿这类——这人在户口本上是户主的子女（用户批 0724：申请人那页写长女 = 申请人在她父母的户上）。"""
    return bool(_CHILD_REL.match(str(rel or "")))


def hanzi_only(text, limit=800):
    """278：只留汉字（出生证明上核名字用，存本机私有目录，不进 git）。"""
    return "".join(re.findall(r"[\u4e00-\u9fa5]", str(text or "")))[:limit]


def name_in_text(name, text):
    """278：这个名字在不在这段字里——一样，或三个字以上的名字认错一个字也算（0728 出生证明名字按「姓名：XXX」抠一个都没抠到，改成拿已知名字去字里找）。"""
    name, text = str(name or "").strip(), str(text or "")
    if len(name) < 2:
        return False
    if name in text:
        return True
    return len(name) >= 3 and any(same_name(name, text[i:i + len(name)]) for i in range(len(text) - len(name) + 1))


def same_name(a, b):
    """266：两个名字算不算同一个人：一样，或者一样长、最多认错一个字（OCR 常把一个字认错）。"""
    a, b = str(a or "").strip(), str(b or "").strip()
    return len(a) >= 2 and len(a) == len(b) and sum(x != y for x, y in zip(a, b)) <= (1 if len(a) >= 3 else 0)


def hukou_card(text):
    """260：这页是不是户口本里登记人的那种页（常住人口登记卡）——封面、户主页、注意事项页本来就没有人，不算「没读出来」。"""
    return bool(re.search(r"常住人口登记卡|与户主关系|公民身份(?:证件)?号码", _flat(text)))


def id_runs(text):
    """260：页上所有像身份证号的串（不过校验）——OCR 常错一两位，校验不过，但跟被保人号码比还能认出来。
    262：只读出前 14~17 位的也收（0721：18 位只读出 14 位，规则当成这页没人）。"""
    return sorted({m.upper() for m in re.findall(r"(?<![\dXx])\d{14,17}[\dXx]?(?![\dXx])", _flat(text))})


def near_id(run, pid, most=2):
    """260：号码串 run 跟 18 位号码 pid 算不算同一个人：全 18 位最多差 most 位（OCR 认错一两位）；
    262：只读出前 14~17 位的，按读出的位数比、最多差 1 位。关系证明（规则引擎）也用这一个，别再各写一份。"""
    run, pid = str(run or "").upper(), str(pid or "").upper()
    if len(pid) != 18 or not 14 <= len(run) <= 18:
        return False
    return sum(x != y for x, y in zip(run, pid)) <= (most if len(run) == 18 else 1)


def grandchild_on_hukou(text):
    """户口本被保人页写的是孙子/孙女/外孙这一辈：按理要出生证明，实际补情况说明。"""
    s = _flat(text)
    # 065：「与户主关系」那一栏常常只认出一个「孙」字
    # 102：关系栏的值常和「户主或与户主关系」隔开好几栏，只剩单独一行「孙」/「外孙」
    return bool(re.search(r"(外?孙子|外?孙女|孙媳|外孙)", s) or re.search(r"户主关系[:：]?外?孙", s)
                or re.search(r"(?m)^\s*外?孙\s*$", text or ""))


_CN_DIGIT = {c: i for i, c in enumerate("零一二三四五六七八九十")}


def _marker_text(text):
    """357：页码换成统一写法再认——页字认成 頁/贞/贝/负、全角斜杠、第二页/共三页、第2/3页、页码：2/3、第2页总3页、总页数3当前页2。
    用户 12-22：审清单先读页码，住院清单一般 2~3 页，总有一张印着总页数。"""
    t = re.sub(r"[／∕]", "/", text or "")
    t = re.sub(r"([第共总]\s*(?:\d{1,2}|[一二三四五六七八九十])\s*)[頁贞貞贝貝负]", r"\1页", t)
    t = re.sub(r"([第共总]\s*)([一二三四五六七八九十])(\s*页)", lambda m: m.group(1) + str(_CN_DIGIT[m.group(2)]) + m.group(3), t)
    ok = lambda a, b: 1 <= int(a) <= int(b) <= 50
    fix = lambda m: "第%s页共%s页" % m.groups() if ok(*m.groups()) else m.group(0)
    t = re.sub(r"第\s*(\d{1,2})\s*/\s*(\d{1,2})\s*页", fix, t)
    t = re.sub(r"(?:页码|页次|页数|页号|当前页)\s*[:：]?\s*(\d{1,2})\s*/\s*(\d{1,2})(?!\d|/)", fix, t)
    t = re.sub(r"第\s*(\d{1,2})\s*页\s*[,，/(（]?\s*总?\s*(?:页数)?\s*[:：]?\s*(\d{1,2})\s*页", fix, t)
    t = re.sub(r"总页数\s*[:：]?\s*(\d{1,2})\D{0,4}当前页\s*[:：]?\s*(\d{1,2})(?!\d)", lambda m: "第%s页共%s页" % (m.group(2), m.group(1)) if ok(m.group(2), m.group(1)) else m.group(0), t)
    return re.sub(r"(?m)^\s*(\d{1,2})\s*/\s*(\d{1,2})\s*页\s*$", fix, t)


def page_marker(text):
    text = _marker_text(text)
    flat = _flat(text)
    # 315：一页上读出两个不一样的页码 = 拍进了压着/垫着的另一张纸（0763 单据-03 顶上露出上一张的页脚「第1页」；0720 单据-02 底下露出
    # 下一张的页眉「第2页」）——分不清哪个是自己的，不认（宁可没页码，也别把第1页当第2页、再被当成重复删掉）
    ms = {m.groups() for m in re.finditer(r"第\s*(\d+)\s*页.{0,6}?共\s*(\d+)\s*页", flat)}
    if len(ms) > 1:
        return ""
    if ms:
        return "第%s页/共%s页" % ms.pop()
    # 131：不少清单/病历页脚印成「共3页 第1页」（共在前），以前认不出页码 → 统一成「第X页/共Y页」；第X页大于共Y页的当认错不写
    m = re.search(r"共\s*(\d+)\s*页.{0,6}?第\s*(\d+)\s*页", flat)
    if m and 1 <= int(m.group(2)) <= int(m.group(1)):
        return "第%s页/共%s页" % (m.group(2), m.group(1))
    # 315：英文页码「Page 2 of 3」（主脑看图：0677 住院清单三页都是这么印的，原来读不出页码，接续页靠猜）
    m = re.search(r"Page\s*(\d{1,2})\s*of\s*(\d{1,2})(?!\d)", text or "", re.I)   # 用原文：去掉空格后页码和后面的数粘在一起（0677「Page 3 of 3 11…」）
    if m and 1 <= int(m.group(1)) <= int(m.group(2)):
        return "第%s页/共%s页" % m.groups()
    # 315：页脚只印「第2页」、没有「共N页」（主脑看图：0718 住院病人费用总清单两页），这一行单独就这几个字才算（正文里提到的不算）
    for ln in (text or "").splitlines()[::-1]:
        m = re.fullmatch(r"\s*[-—]?\s*第\s*(\d{1,2})\s*页\s*[-—]?\s*", ln)
        if m and 1 <= int(m.group(1)) <= 50:
            return "第%s页" % m.group(1)
    # 315：页脚单独一行「1/2」「2/2」（主脑看图：0748、0701 宜阳白杨分院病人费用明细），只看最后 8 行
    for ln in (text or "").splitlines()[-8:][::-1]:
        m = re.fullmatch(r"\s*(\d{1,2})\s*/\s*(\d{1,2})\s*", ln)
        if m and 1 <= int(m.group(1)) <= int(m.group(2)) <= 20 and int(m.group(2)) >= 2:
            return "第%s页/共%s页" % m.groups()
    return ""


def selftest():
    invoice = "医疗住院收费票据\n票据代码：410000\n柔据号码：0012345678\n金额合计(大写)壹仟元整\n(小写)1000.00\n现全支付：300.00 个人际户支册：0\n医保统芳基全支付：700.00\n自费：0\n按比例自付：120.50\n收款单位(章)：某县人民医院"
    no_title = "某某\n现金支付：50.00\n个人账户支付：0\n医保统筹基金支付：80.00"
    settle = "门诊费用结算单\n先行自付：12.00\n个人支付总额：300.00"
    checks = [
        ("290：页上最大的几个金额（日期不算，按位置读的合计也进）", page_amounts("日期 2026.12.08\n西药 12.00 36.00\n检查 50.00\n合计 86.00", [1012.02]) == [1012.02, 86.0, 50.0]),
        ("260：户口本出生日期写成 2016.01.01 / 20160101 也认", hukou_people("出生日期2016.01.01")[1] == ["2016-01-01"] and hukou_people("出生 20160101")[1] == ["2016-01-01"] and hukou_people("登记日期 2020.05.05")[1] == []),
        ("278：户口本关系读出来、子女类认得出", hukou_relation("常住人口登记卡 姓名某某 户主或与户主关系长女 曾用名") == "长女" and is_child_relation("长女") and is_child_relation("子") and not is_child_relation("户主") and not is_child_relation("妻") and not is_child_relation("孙女")),
        ("282/286：关系词和标签分在两行、标签被认散（户户/主主/或关）也认；单个「女」不算", hukou_relation("常住人口登记卡\n户主或与户主关系\n姓名 某某\n长女\n性别\n女") == "长女" and hukou_relation("户户\n主主\n或关\n登记日期\n长女\n人号") == "长女" and hukou_relation("户主或与户主关系\n性别\n女") == ""),
        ("278：拿已知名字去出生证明字里找（认错一个字也算）", name_in_text("王小明", hanzi_only("出生医学证明 新生儿 王小明 男 2016年")) and name_in_text("王小明", "新生儿王小名男") and not name_in_text("王小明", "新生儿李小红男") and not name_in_text("王明", "新生儿王名男")),
        ("266：出生证明读出新生儿/母亲/父亲名字", birth_names("出生医学证明 新生儿姓名王小明性别男 出生时间2016年1月1日 母亲姓名李红年龄30 父亲姓名王大伟年龄32") == ["李红", "王大伟", "王小明"]),
        ("266：名字认错一个字算同一人，两个字的名字要全对", same_name("王小明", "王小名") and not same_name("王明", "王名") and not same_name("王小明", "李小红")),
        ("260：登记卡页认得出，户主页不算", hukou_card("常住人口登记卡 姓名") and not hukou_card("居民户口簿 户别 户主姓名 住址")),
        ("262：号码只读出前 14 位也收、能取出生日期", id_runs("公民身份号码41032520230315") == ["41032520230315"] and hukou_people("常住人口登记卡 公民身份号码41032520230315")[1] == ["2023-03-15"] and id_runs("户号 410325001") == []),
        ("260：号码差两位算同一个，差三位不算；262：读不全的按位比差 1 位", near_id("11010520160101123X", "11010520160101128X") and near_id("11010520160101123X", "11010520160701128X") and not near_id("11010520160101123X", "11010520170701128X") and near_id("11010520160101", "11010520160101128X") and not near_id("11010520170102", "11010520160101128X")),
        ("259：户口本页读出人（号码过校验、出生日期）", hukou_people("常住人口登记卡 姓名 某某 出生日期 2016年1月1日 公民身份号码 11010520160101123X")[1] == ["2016-01-01"]),
        ("266：心电图页没认出「心电图」三字、只有 bpm+心率 → 检查报告，不抢成住院病历", classify("打印时间：2026-12-01\n住院号 123 床号 5\n心率:72bpm(60-100)\n报告") == "检查报告" and classify("住院号 123 床号 5 病程记录 心率 80次/分") == "住院病历"),
        ("272：心电图+刻度 排在住院病历前；病程写心电图 QRS 不抢", classify("住院号 123 床号 5\n心电图\n25mm/s 10mm/mV") == "检查报告" and classify("住院号 123 床号 5 病程记录 心电图示 QRS 正常") == "住院病历"),
        ("266：病案首页第二页（手术及操作+麻醉方式+费用）不当费用清单", classify("手术及操作医师 麻醉方式 麻醉医师\n住院费用(元) 总费用 项目 数量 单价 费用清单") == "病案首页"),
        ("266：入院病史采集表算入院记录（正文、标题）", classify("某某医院 入院病史采集表 姓名 住院号") == "入院记录" and title_type(["入院病史采集表"]) == "入院记录"),
        ("268：发票清单按证据条数判——标题糊了的发票（票据代码+交款人+票号）是发票", invoice_or_list("某某医院 票据代码 41060123 交款人 某某 票据号码 0012345678 合计 100.00")[0] == "发票"),
        ("268：清单末页带支付小计也是清单", invoice_or_list("项目名称 规格 单价 数量 金额\n第2页/共2页\n统筹基金支付 800.00 个人账户支付 100.00 现金支付 334.56")[0] == "费用清单"),
        ("268：二维码+收款单位是发票", invoice_or_list("收款单位 某某医院 合计 12.00", qr="https://x/EivcCheckH5?ivcno=1")[0] == "发票"),
        ("268：证据不够拿不准", invoice_or_list("某某医院 合计 100.00")[0] == ""),
        ("277：疫苗接种证明/接种计划/知情告知书当费用清单（用户批 0734）", classify("接种证明 姓名某某 在某某疾病预防控制中心预防接种门诊接种狂犬疫苗5支，单价100共500元") == "费用清单"
         and classify("人用狂犬病疫苗和抗狂犬病免疫球蛋白接种知情告知书 本人已阅读 签字") == "费用清单" and title_type(["狂犬疫苗接种计划"]) == "费用清单"
         and classify("门诊病历 主诉 狗咬伤 处理 清创 建议接种狂犬疫苗") != "费用清单"),
        ("361：病案首页的户口地址/联系人关系不当户口本；真户口本照认", title_type(["户口地址河南省某县某路"]) != "户口本" and title_type(["居民户口簿"]) == "户口本"
         and classify("医疗付费方式 姓名 某某 户主地址 某县 关系 配偶 出院诊断 某病") != "户口本" and classify("户别 户主姓名 某某 户号 与户主关系 子") == "户口本"),
        ("357：各种写法的页码都认；日期、比例不当页码", [page_marker("清单\n12.00\n" + x) for x in ("页码：1/3", "第2/3页", "第二页 共三页", "第2贞 共3贝", "第2页，总3页",
            "总页数：3 当前页：2", "1/3页", "页次:2／3", "第 2 页 / 3 页", "2026/12/22", "剂量 1/2 片", "页码：5/3")]
         == ["第1页/共3页"] + ["第2页/共3页"] * 5 + ["第1页/共3页", "第2页/共3页", "第2页/共3页", "", "", ""]),
        ("349/352：只有小计没有票头的不算发票",
         classify("合计 5000.00\n统筹支付：3000.00\n个人账户：200.00\n现金支付：800.00\n第2页 共2页") != "发票"
         and classify("票据代码 41060122 交款人 某某\n统筹支付：3000.00\n个人账户：200.00\n现金支付：800.00") == "发票"
         and classify("总金额 5000.00\n统筹支付：3000.00\n个人账户：200.00\n现金支付：800.00") != "发票"),
        ("348：沟通记录不算入院记录、病历页里的户主/关系不算户口本", classify("住院号 9 初步诊断 某病 体格检查 正常 医患沟通记录") != "入院记录"
         and classify("住院号 9 主诉 腹痛 体格检查 正常 户主 关系 委托") != "户口本" and classify("常住人口登记卡 户主 关系") == "户口本"),
        ("345：体温单/心电图/病案首页栏目/出院几样/入院记录后页/清单里的成像", classify("住院号 9 床号 3 体温 脉搏 呼吸 血压 住院天数 1 2 3") == "检查报告"
         and classify("住院号 9 床号 3 QRS:98ms P-R:168ms 打印时间") == "检查报告"
         and classify("姓名 某某 入院途径 门诊 离院方式 医嘱离院 血型 A 损伤、中毒的外部原因 病理诊断 病理号 入院记录") == "病案首页"
         and classify("住院号 9 床号 3 出院诊断 某病 出院医嘱 休息 查体 正常") == "出院小结"
         and classify("住院号 9 体格检查 正常 辅助检查 胸部CT 初步诊断 肺炎 委托") == "入院记录"
         and classify("项目名称 数量 金额 X线摄影成像 1 50.00 计算机体层成像（CT）平扫 1 200.00 化验费") != "检查报告"),
        ("339：沟通记录算住院病历、临时医鹏单算医嘱单、高值耗材粘贴单", title_type(["医患（或家属）沟通记录"]) == "住院病历" and title_type(["临时医鹏单"]) == "医嘱单"
         and title_type(["高值耗材粘贴单"]) == "高值耗材粘贴单"),
        ("338：住院证/入院证是一类（用户批注 9 页），出院证还是出院小结", title_type(["XX医院住院证"]) == "住院证" and doc_type_of("入院证") == "住院证"
         and doc_type_of("住院证") == "住院证" and title_type(["出院证"]) == "出院证"),
        ("352：出院证单独一类；出院证和诊断证明书在一页 → 诊断证明", title_type(["某医院出院证"]) == "出院证" and title_type(["出院证明"]) == "出院证" and title_type(["出院记录"]) == "出院小结"
         and title_type(["某医院出院证", "诊断证明书"]) == "诊断证明" and doc_type_of("出院证") == "出院证"),
        ("272：用户写的名称换算成类型（和平台同一张表）", [doc_type_of(x) for x in ("出院证", "诊断证明书", "户口本1", "费用清单1-2", "入院病史采集表1", "心电图", "体温单", "病理报告", "发票1", "随便写")]
         == ["出院证", "诊断证明", "户口本", "费用清单", "入院记录", "检查报告", "检查报告", "病理报告", "发票", "随便写"]),
        ("271：抬头「收费票据」就是发票（别的证据认糊了也算）；电子票据明细页（清单表头+一行行金额）还是清单", invoice_or_list("河南省医疗住院收费票据（电子） 合计 100.00")[0] == "发票"
         and invoice_or_list("河南省医疗住院收费票据（电子）明细 票据号码 0012345678\n项目名称 规格 单价 数量 金额\n头孢 0.25g 12.00 片 3 36.00\n葡萄糖 250ml 5.00 瓶 2 10.00\n氯化钠 100ml 4.50 瓶 2 9.00\n输液器 1套 3.00 套 2 6.00")[0] == "费用清单"),
        ("281：手术记录（只有病案号）算住院病历", classify("某市中医院 姓名 科室 心血管病三科 病案号 123 冠状动脉介入诊疗术手术记录 手术日期 手术医生 术前诊断") == "住院病历"
         and classify("出院记录 入院诊断 出院诊断 住院号 1") == "出院小结"),
        ("280：合计是整数（合计：97）也读", list_totals("项目 金额\n合计：97\n操作员 某某") == [97.0] and list_totals("合计：123.45") == [123.45]),
        ("279：小计（同行或下一行）", list_subtotals("西药\n小计：\n12.50\n检查 小计 100.00\n合计") == [12.5, 100.0]),
        ("271：清单页（明细页）上印的票号读出来，按票号对发票", list_invoice_no("医疗收费票据明细 票据号码：0012345678 项目名称 规格 单价 数量") == "0012345678" and list_invoice_no("项目名称 规格 单价 数量") == ""),
        ("267：清单最后一页带统筹/个人账户/现金小计、有规格单价表头、没票头 → 清单不是发票", classify("某某医院出院病人费用清单\n国家编码 项目名称 规格 单价 数量 金额\n合计 1234.56\n统筹基金支付 800.00\n个人账户支付 100.00\n现金支付 334.56") == "费用清单"
         and classify("住院收费票据 票据代码 123 交款人 某某 统筹基金支付 800.00 个人账户支付 100.00 现金支付 334.56 合计 1234.56") == "发票"),
        ("267：没标题的清单页带医疗收费字样不被发票规则抢", classify("某某医院 医疗收费 项目名称 规格 单价 数量 金额 西药费 12.00 合计 100.00") == "费用清单"),
        ("259：处方笺（正文、标题）", classify("某某医院 处方笺 费别 自费 处方编号 123 Rp 狂犬疫苗") == "处方笺" and title_type(["某某医院处方笺"]) == "处方笺"),
        ("255：心电图打印页（只有心电图+刻度）认成检查报告", classify("用药\n往病史\n2026年11月30日\n10mmV\n70 bpm\n心电图") == "检查报告"),
        ("253：标题是微信支付电子凭证 → 支付凭证", title_type(["车门未锁", "微信支付电子凭证"]) == "支付凭证"),
        ("309：标题带结算、像单据标题 → 医保结算单（出院结算凭证）", title_type(["某某骨伤医院出院结算凭证"]) == "医保结算单"),
        ("309：最上面几行里的标题也算（宣传字更大时）", head_titles(["豫健护理到家", "某市第一人民医院出院证", "住院号：123", "姓名某某 诊断：急性上呼吸道感染"]) == ["某市第一人民医院出院证"]),
        ("315：纸的指纹（日期+门诊号）", doc_fingerprint("门诊号:100001 打印日期:2026-11-27 合计 8") == ["20261127", "门诊:100001"]),
        ("315：支付凭证交易单号", trade_id("微信支付 交易单号 4200000000202600000000000001 商户单号 X1") == "4200000000202600000000000001"),
        ("315：页脚单独一行「第2页」", page_marker("合计 3629.49\n第2页") == "第2页" and page_marker("详见第2页说明") == ""),
        ("315：肺功能报告=检查报告、麻醉记录单=住院病历", title_type(["肺功能报告"]) == "检查报告" and title_type(["麻醉记录单"]) == "住院病历"),
        ("315：血压测量值明细表不是清单", title_type(["血压测量值明细表"]) == "检查报告" and title_type(["病人费用明细"]) == "费用清单"
         and title_type(["出院病人记账项目明细"]) == "费用清单" and title_type(["患者费用明细单"]) == "费用清单"),
        ("315：全电发票有表头也算发票", invoice_or_list("电子发票（普通发票）\n发票号码：26410000000000000001\n项目名称 规格型号 单位 数量 单价 金额\n检查费 1 233.00 233.00\n化验 2 12.00 24.00\n药 3 1.50 4.50\n价税合计（大写）（小写）¥233.00")[0] == "发票"),
        ("315：清单流水编号", sheet_serial("天津市医疗机构住院费用清单\nN9F1234501\n医院名称") == 1234501 and sheet_serial("住院号：9900000001") is None),
        ("315：一页读出两个不同页码（拍进了别的纸）→ 不认", page_marker("第1页，共2页 打印日期\n宜阳县中医院患者费用汇总\n合计 3373.31\n第2页，共2页") == ""
         and page_marker("第2页 共3页\n合计\n第2页/共3页") == "第2页/共3页"),
        ("315：Page 3 of 3 后面紧跟数字", page_marker("Page 3 of 3 11277.32") == "第3页/共3页"),
        ("315：页脚单独一行 1/2", page_marker("合计 2317.12\n2/2\n打印时间：2026-12-10") == "第2页/共2页" and page_marker("年龄 6 3/12岁") == ""),
        ("319：票据明细页（项目编码+一行行金额、没数量列）不当发票", invoice_or_list("河南省\n票据号码：9999999999\n校验码：abc123\n项目编码 项目名称 单价 金额\n250300001 CT平扫 120.00 120.00 次\n250300002 CT平扫-薄层扫描 60.00 60.00 次\n非药品项目 胶片 15.00 30.00 张")[0] == "费用清单"),
        ("317：「票据号码：…」这种字段行不算标题", title_type(["河南省", "票据号码：9999999999", "门诊清单"]) == "费用清单"
         and title_type(["票据号码：9999999999"]) == ""),
        ("315：英文页码 Page 2 of 3", page_marker("医保病人住院费用清单 Page 2 of 3") == "第2页/共3页"),
        ("315：标题夹括号注（疾病（住院）证明）", title_type(["某医院", "疾病（住院）证明"]) == "诊断证明"),
        ("315：费用总额下一格是整数", list_totals("门诊结算清单\n费用总额\n21\n项目 规格 价格 数量") == [21.0]),
        ("315：费用合计同一行整数", list_totals("费用合计：971") == [971.0]),
        ("304：统一收据 → 支付凭证（不算发票）", title_type(["河南省统一收据"]) == "支付凭证" and classify_why("河南省统一收据\n交款人某某\n收款单位某医院\n复印费 陆拾元")[0] == "支付凭证"),
        ("252：没有「大写」标签、繁体貳也能读大写金额", invoice_fields("河南省医疗门诊收费票据（电子）\n1\n元\n叁佰贰拾貳元整\n预缴金额：").get("金额合计") == 322.0),
        ("233：出院诊断取标签后面", diagnosis("出院诊断：1.冠心病 急性前壁心肌梗死") == "冠心病 急性前壁心肌梗死"),
        ("233：标签单独一行取下一行", diagnosis("入院诊断\n肺恶性肿瘤") == "肺恶性肿瘤"),
        ("233：诊断证明书标题不当诊断", diagnosis("诊断证明书") == ""),
        ("234：病案首页表头/费用栏不当诊断，取后面真正的诊断", diagnosis("出院诊断 疾病编码\n类：(5)病理诊断费：0.00\n出院诊断：急性出血坏死性胰腺炎") == "急性出血坏死性胰腺炎"),
        ("234：诊断证明「意见：」不当诊断", diagnosis("诊断意见：") == ""),
        ("235：ICD 编码不当诊断", diagnosis("出院诊断 D12.600") == ""),
        ("237：化验单认出肌钙蛋白、心电图", evidence("心电图诊断：窦性心律 ST段抬高\n高敏肌钙蛋白I hs-cTnI 2.3") == ["心电图", "肌钙蛋白/心肌酶"]),
        ("发票：错字标签也能抠金额", invoice_amounts(invoice) == {"现金支付": 300.0, "个人账户支付": 0.0, "统筹支付": 700.0, "自费": 0.0, "按比例自付": 120.5}),
        ("发票：号码、小写合计、医院", invoice_fields(invoice).get("发票号码") == "0012345678" and invoice_fields(invoice).get("金额合计") == 1000.0 and invoice_fields(invoice).get("医院") == "某县人民医院"),
        ("标题扫糊的发票靠字段认", classify(no_title) == "发票"),
        ("467 半截话、只有「疾病」、括号没关的不是诊断；真诊断留着", [dx_junk(x) for x in ("收住", "以「某病」收入我科", "（皮肤", "疾病", "2026-01-02 09:00", "混合痔", "（左）股骨骨折", "肺炎；2.高血压病")] == [True] * 5 + [False] * 3),
        ("467 医保页面截图不是清单；「病理标本处理费」不是病理报告", classify("医疗健康·我的医疗保障 参保状态 正常参保 使用记录 缴费记录 某某医院 总费用 100.00元 现金支付 50.00元 基金支付 50.00元 个账支付 0.00元") == "支付凭证" and title_type(["病理标本处理费（组"]) == "" and title_type(["某某医院病理报告单"]) == "病理报告"),
        ("467 合计认错一个数：各项费用、付款加起来一样才改", [fees_total(dict({"类型": "发票", "金额合计": 78.0, "现金支付": 76.0, "费用构成": {"其他门诊费": 76.0}}, **x))["金额合计"] for x in ({}, {"现金支付": 78.0}, {"费用构成": {"其他门诊费": 70.0}}, {"有其他报销": True})] == [76.0, 78.0, 78.0, 78.0]),
        ("454 没盖章的结算单：发票报销金额对得上才删；有章、章存疑、发票没报、金额对不上、门诊的、带明细的都不删", [len(unsealed([dict({"图片": "a", "类型": "医保结算单", "类型依据": "标题", "标题": "住院结算单", "红章": False, "清单合计": [500.5]}, **x),
            dict({"图片": "b", "类型": "发票", "住院": True, "统筹支付": 500.5, "金额合计": 900.0}, **y)])) for x, y in (({}, {}), ({"红章": True}, {}), ({"红章": None}, {}), ({"章存疑": True}, {}), ({}, {"统筹支付": 0.0}), ({}, {"统筹支付": 500.0}),
            ({}, {"金额自检": "凑不上"}), ({"标题": "门诊结算单"}, {}), ({"清单表头": True}, {}))] == [1] + [0] * 8),
        ("436：整数金额、合计两个字被章盖住 → 前面加起来等于最后一个；对不上、有小数的不猜", [whole_total(t.split()) for t in ("名称 数量 金额 甲 1 52 乙 1 28 80 10329", "名称 金额 52 28 90", "名称 金额 52.00 28 80", "52 28 80")] == [[80.0], [], [], []]),
        ("143：清单合计取合计行金额", list_totals("项目 数量 金额\n西药 2 10.00\n合计 3 411.00") == [411.0]),
        ("143：合计在行尾、金额在下一行；小计不算", list_totals("小计 10.00\n合计：\n411.00") == [411.0]),
        ("143：日期不当金额", list_totals("合计 411.00 打印日期 2026.12.08") == [411.0]),
        ("152：合计和右列粘成一串取开头那个（0626）", list_totals("合计：1234.5678.90\n678.90\n12345") == [1234.56]),
        ("152：没项目金额的诊察费小票标只收诊费（0626）", invoice_fields("医疗门诊收费票据\n项目名称\n诊察费\n1/项\n金额\n15.00\n(小写)15.00").get("只收诊费") is True),
        ("452 卫生院「其他门诊费」当诊查费看", invoice_fields("医疗门诊收费票据\n项目名称\n金额（元）\n其他门诊费\n10.00\n(小写)：10.00").get("费用构成") == {"其他门诊费": 10.0}
         and invoice_fields("医疗门诊收费票据\n其他门诊费\n项目名称\n金额（元）\n备注\n5.00\n(小写)：5.00").get("只收诊费") is True),
        ("365：数量印成「1/1」也抠得到金额；票底固定的「产前检查费」不算检查费", fee_items("诊察费\n1/1\n12.00\n产前检查费：0.00") == {"诊察费": 12.0}
         and invoice_fields("项目名称\n诊察费\n1/1\n金额\n产前检查费：\n(小写)12.00").get("只收诊费") is True),
        ("366：清单页见得到哪些费用大类", list_categories("西药费 小计 静脉输液 血常规检验 床位费（三人间）") == ["西药费", "化验费", "治疗费", "床位费"]),
        ("152：有检查费的不标只收诊费", "只收诊费" not in invoice_fields("项目名称\n诊察费\n1/项\n检查费\n1/项\n(小写)75.00")),
        ("143：一页两份清单两个合计", list_totals("合计 120.50\n门诊收费清单\n合计 80.00") == [120.5, 80.0]),
        ("140：个人账户 0 后面一行是流水号，不粘成大数（139 0617）", invoice_amounts("个人账户支付：0\n2006123\n现金支付：12.00") == {"个人账户支付": 0.0, "现金支付": 12.0}),
        ("140：标签在行尾、金额在下一行仍能抠", invoice_amounts("个人账户支付：\n35.50") == {"个人账户支付": 35.5}),
        ("140：invoice_fields 也不跨行粘", invoice_fields("医疗门诊收费票据\n现金支付：12.00\n个人账户支付：0\n1234567\n统筹基金支付：5.00").get("个人账户支付") == 0.0),
        ("369：统筹那行漏认 → 合计−现金−账户推出来；自费票推出 0；没读到现金就不推",
         [invoice_fields(t).get("统筹推算") for t in ("(小写)1000.00\n现金支付：300.00\n个人账户支付：0", "(小写)600.20\n现金支付：600.2", "(小写)600.20\n个人账户支付：0")] == [700.0, 0.0, None]),
        ("369：「优筹基金支付」「基本统筹」「现金生付」「1000,47」都读得对",
         invoice_amounts("热保优筹基金支付：3000.10\n现金生付：1000,47") == {"统筹支付": 3000.10, "现金支付": 1000.47} and invoice_amounts("基本统筹2000.50按比例自付500.00")["统筹支付"] == 2000.50),
        ("374：电子钱包认成「电子现包」不当现金；22，45 是 22.45；普通发票备注里的统筹、账户读得到",
         invoice_amounts("电子现包支付：0\n现金支付：90") == {"现金支付": 90.0} and invoice_amounts("医保统筹基金支付：22，45") == {"统筹支付": 22.45}
         and invoice_amounts("医保统筹：100.50账户支付：90.50现金支付：8") == {"现金支付": 8.0, "个人账户支付": 90.5, "统筹支付": 100.5}
         and invoice_amounts("现金支付:200.10起付线:400.00统筹记账:300.20医疗救助:")["统筹支付"] == 300.2 and "统筹支付" not in invoice_amounts("个人自付:统筹记账:个人账户:起付线:")),
        ("385：自费票现金误读，不许推出「医保报了」（0731）", invoice_fields("(小写)97.00\n医保是型：自费\n现金支付：3.00").get("统筹推算") == 0.0
         and "统筹推算" not in invoice_fields("(小写)97.00\n现金支付：3.00")),
        ("385：备注挤在一行、没冒号的医保金额", [invoice_fields("电子发票\n(小写)75.00\n起付线20统筹记账%s医疗救助0 个人账户44.75账户共济0 现金0 其他支付0 钱包支付0" % x).get("统筹支付") for x in ("30.25 ", "0 ")] == [30.25, 0.0]
         and invoice_fields("电子发票\n(小写)75.00\n个人账户44.75账户共济0 现金0 其他支付0").get("统筹推算") == 30.25),
        ("385：疫苗知情同意书、结算告知单当费用清单；高值医用耗材使用登记表", [title_type([x]) for x in ("狂犬病疫苗球蛋白使用知情", "某某医院结算告知单", "植入、高值医用耗材使用登记表", "医保结算单")]
         == ["费用清单", "费用清单", "高值耗材粘贴单", "医保结算单"]),
        ("374：医保类型写自费 → 医保没报", invoice_fields("医保类型：普通自费\n(小写)75.00").get("统筹推算") == 0.0 and "统筹推算" not in invoice_fields("医保类型：国家医保\n(小写)75.00")),
        ("120：金额前带¥也能抠", invoice_amounts("个人现金支付：¥12.50 个人账户支付:￥0.00 医保统筹基金支付：¥80.00") == {"现金支付": 12.5, "个人账户支付": 0.0, "统筹支付": 80.0}),
        ("121：全电发票「发票号码」也能抠", invoice_fields("电子发票（普通发票）\n发票号码：24442000000012345678\n价税合计（大写）壹佰元整 （小写）¥100.00").get("发票号码") == "24442000000012345678"),
        ("121：发票号码标签和号码隔开也能抠", invoice_fields("电子发票\n发票号码：\n开票日期：2026年11月20日\n24442000000012345678\n（小写）¥100.00").get("发票号码") == "24442000000012345678"),
        ("121：隔开时有两个20位数不猜", "发票号码" not in invoice_fields("发票号码：\n开票日期：\n24442000000012345678\n24442000000087654321")),
        ("123：只有大写合计也能读金额", invoice_fields("医疗门诊收费票据\n合计(大写)：\n壹仟贰佰零伍元叁角整\n个人支付金额：").get("金额合计") == 1205.3),
        ("123：大写金额各种写法", [cn_upper_amount(x) for x in ("壹拾元整", "拾伍元", "叁万零捌拾元零伍分", "壹佰元陆角柒分", "伍角", "壹壹元", "某某元", "元整", "壹拾壹佰元")]
                                  == [10.0, 15.0, 30080.05, 100.67, 0.5, None, None, None, None]),
        ("125：「零角X分」「X角零分」写法也能读", [cn_upper_amount(x) for x in ("叁佰贰拾元零角柒分", "壹佰元伍角零分", "伍拾元零角零分", "零角零分", "零角柒分", "壹佰元零伍分")]
                                  == [320.07, 100.5, 50.0, None, 0.07, 100.05]),
        ("125：隔行整行大写「零角X分」也能读金额", invoice_fields("医疗门诊收费票据\n合计(大写)\n姓名：某某\n个人支付金额：\n叁佰贰拾元零角柒分").get("金额合计") == 320.07),
        ("124：大写标签和金额隔开好几行也能读", invoice_fields("医疗住院收费票据\n合计(大写)\n姓名：某某\n住院时间：2026-01-01\n个人支付金额：\n叁佰贰拾元伍角\n收款单位(章)").get("金额合计") == 320.5),
        ("124：隔开的整行大写金额有两个不一样的不写", "金额合计" not in invoice_fields("合计(大写)\n姓名：某某\n叁佰元整\n壹佰元整")),
        ("124：同一个大写金额出现两次照读", invoice_fields("合计(大写)\n备注\n叁佰元整\n叁佰元整").get("金额合计") == 300.0),
        ("252：没有大写标签、整页唯一一行大写金额照读（0693 标签没认到）", invoice_fields("收费票据\n叁佰元整").get("金额合计") == 300.0),
        ("301：住院票结算栏（预缴/补缴/退费/医院负担）算一条发票证据", "住院票结算栏" in invoice_list_evidence("预缴金额 100.00 补缴金额 0.00 退费金额 20.00 医院负担金额 0.00")[2]),
        ("305：锚字错 1 个字也认（收款单位→收款单立、财政部监制→财政部监刮），3 字的要一字不差",
         anchor_hits("收款单立某医院财政部监刮交欺人", INVOICE_ANCHORS) == ["收款单位", "财政部监制"]),
        ("305：同一处字不重复算（只有「补缴金额」不算成预缴+补缴两个）", anchor_hits("补缴金额100.00", SETTLE_ANCHORS) == ["补缴金额"]),
        ("302：结算栏字认错（预版/提费）也算", "住院票结算栏" in invoice_list_evidence("预版金额 100.00 补缴金额 0.00 提费金额 20.00 医院负担 0.00 超限价自费 0.00 先行自付 1.00")[2]),
        ("303：总金额读不到、三项支付都在 → 金额推算", invoice_fields("住院收费票据\n医保统筹基金支付：700.00\n个人账户支付：0.00\n现金支付：300.00").get("金额推算") == 1000.0
         and "金额推算" not in invoice_fields("住院收费票据\n(小写)1000.00\n医保统筹基金支付：700.00\n个人账户支付：0.00\n现金支付：300.00")),
        ("299：「(小写)·99.99」中间夹点也读（0694）", invoice_fields("住院收费票据\n合计(大写)玖拾玖元玖角玖分\n(小写)·99.99").get("金额合计") == 99.99),
        ("463：千位逗号认成点，发票、清单都按千位读；日期、数量粘着金额的不动", [invoice_fields("住院收费票据\n(小写)1.234.56").get("金额合计"), list_totals("合计：1.234.56"), thousands("2026.12.08 1234.5678.90 12.500 1.2.345.67 0.123.45")]
         == [1234.56, [1234.56], "2026.12.08 1234.5678.90 12.500 1.2.345.67 0.123.45"]),
        ("123：大小写都有时按小写", invoice_fields("金额合计(大写)壹仟元整(小写)999.00").get("金额合计") == 999.0),
        ("123：大写后面跟的不是金额不写", "金额合计" not in invoice_fields("合计(大写)：\n个人支付金额：")),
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
        ("医嘱执行单没写长期/临时也算医嘱单（101 批注 0552）", classify("某某医院 医嘱执行单 住院号 99 床号 9 0.9%氯化钠 999ml 静脉点滴 执行时间") == "医嘱单"),
        ("病程记录写遵医嘱静滴仍是住院病历", classify("住院号 ZY01 床号 3 病程记录 遵医嘱予静脉点滴 医师签名") == "住院病历"),
        ("护理记录写医嘱静滴仍是住院病历", classify("护理记录单 住院号 ZY01 床号 3 执行医嘱 静滴 护士签名") == "住院病历"),
        ("门诊病历写医嘱口服仍是门诊病历", classify("门诊病历 主诉 咳嗽 医嘱：口服 阿莫西林") == "门诊病历"),
        ("诊断证明写医嘱口服仍是诊断证明", classify("诊断证明书 住院号 99 诊断 骨折 医嘱：口服 休息") == "诊断证明"),
        ("三维成像图文报告", classify("三维彩色成像图文报告 超声所见 胎儿") == "检查报告"),
        ("411：病理科出的感染检测不是病理报告，真病理照认", title_type(["某医院病理科", "常见感染病原体检测"]) != "病理报告" and title_type(["某医院病理科", "病理检查报告单"]) == "病理报告"),
        ("411：病原体测序报告的说明页、检测范围页 = 检查报告；病程里提到的不算", [classify(t) for t in ("相对丰度：将病原体按细菌真菌分类 突变率 耐药基因 第3页/共6页", "大肠杆菌" * 16 + "腺病毒" * 4, "查房记录 病原体测序未检出耐药基因")].count("检查报告") == 2),
        ("411：电子发票备注「统筹：账户：现金：」加起来等于合计才用", [invoice_fields("电子发票（普通发票）\n(小写)¥100.00\n统筹：0\n账户：70.50\n现金：%s" % c).get("个人账户支付") for c in ("29.50", "39.50")] == [70.5, None]),
        ("411：老式套打发票错行，按合计对出来；对不出来就不当读到了", [[f.get(k) for k in ("统筹支付", "现金支付")] for f in (invoice_fields("费用合计：1000.00\n合计(大写)壹仟元整\n%s\n统筹记帐：\n现金支付：\n700.0\n个人账" % x) for x in ("299.95", "250.00"))]
         == [[700.05, 299.95], [None, None]]),
        ("411：现金被章盖住只读出开头 → 合计减统筹；整数现金后面没乱字、有别的报销的不动", [invoice_fields("(小写)1000.00\n医保统筹基金支付：600.00\n个人账户支付：0\n%s" % t).get("现金支付") for t in ("现金支付：\n4阳布", "现金支付：4", "医疗救助：10\n现金支付：\n4阳布", "现金支付：\n7阳布")]
         == [400.0, 4.0, 4.0, 7.0]),
        ("411：认错一位数，大写金额当裁判；两项都可能错的不改", [[f.get("金额合计"), f.get("统筹支付"), f.get("现金支付")] for f in (invoice_fields("金额合计（大写）：%s\n(小写)%s\n医保统筹基金支付：%s\n个人账户支付：0\n现金支付：%s" % x) for x in (
            ("壹仟元整", "1600.00", "600.00", "400.00"), ("壹仟元整", "1000.00", "600.00", "480.00"), ("壹仟元整", "1000.00", "0", "7000.00"), ("壹仟元整", "1000.00", "600.05", "400.05")))]
         == [[1000.0, 600.0, 400.0], [1000.0, 600.0, 400.0], [1000.0, 0.0, 1000.0], [1000.0, 600.05, 400.05]]),
        ("411：自付没读全 → 给出最多可能是多少", [self_pay_cap(dict({"金额合计": 100.0}, **x)) for x in ({"统筹支付": 60.0, "现金支付": 40.0, "个人账户支付": 0.0}, {"统筹支付": 60.0}, {"统筹支付": 60.0, "现金支付": 3.0, "个人账户支付": 0.0}, {})] == [None, 40.0, 40.0, 100.0]),
        ("415：合计好几格、拆两行、金额在前一行", [list_totals(t) for t in ("小计：4.37\n总金额：\n19\n4.37\n480.00\n3228.04\n打印日期", "散 27\n合\n计：1556.77元\n医生：", "小计：\n￥25.2\n￥494.25\n总计：\n第", "9000.00\n药品\n￥25.20\n总计：\n第")] == [[3228.04], [1556.77], [494.25], []]),
        ("415：旁边发票的「金额合计（大写）」不当清单合计；合计比明细还小、最大的数印了两遍 → 用它", [list_totals(t) for t in ("西药费\n109.00\n金额合计（大写）：\n预防接种凭证", "丙类\n2578.43\n耳穴 161.00\n总金额：\n5\n161.00\n次\n2578.43", "合计 50.00\n药 90.00")] == [[], [2578.43], [50.0]]),
        ("415：门诊统筹金印在备注里", invoice_fields("(小写)1000.00\n个人账户支付：300.00\n现金支付：100.00\n医保统筹基金支付：0\n账户共济金:0|门诊统筹金\n息：600.00账")["统筹支付"] == 600.0),
        ("417：两项都可能错一位 → 用票上别处也印着的那个数", invoice_fields("金额合计（大写）：壹仟元整\n(小写)1000.00\n预缴金额：400.05\n医保统筹基金支付：599.95\n个人账户支付：0\n现金支付：480.05").get("现金支付") == 400.05
         and invoice_fields("金额合计（大写）：壹仟元整\n(小写)1000.00\n医保统筹基金支付：600.05\n个人账户支付：0\n现金支付：400.05").get("金额对账") is None),
        ("417：标题「…费用明细」夹着错字、名字长也认", title_type(head_titles(["章", "某某市某某区某某镇卫生院病大费用明细", "收贸专用单"])) == "费用清单"),
        ("417：自费等于合计、现金读成个位数 → 整张自付", [invoice_fields("(小写)57.85\n自费：%s\n医保统筹基金支付：0\n个人账户支付：0\n现金支付：1" % x).get("现金支付") for x in ("57.85", "0")] == [57.85, 1.0]),
        ("425：发票、病历上的姓名是不是被保人", [owner_check(a, b) for a, b in (
            (["交款人：王小明", "姓名：王小明"], "王小明"), (["姓名:王小朋 性别：男"], "王小明"), (["交款人：李大海", "姓名：李大海性别:男"], "王小明"), (["姓名：王建国", "交款人：王建国"], "王小明"),
            (["姓名：王建固"], "王小明"), (["姓名", "李大海"], "王小明"), (["费用清单", "合计 100.00"], "王小明"), (["姓名：王渣", "交款人：王渣"], "王瞳"), (["姓名：李大海"], ""))]
         == ["是", "是", "不是", "不是", "是", "不是", "", "是", ""]),
        ("427：病历上的家庭地址（折行的接上、电话切掉、医院地址不要）", home_addresses(["现住址：某省某市某县某某镇东王村", "3组12号", "户口地址：某某镇东王村3组电话：13800000000", "医院地址：某某路16号", "姓名：某某"])
         == ["某省某市某县某某镇东王村3组12号", "某某镇东王村3组"]),
        ("423：手术记录里的「送病理情况」不是病理报告；带逗号的长句子不是标题", [title_type([x]) for x in ("送病理情况：", "清点器械无误后，连续缝合心包，心电图监护送回病房", "组织病理学诊断报告")] == ["", "", "病理报告"]),
        ("418：现在的数别处也印着 → 错的是另一项", (lambda r: [r.get("统筹支付"), r.get("现金支付")])(invoice_fields(
            "金额合计（大写）：叁仟元整\n(小写)3000.00\n预缴金额：1200.07\n医保统筹基金支付：1799.98\n个人账户支付：0\n现金支付：1200.07")) == [1799.93, 1200.07]),
        ("418：编了号的长句子不是标题；会诊单、植入器械登记表", [title_type([x]) for x in ("2.完善必要辅助检查（血常规、免疫、A超、B超等）", "会诊记录单", "植(置)入介入医疗器械使用登记表", "1.检验报告单")] == ["", "住院病历", "高值耗材粘贴单", "检查报告"]),
        ("418：会诊单、出院记录第 2 页的正文", [classify(x) for x in ("会诊目的: 血脂高 病理报告 免疫组化", "出院情况：好转 出院诊断：某病 出院医嘱：复查时带诊断证明")] == ["住院病历", "出院小结"]),
        ("416：调查报告 = 情况说明", title_type(["调查报告"]) == "情况说明" and title_type(["超声检查报告"]) == "检查报告"),
        ("415：操作记录、出院须知的标题", title_type(["操作记录"]) == "住院病历" and title_type(["患者出院须知"]) == "出院证"),
        ("411：只缺一项 → 合计减另外两项；缺账户但现金不是 0、钱又对不上的不算", [fill_payment(dict({"类型": "发票", "金额合计": 100.0}, **x)).get(k) for k, x in (
            ("个人账户支付", {"统筹支付": 60.0, "现金支付": 0.0}), ("个人账户支付", {"统筹支付": 0.0, "现金支付": 100.0}), ("个人账户支付", {"统筹支付": 60.0, "现金支付": 3.0}),
            ("现金支付", {"统筹支付": 60.0, "个人账户支付": 10.0}), ("现金支付", {"统筹支付": 60.0, "个人账户支付": 10.0, "有其他报销": True}))] == [40.0, 0.0, None, 30.0, None]),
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
        ("131：「共3页 第1页」共在前也认页码", [page_marker(x) for x in ("共 3 页 第 1 页", "共3页/第3页", "共2页 第5页", "共计3页", "第 2 页 / 共 3 页")]
                                  == ["第1页/共3页", "第3页/共3页", "", "", "第2页/共3页"]),
        ("情况说明不当事故证明", classify("调查报告 立案号：LA1，出险人：甲，申请人：乙。特此说明！") == "情况说明"),
        ("出生医学证明", classify("出生医学证明 新生儿姓名 性别 出生时间") == "出生证明"),
        ("分割单", classify("医疗费用报销分割单 已报销金额 剩余金额") == "分割单"),
        ("447 刺破、蜇伤、手指损伤也是受伤；否认外伤史、住院须知、烧伤科、高血压不是", [accident_cause(x) for x in ("1天前被铁器刺破左手指", "右手毒蜂蜇伤", "诊断：手指损伤", "主诉：外伤致左踝疼痛",
            "否认手术、外伤史", "无手术史、外伤史", "若为意外伤害，需24小时办理登记", "烧伤整形科病区", "跌倒风险：无", "提示心肌损伤", "高血压中医诊断", "无静脉曲张、骨折，关节无畸形")] == ["意外"] * 4 + [""] * 8),
        ("病历里的受伤经过", accident_cause("患者于2小时前骑电动车与汽车相撞") == "交通" and accident_cause("不慎摔伤右腕") == "意外" and accident_cause("反复腰痛3年加重1周") == ""),
        ("户口本孙辈", grandchild_on_hukou("户主或与户主关系 孙女") and not grandchild_on_hukou("户主或与户主关系 长女")),
        ("关系栏和标签隔开、单独一行孙（102）", grandchild_on_hukou("户主或与户主关系\n曾用名\n性别 男\n孙\n") and not grandchild_on_hukou("户主或与户主关系\n子\n姓名 孙某某\n")),
        ("户口本关系栏只认出一个孙字", grandchild_on_hukou("户主或与户主关系 孙") and not grandchild_on_hukou("户主或与户主关系 子")),
        ("一张票两个医院名都留着", invoice_fields("医疗收费票据 某县第六人民医院 门诊 西药费 10.00 收款单位(章)：某县中医院").get("医院候选") == ["某县中医院", "某县第六人民医院"]),
        ("卫生室/社区中心也认", hospital("收款单位：某村卫生室") == "某村卫生室" and hospital("某区某街道社区卫生服务中心 收费") == "某区某街道社区卫生服务中心"),
        ("433：出院证（出院记录单）是出院记录；普通住院结算是结算单；结算告知单、结算明细照旧是清单", [title_type([x]) for x in ("某医院出院证（出院记录单）", "出院记录(出院证)", "某医院出院证", "普通住院结算", "结算告知单", "住院结算明细")] == ["出院小结", "出院小结", "出院证", "医保结算单", "费用清单", "费用清单"]
         and classify("医保结算 户主 关系 本人 统筹支付") != "户口本"),
        ("433：入院、就诊日期", visit_dates("姓名 某某 入院日期：2026年1月2日 出院日期：2026年1月9日 就诊时间 2026-01-01 打印时间 2026-02-02") == ["2026-01-01", "2026-01-02"]),
        ("434：卫生院老式统一发票是发票；结账小票是结算单，不是清单；疾控中心的票知道是打疫苗", [classify("河南医疗机构住院收费统一发 项目 金额 西药费 200.55 诊查费 60.00 费用合计 1200.55"),
         classify("某某医院 减免费用 0.00 统筹金额 1200.55 起付标准 1800.00 预交金金额 4000.00 合计金额 3900.55 项目名称 金额 西药费 300.55 床位费 80.55 打印日期")] == ["发票", "医保结算单"]
         and invoice_fields("医疗门诊收费票据 西药费 1/元 94.00 红苗 收款单位 某市疾病预防控制中心").get("明细") == ["疾控中心打疫苗"]),
        ("434：现金就是合计、统筹账户空着 → 按 0；老式统一发票结算形式是现金的一样；现金不等于合计的不动", [[invoice_fields(x).get(k) for k in ("统筹支付", "个人账户支付", "现金支付")] for x in (
            "医疗门诊收费票据\n(小写) 80.55\n医保统筹基金支付：\n现金支付:80.55\n个人账户支付：", "河南医疗机构住院收费统一发票\n结算形式：\n现金\n(小写) 1500.55\n统筹记帐：", "医疗门诊收费票据\n(小写) 80.55\n现金支付:26.42")] == [[0.0, 0.0, 80.55], [0.0, 0.0, 1500.55], [None, None, 26.42]]),
        ("435：就诊卡、病历本写明了项目；带着药费的不算", [invoice_fields(x).get("明细") for x in ("医疗门诊收费票据\n病历磁卡费\n1.00/卡\n(小写) 1.00", "医疗门诊收费票据\n病历本\n西药费\n5.00\n(小写) 6.00")] == [["就诊卡、病历本"], None]),
        ("434：发票上的名字两处读成一样才算是别人的", [owner_check(["交款人：李四光", "姓名：李四光"], "王小明"), owner_check(["交款人：李四光", "姓名：甲乙丙"], "王小明"), owner_check(["姓名：李四光", "门诊清单"], "王小明")] == ["不是", "", "不是"]),
        ("432：备注简写的狂苗、狂免也认", invoice_fields("医疗门诊收费票据 西药费 1/元 94.00 狂苗").get("明细") == ["狂苗"] and rabies("狂免 5/元")),
        ("狂犬/免疫球蛋白", rabies("人用狂犬病疫苗 1 支") and rabies("狂犬病人免疫球蛋白") and not rabies("破伤风") and not rabies("破伤风人免疫球蛋白 1 支")),
        ("电子票据明细页当清单", classify("医疗收费电子票据 项目名称 规格 数量 单价 金额 头孢 1盒 12.00") == "费用清单"),
        ("缴费明细小票当清单", classify("门诊缴费明细 挂号费 1.00 狂犬疫苗 98.00 合计 99.00") == "费用清单"),
        ("付款小票几行也算清单", classify("阿莫西林 0.25g*24粒 1盒 15.00 15.00 布洛芬 0.2g*20片 1盒 8.60 8.60") == "费用清单"),
        ("化验单不被数值行当清单（098 批注 0542）", classify("姓名 某某 科室 消化内科 标本号 常 送检医师 某某 "
                                    "谷丙转氨酶 35.20 U/L 总蛋白 68.50 g/L 白蛋白 40.10 g/L 肌酐 70.30 umol/L 1次 2盒") == "检查报告"),
        ("化验单表头：项目名称+英文名称+结果", classify("序号 项目名称 英文名称 结果 单位 数量 规格 白细胞 WBC 6.50") == "检查报告"),
        ("病理报告写送检医师仍归病理", classify("病理检查报告单 病理号 B9 送检医师 某某 镜下所见") == "病理报告"),
        ("出院记录里引用参考值仍是出院记录", classify("出院记录 住院号 9 血钾 3.2 参考值 3.5-5.5 出院医嘱") == "出院小结"),
        ("入院记录写了证件类型居民身份证不算身份证（099 批注 0552）", classify("姓名 某某 性别 男 证件类型 居民身份证 住院号 ZY01 床号 5 主诉 摔伤 现病史 患者于") == "住院病历"),
        ("140：发票上印了交款人证件号不算身份证（139 0622）", classify("河南省医疗门诊收费票据 票据代码 41060 交款人 某某 公民身份号码 410000 合计 900.00 收款单位 某某医院") == "发票"),
        ("真身份证照仍认身份证", classify("姓名 某某 性别 男 民族 汉 出生 住址 某省某县 公民身份号码 410000") == "身份证" and classify("中华人民共和国 居民身份证 签发机关 某县公安局 有效期限") == "身份证"),
        ("药敏报告印了「不作诊断证明」仍是检查报告（112 拆因 0552 单据-25）", classify("备注：敏感：S 耐药：R KB法单位：mm 细菌MIC法单位ug/ml 核收日期：2026/1/1 本报告仅对此标本负责，不作诊断证明 床号 9") == "检查报告"),
        ("诊断证明里写一个参考值仍是诊断证明", classify("诊断证明书 姓名 某某 诊断 骨折 血红蛋白 120 参考值 130-175 建议休息") == "诊断证明"),
        ("入院记录体格检查页写公民身份号码不算身份证（113 抠字 0552 单据-09）", classify("公民身份号码 410000 体格检查 面色红润 皮肤无黄染 浅表淋巴结未触及 头颅无畸形 颈部软 胸部对称 腹部平软 呼吸平稳") != "身份证"),
        ("门诊记录证件类型写居民身份证不算身份证（113 抠字 0571 单据-07）", classify("就诊号 0001 就诊时间 某日 证件类型 居民身份证 伤口自行处理 疫苗") != "身份证"),
        ("身份证住址带一个体格检查字仍认身份证", classify("姓名 某某 性别 女 民族 汉 出生 住址 某省某县皮肤厂宿舍 公民身份号码 410000") == "身份证"),
        ("入院记录登记页写证件类型居民身份证不算身份证（112 拆因 0552 单据-09）", classify("姓名 某某 性别 男 婚姻 已婚 职业 农民 籍贯 某省 证件类型 居民身份证 现住址 某处 联系人 某某") != "身份证"),
        ("药敏报告靠 KB法/MIC法单位 和核收日期认检查报告（100 批注 0552）", classify("细菌培养及药敏 抗生素 结果 敏感 耐药 备注：敏感：S 耐药：R KB法单位：mm 细菌MIC法单位ug/ml 核收日期：2026/1/1 审核日期：2026/1/1 床号 9 临床诊断 骨折") == "检查报告"),
        ("清单里的药敏试验项目不算化验单", classify("住院费用清单 项目名称 规格 数量 单价 金额 细菌药敏试验(MIC法) 1次 60.00 60.00") == "费用清单"),
        ("113：标题扫糊、统筹没抠到金额的住院票据算发票",
         classify("项目 数量 单价 金额 床位费 1 30.00 医保统筹支付\n500.00 个人支付金额 120.00 按比例自付：80.00 合计(大写)陆佰贰拾元 收款单位(章)") == "发票"),
        ("113：带明细字样的票据明细页仍算清单",
         classify("医疗收费电子票据（明细） 项目名称 规格 数量 单价 金额 头孢 1盒 12.00 统筹 合计 收款单位") == "费用清单"),
        ("113：结算单有收款单位也不当发票", classify("医保结算单 统筹支付 300.00 个人支付 100.00 合计 400.00 收款单位") == "医保结算单"),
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
