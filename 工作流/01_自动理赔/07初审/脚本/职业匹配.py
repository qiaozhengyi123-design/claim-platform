# -*- coding: utf-8 -*-
"""判断保单层职业与工作单位是否匹配（供 GUI 调用）
用法：python 职业匹配.py <年龄> <性别> <职业代码> <工作单位>
输出：匹配 / 不匹配：原因1；原因2 / 待核：原因
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
try:
    import 规则引擎 as g
except Exception as exc:
    print('待核：规则引擎加载失败 ' + str(exc))
    raise SystemExit(0)


def main():
    if len(sys.argv) < 5:
        print('待核：参数不足')
        return
    age, gender, code, unit = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]
    try:
        age_val = int(float(age))
    except Exception:
        print('待核：年龄无效 ' + str(age))
        return
    try:
        r = g.check_occupation(age_val, gender, code, unit)
    except Exception as exc:
        print('待核：' + str(exc))
        return
    if r.get('通过'):
        print('匹配')
    else:
        issues = r.get('问题') or []
        print('不匹配：' + '；'.join(issues[:2]))


if __name__ == '__main__':
    main()
