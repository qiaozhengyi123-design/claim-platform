# 生成一个简洁的应用头像：理赔补件通知
from PIL import Image, ImageDraw, ImageFont

W = 512
img = Image.new("RGBA", (W, W), (0, 0, 0, 0))
d = ImageDraw.Draw(img)

# 圆角方块背景（蓝色系）
r = 96
for y in range(W):
    t = y / (W - 1)
    rr = int(30 + (11 - 30) * t)
    gg = int(111 + (79 - 111) * t)
    bb = int(255 + (216 - 255) * t)
    d.line([(0, y), (W, y)], fill=(rr, gg, bb, 255))

mask = Image.new("L", (W, W), 0)
md = ImageDraw.Draw(mask)
md.rounded_rectangle([0, 0, W - 1, W - 1], radius=r, fill=255)
img.putalpha(mask)

d = ImageDraw.Draw(img)
font = None
for path in (r"C:\Windows\Fonts\msyhbd.ttc", r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\simhei.ttf"):
    try:
        font = ImageFont.truetype(path, 190)
        break
    except Exception:
        continue
if font is None:
    font = ImageFont.load_default()

text = "补件"
bbox = d.textbbox((0, 0), text, font=font)
tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
d.text(((W - tw) / 2 - bbox[0], (W - th) / 2 - bbox[1] - 10), text, font=font, fill=(255, 255, 255, 255))

out = r"C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\工作流\01_自动理赔\资料确认\应用头像-理赔补件通知.png"
img.save(out, "PNG")
print("SAVED " + out)
