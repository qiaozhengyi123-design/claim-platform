"""从用户样板图（黑背黄四眼土狗）生成小狗动作帧。原画 = 样板里抠出来的狗，按像素格缩回原始分辨率。"""
from PIL import Image, ImageDraw
import numpy as np
import os
HERE = os.path.dirname(os.path.abspath(__file__))
full = Image.open(os.path.join(HERE, '样板抠图.png'))   # 用户给的样板图里抠出来的狗（862x1015）
G = 11.8                                      # 样板的像素格大小
w, h = round(full.width / G), round(full.height / G)
small = full.resize((w, h), Image.BOX)
a = np.array(small); a[..., 3] = np.where(a[..., 3] > 140, 255, 0)
rgb = Image.fromarray(a[..., :3]).quantize(24, method=Image.MEDIANCUT).convert('RGB')   # 收成 24 色，像素感更干净
a[..., :3] = np.array(rgb)
# 绿色杂点（抠图残留的草）改成描边色
g = (a[..., 1] > a[..., 0] + 25) & (a[..., 1] > a[..., 2]) & (a[..., 3] > 0)
a[g, :3] = (30, 24, 20)
sprite = Image.fromarray(a)
print('sprite', sprite.size)
# 拆尾巴：尾巴在右上，按样板坐标换算（原图 x≥690、y≤600 的那块）
k = lambda v: round(v / G)
tmask = Image.new('L', sprite.size, 0); ImageDraw.Draw(tmask).polygon([(k(700), k(380)), (k(870), k(380)), (k(870), k(650)), (k(735), k(610)), (k(690), k(560))], fill=255)
tail = Image.new('RGBA', sprite.size); tail.paste(sprite, (0, 0), tmask)
body = sprite.copy(); body.paste((0, 0, 0, 0), (0, 0, sprite.width, sprite.height), tmask)
PIVOT = (k(740), k(600))                      # 尾根
CW, CH = 112, 128                             # 画布（留出转身、抬脚、蹦的空间）
BASE = ((CW - w) // 2, CH - h - 2)

def dog(tail_deg=0):
    im = body.copy()
    t = tail.rotate(tail_deg, center=PIVOT, resample=Image.NEAREST)
    im.alpha_composite(t)
    return im

def place(im, dx=0, dy=0, rot=0, pivot=None, sx=1.0, sy=1.0):
    c = Image.new('RGBA', (CW, CH))
    if sx != 1.0 or sy != 1.0:
        nw = max(1, round(im.width * abs(sx))); nh = max(1, round(im.height * sy))
        s2 = im.resize((nw, nh), Image.NEAREST)
        if sx < 0: s2 = s2.transpose(Image.FLIP_LEFT_RIGHT)
        c.alpha_composite(s2, (BASE[0] + (im.width - nw) // 2 + dx, BASE[1] + (im.height - nh) + dy))
    else:
        c.alpha_composite(im, (BASE[0] + dx, BASE[1] + dy))
    if rot:
        px, py = pivot
        c = c.rotate(rot, center=(BASE[0] + px, BASE[1] + py), resample=Image.NEAREST)
    return c

F = {}
for i, d in enumerate((0, 12, 0, -12)):                                  # 待着：慢慢摇尾巴
    F['idle_%d' % i] = place(dog(d))
for i, sx in enumerate((1, .6, .15, -.4, -.85, -1, -.6, -.15, .4, .85)):   # 转一圈：横向压扁再翻面
    F['spin_%d' % i] = place(dog(0), sx=sx)
for i, (sx, sy, dy) in enumerate(((1.04, .9, 0), (1.06, .86, 0), (1.03, .93, 0), (1, 1, 0))):   # 落定：往下一沉（坐下）
    F['settle_%d' % i] = place(dog(-10), sx=sx, sy=sy)
FOOT = (w - 8, h - 1)                                                   # 后脚着地点，抬前脚绕它转
jump = []
for i in range(12):
    lift = (6, 12, 16, 12, 16, 12, 16, 12, 16, 10, 6, 0)[i]               # 前脚抬起角度
    hop = (0, -4, -8, -4, -8, -4, -8, -4, -8, -4, 0, 0)[i]
    wig = (0, 3, -3, 3, -3, 3, -3, 3, -3, 3, 0, 0)[i]                     # 扭屁股
    tl = (0, 22, -18, 22, -18, 22, -18, 22, -18, 22, -10, 0)[i]            # 摇尾巴
    F['jump_%d' % i] = place(dog(tl), dx=wig, dy=hop, rot=-lift, pivot=FOOT)
for k2, im in F.items(): assert im.size == (CW, CH)
if __name__ == '__main__':
    # 运行：python 生成像素帧.py → 在本目录重新生成 dog_*.png
    for name, frame in F.items():
        frame.save(os.path.join(HERE, 'dog_' + name + '.png'))
    import sys
    S = 3
    names = list(F)
    cols = 10
    sheet = Image.new('RGBA', (cols * CW * S, ((len(names) + cols - 1) // cols) * CH * S), (210, 225, 238, 255))
    for i, n in enumerate(names):
        sheet.alpha_composite(F[n].resize((CW * S, CH * S), Image.NEAREST), ((i % cols) * CW * S, (i // cols) * CH * S))
    sheet.save('sheet.png')
