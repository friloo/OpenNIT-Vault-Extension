"""Erzeugt Symbol und Logo-Dateien der Erweiterung aus dem OpenNIT-Logo.

Aufruf (Pillow nötig):
    python3 tools/make_brand_assets.py <favicon-default.png> <logo-default.png> extension

Die beiden Vorlagen liegen in OpenNIT unter public/assets/img/. Geschrieben werden
icon16/32/48/128.png (Bildmarke auf weißer Kachel, damit sie auch auf dunklen
Browserleisten erkennbar bleibt), logo.png und mark.png für die Erweiterungsseiten
sowie brand.js mit beiden Bildern als kleine Daten-URLs für die Elemente auf der
Webseite.
"""
import base64, io, sys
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

def data_url(img):
    b = io.BytesIO(); img.save(b, 'PNG', optimize=True)
    return 'data:image/png;base64,' + base64.b64encode(b.getvalue()).decode()
small_mark, small_word = fit_h(mark, 44), fit_h(word, 48)
js = ("'use strict';\n\n/*\n * OpenNIT Vault – Marke für die Elemente auf der Webseite\n *\n"
      " * Bildmarke und Schriftzug von OpenNIT als kleine Daten-URLs. Inhaltsskripte\n"
      " * können Dateien der Erweiterung nur über web_accessible_resources laden, was\n"
      " * die Erweiterung für jede Seite erkennbar machte – deshalb liegen die beiden\n"
      " * Bilder hier im Skript.\n */\n"
      f"var VaultBrand = {{\n    mark: '{data_url(small_mark)}',\n    markW: {small_mark.width // 2}, markH: {small_mark.height // 2},\n"
      f"    wordmark: '{data_url(small_word)}',\n    wordW: {small_word.width // 3}, wordH: {small_word.height // 3},\n}};\n"
      "if (typeof self !== 'undefined') self.VaultBrand = VaultBrand;\n")
open(f'{OUT}/brand.js', 'w').write(js)
print('mark', mark.size, 'word', word.size, 'brand.js', len(js))
