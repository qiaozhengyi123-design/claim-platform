# 理赔月报海报：在干净底板上按原海报的位置和样式写字
import os
from PIL import Image, ImageDraw, ImageFont, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
F_CN = os.path.join(HERE, "字体", "NotoSansSC-Bold-子集.otf")          # 原海报的中文是思源黑体粗体，这里带了只含用得到的字的子集
F_SUB = os.path.join(HERE, "字体", "NotoSansSC-Regular-机构名.otf")    # 422：标语下面那行机构名
F_NUM = os.path.join(HERE, "字体", "Anton-Regular.ttf")               # 所有数字。422：原来大数字用另一种宽字体硬压窄，4562 和 2818.56 压得不一样扁，下面三行又是瘦高的
CN_MONTH = ["", "一", "二", "三", "四", "五", "六", "七", "八", "九", "十", "十一", "十二"]

# 三张小贴士卡片在底板上的位置；原海报这三类的卡片直接从底板上取
CARD_BOX = [(33, 1166, 317, 1378), (324, 1166, 618, 1378), (625, 1166, 910, 1378)]
ORIGINAL_CARDS = {"外伤": 0, "骨骼/运动系统疾病": 1, "心脑血管疾病": 2}
SHOW_NAME = {"外伤": ("外伤", "（含动物咬伤、创伤等）")}
TIPS = {  # 原海报以外的类进了前三时用（标题, 文字行）
    "呼吸系统疾病": ("呼吸系统防护", ["换季注意保暖，", "勤洗手、常通风；", "流感高发期", "少去人群密集处，", "咳嗽发热及时就医。"]),
    "消化系统疾病": ("消化系统养护", ["三餐规律，", "少吃生冷辛辣；", "注意饮食卫生，", "腹痛便血别硬扛，", "及时就医检查。"]),
    "恶性肿瘤": ("肿瘤早筛早治", ["戒烟限酒，", "均衡饮食；", "定期体检筛查，", "身体异常", "早发现早治疗。"]),
    "泌尿生殖系统疾病": ("泌尿生殖健康", ["多喝水、不憋尿，", "注意个人卫生；", "定期妇科、", "泌尿检查，", "不适及时就医。"]),
    "神经系统疾病": ("神经系统养护", ["规律作息，", "避免熬夜劳累；", "头晕头痛反复", "要及时就医，", "别自行扛着。"]),
    "内分泌代谢疾病": ("血糖血脂管理", ["控制饮食，", "少油少盐少糖；", "坚持运动，", "定期监测", "血糖血脂。"]),
    "眼耳鼻喉疾病": ("五官健康", ["少看屏幕，", "注意用眼休息；", "鼻咽不适", "别拖延，", "及时就医检查。"]),
    "感染性疾病": ("预防感染", ["勤洗手、戴口罩，", "按时接种疫苗；", "发热皮疹", "及时就医，", "避免传染家人。"]),
    "其他": ("健康管理", ["规律作息，", "均衡饮食；", "坚持运动，", "定期体检，", "有不适及时就医。"]),
}


def font(path, size):
    return ImageFont.truetype(path, size)


def text_mask(text, fnt, stretch_x=1.0):
    l, t, r, b = fnt.getbbox(text)
    m = Image.new("L", (r - l + 4, b - t + 4), 0)
    ImageDraw.Draw(m).text((2 - l, 2 - t), text, font=fnt, fill=255)
    if stretch_x != 1.0:
        m = m.resize((max(1, int(m.width * stretch_x)), m.height), Image.LANCZOS)
    return m


def vgrad(w, h, stops):
    g = Image.new("RGB", (1, h))
    for y in range(h):
        p = y / max(1, h - 1)
        for i in range(len(stops) - 1):
            (p0, c0), (p1, c1) = stops[i], stops[i + 1]
            if p0 <= p <= p1:
                k = (p - p0) / max(1e-6, p1 - p0)
                g.putpixel((0, y), tuple(int(c0[j] + (c1[j] - c0[j]) * k) for j in range(3)))
                break
    return g.resize((w, h))


NUM_STRETCH = 1.12   # 原海报件数的数字比 Anton 略宽一点，全图统一
GOLD_FACE = [(0, (255, 244, 200)), (0.3, (250, 224, 150)), (0.55, (240, 196, 105)), (1, (200, 138, 45))]
GOLD_SIDE = [(0, (150, 100, 30)), (1, (90, 55, 12))]


