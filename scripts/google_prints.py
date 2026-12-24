"""Google Ads prints (Triple Whale, Attribution, channel Google Ads) for the home page block.
Step 1 (needs the raw prints, never committed): python3 scripts/google_prints.py RAW_DIR
  smears campaign IDs and order numbers, writes assets/cases/google/<name>-2k.webp and a 1200px copy.
Step 2 (always): the picture on each card: three columns of the print (campaign, spend, Google ROAS), the first
  campaigns and the total row. Plain crops set side by side; no number is touched. The link opens the whole print."""
import os, sys
from PIL import Image

OUT = 'assets/cases/google/'
# print: (y of the rows whose campaign name is an ID, y of the "Live Orders" title)
RAW = {'astra-cases-us-google-esse-ano': ([998, 1166], None), 'astra-cases-us-google-ultimos-30-dias': ([], 1165),
       'astra-cases-au-google-esse-ano': ([704, 830, 1040, 1082], None), 'astra-cases-au-google-ultimos-30-dias': ([704, 746], 955),
       'astra-cases-uk-google-esse-ano': ([704, 830, 872, 956, 998, 1040, 1082], None), 'astra-cases-uk-google-ultimos-30-dias': ([704, 746, 788, 830], 1039),
       'astra-cases-nz-google-esse-ano': ([662, 746, 788, 830, 914], 1081), 'astra-cases-nz-google-ultimos-30-dias': ([], 745),
       'magic-bra-us-google-esse-ano': ([914, 956, 1040, 1166], None), 'magic-bra-us-google-ultimos-30-dias': ([872], 1207)}

def smear(im, box):
    w, h = box[2] - box[0], box[3] - box[1]
    im.paste(im.crop(box).resize((3, 1), Image.BOX).resize((w, h), Image.BILINEAR), box[:2])

if len(sys.argv) > 1:
    os.makedirs(OUT, exist_ok=True)
    for name, (ids, live) in RAW.items():
        im = Image.open(os.path.join(sys.argv[1], name + '.png')).convert('RGB')
        for y in ids: smear(im, (408, y - 14, 540, y + 14))
        if live:
            for y in range(live + 102, min(im.height + 14, live + 102 + 9 * 40), 40): smear(im, (1420, y - 14, 1604, min(im.height, y + 14)))
        im.save(OUT + 'triplewhale-' + name + '-2k.webp', 'WEBP', quality=90, method=6)
        im.resize((1200, round(im.height * 1200 / im.width)), Image.LANCZOS).save(OUT + 'triplewhale-' + name + '-2k-1200.webp', 'WEBP', quality=86, method=6)

A = 'assets/cases/astra/triplewhale-astra-straps-%s-google-esse-ano-2k'
B = OUT + 'triplewhale-%s-us-google-esse-ano-2k'
STD = ((1046, 1160), (1161, 1271))
# whole print: (spend column, ROAS column, y of the head, y of the total row)
CARD = {A % 'us': (*STD, 327, None), A % 'au': ((744, 862), (1014, 1124), 323, None), A % 'uk': (*STD, 327, None),
        B % 'astra-cases': (*STD, 327, 1230), B.replace('-us-', '-au-') % 'astra-cases': (*STD, 327, 1122),
        B.replace('-us-', '-uk-') % 'astra-cases': (*STD, 327, 1164),
        B.replace('-us-', '-nz-') % 'astra-cases': ((1046, 1170), (1171, 1281), 327, 954), B % 'magic-bra': (*STD, 327, 1230)}
ROWS, GAP = 5, 8

def total_row(im):
    """The last row whose campaign cell is white text: "(N Campaigns)"."""
    px = im.load(); best = None
    for y in range(400, im.height - 20):
        if sum(1 for x in range(414, 520) if min(px[x, y]) > 200) > 14 and sum(1 for x in range(414, 520) if px[x, y][2] - px[x, y][0] > 60) < 3: best = y
        elif best and y - best > 60: break
    return best

for base, (sp, ro, head, total) in CARD.items():
    im = Image.open(base + '.webp').convert('RGB')
    if total is None: total = total_row(im); print('total row found at', total)
    cols = [(404, 742), sp, ro]; W = sum(b - a for a, b in cols); top, bot = head - 20, head + 20 + 42 * ROWS
    H = bot - top + GAP + 34; out = Image.new('RGB', (W, H), (44, 47, 47)); x = 0
    for a, b in cols:
        out.paste(im.crop((a, top, b, bot)), (x, 0)); out.paste(im.crop((a, total - 17, b, total + 17)), (x, bot - top + GAP)); x += b - a
    dst = OUT + os.path.basename(base) + '-card.webp'; out.save(dst, 'WEBP', quality=92, method=6); print(dst, out.size)
