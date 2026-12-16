"""App icon / logo generator: "sword in the coffee", pixel art in the in-game Neon palette.
Usage: python3 scripts/icon/make-icons.py [--android]
Writes public/icon-*.png, public/favicon.png, public/logo.png; with --android also the launcher
icons under android/ (that changes the native fingerprint = new APK needed, so keep it separate
from web-only updates)."""
import os, sys
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
NEON = dict(o='#12131a', w='#f4f1e8', k='#b8bccb', K='#5a5f75', a='#ffcc33', A='#d48a1c',
            n='#b0703c', N='#6e3f22')
BG, DISC, RIM = '#1b1d26', '#2a2d3b', '#3ff0ff'
ROWS = [r for r in open(os.path.join(HERE, 'logo.txt')).read().split('\n') if r.strip()]


def sprite(grid, scale, disc=True, rim=True):
    """Transparent image of grid*scale px: optional neon disc + sprite centred."""
    n = grid * scale
    im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    if disc:
        pad = scale * 0.5
        d.ellipse([pad, pad, n - pad - 1, n - pad - 1], fill=DISC, outline=RIM if rim else None,
                  width=max(1, scale) if rim else 0)
    h, w = len(ROWS), max(map(len, ROWS))
    ox, oy = (grid - w) // 2, (grid - h) // 2
    for j, r in enumerate(ROWS):
        for i, ch in enumerate(r):
            if ch in NEON:
                d.rectangle([(i + ox) * scale, (j + oy) * scale, (i + ox + 1) * scale - 1, (j + oy + 1) * scale - 1], fill=NEON[ch])
    return im


def on_bg(size, inner, round_mask=False):
    """Paste `inner` centred on a BG square (or BG circle)."""
    im = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    bg = Image.new('RGBA', (size, size), BG)
    mask = Image.new('L', (size, size), 0)
    md = ImageDraw.Draw(mask)
    if round_mask:
        md.ellipse([0, 0, size - 1, size - 1], fill=255)
    else:
        md.rounded_rectangle([0, 0, size - 1, size - 1], radius=size // 6, fill=255)
    im.paste(bg, (0, 0), mask)
    off = (size - inner.width) // 2
    im.alpha_composite(inner, (off, off))
    return im


def fit(img, size):
    return img.resize((size, size), Image.NEAREST if size >= img.width else Image.LANCZOS)


def web():
    pub = os.path.join(ROOT, 'public')
    sprite(32, 16).save(os.path.join(pub, 'logo.png'))                      # 512, transparent corners
    on_bg(512, sprite(32, 16)).save(os.path.join(pub, 'icon-512.png'))
    on_bg(192, sprite(32, 6)).save(os.path.join(pub, 'icon-192.png'))
    full = Image.new('RGBA', (512, 512), BG)                                 # maskable: art inside 80% safe zone
    full.alpha_composite(sprite(32, 12), (64, 64))
    full.save(os.path.join(pub, 'icon-maskable-512.png'))
    on_bg(180, fit(sprite(30, 6), 180)).save(os.path.join(pub, 'apple-touch-icon.png'))
    sprite(32, 2).resize((32, 32), Image.LANCZOS).save(os.path.join(pub, 'favicon.png'))


def android():
    res = os.path.join(ROOT, 'android/app/src/main/res')
    for dpi, mult in dict(mdpi=1, hdpi=1.5, xhdpi=2, xxhdpi=3, xxxhdpi=4).items():
        legacy = int(48 * mult)
        big = sprite(32, 16)
        on_bg(legacy, big.resize((legacy, legacy), Image.LANCZOS)).save(f'{res}/mipmap-{dpi}/ic_launcher.png')
        on_bg(legacy, big.resize((legacy, legacy), Image.LANCZOS), round_mask=True).save(f'{res}/mipmap-{dpi}/ic_launcher_round.png')
        fg = int(108 * mult)                                                  # adaptive: 108dp, safe zone 66dp
        canvas = Image.new('RGBA', (fg, fg), (0, 0, 0, 0))
        art = big.resize((int(72 * mult), int(72 * mult)), Image.LANCZOS)
        canvas.alpha_composite(art, ((fg - art.width) // 2, (fg - art.height) // 2))
        canvas.save(f'{res}/mipmap-{dpi}/ic_launcher_foreground.png')
    path = f'{res}/values/ic_launcher_background.xml'
    open(path, 'w').write('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n'
                          f'    <color name="ic_launcher_background">{BG.upper()}</color>\n</resources>\n')


web()
if '--android' in sys.argv:
    android()
