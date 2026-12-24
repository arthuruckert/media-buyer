#!/usr/bin/env python3
"""Render the case pages: cases/<slug>.html from cases/_template.html + assets/cases/*.json.

Usage (from anywhere):
  python3 scripts/build_cases.py          write pages, fill missing thumbnails and image sizes
  python3 scripts/build_cases.py --check  change nothing; exit 1 if any output would change

Needs Python 3.8+ and Pillow (only to create missing thumbnails and read image sizes).

What it does
  * Reads every assets/cases/*.json (format: build spec section 6.1) and orders the cases by "index".
  * Fills the derived fields and writes them back into the JSON so it stays the single record:
      items[].src        thumbnail; created from items[].full when empty or missing on disk
      items[].w / h      pixel size of items[].full
      logo.w / h, cover.w / h, cover.thumb
  * Thumbnails (recipe of spec section 1): WebP quality 78, max width 1200 px, aspect kept, metadata
    stripped, saved as assets/cases/thumbs/<original-basename>.webp (an original in a sub-folder such as
    assets/cases/astra-straps/x.png keeps its folder: thumbs/cases/astra-straps/x.webp). When the WebP is not
    smaller than the original, the original is used instead. Images wider than 800 px also get
    <basename>-640.webp, which the page offers through srcset. Existing thumbnails are never re-encoded.
  * Renders each page from the template. Prev / next follow "index" and wrap from the last to the first.

Optional fields (a page without them renders exactly as before)
  metrics[].sub          small muted sub-label under a short metric label (period, source); any metric with a
                         "sub" switches the figures block to the compact "key numbers" layout (4 tiles: one row
                         of 4 from 768 px; otherwise rows of 3)
  shots_title            heading of the gallery on pages without sections (default "Screenshots")
  items[].short          short caption shown under the print where it is featured in a section
  items[].window         short time-window label (for example "Last 365 days") shown above the caption in the
                         creatives grid; without it the card has no label
  sections[].stack       true: prints one under the other beside the text (wide, low table excerpts)
  sections[].wide        true: prints take the whole column, under the text, and large screens get the original
                         file (whole-screen prints, so the date in the menu bar can be read)
  items[].figures        [{"label", "value"}, ...] shown large above the print where it is featured in a section
  items[].crop           the part of the print shown in the creatives grid: {"box": [x, y, w, h]} in pixels of
                         items[].full, plus "pad": "#rrggbb" to centre the box on a square of that colour.
                         Saved once as thumbs/<...>/<name>-crop-<x>-<y>-<w>-<h>[-<pad>].webp; the lightbox and
                         the link still show the whole print
  sections[]             evidence sections shown before the full gallery, in this order:
                           {"id", "title", "lead", "switch": aria-label of the switch (default "Store"),
                            "items": ["<items[].full>", {"full": "<items[].full>", "tab": "US"}, ...]}
                         with a "tab" on every item, the section gets a small switch (one button per tab, in
                         order of first use) that shows one tab's prints at a time; without tabs all are shown
  creatives              one more section of the same shape, rendered after the results as the separate
                         "Creatives" sub-section (not numbered) with a compact grid; it may add
                         "stats": [{"label", "value", "sub"}] (figures shown next to its lead) and lists the
                         source names of its prints once under the lead
  When "sections" or "creatives" is present the full gallery stays on the page, collapsed behind an
  "All screenshots (n)" control, and every print carries its full caption for the lightbox.
  all_label              name of that control when the gallery also holds other images (default "All screenshots")
  A brand name longer than LONG_NAME characters gets case__name--long (logo above the name on narrow phones).

Template syntax (cases/_template.html)
  {{name}}                           value from the page context (already HTML-escaped where needed)
  <!--each:name--> ... <!--/each:name-->   repeated for every entry of the list "name"
  <!--if:name--> ... <!--/if:name-->       kept only when "name" is non-empty
  <!--# ... -->                      template comment, removed from the output
"""
import argparse
import html
import json
import pathlib
import re
import sys
from collections import ChainMap

