#!/usr/bin/env python3
# Erzeugt die PNG-Symbole der installierten App aus web/icon.svg (Pfade des Zeichens, Farben): python3 werkzeuge/symbole.py
# iOS nimmt für den Startbildschirm nur PNG (apple-touch-icon, ohne eigene Rundung); Android braucht dazu ein Symbol, dessen
# Zeichen in der sicheren Zone liegt (maskable). Nötig ist Pillow; die Ergebnisse in web/symbole/ gehören zum Quelltext.
import math
import re
from pathlib import Path
from PIL import Image, ImageDraw

WEB = Path(__file__).resolve().parent.parent / 'web'
svg = (WEB / 'icon.svg').read_text(encoding='utf8')
hintergrund = re.search(r'<rect[^>]*fill="(#[0-9A-Fa-f]{6})"', svg).group(1)
zeichen = re.findall(r'<path fill="(#[0-9A-Fa-f]{6})" d="([^"]+)"', svg)
radius = float(re.search(r'rx="([\d.]+)"', svg).group(1)) / 32
versatz = [float(x) for x in re.search(r'translate\(([\d.]+) ([\d.]+)\)', svg).groups()]


def bogen(x, y, r, gross, sinn, zx, zy):
    """Punkte eines Kreisbogens (SVG-Befehl A mit gleichen Radien) bis zum Ziel."""
    mx, my, dx, dy = (x + zx) / 2, (y + zy) / 2, (zx - x) / 2, (zy - y) / 2
    halb = math.hypot(dx, dy)
    r = max(r, halb)
    h = math.sqrt(r * r - halb * halb) / halb * (-1 if gross == sinn else 1)
    cx, cy = mx - dy * h, my + dx * h
    a, b = math.atan2(y - cy, x - cx), math.atan2(zy - cy, zx - cx)
    if sinn and b < a: b += 2 * math.pi
    if not sinn and b > a: b -= 2 * math.pi
    return [(cx + r * math.cos(a + (b - a) * i / 90), cy + r * math.sin(a + (b - a) * i / 90)) for i in range(1, 91)]


def flaechen(d):
    """Je Teilpfad seine Eckpunkte. Erlaubt sind M, L, H, V, Z und A mit gleichen Radien; Löcher gibt es nicht."""
    unbekannt = re.sub(r'[MLHVAZ\d\s.,-]', '', d)
    if unbekannt:
        raise SystemExit(f'web/icon.svg: Pfadbefehl {unbekannt} kennt dieses Werkzeug nicht')
    x = y = 0
    out = []
    for befehl, rest in re.findall(r'([MLHVAZ])([^MLHVAZ]*)', d):
        z = [float(n) for n in re.findall(r'-?[\d.]+', rest)]
        if befehl == 'M':
            out.append([])
        if befehl in 'ML':
            for i in range(0, len(z), 2):
                x, y = z[i], z[i + 1]
                out[-1].append((x, y))
        elif befehl == 'H':
            x = z[0]; out[-1].append((x, y))
        elif befehl == 'V':
            y = z[0]; out[-1].append((x, y))
        elif befehl == 'A':
            for i in range(0, len(z), 7):
                rx, ry, _, gross, sinn, zx, zy = z[i:i + 7]
                if rx != ry:
                    raise SystemExit('web/icon.svg: nur Kreisbögen')
                out[-1] += bogen(x, y, rx, gross, sinn, zx, zy)
                x, y = zx, zy
    return [[(px + versatz[0], py + versatz[1]) for px, py in f] for f in out]


def symbol(kante, massstab=1.0, rund=False):
    g = 8  # Überabtastung für glatte Schrägen und Bögen
    n = kante * g
    bild = Image.new('RGBA', (n, n), (0, 0, 0, 0))
    z = ImageDraw.Draw(bild)
    if rund:
        z.rounded_rectangle((0, 0, n - 1, n - 1), radius * n, fill=hintergrund)
    else:
        z.rectangle((0, 0, n, n), fill=hintergrund)
    f = n / 32
    for farbe, pfad in zeichen:
        for ecken in flaechen(pfad):
            z.polygon([((x - 16) * massstab * f + n / 2, (y - 16) * massstab * f + n / 2) for x, y in ecken], fill=farbe)
    bild = bild.resize((kante, kante), Image.LANCZOS)
    return bild if rund else bild.convert('RGB')


ziel = WEB / 'symbole'
ziel.mkdir(exist_ok=True)
symbol(180, .94).save(ziel / 'apple-touch-icon.png', optimize=True)
symbol(192, rund=True).save(ziel / 'symbol-192.png', optimize=True)
symbol(512, rund=True).save(ziel / 'symbol-512.png', optimize=True)
symbol(512, .8).save(ziel / 'symbol-maske-512.png', optimize=True)
for p in sorted(ziel.iterdir()):
    print(p.name, p.stat().st_size, 'Byte')
