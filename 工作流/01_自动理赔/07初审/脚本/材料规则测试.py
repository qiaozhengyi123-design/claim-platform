# -*- coding: utf-8 -*-
"""07 初审材料规则自测（用户口径 2026-11-30：只做医疗）。全部虚构数据。"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import 规则引擎 as E


def run(pages=(), kind="", self_pay=None, age=30, id_type="身份证", invoices=(), events=()):
    inputs = {"age": age, "id_type": id_type}
    if kind:
        inputs["medical_kind"] = kind
    if self_pay is not None:
        inputs["self_pay"] = self_pay
    payload = {"规则输入": inputs, "理赔层": list(events),
               "单据识别": {"逐页": [dict(p, 清晰=True) for p in pages]},
               "影像": {"分类明细": [{"分类": "身份证明类", "页数": 2}, {"分类": "转账银行卡/存折", "页数": 1}]}}
    if invoices:
        payload["发票证据"] = {"发票": list(invoices)}
    return {r["编号"]: r for r in E.compare(payload)["规则"]}


def st(rules, code):
    return (rules.get(code) or {}).get("状态")


FEE = [{"类型": "发票"}, {"类型": "费用清单"}]
checks = []
r = run(FEE + [{"类型": "门诊病历", "事故经过": "意外"}], kind="意外伤害医疗", self_pay=800)
checks.append(("意外门诊：发票/清单/门诊病历/事故证明齐", [st(r, c) for c in ("C-材料-发票", "C-材料-清单", "C-材料-病历", "C-材料-事故证明")] == ["通过"] * 4))
checks.append(("意外门诊：没住院就不查住院病历", "C-材料-住院病历" not in r))
r = run(FEE + [{"类型": "门诊病历", "事故经过": "交通"}], kind="意外伤害医疗", self_pay=800)
checks.append(("交通事故：要认定书和三方批单，记待核", st(r, "C-材料-事故证明") == "待核" and "电话核实" in r["C-材料-事故证明"]["说明"]))
r = run(FEE + [{"类型": "入院记录", "事故经过": ""}], kind="意外伤害医疗", self_pay=800)
checks.append(("选了意外但病历没写受伤经过→提示腰突类选错", st(r, "C-材料-事故证明") == "待核" and "腰突" in r["C-材料-事故证明"]["说明"]))
checks.append(("意外且住了院→要住院病历，已见入院记录", st(r, "C-材料-住院病历") == "通过"))
r = run(FEE + [{"类型": "出院小结"}], kind="住院医疗", self_pay=3000)
checks.append(("住院简易：只有出院记录也行", st(r, "C-材料-住院病历") == "通过"))
r = run(FEE + [{"类型": "出院小结"}], kind="住院医疗", self_pay=6000)
checks.append(("住院普通：只有出院记录→待核", st(r, "C-材料-住院病历") == "待核"))
checks.append(("住院医疗不查事故证明", "C-材料-事故证明" not in r))
r = run(FEE + [{"类型": "入院记录"}], kind="住院医疗", self_pay=6000, invoices=[{"发票号码": "1", "现金支付": 100, "统筹支付": 0, "住院": True}])
checks.append(("住院发票医保没报又没分割单→电话核实", st(r, "C-医保-分割单") == "待核"))
r = run(FEE + [{"类型": "入院记录"}, {"类型": "分割单"}], kind="住院医疗", invoices=[{"发票号码": "1", "现金支付": 100, "统筹支付": 0, "住院": True}])
checks.append(("医保没报但有分割单→通过", st(r, "C-医保-分割单") == "通过"))
r = run(FEE + [{"类型": "门诊病历"}], kind="意外伤害医疗", invoices=[{"发票号码": "1", "现金支付": 100, "统筹支付": 0}])
checks.append(("门诊发票不查医保", "C-医保-分割单" not in r))
checks.append(("成年用身份证→通过", st(run(FEE, kind="住院医疗", age=30, id_type="身份证"), "C-证件-年龄") == "通过"))
checks.append(("成年用户口本→命中（卡得严）", st(run(FEE, kind="住院医疗", age=30, id_type="户口本"), "C-证件-年龄") == "命中"))
checks.append(("17 岁用户口本→待核", st(run(FEE, kind="住院医疗", age=17, id_type="户口本"), "C-证件-年龄") == "待核"))
checks.append(("10 岁用户口本→通过", st(run(FEE, kind="住院医疗", age=10, id_type="户口本"), "C-证件-年龄") == "通过"))
r = run(FEE + [{"类型": "户口本"}, {"类型": "户口本", "孙辈": True}], kind="住院医疗", age=6, id_type="户口本")
checks.append(("孙辈且没出生证明/情况说明→待核并指向工具", st(r, "C-材料-关系") == "待核" and "情况说明生成" in r["C-材料-关系"]["说明"]))
r = run(FEE + [{"类型": "户口本"}, {"类型": "户口本", "孙辈": True}, {"类型": "情况说明"}], kind="住院医疗", age=6, id_type="户口本")
checks.append(("孙辈附了情况说明→通过", st(r, "C-材料-关系") == "通过"))
r = run(FEE + [{"类型": "户口本"}], kind="住院医疗", age=6, id_type="户口本")
checks.append(("户口本只有 1 页→待核（要首页+被保人页）", st(r, "C-材料-关系") == "待核"))
checks.append(("县人民医院→定点", st(run(FEE, kind="住院医疗", events=[{"hospital": "某县人民医院"}]), "C-医院-定点") == "通过"))
checks.append(("社区卫生服务中心带“中心”仍算非定点", st(run(FEE, kind="住院医疗", events=[{"hospital": "某街道社区卫生服务中心"}]), "C-医院-定点") == "待核"))
checks.append(("没中关键字的私立医院→非定点", st(run(FEE, kind="住院医疗", events=[{"hospital": "某某骨科医院"}]), "C-医院-定点") == "待核"))
r = run([{"类型": "发票"}, {"类型": "门诊病历", "事故经过": "意外"}], kind="意外伤害医疗",
        invoices=[{"发票号码": "1", "费用构成": {"西药费": 120.5, "检查费": 300}}, {"发票号码": "2", "费用构成": {"西药费": 30}}])
checks.append(("没清单→仍算缺，但带出发票费用构成", st(r, "C-材料-清单") == "命中" and "检查费 300.00、西药费 150.50" in r["C-材料-清单"]["说明"]))
r = run([{"类型": "发票"}, {"类型": "门诊病历", "事故经过": "意外"}], kind="意外伤害医疗",
        invoices=[{"发票号码": "1", "费用构成": {"西药费": 98}, "明细": ["狂犬", "疫苗"]}])
checks.append(("发票备注写了狂犬疫苗→不要清单", st(r, "C-材料-清单") == "通过"))
checks.append(("理赔层没医院→用发票收款单位判定点", st(run(FEE, kind="住院医疗", invoices=[{"发票号码": "1", "收款单位": "某村卫生室", "现金支付": 10}]), "C-医院-定点") == "待核"))
r = run(FEE + [{"类型": "入院记录"}], self_pay=6000)
checks.append(("申请责任没取到：住了院且无受伤经过→按住院医疗查", "住院医疗" in r["C-材料-发票"].get("医疗类型", "")))

r = E.compare({"规则输入": {"age": 30, "id_type": "身份证", "medical_kind": "住院医疗"},
               "影像": {"分类明细": [{"分类": "事件1-费用类", "页数": 3}, {"分类": "事件1-事故证明", "页数": 7}]}})
r = {x["编号"]: x for x in r["规则"]}
checks.append(("没逐页识别时不判缺，改待核", st(r, "C-材料-住院病历") == "待核" and "没逐页识别" in r["C-材料-住院病历"]["说明"]))
# ---- 065：用户 2026-12-03 批文 ----
r = run([{"类型": "发票", "狂犬": True}], kind="", invoices=[{"发票号码": "1", "现金支付": 98, "狂犬": True}])
checks.append(("打狂犬疫苗→算意外、不要意外经过、有疫苗单据就算有病历", st(r, "C-材料-事故证明") == "通过" and st(r, "C-材料-病历") == "通过"))
r = E.compare({"规则输入": {"age": 30, "id_type": "身份证"}, "影像": {"分类明细": [{"分类": "身份证明类", "页数": 1}]},
               "单据识别": {"逐页": [{"类型": "发票", "狂犬": True, "医院": "某区疾控中心", "清晰": False}, {"类型": "未识别", "清晰": False}]}})
r = {x["编号"]: x for x in r["规则"]}
checks.append(("猫抓狗咬不卡清晰度、不卡发票病历对应", st(r, "C-单据-清晰") == "通过" and st(r, "C-单据-对应") == "通过"))
r = run([{"类型": "发票", "医院": "某县中医院"}, {"类型": "诊断证明", "医院": "某县人民医院", "事故经过": "意外"}], kind="意外伤害医疗")
checks.append(("门诊：有诊断证明就算对应上", st(r, "C-单据-对应") == "通过"))
r = run(FEE + [{"类型": "户口本"}, {"类型": "户口本", "孙辈": True}, {"类型": "情况说明"}], kind="住院医疗", age=6, id_type="户口本")
checks.append(("R4：孙辈一律待核", st(r, "R4") == "待核" and "孙辈" in r["R4"]["说明"]))
r = run(FEE + [{"类型": "出生证明"}], kind="住院医疗", age=3, id_type="身份证")
checks.append(("R4：有出生证明→通过", st(r, "R4") == "通过"))
r = run(FEE + [{"类型": "户口本"}, {"类型": "户口本"}], kind="住院医疗", age=8, id_type="户口本")
checks.append(("R4：户口本上被保人是子女辈→通过", st(r, "R4") == "通过"))
checks.append(("R2：初审页没工作单位→不出这条", "R2" not in run(FEE, kind="住院医疗")))
r = run(FEE, kind="住院医疗", events=[{"hospital": "某县第六人民医院"}],
        invoices=[{"发票号码": "1", "现金支付": 10, "收款单位": "某县中医院", "收款单位候选": ["某县中医院", "某县第六人民医院"]}])
checks.append(("一张票两个院名，哪个对上都算", st(r, "C-医院-1") == "通过"))

# ---- 066：C-影像-1 ----
def ocr_rule(fields):
    view = {"客户姓名": "张三", "性别": "男", "出生日期": "1990-01-01", "证件号码": "110101199001010015"}
    r = E.compare({"规则输入": {"age": 30, "id_type": "身份证"}, "OCR": {"字段": fields}, "客户信息补充": view})
    return next(x for x in r["规则"] if x["编号"] == "C-影像-1")
checks.append(("身份证号一致、名字没认出→通过", ocr_rule({"身份证号": "110101199001010015", "性别": "男"})["状态"] == "通过"))
checks.append(("认到别人的身份证→待核不判命中", ocr_rule({"姓名": "李四", "身份证号": "110101196501010012", "出生日期": "1965-01-01", "性别": "男"})["状态"] == "待核"))
checks.append(("四项都对→通过", ocr_rule({"姓名": "张三", "性别": "男", "出生日期": "1990-01-01", "身份证号": "110101199001010015"})["状态"] == "通过"))

# ---- 067 ----
def run2(pages, inputs, events=()):
    payload = {"规则输入": dict({"age": 30, "id_type": "身份证"}, **inputs), "理赔层": list(events),
               "单据识别": {"逐页": [dict(p, 清晰=p.get("清晰", True)) for p in pages]},
               "影像": {"分类明细": [{"分类": "身份证明类", "页数": 2}, {"分类": "转账银行卡/存折", "页数": 1}]}}
    out = E.compare(payload)
    return {r["编号"]: r for r in out["规则"]}, out
r, _ = run2([{"类型": "发票"}, {"类型": "门诊病历"}, {"类型": "未识别", "清晰": False}], {"accident_cause": "面部裂伤缝针"})
checks.append(("理赔层写了裂伤缝针→事故证明通过、不卡清晰度", st(r, "C-材料-事故证明") == "通过" and st(r, "C-单据-清晰") == "通过"))
r, _ = run2([{"类型": "发票"}], {}, events=[{"event_name": "被狗咬伤"}])
checks.append(("事件名写了狗咬→按意外查", st(r, "C-材料-事故证明") == "通过"))
r, _ = run2([{"类型": "发票"}, {"类型": "费用清单"}, {"类型": "出院小结"}, {"类型": "检查报告"}], {"claim_checked": ["重大疾病", "住院医疗"], "medical_kind": "住院医疗"})
checks.append(("申请重疾缺病理报告→待核", st(r, "C-材料-重疾") == "待核" and "病理报告" in r["C-材料-重疾"]["说明"]))
r, _ = run2([{"类型": "发票"}, {"类型": "费用清单"}, {"类型": "出院小结"}, {"类型": "病理报告"}], {"claim_checked": ["重大疾病"], "medical_kind": "住院医疗"})
checks.append(("申请重疾有出院记录+病理报告→通过", st(r, "C-材料-重疾") == "通过"))
checks.append(("没申请重疾不出这条", "C-材料-重疾" not in run2([{"类型": "发票"}], {"medical_kind": "住院医疗"})[0]))
checks.append(("只剩医院核对待核→按通过；还有别的待核或缺项就不算",
               E.only_hospital_pending([{"编号": "C-医院-1"}], []) and not E.only_hospital_pending([{"编号": "C-医院-1"}, {"编号": "R4"}], [])
               and not E.only_hospital_pending([{"编号": "C-医院-1"}], [{"编号": "S-列表-1"}])))

# ---- 070：理赔层「医院名称」框、事故描述「猫爪了」 ----
r = run(FEE, kind="意外伤害医疗", events=[{"hospital": "本代码表中不存在的其他医院"}],
        invoices=[{"发票号码": "1", "现金支付": 10, "收款单位": "洛阳市第六人民医院"}])
checks.append(("治疗医院是「其他医院」、没填医院名称→待核", st(r, "C-医院-1") == "待核"))
out = E.compare({"规则输入": {"age": 30, "id_type": "身份证", "medical_kind": "意外伤害医疗", "hospital_name": "第六人民医院"},
                 "理赔层": [{"hospital": "本代码表中不存在的其他医院"}],
                 "发票证据": {"发票": [{"发票号码": "1", "现金支付": 10, "收款单位": "洛阳市第六人民医院"}]}})
checks.append(("治疗医院是「其他医院」、医院名称填了第六人民医院→和发票对上", next(x for x in out["规则"] if x["编号"] == "C-医院-1")["状态"] == "通过"))
r2, _ = run2([{"类型": "发票"}, {"类型": "未识别", "清晰": False}], {"accident_desc": "猫爪了"})
checks.append(("事故描述「猫爪了」→按意外、不卡清晰度", st(r2, "C-材料-事故证明") == "通过" and st(r2, "C-单据-清晰") == "通过"))

# ---- 089：C-医院-1 括号别名、同票号重复张的院名不丢 ----
r = run(FEE, kind="住院医疗", events=[{"hospital": "某市第一人民医院（某市东区医院）"}],
        invoices=[{"发票号码": "1", "现金支付": 10, "收款单位": "某市东区医院"}])
checks.append(("理赔层带括号别名、发票用别名→通过", st(r, "C-医院-1") == "通过"))
r = run(FEE, kind="住院医疗", events=[{"hospital": "某大学第二附属医院"}],
        invoices=[{"发票号码": "9", "现金支付": 10, "收款单位": "某大学第附属医院"},
                  {"发票号码": "9", "现金支付": 10, "收款单位": "某大学第二附属医院"}])
checks.append(("同票号两张、第一张认错第二张认对→通过", st(r, "C-医院-1") == "通过"))
r = run(FEE, kind="住院医疗", events=[{"hospital": "某县人民医院（城关分院）"}],
        invoices=[{"发票号码": "1", "现金支付": 10, "收款单位": "某县中医院"}])
checks.append(("括号里不是院名、发票是另一家→仍命中", st(r, "C-医院-1") == "命中"))

# ---- 090：括号别名是「妇幼保健院」这类不带「医院」字样的机构名 ----
r = run(FEE, kind="住院医疗", events=[{"hospital": "某市第三人民医院（某市妇幼保健院）"}],
        invoices=[{"发票号码": "1", "现金支付": 10, "收款单位": "某市妇幼保健院"}])
checks.append(("括号别名是妇幼保健院、发票用别名→通过", st(r, "C-医院-1") == "通过"))
r = run(FEE, kind="住院医疗", events=[{"hospital": "某市第三人民医院（某市妇幼保健院）"}],
        invoices=[{"发票号码": "1", "现金支付": 10, "收款单位": "另县妇幼保健院"}])
checks.append(("括号别名是妇幼保健院、发票是另一县的保健院→仍命中", st(r, "C-医院-1") == "命中"))

passed = 0
for name, ok in checks:
    print(("  ✓ " if ok else "  ✗ ") + name)
    passed += bool(ok)
print("\n自测：%d/%d 通过" % (passed, len(checks)))
raise SystemExit(0 if passed == len(checks) else 1)
