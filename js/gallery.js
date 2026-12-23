// Gallery: filterable screenshot grids and one shared lightbox, for the home page and the case pages.
// Contract: build spec 3.14 (markup) and 4.3 (API). Without JS every item stays visible and its link
// opens the full image, so this file only adds filters, the viewer and keyboard/swipe navigation.

const SOURCE_LABELS = {
  meta: 'Meta Ads Manager', 'triple-whale': 'Triple Whale', sigma: 'Sigma', motion: 'Motion',
  shopify: 'Shopify', creative: 'Creative', product: 'Product',
};
const sourceLabel = v => SOURCE_LABELS[v] || v;
const FACETS = [
  { key: 'source', name: 'Source', label: sourceLabel },
  { key: 'store', name: 'Store', label: v => v },
];
const SHOT_HASH = /^#(shot-\d+)$/;
const SWIPE = 50;

const doc = document;
const root = doc.documentElement;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const emit = (name, detail) => doc.dispatchEvent(new CustomEvent(name, { detail }));
const states = new Map();

/* ---------- grid + filters ---------- */

function itemData(el) {
  const link = el.querySelector('a.shot__link');
  const img = el.querySelector('img');
  const d = el.dataset;
  return {
    src: d.full || (link && link.href) || (img && img.src) || '',
    // optional data-thumb / data-w / data-h: the grid shows a crop, the viewer the whole print (case pages)
    thumb: d.thumb || (img ? (img.currentSrc || img.src) : ''),
    alt: img ? img.alt : '',
    caption: d.caption || '', // optional data-caption (case pages with sections); the viewer falls back to alt
    w: +d.w || (img ? +img.getAttribute('width') || 0 : 0),
    h: +d.h || (img ? +img.getAttribute('height') || 0 : 0),
    meta: [d.source ? sourceLabel(d.source) : '', d.store, d.period, d.attribution].filter(Boolean).join(' · '),
    id: el.id || '',
  };
}

const matches = (el, active, skip) =>
  FACETS.every(f => f.key === skip || !active[f.key] || el.dataset[f.key] === active[f.key]);

function applyFilters(st, announce) {
  let shown = 0;
  for (const el of st.items) {
    const ok = matches(el, st.active);
    el.hidden = !ok;
    if (ok) shown++;
  }
  for (const { f, buttons } of st.groups) {
    const pool = st.items.filter(el => matches(el, st.active, f.key));
    for (const b of buttons) {
      const v = b.dataset.value;
      b.lastChild.textContent = '(' + (v ? pool.filter(el => el.dataset[f.key] === v).length : pool.length) + ')';
      b.setAttribute('aria-pressed', String(st.active[f.key] === v));
    }
  }
  if (announce && st.status) st.status.textContent = `Showing ${shown} of ${st.items.length} screenshots`;
}

function buildFilters(st) {
  for (const f of FACETS) {
    const values = [];
    for (const el of st.items) {
      const v = (el.dataset[f.key] || '').trim();
      if (v && !values.includes(v)) values.push(v);
    }
    if (values.length < 2) continue;
    const group = doc.createElement('div');
    group.className = 'gallery__facet';
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Filter screenshots by ' + f.name.toLowerCase());
    const label = doc.createElement('span');
    label.className = 'gallery__facet-label';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = f.name;
    group.append(label);
    const buttons = [['', 'All'], ...values.map(v => [v, f.label(v)])].map(([value, text]) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.className = 'gallery__chip';
      b.dataset.value = value;
      const n = doc.createElement('span');
      n.className = 'gallery__chip-n';
      b.append(text + ' ', n);
      b.addEventListener('click', () => {
        st.active[f.key] = value;
        applyFilters(st, true);
      });
      group.append(b);
      return b;
    });
    st.groups.push({ f, buttons });
    st.box.append(group);
  }
  st.box.hidden = !st.groups.length;
  applyFilters(st, false);
}

function resetFilters(st) {
  for (const k of Object.keys(st.active)) st.active[k] = '';
  applyFilters(st, false);
}

function openFrom(st, el, trigger) {
  const vis = st.items.filter(x => !x.hidden);
  open(vis.map(itemData), Math.max(0, vis.indexOf(el)), { trigger });
}

function bind(rootEl) {
  if (states.has(rootEl)) return;
  const st = {
    items: Array.from(rootEl.querySelectorAll('[data-shot]')),
    active: { source: '', store: '' },
    box: rootEl.querySelector('[data-gallery-filters]'),
    status: rootEl.querySelector('[data-gallery-status]'),
    groups: [],
  };
  states.set(rootEl, st);
  rootEl.addEventListener('click', e => {
    const link = e.target.closest('a.shot__link');
    if (!link || !rootEl.contains(link) || e.defaultPrevented) return;
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; // keep "open in new tab"
    const el = link.closest('[data-shot]');
    if (!el || !st.items.includes(el)) return;
    e.preventDefault();
    openFrom(st, el, link);
  });
  if (st.box) buildFilters(st);
}

