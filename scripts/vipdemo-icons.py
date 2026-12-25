#!/usr/bin/env python3
"""สร้างไอคอนของ VIP Demo: ปิดแถบชื่อหน่วยงานราชการในโลโก้ (แถบทองด้านล่าง) แล้วเขียน SYNTHETIC DEMO แทน
ใช้: python3 scripts/vipdemo-icons.py  → vipdemo/icons/ (commit ผลลัพธ์ · build-vipdemo.sh คัดลอกทับไอคอนของระบบจริง)"""
import os, sys
from PIL import Image, ImageDraw, ImageFont
ROOT = os.path.join(os.path.dirname(__file__), '..')
SRC = {'icons/pk-icon-192.png': 'pk-icon-192.png', 'icons/pk-icon-512.png': 'pk-icon-512.png',
       'icons/pk-maskable-512.png': 'pk-maskable-512.png', 'icons/pk-apple-touch-180.png': 'pk-apple-touch-180.png',
       'icons/pk-smart-logo.webp': 'pk-smart-logo.webp', 'pk-favicon.png': 'pk-favicon.png'}
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
gold = lambda p: p[3] > 200 and p[0] > 190 and p[1] > 150 and p[0] - p[2] > 45 and p[2] < 215  # ทอง (รวมทองอ่อนของแถบชื่อ)

def band(im):
    w, h = im.size; px = im.load(); x0, x1 = int(w * .35), int(w * .65)
    rows = [y for y in range(int(h * .62), h) if sum(gold(px[x, y]) for x in range(x0, x1)) / (x1 - x0) > .15]
    if not rows: sys.exit('ไม่พบแถบชื่อหน่วยงาน')
    # แถบล่างสุดที่ต่อเนื่อง (เว้นได้ไม่เกิน 3 แถว)
    seg = [rows[-1]]
    for y in reversed(rows[:-1]):
        if seg[-1] - y <= 3: seg.append(y)
        else: break
    y0, y1 = min(seg), max(seg)
    cols = [x for x in range(w) if sum(gold(px[x, y]) for y in range(y0, y1 + 1)) > (y1 - y0) * .3]
    return min(cols), y0, max(cols), y1

for src, dst in SRC.items():
    im = Image.open(os.path.join(ROOT, 'public', src)); mode = im.mode; im = im.convert('RGBA')
    bx0, by0, bx1, by1 = band(im); bh = by1 - by0 + 1; cap = max(2, bh // 2)
    d = ImageDraw.Draw(im)
    ins = max(1, bh // 8)
    d.rounded_rectangle([bx0 + max(1, bh // 5), by0 + ins, bx1 - max(1, bh // 5), by1 - ins], radius=max(1, bh // 3), fill=(214, 172, 84, 255))
    size = max(6, int(bh * .62)); f = ImageFont.truetype(FONT, size); t = 'SYNTHETIC DEMO'
    while d.textlength(t, font=f) > (bx1 - bx0 - 2 * cap) and size > 5: size -= 1; f = ImageFont.truetype(FONT, size)
    d.text(((bx0 + bx1) / 2, (by0 + by1) / 2), t, font=f, fill=(16, 37, 78, 255), anchor='mm')
    out = os.path.join(ROOT, 'vipdemo/icons', dst)
    (im if mode == 'RGBA' else im.convert('RGB')).save(out, **({'quality': 90} if dst.endswith('.webp') else {'optimize': True}))
    print(f'{dst}: แถบ x{bx0}-{bx1} y{by0}-{by1}')