ROOT = pathlib.Path(__file__).resolve().parent.parent
TEMPLATE = ROOT / 'cases' / '_template.html'
DATA = ROOT / 'assets' / 'cases'
THUMBS = DATA / 'thumbs'
OUT = ROOT / 'cases'

MAX_W = 1200
SMALL_W = 640
SMALL_FROM = 800          # originals wider than this also get a -640 variant
QUALITY = 78

SOURCE_LABELS = {          # keep in sync with js/gallery.js
    'meta': 'Meta Ads Manager', 'triple-whale': 'Triple Whale', 'sigma': 'Sigma', 'motion': 'Motion',
    'shopify': 'Shopify', 'creative': 'Creative', 'product': 'Product',
}
PLATES = {'white': 'logo-plate--white', 'dark': 'logo-plate--dark', 'round': 'logo-plate--round',
          'tall': 'logo-plate--dark logo-plate--tall',
          'plain': 'logo-plate--plain'}
FACT_LABELS = (('role', 'Role'), ('period', 'Period'), ('markets', 'Markets'))
SIZES = {
    'wide': '(min-width: 1480px) 1320px, 92vw',
    'half': '(min-width: 1480px) 660px, (min-width: 768px) 46vw, 92vw',
    'third': '(min-width: 1480px) 440px, (min-width: 768px) 30vw, 46vw',
}

SIZES_EV = {              # featured prints (sections) and the creatives grid; 'row' sizes come from each print's share
    'split': '(min-width: 1480px) 880px, (min-width: 1025px) 60vw, (min-width: 768px) 92vw, 92vw',
    'grid': '(min-width: 1100px) 420px, (min-width: 768px) 46vw, 46vw',
    'grid-one': '(min-width: 1480px) 900px, (min-width: 768px) 70vw, 92vw',
}
TALL_EV = 1.6             # a featured print counts as a phone print (narrow column) when h > w * TALL_EV
LONG_NAME = 24            # brand names longer than this stack under the logo on narrow phones

E = lambda s: html.escape(str(s), quote=True)


