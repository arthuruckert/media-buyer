"""Astra Straps: cuts the Meta row out of the Triple Whale Attribution prints (one table with every channel), so each
platform is shown on its own. The pieces are plain crops of the print (store and period bar, column heads, Meta row),
set apart by gaps; no pixel of them is changed. Run from the repo root; needs Pillow and numpy."""
import numpy as np
from PIL import Image

D = 'assets/cases/astra/triplewhale-astra-straps-%s-attribution-meta-google-%s-tripleattribution-2k.webp'
OUT = 'assets/cases/astra/triplewhale-astra-straps-%s-meta-%s-2k.webp'
COLS = {('us', 'esse-ano'): (805, 1493), ('us', 'ultimos-30-dias'): (805, 1473), ('au', 'esse-ano'): (653, 1346),
        ('au', 'ultimos-30-dias'): (653, 1331), ('uk', 'esse-ano'): (805, 1479), ('uk', 'ultimos-30-dias'): (805, 1458)}
HEAD, FIRST, PITCH, ROW = (307, 347), 347, 42, 42

ref = np.asarray(Image.open(D % ('us', 'esse-ano')).convert('L')).astype(float)[393:427, 320:392]
for (store, win), (x0, x1) in COLS.items():
    im = Image.open(D % (store, win)).convert('RGB')
    g = np.asarray(im.convert('L')).astype(float)
    err, y = min((np.abs(g[y:y + 34, 320:392] - ref).mean(), y) for y in range(350, g.shape[0] - 40))
    top = y - 4
    pad, gap, lw = 28, 12, 170
    W = pad * 2 + lw + (x1 - x0); H = pad * 2 + 44 + 20 + (HEAD[1] - HEAD[0]) + gap + ROW
    out = Image.new('RGB', (W, H), (27, 28, 28))
    out.paste(im.crop((22, 8, 516 if win == 'esse-ano' else 541, 52)), (pad, pad))
    yh = pad + 44 + 20; yr = yh + HEAD[1] - HEAD[0] + gap
    for x, a, b in ((pad, 315, 315 + lw), (pad + lw, x0, x1)):
        out.paste(im.crop((a, HEAD[0], b, HEAD[1])), (x, yh)); out.paste(im.crop((a, top, b, top + ROW)), (x, yr))
    out.save(OUT % (store, win), 'WEBP', quality=95, method=6)
    print(store, win, 'row at', top, 'err %.1f' % err, out.size)
