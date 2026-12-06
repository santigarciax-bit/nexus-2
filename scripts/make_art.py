"""Generates the atom-themed icon and installer artwork. Run: python scripts/make_art.py"""
import math, os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = os.path.join(os.path.dirname(__file__), '..', 'src-tauri')
os.makedirs(os.path.join(OUT, 'installer'), exist_ok=True)
BG, BG2 = (8, 11, 18), (22, 16, 46)
PURPLE, LILAC, CYAN = (142, 96, 246), (193, 170, 255), (110, 200, 255)

def gradient(w, h, a=BG, b=BG2):
    im = Image.new('RGB', (w, h), a)
    px = im.load()
    for y in range(h):
        for x in range(w):
            t = min(1, (x / w * 0.4 + y / h * 0.6))
            px[x, y] = tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))
    return im

def atom(size, glow=True, bg=False):
    """Atom: glowing nucleus, three tilted orbits, an electron on each."""
    S = size * 2
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    c = S / 2
    layers = []
    lw = max(2, int(S * 0.018))
    for k, ang in enumerate((0, 60, 120)):
        o = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        d = ImageDraw.Draw(o)
        rx, ry = S * 0.44, S * 0.17
        d.ellipse([c - rx, c - ry, c + rx, c + ry], outline=LILAC + (235,), width=lw)
        t = math.radians(40 + k * 95)
        ex, ey = c + rx * math.cos(t), c + ry * math.sin(t)
        r = S * 0.04
        d.ellipse([ex - r, ey - r, ex + r, ey + r], fill=CYAN + (255,))
        layers.append(o.rotate(ang, resample=Image.BICUBIC, center=(c, c)))
    if glow:
        g = Image.new('RGBA', (S, S), (0, 0, 0, 0))
        ImageDraw.Draw(g).ellipse([c - S * 0.2, c - S * 0.2, c + S * 0.2, c + S * 0.2], fill=PURPLE + (200,))
        im = Image.alpha_composite(im, g.filter(ImageFilter.GaussianBlur(S * 0.07)))
    for l in layers:
        im = Image.alpha_composite(im, l)
    n = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(n)
    r = S * 0.085
    d.ellipse([c - r, c - r, c + r, c + r], fill=(255, 255, 255, 255))
    d.ellipse([c - r * .62, c - r * .62, c + r * .62, c + r * .62], fill=PURPLE + (255,))
    im = Image.alpha_composite(im, n)
    return im.resize((size, size), Image.LANCZOS)

def font(sz, bold=True):
    for f in ('segoeuib.ttf' if bold else 'segoeui.ttf', 'arialbd.ttf', 'DejaVuSans-Bold.ttf'):
        try: return ImageFont.truetype(f, sz)
        except OSError: pass
    return ImageFont.load_default()

def stars(im, n, seed=7):
    import random
    rnd = random.Random(seed)
    d = ImageDraw.Draw(im)
    for _ in range(n):
        x, y = rnd.randrange(im.width), rnd.randrange(im.height)
        v = rnd.randrange(60, 160)
        d.point((x, y), fill=(v, v, min(255, v + 60)))

def paste_center(base, art, cx, cy):
    base.paste(art, (int(cx - art.width / 2), int(cy - art.height / 2)), art)

# App icon (rounded dark tile with the atom)
I = 1024
tile = Image.new('RGBA', (I, I), (0, 0, 0, 0))
m = Image.new('L', (I, I), 0)
ImageDraw.Draw(m).rounded_rectangle([0, 0, I - 1, I - 1], radius=230, fill=255)
tile.paste(gradient(I, I), (0, 0), m)
tile.alpha_composite(atom(int(I * 0.86)), (int(I * 0.07), int(I * 0.07)))
tile.save(os.path.join(OUT, 'app-icon.png'))

def save_bmp(im, name): im.convert('RGB').save(os.path.join(OUT, 'installer', name))

# NSIS header 150x57 and sidebar 164x314
h = gradient(150, 57); h.paste(atom(46), (6, 5), atom(46)); d = ImageDraw.Draw(h)
d.text((58, 14), 'N.E.X.U.S.', font=font(15), fill=(240, 235, 255)); d.text((59, 33), 'Intelligence System', font=font(9, False), fill=LILAC)
save_bmp(h, 'header.bmp')
s = gradient(164, 314); stars(s, 90); paste_center(s, atom(150), 82, 120); d = ImageDraw.Draw(s)
d.text((82, 235), 'N.E.X.U.S.', font=font(20), fill=(240, 235, 255), anchor='mm'); d.text((82, 260), '2.0', font=font(14), fill=LILAC, anchor='mm')
save_bmp(s, 'sidebar.bmp')

# WiX banner 493x58 and dialog 493x312 (left part is the visible art)
b = gradient(493, 58); b.paste(atom(48), (440, 5), atom(48)); d = ImageDraw.Draw(b)
d.text((14, 29), 'N.E.X.U.S. 2.0', font=font(18), fill=(240, 235, 255), anchor='lm'); save_bmp(b, 'wix-banner.bmp')
w = gradient(493, 312); stars(w, 140); paste_center(w, atom(170), 82, 110); d = ImageDraw.Draw(w)
d.text((82, 220), 'N.E.X.U.S.', font=font(22), fill=(240, 235, 255), anchor='mm'); d.text((82, 247), 'Intelligence System', font=font(11, False), fill=LILAC, anchor='mm')
save_bmp(w, 'wix-dialog.bmp')

# macOS DMG background 660x400
g = gradient(660, 400); stars(g, 220, 3); paste_center(g, atom(120), 330, 78); d = ImageDraw.Draw(g)
d.text((330, 160), 'Drag N.E.X.U.S. to Applications', font=font(15), fill=(230, 225, 250), anchor='mm')
d.line([(250, 245), (410, 245)], fill=LILAC, width=3); d.polygon([(410, 235), (428, 245), (410, 255)], fill=LILAC)
g.save(os.path.join(OUT, 'installer', 'dmg-bg.png'))
print('art ok')
