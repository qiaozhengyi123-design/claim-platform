# -*- coding: utf-8 -*-
"""生成平台图标（紫底白字「理」）。"""
from PIL import Image, ImageDraw, ImageFont

SIZE = 256
TOP = (109, 102, 240)
BOTTOM = (75, 67, 216)

image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
gradient = Image.new("RGB", (SIZE, SIZE))
pixels = gradient.load()
for y in range(SIZE):
    t = y / (SIZE - 1)
    color = tuple(int(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3))
    for x in range(SIZE):
        pixels[x, y] = color

mask = Image.new("L", (SIZE, SIZE), 0)
ImageDraw.Draw(mask).rounded_rectangle([0, 0, SIZE - 1, SIZE - 1], radius=58, fill=255)
image.paste(gradient, (0, 0), mask)

draw = ImageDraw.Draw(image)
font = ImageFont.truetype(r"C:\Windows\Fonts\msyhbd.ttc", 150, index=0)
text = "理"
bbox = draw.textbbox((0, 0), text, font=font)
x = (SIZE - (bbox[2] - bbox[0])) / 2 - bbox[0]
y = (SIZE - (bbox[3] - bbox[1])) / 2 - bbox[1] - 8
draw.text((x, y), text, font=font, fill=(255, 255, 255, 255))

image.save(r"C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\源码\平台图标.png")
image.save(
    r"C:\Users\qzy\Desktop\智能体平台总工作区\工作区\理赔助手\自动理赔平台\源码\平台图标.ico",
    sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)],
)
print("icon ok")