class Build:
    def __init__(self, check):
        self.check = check
        self.changes = []

    # ---------- files ----------
    def write(self, path, text):
        old = path.read_text(encoding='utf-8') if path.exists() else None
        if old == text:
            return
        self.changes.append(('update ' if old is not None else 'create ') + str(path.relative_to(ROOT)))
        if not self.check:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text, encoding='utf-8')

    # ---------- images ----------
    @staticmethod
    def derived(full_rel, suffix=''):
        """thumbs/ path for an original: assets/x.png -> thumbs/x.webp, assets/cases/a/x.png -> thumbs/cases/a/x.webp."""
        rel = pathlib.PurePosixPath(full_rel)
        if rel.parts and rel.parts[0] == 'assets':
            rel = pathlib.PurePosixPath(*rel.parts[1:])
        return THUMBS.joinpath(*rel.parent.parts, rel.stem + suffix + '.webp')

    @staticmethod
    def size(rel):
        from PIL import Image
        with Image.open(ROOT / rel) as im:
            return im.size

    def encode(self, src_rel, dest, width):
        """Encode src as WebP at most `width` wide into dest. Returns dest's byte size."""
        from PIL import Image
        self.changes.append('create ' + str(dest.relative_to(ROOT)))
        if self.check:
            return None
        with Image.open(ROOT / src_rel) as im:
            im.load()
            if im.mode == 'P':
                im = im.convert('RGBA')
            if im.mode in ('RGBA', 'LA'):
                if im.getchannel('A').getextrema() == (255, 255):
                    im = im.convert('RGB')
                elif im.mode == 'LA':
                    im = im.convert('RGBA')
            elif im.mode not in ('RGB', 'RGBA'):
                im = im.convert('RGB')
            if im.width > width:
                im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
            dest.parent.mkdir(parents=True, exist_ok=True)
            im.save(dest, 'WEBP', quality=QUALITY, method=6)
        return dest.stat().st_size

    def thumb(self, full_rel, current=''):
        """Return the display image for full_rel: an existing thumb, a new one, or the original."""
        if current and (current == full_rel or (ROOT / current).exists()):
            return current
        dest = self.derived(full_rel)
        rel = dest.relative_to(ROOT).as_posix()
        if dest.exists():
            return rel
        n = self.encode(full_rel, dest, MAX_W)
        if n is not None and n >= (ROOT / full_rel).stat().st_size:
            dest.unlink()
            self.changes[-1] = 'keep original ' + full_rel
            return full_rel
        return rel

    def crop(self, it):
        """Return (path, w, h) of the grid crop of an item (created when missing), or None without items[].crop."""
        spec = it.get('crop')
        if not spec:
            return None
        x, y, w, h = (int(v) for v in spec['box'])
        pad = spec.get('pad', '')
        if not (0 <= x and 0 <= y and w > 0 and h > 0 and x + w <= it['w'] and y + h <= it['h']):
            raise SystemExit('crop box %r is outside %s (%dx%d)' % (spec['box'], it['full'], it['w'], it['h']))
        if pad and not re.fullmatch(r'#[0-9a-fA-F]{6}', pad):
            raise SystemExit('crop pad %r of %s must be #rrggbb' % (pad, it['full']))
        side = max(w, h)
        out_w, out_h = (side, side) if pad else (w, h)
        dest = self.derived(it['full'], '-crop-%d-%d-%d-%d%s' % (x, y, w, h, ('-' + pad[1:].lower()) if pad else ''))
        rel = dest.relative_to(ROOT).as_posix()
        if dest.exists():
            return rel, out_w, out_h
        self.changes.append('create ' + rel)
        if not self.check:
            from PIL import Image
            with Image.open(ROOT / it['full']) as im:
                part = im.convert('RGB').crop((x, y, x + w, y + h))
            if pad:
                canvas = Image.new('RGB', (side, side), pad)
                canvas.paste(part, ((side - w) // 2, (side - h) // 2))
                part = canvas
            dest.parent.mkdir(parents=True, exist_ok=True)
            part.save(dest, 'WEBP', quality=QUALITY, method=6)
        return rel, out_w, out_h

    def small(self, thumb_rel, full_rel, full_w):
        """Return the -640 srcset variant for full_rel (created when missing), or None when there is none."""
        if thumb_rel == full_rel or full_w <= SMALL_FROM:
            return None
        dest = self.derived(full_rel, '-%d' % SMALL_W)
        if not dest.exists():
            self.encode(full_rel, dest, SMALL_W)
        return dest.relative_to(ROOT).as_posix()

    # ---------- data ----------
    def load(self):
        cases = []
        for p in sorted(DATA.glob('*.json')):
            raw = p.read_text(encoding='utf-8')
            d = json.loads(raw)
            self.fill(d)
            self.write(p, json.dumps(d, indent=2, ensure_ascii=False) + '\n')
            cases.append(d)
        cases.sort(key=lambda d: int(d['index']))
        if not cases:
            raise SystemExit('no assets/cases/*.json found')
        return cases

    def fill(self, d):
        logo = d['logo']
        logo['w'], logo['h'] = self.size(logo['src'])
        cov = d['cover']
        cov['w'], cov['h'] = self.size(cov['src'])
        cov['thumb'] = self.thumb(cov['src'], cov.get('thumb', ''))
        for it in d['items']:
            it['w'], it['h'] = self.size(it['full'])
            it['src'] = self.thumb(it['full'], it.get('src', ''))

    # ---------- template ----------
    @staticmethod
    def render(tpl, ctx):
        def each(m):
            seq = ctx[m.group(1)]
            return ''.join(Build.render(m.group(2), ChainMap(el, ctx)) for el in seq)
        tpl = re.sub(r'<!--each:(\w+)-->(.*?)<!--/each:\1-->', each, tpl, flags=re.S)
        tpl = re.sub(r'<!--if:(\w+)-->(.*?)<!--/if:\1-->',
                     lambda m: Build.render(m.group(2), ctx) if ctx[m.group(1)] else '', tpl, flags=re.S)

        def val(m):
            if m.group(1) not in ctx:
                raise KeyError('template placeholder {{%s}} has no value' % m.group(1))
            return str(ctx[m.group(1)])
        return re.sub(r'\{\{(\w+)\}\}', val, tpl)

    @staticmethod
    def caption_attr(it, rich):
        """data-caption for the lightbox (full caption); only on pages that use sections."""
        return ' data-caption="%s"' % E(it['caption']) if rich and it.get('caption') else ''

    def shot_ctx(self, it, mode, share=1.0, wide=False):
        """One featured print in a section ('row' / 'split'), in the compact creatives grid ('grid'), or alone
        in a creatives panel ('grid-one', shown whole). share: its part of the row width (rows fill the column)."""
        img, iw, ih, srcset, lb_attr = it['src'], it['w'], it['h'], '', ''
        cut = self.crop(it) if mode == 'grid' else None
        if cut:
            img, iw, ih = cut
            # the lightbox shows the whole print: give it the regular thumbnail and the print's own size
            lb_attr = ' data-thumb="../%s" data-w="%d" data-h="%d"' % (E(it['src']), it['w'], it['h'])
        else:
            sm = self.small(it['src'], it['full'], it['w'])
            if sm:
                sizes = SIZES_EV[mode] if mode != 'row' else '(min-width: 1480px) %dpx, (min-width: 768px) %dvw, 92vw' % (
                    round(1360 * share), max(1, round(92 * share)))
                big = ', ../%s %dw' % (E(it['full']), it['w']) if wide and it['w'] > MAX_W else ''
                srcset = ' srcset="../%s %dw, ../%s %dw%s" sizes="%s"' % (
                    E(sm), SMALL_W, E(it['src']), min(it['w'], MAX_W), big, sizes)
        grid = mode.startswith('grid')
        return {
            'full': E(it['full']), 'thumb': E(img), 'srcset_attr': srcset,
            'w': iw, 'h': ih, 'alt': E(it['alt']), 'lb_attr': lb_attr,
            'source': E(it.get('source', '')), 'store': E(it.get('store', '')),
            'period': E(it.get('period', '')), 'attribution': E(it.get('attribution', '')),
            'caption_attr': self.caption_attr(it, True),
            # featured rows name the source; the creatives grid names the time window (sources sit under the lead)
            'kicker': E(it.get('window', '')) if grid else
                      E(SOURCE_LABELS.get(it.get('source', ''), it.get('source', ''))),
            'short': E(it.get('short') or it.get('caption') or it['alt']),
            'ar': '%.4f' % (it['w'] / it['h']),
            'shot_cls': (' ev__shot--tall' if not grid and it['h'] > it['w'] * TALL_EV else '') +
                        (' ev__shot--crop' if cut else '') + (' ev__shot--wide' if wide else ''),
            'figures': [] if grid else [{'f_label': E(f['label']), 'f_value': E(f['value'])}
                                        for f in it.get('figures') or []],
        }

    def section_ctx(self, d, sec, num, by_full, compact):
        """Context of one evidence section; compact=True is the creatives sub-section."""
        sid = sec['id']
        if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', sid):
            raise SystemExit('%s: section id %r must be lowercase letters, digits and hyphens' % (d['slug'], sid))
        refs = []
        for r in sec['items']:
            full, tab = (r, '') if isinstance(r, str) else (r['full'], r.get('tab', ''))
            if full not in by_full:
                raise SystemExit('%s: section %r names %r, which is not an items[].full' % (d['slug'], sid, full))
            refs.append((by_full[full], tab))
        tabs = []
        for _, t in refs:
            if t and t not in tabs:
                tabs.append(t)
        if tabs and any(not t for _, t in refs):
            raise SystemExit('%s: section %r mixes items with and without "tab"' % (d['slug'], sid))
        groups = [(t, [it for it, tt in refs if tt == t]) for t in tabs] or [('', [it for it, _ in refs])]
        most = max(len(g) for _, g in groups)
        wide = bool(sec.get('wide')) and not compact
        mode = 'grid' if compact else ('split' if (most == 1 or sec.get('stack')) and not wide else 'row')
        prefix = 'ev-' + sid
        panels = []
        for i, (label, group) in enumerate(groups):
            pid = prefix + ('-' + re.sub(r'[^a-z0-9]+', '-', label.lower()).strip('-') if label else '-all')
            n = len(group)
            # creatives grid: the column count follows each panel's own number of prints
            list_cls = ('ev__grid' + (' ev__grid--one' if n == 1 else ' ev__grid--few' if n == 2 else '')
                        if compact else 'ev__row' + (' ev__row--stack' if sec.get('stack') else ''))
            shot_mode = 'grid-one' if compact and n == 1 else mode
            panels.append({
                'pid': pid, 'plabel': E(label), 'on_cls': ' is-on' if i == 0 else '',
                'shots': [self.shot_ctx(it, shot_mode, (it['w'] / it['h']) / sum(g['w'] / g['h'] for g in group),
                                        wide)
                          for it in group], 'list_cls': list_cls,
            })
        sources = []
        if compact:
            for it, _ in refs:
                label = SOURCE_LABELS.get(it.get('source', ''), it.get('source', ''))
                if label and label not in sources:
                    sources.append(label)
        stats = [{'s_label': E(s['label']), 's_value': E(s['value']), 's_sub': E(s.get('sub', ''))}
                 for s in (sec.get('stats') or [])] if compact else []
        return {
            'sid': prefix, 'num': '%02d' % num, 'title': E(sec['title']), 'lead': E(sec.get('lead', '')),
            'switch_label': E(sec.get('switch') or 'Store'),
            'tabs': [{'tpid': p['pid'], 'tlabel': p['plabel'], 'pressed': 'true' if i == 0 else 'false'}
                     for i, p in enumerate(panels)] if tabs else [],
            'panels': panels, 'sec_cls': ' ev__sec--' + mode,
            'gid': E(d['slug'] + '-' + sid),
            'sources_list': E(' · '.join(sources)), 'stats': stats,
        }

    def sections_ctx(self, d):
        """(results sections, [creatives sub-section] or [])."""
        by_full = {it['full']: it for it in d['items']}
        secs = list(d.get('sections') or [])
        out = [self.section_ctx(d, s, i, by_full, False) for i, s in enumerate(secs, 1)]
        cre = [self.section_ctx(d, d['creatives'], 0, by_full, True)] if d.get('creatives') else []
        ids = [s['sid'] for s in out + cre]
        if len(set(ids)) != len(ids):
            raise SystemExit('%s: section ids must be unique' % d['slug'])
        return out, cre

    def item_ctx(self, n, it, cols3, rich=False):
        tall = it['h'] > it['w'] * 1.05
        wide = bool(it.get('wide'))
        cls = (' shot--wide' if wide else '') + (' shot--tall' if tall else '')
        span = 'wide' if wide and not tall else ('third' if (tall or cols3) else 'half')
        srcset = ''
        sm = self.small(it['src'], it['full'], it['w'])
        if sm:
            tw = min(it['w'], MAX_W)
            srcset = ' srcset="../%s %dw, ../%s %dw" sizes="%s"' % (E(sm), SMALL_W, E(it['src']), tw, SIZES[span])
        src_label = SOURCE_LABELS.get(it.get('source', ''), it.get('source', ''))
        if it.get('caption'):
            cap = E(it['caption'])
        else:
            parts = [E(p) for p in (it.get('store', ''), it.get('period', '')) if p]
            cap = ' · '.join(([f'<span class="shot__src">{E(src_label)}</span>'] if src_label else []) + parts)
        return {
            'n': n, 'cls': cls, 'full': E(it['full']), 'thumb': E(it['src']), 'srcset_attr': srcset,
            'w': it['w'], 'h': it['h'], 'alt': E(it['alt']),
            'source': E(it.get('source', '')), 'store': E(it.get('store', '')),
            'period': E(it.get('period', '')), 'attribution': E(it.get('attribution', '')),
            'cap_html': cap, 'caption_attr': self.caption_attr(it, rich),
        }

    def page_ctx(self, d, prev, nxt, total):
        cov = d['cover']
        cov_srcset = ''
        sm = self.small(cov['thumb'], cov['src'], cov['w'])
        if sm:
            cov_srcset = ' srcset="../%s %dw, ../%s %dw" sizes="(min-width: 1025px) 44vw, 92vw"' % (
                E(sm), SMALL_W, E(cov['thumb']), min(cov['w'], MAX_W))
        facts = [{'k': label, 'v': E(d['facts'][key])} for key, label in FACT_LABELS
                 if d.get('facts', {}).get(key)]
        cols3 = int(d.get('gallery_cols') or 0) == 3
        sections, creatives = self.sections_ctx(d)
        evidence = bool(sections or creatives)
        keys = any(m.get('sub') for m in d['metrics'])
        metrics = [{'label': E(m['label']), 'value': E(m['value']), 'sub': E(m.get('sub', '')),
                    'v_cls': ' metric__v--multi' if keys and ' / ' in m['value'] else ''} for m in d['metrics']]
        metrics_cls = (' case__metrics--keys' + (' case__metrics--4' if len(metrics) == 4 else '')) if keys else ''
        return {
            'slug': E(d['slug']), 'anchor': E(d['anchor']), 'idx': '%02d' % int(d['index']), 'total': '%02d' % total,
            'brand': E(d['brand']), 'lede': E(d['lede']), 'file': E(d['file']), 'tagline': E(d['tagline']),
            'name_cls': ' case__name--long' if len(d['brand']) > LONG_NAME else '',
            'logo_src': E(d['logo']['src']), 'logo_w': d['logo']['w'], 'logo_h': d['logo']['h'],
            'logo_cls': PLATES.get(d['logo'].get('plate', ''), 'logo-plate--plain'),
            'tags': [{'text': E(t)} for t in d.get('tags', [])],
            'facts': facts,
            'headline_html': d['headline_html'],
            'metrics': metrics, 'metrics_cls': metrics_cls,
            'body': [{'text': E(p)} for p in d['body']],
            'cover_src': E(cov['thumb']), 'cover_srcset_attr': cov_srcset, 'cover_w': cov['w'], 'cover_h': cov['h'],
            'cover_alt': E(cov['alt']), 'cover_tag': E(cov.get('tag', '')),
            'sources_line': E(d.get('sources_line', '')), 'shots_title': E(d.get('shots_title') or 'Screenshots'),
            'gallery_cls': ' gallery--3' if cols3 else '',
            'items': [self.item_ctx(n, it, cols3, evidence) for n, it in enumerate(d['items'], 1)],
            'sections': sections, 'results': bool(sections), 'creatives': creatives,
            'evidence': evidence, 'plain': not evidence,
            'item_count': len(d['items']), 'all_label': E(d.get('all_label') or 'All screenshots'),
            'prev_slug': E(prev['slug']), 'prev_brand': E(prev['brand']),
            'next_slug': E(nxt['slug']), 'next_brand': E(nxt['brand']),
        }

    def run(self):
        tpl = TEMPLATE.read_text(encoding='utf-8')
        tpl = re.sub(r'[ \t]*<!--#.*?-->[ \t]*\n?', '', tpl, flags=re.S)
        cases = self.load()
        n = len(cases)
        for i, d in enumerate(cases):
            ctx = self.page_ctx(d, cases[i - 1], cases[(i + 1) % n], n)
            self.write(OUT / (d['slug'] + '.html'), self.render(tpl, ctx))
        for c in self.changes:
            print(('would ' if self.check else '') + c)
        print('%d case page(s); %d change(s)%s' % (n, len(self.changes), ' pending' if self.check else ''))
        return 1 if (self.check and self.changes) else 0


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('--check', action='store_true', help='exit 1 if any output would change; write nothing')
    sys.exit(Build(ap.parse_args().check).run())