function init(scope = doc) {
  const roots = Array.from(scope.querySelectorAll('[data-gallery]'));
  if (scope !== doc && scope.matches && scope.matches('[data-gallery]')) roots.unshift(scope);
  roots.forEach(bind);
}

/* ---------- lightbox ---------- */

let lb = null, ui = null;
let list = [], cur = 0, trigger = null, prevUrl = '', urlTouched = false;
let lockedBySite = false, prevOverflow = '', inerted = [], hideTimer = 0, loadToken = 0;
let touch = null;

const ICON = d => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;

function build() {
  lb = doc.createElement('div');
  lb.className = 'lb';
  lb.hidden = true;
  lb.setAttribute('role', 'dialog');
  lb.setAttribute('aria-modal', 'true');
  lb.setAttribute('aria-label', 'Screenshot viewer');
  lb.setAttribute('data-lenis-prevent', '');
  lb.innerHTML = `
    <div class="lb__top">
      <p class="lb__count"></p>
      <a class="lb__orig" href="#" target="_blank" rel="noopener">Full size <span aria-hidden="true">↗</span></a>
      <button class="lb__close" type="button" aria-label="Close viewer">${ICON('M6 6l12 12M18 6L6 18')}</button>
    </div>
    <figure class="lb__stage">
      <img class="lb__img" alt="">
      <figcaption class="lb__text"><span class="lb__cap"></span><span class="lb__meta"></span></figcaption>
    </figure>
    <button class="lb__prev" type="button" aria-label="Previous screenshot">${ICON('M15 18l-6-6 6-6')}</button>
    <button class="lb__next" type="button" aria-label="Next screenshot">${ICON('M9 18l6-6-6-6')}</button>
    <p class="sr-only" aria-live="polite" data-lb-live></p>`;
  const q = s => lb.querySelector(s);
  ui = {
    count: q('.lb__count'), orig: q('.lb__orig'), close: q('.lb__close'), stage: q('.lb__stage'),
    img: q('.lb__img'), cap: q('.lb__cap'), meta: q('.lb__meta'), prev: q('.lb__prev'), next: q('.lb__next'),
    live: q('[data-lb-live]'),
  };
  ui.close.addEventListener('click', close);
  ui.prev.addEventListener('click', () => step(-1));
  ui.next.addEventListener('click', () => step(1));
  lb.addEventListener('click', e => {
    if (e.target === lb || e.target === ui.stage) close();
  });
  lb.addEventListener('touchstart', e => {
    const t = e.touches[0];
    touch = e.touches.length === 1 ? { x: t.clientX, y: t.clientY } : null;
  }, { passive: true });
  lb.addEventListener('touchmove', e => { if (e.touches.length > 1) touch = null; }, { passive: true });
  lb.addEventListener('touchend', e => {
    if (!touch || (window.visualViewport && visualViewport.scale > 1.05)) return; // pinch-zoomed: let it pan
    const t = e.changedTouches[0], dx = t.clientX - touch.x, dy = t.clientY - touch.y;
    touch = null;
    if (Math.abs(dx) >= SWIPE && Math.abs(dx) > Math.abs(dy) * 1.2 && list.length > 1) step(dx < 0 ? 1 : -1);
  }, { passive: true });
  doc.body.append(lb);
}

function normalize(it) {
  return {
    src: it.src, thumb: it.thumb || '', alt: it.alt || '', caption: it.caption || '', meta: it.meta || '',
    w: it.w || 0, h: it.h || 0, id: it.id || '',
  };
}

function show(i, announce) {
  const n = list.length;
  cur = ((i % n) + n) % n;
  const it = list[cur], img = ui.img, token = ++loadToken;
  if (it.w && it.h) { img.width = it.w; img.height = it.h; } else { img.removeAttribute('width'); img.removeAttribute('height'); }
  img.alt = it.alt;
  const swap = it.thumb && it.thumb !== it.src;
  img.classList.toggle('is-loading', swap);
  img.src = swap ? it.thumb : it.src;
  if (swap) {
    const full = new Image();
    full.src = it.src;
    (full.decode ? full.decode() : new Promise((ok, fail) => { full.onload = ok; full.onerror = fail; }))
      .then(() => {
        if (token !== loadToken) return;
        img.src = it.src;
        img.classList.remove('is-loading');
        preload();
      })
      .catch(() => { if (token === loadToken) img.classList.remove('is-loading'); });
  } else {
    preload();
  }
  ui.cap.textContent = it.caption || it.alt;
  ui.meta.textContent = it.meta;
  ui.meta.hidden = !it.meta;
  ui.count.textContent = `${cur + 1} / ${n}`;
  ui.orig.href = it.src;
  ui.prev.hidden = ui.next.hidden = n < 2;
  if (announce) ui.live.textContent = `${it.alt} (${cur + 1} of ${n})`;
  if (it.id && SHOT_HASH.test('#' + it.id) && doc.body.dataset.page === 'case') {
    urlTouched = setUrl('#' + it.id) || urlTouched;
  }
}

