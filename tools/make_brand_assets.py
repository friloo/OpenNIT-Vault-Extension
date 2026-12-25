"""Erzeugt Symbol und Logo-Dateien der Erweiterung aus dem OpenNIT-Logo.

Aufruf (Pillow nötig):
    python3 tools/make_brand_assets.py <favicon-default.png> <logo-default.png> extension

Die beiden Vorlagen liegen in OpenNIT unter public/assets/img/. Geschrieben werden
icon16/32/48/128.png (Bildmarke auf weißer Kachel, damit sie auch auf dunklen
Browserleisten erkennbar bleibt) sowie logo.png und mark.png für die Seiten der
Erweiterung und ihre Elemente auf der Webseite.
"""
import sys
from PIL import Image, ImageDraw
SRC_MARK, SRC_WORD, OUT = sys.argv[1], sys.argv[2], sys.argv[3]
mark = Image.open(SRC_MARK).convert('RGBA')
word = Image.open(SRC_WORD).convert('RGBA')
# transparente Ränder abschneiden, damit die Marke die Kachel sauber füllt
mark = mark.crop(mark.getbbox()); word = word.crop(word.getbbox())

def icon(size):
    k = 8 if size <= 48 else 4            # Überabtastung
    S = size * k
    im = Image.new('RGBA', (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    r = round(S * 0.19)
    d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, fill=(255, 255, 255, 255))
    if size >= 32:                         # feine Kontur, damit die Kachel auf hellen Leisten Halt hat
        bw = max(1, round(k * size / 64))
        d.rounded_rectangle([0, 0, S - 1, S - 1], radius=r, outline=(209, 213, 219, 255), width=bw)
    pad = 0.10 if size <= 16 else 0.13
    box = round(S * (1 - 2 * pad))
    f = min(box / mark.width, box / mark.height)   # auch vergrößern: die Vorlage ist kleiner als die überabgetastete Kachel
    m = mark.resize((round(mark.width * f), round(mark.height * f)), Image.LANCZOS)
    im.alpha_composite(m, ((S - m.width) // 2, (S - m.height) // 2))
    return im.resize((size, size), Image.LANCZOS)

for s in (16, 32, 48, 128):
    icon(s).save(f'{OUT}/icon{s}.png', optimize=True)

def fit_h(img, h):
    return img.resize((round(img.width * h / img.height), h), Image.LANCZOS)
fit_h(word, 104).save(f'{OUT}/logo.png', optimize=True)
fit_h(mark, 96).save(f'{OUT}/mark.png', optimize=True)

print('mark', mark.size, 'word', word.size)
