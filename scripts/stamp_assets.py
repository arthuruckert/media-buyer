#!/usr/bin/env python3
"""Add ?v=<content hash> to the site's own CSS and JS links, so a browser never mixes an old file with a new page.
Run after any CSS or JS change, then run build_cases.py. With --check it only reports what is out of date."""
import hashlib, pathlib, re, sys
ROOT = pathlib.Path(__file__).resolve().parent.parent
check, stale = '--check' in sys.argv, 0
def stamp(path, pattern, base):
    global stale
    text = path.read_text(encoding='utf-8')
    def sub(m):
        file = (base / m.group(2)).resolve()
        return f"{m.group(1)}{m.group(2)}?v={hashlib.sha1(file.read_bytes()).hexdigest()[:8]}{m.group(4)}"
    new = re.sub(pattern, sub, text)
    if new != text:
        stale += 1; print('out of date:' if check else 'stamped:', path.relative_to(ROOT))
        if not check: path.write_text(new, encoding='utf-8')
for js in sorted((ROOT / 'js').glob('*.js')):  # first the dynamic imports: they change the hash of the file that holds them
    stamp(js, r"""(import\(\s*['"])(\./[\w-]+\.js)(\?v=\w+)?(['"])""", js.parent)
LINK = r"""((?:href|src)=")((?:\.\./)?(?:css|js)/[\w-]+\.(?:css|js))(\?v=\w+)?(")"""
stamp(ROOT / 'index.html', LINK, ROOT); stamp(ROOT / 'cases/_template.html', LINK, ROOT / 'cases'); stamp(ROOT / 'intro/index.html', LINK, ROOT / 'intro')
print('files out of date:' if check else 'files stamped:', stale)
sys.exit(1 if check and stale else 0)
