# -*- coding: utf-8 -*-
from pathlib import Path
from 规则引擎 import (
    classify_case,
    check_occupation,
    check_address,
    check_minor_relationship,
    check_accident_policy,
    check_prior_claims,
)

results = []

def check(name, condition):
    results.append((name, bool(condition)))

check("4499.99元是简易", classify_case(4499.99) == "简易案件")
check("4500元是普通", classify_case(4500) == "普通案件")

check("餐饮经理在饭店工作通过", check_occupation(35, "男", "4030110", "某某饭店")["通过"])
check("餐饮经理在保险公司工作不通过", not check_occupation(35, "男", "4030110", "民生保险")["通过"])
check("62岁农民可以工作", check_occupation(62, "男", "5010101", "无")["通过"])
check("62岁男性餐饮经理应提示离退休", not check_occupation(62, "男", "4030110", "某某饭店")["通过"])
check("15岁学生通过", check_occupation(15, "男", "2090114", "某某学校")["通过"])
check("5岁学龄前通过", check_occupation(5, "女", "8010103", "无")["通过"])

check("农村地址详细通过", check_address("河南省某县某镇某村第三组10号")["通过"])
check("农村地址缺组号不通过", not check_address("河南省某县某镇某村")["通过"])
check("镇地址有组通过（077）", check_address("河南省某县某镇6组")["通过"])
check("镇地址有区号通过（077）", check_address("河南省某县某镇3区5号")["通过"])
check("镇地址只写社区没号不通过（077）", not check_address("河南省某县某镇某社区")["通过"])
check("镇地址只到镇不通过（077）", not check_address("河南省某县某某镇")["通过"])
check("城市地址详细通过", check_address("河南省某市某区某路8号3单元601室")["通过"])
check("城市地址缺门牌不通过", not check_address("河南省某市某区某路")["通过"])

check("未成年户口本齐全通过", check_minor_relationship(5, False, True, True, True, False, False, "户口本")["通过"])
check("未成年缺户口本首页不通过", not check_minor_relationship(5, False, True, False, True, False, False, "户口本")["通过"])
check("户主不是父母缺关系证明不通过", not check_minor_relationship(17, False, False, False, False, False, False, "身份证")["通过"])
check("18岁以上非本人申请不通过", not check_minor_relationship(19, False, True, False, False, True, True, "身份证")["通过"])

policies = [
    {"状态": "有效", "险种名称": "民生附加康乐意外伤害医疗保险", "生效日期": "2026-05-31", "保险止期": "2027-05-31"}
]
check("有效意外医疗在期间内通过", check_accident_policy(policies, "2026-11-09")["通过"])
check("出险日期不在期间不通过", not check_accident_policy(policies, "2025-11-09")["通过"])
check("没有意外医疗不通过", not check_accident_policy([{"状态": "有效", "险种名称": "住院医疗保险", "生效日期": "2026-01-01", "保险止期": "2027-01-01"}], "2026-11-09")["通过"])
check("未结案提示占用", not check_prior_claims([{"案件状态": "理赔中"}])["通过"])
check("已结案不占用", check_prior_claims([{"案件状态": "结案"}])["通过"])

lines = [("# " + name if ok else "× " + name) for name, ok in results]
lines.append("")
lines.append("全部通过" if all(ok for _, ok in results) else "存在失败")
out = Path(__file__).resolve().parent / "自测结果.txt"
out.write_text("\n".join(lines), encoding="utf-8")
print("全部通过" if all(ok for _, ok in results) else "存在失败")