def paste_gold(img, mask, x, y, depth=6):
    """3D 金字：阴影 → 往右下的厚度 → 渐变正面 → 深色描边"""
    w, h = mask.size
    sh = Image.new("L", (w + 40, h + 40), 0)
    sh.paste(mask, (20 + depth, 20 + depth + 3))
    sh = sh.filter(ImageFilter.GaussianBlur(6))
    img.paste(Image.new("RGB", sh.size, (0, 0, 20)), (x - 20, y - 20), sh.point(lambda v: v * 0.6))
    side = vgrad(w, h, GOLD_SIDE)
    for i in range(depth, 0, -1):
        img.paste(side, (x + int(i * 0.6), y + i), mask)
    edge = mask.filter(ImageFilter.MaxFilter(3))
    img.paste(Image.new("RGB", (w, h), (120, 80, 20)), (x, y), edge)
    img.paste(vgrad(w, h, GOLD_FACE), (x, y), mask)
    hi = Image.new("L", (w, h), 0)
    hi.paste(mask.point(lambda v: v // 3), (0, 1))
    img.paste(Image.new("RGB", (w, h), (255, 252, 230)), (x, y - 1), ImageChops_subtract(mask, hi))


def ImageChops_subtract(a, b):
    from PIL import ImageChops
    return ImageChops.subtract(a, b).point(lambda v: v // 3)


def paste_flat(img, mask, x, y, color, shadow=True):
    if shadow:
        sh = Image.new("L", (mask.width + 10, mask.height + 10), 0)
        sh.paste(mask, (3, 4))
        sh = sh.filter(ImageFilter.GaussianBlur(2))
        img.paste(Image.new("RGB", sh.size, (0, 0, 25)), (x, y), sh.point(lambda v: v * 0.5))
    img.paste(Image.new("RGB", mask.size, color), (x, y), mask)


def gold_number(img, digits, unit, cx, bottom, digit_h, unit_size, depth, gap=5):
    """数字 + 单位（件/万），整体以 cx 居中，数字底部对齐 bottom。字形不压扁；太长（上亿）整体缩小，两边都离中间竖线远一点。"""
    l, t, r, b = font(F_NUM, 100).getbbox("0")
    dm = text_mask(digits, font(F_NUM, int(100 * digit_h / (b - t))), NUM_STRETCH)
    if dm.width > 330:
        dm = dm.resize((330, int(dm.height * 330 / dm.width)), Image.LANCZOS)
    um = text_mask(unit, font(F_CN, unit_size))
    x = int(cx - (dm.width + gap + um.width) / 2)
    paste_gold(img, dm, x, bottom - dm.height, depth)
    paste_gold(img, um, x + dm.width + gap, bottom - um.height + 2, max(2, depth // 3))


def org_line(img, org):
    """422：标语下面印的是「民生保险洛阳中支」，做一家机构的时候换成那家的名字：先用上下两边的底色把原字盖掉，再写。"""
    x0, x1, y0, y1 = 292, 652, 367, 405
    box = img.crop((x0, y0, x1, y1))
    top, bot = img.crop((x0, y0 - 1, x1, y0)), img.crop((x0, y1, x1, y1 + 1))
    k = Image.linear_gradient("L").resize(box.size)
    img.paste(Image.composite(bot.resize(box.size), top.resize(box.size), k), (x0, y0))
    text = "民生保险" + org
    f, gap = font(F_SUB, 29), min(15, (x1 - x0 - 12 - 29 * len(text)) // max(1, len(text) - 1))
    x = 471 - (29 * len(text) + gap * (len(text) - 1)) / 2
    d = ImageDraw.Draw(img)
    for i, ch in enumerate(text):
        d.text((x + i * (29 + gap), 384), ch, font=f, fill=(252, 222, 142), anchor="lm")


def centered(img, text, fnt, cx, cy, color, shadow=True, max_w=None):
    m = text_mask(text, fnt)
    if max_w and m.width > max_w:
        m = m.resize((max_w, int(m.height * max_w / m.width)), Image.LANCZOS)
    paste_flat(img, m, int(cx - m.width / 2), int(cy - m.height / 2), color, shadow)


def tip_card(tpl, cat, slot):
    x0, y0, x1, y1 = CARD_BOX[slot]
    W, H = x1 - x0, y1 - y0
    if cat in ORIGINAL_CARDS:
        bx = CARD_BOX[ORIGINAL_CARDS[cat]]
        return tpl.crop(bx).resize((W, H), Image.LANCZOS)
    # 原海报没有的类：用卡片框，左边画圆形图标，右边金色标签 + 白字
    card = tpl.crop(CARD_BOX[1]).resize((W, H), Image.LANCZOS)
    d = ImageDraw.Draw(card)
    d.rounded_rectangle((4, 4, W - 5, H - 5), 14, fill=(10, 30, 82))
    title, lines = TIPS.get(cat, TIPS["其他"])
    d.ellipse((12, 18, 104, 110), fill=(250, 250, 250))
    d.ellipse((17, 23, 99, 105), fill=(14, 48, 128))
    centered(card, title[:2], font(F_CN, 30), 58, 64, (255, 255, 255), shadow=False)
    tf = font(F_CN, 18)
    tw = tf.getbbox(title)[2] + 24
    d.rounded_rectangle((112, 22, 112 + tw, 56), 8, fill=(244, 200, 110))
    d.text((124, 27), title, font=tf, fill=(30, 25, 40))
    lf = font(F_CN, 17)
    for i, ln in enumerate(lines):
        d.text((112, 72 + i * 27), ln, font=lf, fill=(255, 255, 255))
    return card


def render(tpl_path, out_path, period, month, cases, wan, top3, org=""):
    """top3: [(类名, 件数), ...] 最多 3 个；period 是「2026年1月」「2026年」「2026年1月5日-2月10日」；month 不是 0 时飘带写「一月理赔疾病类型」（原海报的写法）；org 空 = 全洛阳"""
    tpl = Image.open(tpl_path).convert("RGB")
    img = tpl.copy()
    # 胶囊：2026年11月理赔情况汇总（深蓝字，无阴影）
    centered(img, f"{period}理赔情况汇总", font(F_CN, 34), 470, 442, (8, 26, 74), shadow=False, max_w=440)
    if org:
        org_line(img, org)
    # 大数字
    gold_number(img, str(cases), "件", 241, 638, 86, 44, 7)
    gold_number(img, wan, "万", 685, 638, 86, 44, 7)
    # 飘带：十一月理赔疾病类型TOP3
    centered(img, f"{CN_MONTH[month]}月理赔疾病类型TOP3" if month else f"{period.split('年')[0]}年理赔疾病类型TOP3" if len(period) < 12 else "理赔疾病类型TOP3", font(F_CN, 34), 471, 697, (255, 255, 255), max_w=405)
    # 三行：病种名 + 件数
    for i, (cat, n) in enumerate(top3[:3]):
        cy = [781, 903, 1020][i]
        name, sub = SHOW_NAME.get(cat, (cat, ""))
        m = text_mask(name, font(F_CN, 34))
        paste_flat(img, m, 251, cy - m.height // 2, (255, 255, 255))
        if sub:
            s = text_mask(sub, font(F_CN, 23))
            paste_flat(img, s, 251 + m.width - 2, cy - s.height // 2 + 1, (255, 255, 255))
        bottom = [827, 945, 1064][i]
        probe = font(F_NUM, 100).getbbox("0")
        nm = text_mask(str(n), font(F_NUM, int(100 * 76 / (probe[3] - probe[1]))), NUM_STRETCH)   # 原海报件数数字高约 76 像素
        um = text_mask("件", font(F_CN, 30))
        right = 845
        x = right - um.width - 6 - nm.width
        if x < 660:   # 422：四位数会压到虚线上（1038）→ 把数字底下那段虚线盖掉
            y = [821, 940, 1055][i]
            strip = tpl.crop((x - 14, y - 12, 660, y - 5))
            img.paste(strip, (x - 14, y - 3))
        paste_gold(img, nm, x, bottom - nm.height, 4)
        paste_gold(img, um, right - um.width, bottom - um.height + 1, 2)
    # 健康小贴士卡片，跟着前三的顺序
    for slot, (cat, _) in enumerate(top3[:3]):
        img.paste(tip_card(tpl, cat, slot), CARD_BOX[slot][:2])
    img.save(out_path)
    return out_path