function setUrl(url) {
  try { history.replaceState(history.state, '', url); return true; } catch (err) { return false; } // sandboxed frames
}

function preload() {
  if (list.length < 2 || (navigator.connection && navigator.connection.saveData)) return;
  for (const d of [1, -1]) {
    const it = list[(cur + d + list.length) % list.length];
    if (it.src) new Image().src = it.src;
  }
}

function step(d) {
  if (list.length > 1) show(cur + d, true);
}

function focusables() {
  return [ui.orig, ui.close, ui.prev, ui.next].filter(el => !el.hidden);
}

function onKey(e) {
  if (!lb || lb.hidden) return;
  const k = e.key;
  if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
  if (k === 'ArrowRight' || k === 'ArrowLeft') { e.preventDefault(); step(k === 'ArrowRight' ? 1 : -1); return; }
  if (k === 'Home' || k === 'End') { e.preventDefault(); show(k === 'Home' ? 0 : list.length - 1, true); return; }
  if (k === 'Tab') {
    const f = focusables(), first = f[0], last = f[f.length - 1];
    if (!lb.contains(doc.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && doc.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && doc.activeElement === last) { e.preventDefault(); first.focus(); }
  }
}

function lock() {
  const S = window.Site;
  lockedBySite = !!(S && typeof S.lock === 'function');
  if (lockedBySite) S.lock('gallery');
  else { prevOverflow = root.style.overflow; root.style.overflow = 'hidden'; }
}

function unlock() {
  if (lockedBySite) window.Site.unlock('gallery');
  else root.style.overflow = prevOverflow;
  lockedBySite = false;
}

function setInert(on) {
  if (on) {
    inerted = Array.from(doc.body.children).filter(el => el !== lb && !el.inert && el.tagName !== 'SCRIPT');
    inerted.forEach(el => { el.inert = true; });
  } else {
    inerted.forEach(el => { el.inert = false; });
    inerted = [];
  }
}

function open(items, index = 0, { trigger: from } = {}) {
  if (!items || !items.length) return;
  if (!lb) build();
  list = items.map(normalize).filter(it => it.src);
  if (!list.length) return;
  const opening = lb.hidden || !lb.classList.contains('is-open');
  clearTimeout(hideTimer);
  if (opening) {
    trigger = from || (doc.activeElement !== doc.body ? doc.activeElement : null);
    prevUrl = location.href;
    urlTouched = false;
    lock();
    setInert(true);
    lb.hidden = false;
    doc.addEventListener('keydown', onKey, true);
    if (reduced()) lb.classList.add('is-open');
    else requestAnimationFrame(() => requestAnimationFrame(() => lb.classList.add('is-open')));
  }
  show(Math.min(Math.max(0, index | 0), list.length - 1), !opening);
  if (opening) ui.close.focus({ preventScroll: true });
  emit('gallery:open', { index: cur, total: list.length });
}

function close() {
  if (!lb || lb.hidden) return;
  doc.removeEventListener('keydown', onKey, true);
  lb.classList.remove('is-open');
  const finish = () => {
    lb.hidden = true;
    ui.img.removeAttribute('src');
    loadToken++;
  };
  if (reduced()) finish(); else hideTimer = setTimeout(finish, 260);
  setInert(false);
  unlock();
  if (urlTouched) {
    setUrl(prevUrl.replace(/#shot-\d+$/, '') || location.pathname);
    urlTouched = false;
  }
  const t = trigger;
  trigger = null;
  if (t && doc.contains(t) && typeof t.focus === 'function') t.focus({ preventScroll: true });
  emit('gallery:close', { index: cur, total: list.length });
}

/* ---------- deep links (#shot-n) ---------- */

function fromHash() {
  const m = SHOT_HASH.exec(location.hash);
  if (!m) return;
  const el = doc.getElementById(m[1]);
  const g = el && el.matches('[data-shot]') && el.closest('[data-gallery]');
  const st = g && states.get(g);
  if (!st) return;
  if (lb && !lb.hidden && !el.hidden) {
    const i = list.findIndex(it => it.id === el.id);
    if (i >= 0) { show(i, true); return; }
  }
  resetFilters(st);
  openFrom(st, el, el.querySelector('a.shot__link'));
}

const Gallery = { open, close, init };
window.Gallery = Gallery;

function boot() {
  init(doc);
  fromHash();
  window.addEventListener('hashchange', fromHash);
}
if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();

export default Gallery;
