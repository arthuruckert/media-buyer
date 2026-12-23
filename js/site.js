// Site runtime for Arthur Rückert's portfolio (home and case pages).
// Smooth scroll, navigation, mobile menu, contact modal, scroll-driven effects and the lazy 3D avatar loader.
// Plain ES2020 module, no build step. Every feature looks for its own hooks and quietly does nothing
// when they are missing, so a partial page (or a failed import) never throws.

const doc = document;
const root = doc.documentElement;
const $ = (s, r = doc) => (r ? r.querySelector(s) : null);
const $$ = (s, r = doc) => (r ? Array.from(r.querySelectorAll(s)) : []);
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const round3 = (v) => Math.round(v * 1000) / 1000;
const media = (q) => { try { return matchMedia(q).matches; } catch (e) { return false; } };
const warn = (where, err) => { try { console.warn('[site] ' + where, err); } catch (e) { /* ignore */ } };
const safe = (where, fn) => { try { return fn(); } catch (e) { warn(where, e); return undefined; } };
const emit = (name, detail = {}) => { try { doc.dispatchEvent(new CustomEvent(name, { detail })); } catch (e) { warn(name, e); } };
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);

const reduced = media('(prefers-reduced-motion: reduce)');
const touchFirst = media('(hover: none) and (pointer: coarse)');
const lowPower = media('(pointer: coarse)') || innerWidth <= 860 || (navigator.hardwareConcurrency || 8) <= 4;
const isDesktop = () => media('(min-width: 861px)');
const finePointer = () => media('(hover: hover) and (pointer: fine)');
const hasIO = 'IntersectionObserver' in window;

// Document Y of an element from the offset chain: ignores transforms (reveal offsets, the strip translate).
function docTop(el) {
  let y = 0;
  for (let n = el; n; n = n.offsetParent) y += n.offsetTop || 0;
  return y;
}
function isShown(el) {
  return !!(el && el.isConnected && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
}
const FOCUSABLE = 'a[href],area[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),iframe,summary,[contenteditable="true"],[tabindex]:not([tabindex="-1"])';
const focusables = (box) => $$(FOCUSABLE, box).filter((el) => !el.closest('[inert]') && isShown(el));
function trapTab(e, list) {
  if (e.key !== 'Tab' || !list.length) return;
  const i = list.indexOf(doc.activeElement);
  if (e.shiftKey) {
    if (i <= 0) { e.preventDefault(); list[list.length - 1].focus(); }
  } else if (i === -1 || i === list.length - 1) { e.preventDefault(); list[0].focus(); }
}
function focusTarget(el) {
  if (!el || typeof el.focus !== 'function') return;
  if (!el.matches(FOCUSABLE) && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
}
// Longest transition on an element, so a closing panel can be hidden once it has faded.
function transitionMs(el) {
  if (reduced) return 0;
  try {
    const cs = getComputedStyle(el);
    const d = cs.transitionDuration.split(','), l = cs.transitionDelay.split(',');
    let ms = 0;
    d.forEach((v, i) => { ms = Math.max(ms, (parseFloat(v) + (parseFloat(l[i]) || 0)) * 1000 || 0); });
    return Math.min(ms, 1500) + 40;
  } catch (e) { return 450; }
}

// ---------------------------------------------------------------------------------------------
// Frame loop: Lenis first, then scroll effects (read once, write after), then onFrame subscribers.

const subs = new Set();
const features = []; // { mode?(), measure?(vh), update?({ y, vh }) }
const locks = new Set();
let lenis = null;
let rafId = 0, lastT = 0, lastY = -1, lastVh = -1;
let measureDirty = true, scrollDirty = true;

function kick() { if (!rafId) rafId = requestAnimationFrame(loop); }
function loop(t) {
  rafId = 0;
  const dt = lastT ? Math.min(Math.max(t - lastT, 0), 100) : 1000 / 60;
  lastT = t;
  if (lenis) safe('lenis.raf', () => lenis.raf(t));
  if (measureDirty) measure();
  runScroll();
  for (const cb of Array.from(subs)) {
    try { cb(t, dt); } catch (e) { subs.delete(cb); warn('onFrame callback removed', e); }
  }
  if (subs.size || lenis) kick(); else lastT = 0;
}
function measure() {
  measureDirty = false;
  const vh = innerHeight;
  for (const f of features) if (f.mode) safe('mode', () => f.mode(vh));
  for (const f of features) if (f.measure) safe('measure', () => f.measure(vh));
  scrollDirty = true;
}
function runScroll(force = false) {
  const y = window.scrollY, vh = innerHeight;
  if (!force && !scrollDirty && y === lastY && vh === lastVh) return;
  scrollDirty = false; lastY = y; lastVh = vh;
  const s = { y, vh };
  for (const f of features) if (f.update) safe('update', () => f.update(s));
}
const invalidate = () => { measureDirty = true; kick(); };

// ---------------------------------------------------------------------------------------------
// Public API

let strip = null;   // set by initStrip: { columnOf(el), yFor(col), pinned }
let menuApi = null; // set by initMenu: { close(opts), isOpen() }
let modalApi = null;
let avatar = null;

function scrollToY(y, { immediate = false, onDone = null } = {}) {
  const max = Math.max(0, root.scrollHeight - innerHeight);
  y = Math.round(clamp(y, 0, max));
  const dist = Math.abs(y - window.scrollY);
  let done = false;
  const finish = () => { if (!done) { done = true; if (onDone) safe('scroll done', onDone); } };
  // Lenis caches the page height (debounced), so a target below a block that just grew (the creatives grid) would be clamped short.
  if (lenis) safe('lenis.resize', () => lenis.resize());
  if (reduced || immediate || dist < 2) {
    if (lenis) lenis.scrollTo(y, { immediate: true, force: true }); else window.scrollTo(0, y);
    scrollDirty = true; kick();
    finish();
    return;
  }
  const duration = clamp(0.6 + dist * 0.00012, 0.8, 1.8);
  if (lenis && !lenis.isStopped) {
    lenis.scrollTo(y, { duration, easing: easeInOutCubic, onComplete: finish });
    setTimeout(finish, duration * 1000 + 250); // if the user interrupts, still settle focus
  } else {
    window.scrollTo({ top: y, behavior: 'smooth' });
    finish(); // focus uses preventScroll, so it does not fight the native smooth scroll
  }
}

// Where the page should be for an element to be "in view" (pinned strip columns and the lit paragraph need care).
function targetY(el) {
  const col = strip && strip.columnOf(el);
  if (col && strip.pinned) return strip.yFor(col);
  if (col) strip.revealNative(col, true);
  const lit = el.matches && el.matches('section') && $('[data-lit]', el);
  if (lit && isDesktop() && !reduced) {
    // Land inside the pinned About block with the paragraph already lit (lit progress uses p * 1.2).
    const span = el.offsetHeight - innerHeight;
    if (span > 10) return docTop(el) + span * 0.85;
  }
  let margin = 0; // honour CSS scroll-margin-top (used to clear the fixed top bar), as a native jump would
  try { margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0; } catch (e) { /* ignore */ }
  return docTop(el) - margin;
}
function goTo(el, { immediate = false, focus = true } = {}) {
  if (!el) return;
  scrollToY(targetY(el), { immediate, onDone: focus ? () => focusTarget(el) : null });
}
function byHash(hash) {
  if (!hash || hash.length < 2) return null;
  let id = hash.slice(1);
  try { id = decodeURIComponent(id); } catch (e) { /* keep raw */ }
  return doc.getElementById(id);
}

const Site = {
  reduced,
  lowPower,
  lenis: null,
  onFrame(cb) {
    if (typeof cb !== 'function') return () => {};
    subs.add(cb); kick();
    return () => { subs.delete(cb); };
  },
  lock(owner = 'site') {
    const was = locks.size > 0;
    locks.add(String(owner));
    if (was) return;
    root.classList.add('is-locked');
    if (lenis) safe('lenis.stop', () => lenis.stop());
    emit('site:lock', { locked: true });
  },
  unlock(owner = 'site') {
    if (!locks.delete(String(owner)) || locks.size) return;
    root.classList.remove('is-locked');
    if (lenis) safe('lenis.start', () => lenis.start());
    emit('site:lock', { locked: false });
  },
  scrollTo(target, { offset = 0, immediate = false } = {}) {
    if (typeof target === 'number') { scrollToY(target + offset, { immediate }); return; }
    const el = typeof target === 'string' ? (target.charAt(0) === '#' ? byHash(target) : $(target)) : target;
    if (el && el.nodeType === 1) scrollToY(targetY(el) + offset, { immediate });
  },
  openContact(trigger) { return modalApi ? modalApi.open(trigger) : false; },
  closeContact() { if (modalApi) modalApi.close(); },
};
window.Site = Site;

// ---------------------------------------------------------------------------------------------
// Features

function initYear() {
  const y = String(new Date().getFullYear());
  $$('[data-year-now]').forEach((el) => { el.textContent = y; });
}

function initTopbar() {
  const bar = $('#topbar');
  const hero = $('section.hero') || $('#top');
  const heroOut = !!hero && !reduced;
  if (!bar && !heroOut) return;
  let scrolled = null, out = -1, gone = null;
  features.push({
    update({ y, vh }) {
      if (bar) {
        const s = y > 40;
        if (s !== scrolled) { scrolled = s; bar.classList.toggle('is-scrolled', s); }
      }
      if (heroOut) {
        const o = round3(clamp(y / (0.45 * vh)));
        if (o !== out) { out = o; root.style.setProperty('--hero-out', String(o)); }
        const g = o >= 1;
        if (g !== gone) { gone = g; root.classList.toggle('hero-gone', g); }
      }
    },
  });
}

function initNav() {
  const links = $$('[data-nav-link]');
  const setActive = (nav) => links.forEach((a) => {
    const on = !!nav && a.getAttribute('data-nav-link') === nav;
    a.classList.toggle('is-active', on);
    if (on) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  });
  if (doc.body && doc.body.getAttribute('data-page') === 'case') { setActive('cases'); return; }
  const secs = $$('[data-nav]');
  if (!secs.length) return;
  let tops = [], current;
  features.push({
    measure() { tops = secs.map(docTop); },
    update({ y, vh }) {
      let idx = -1;
      for (let i = 0; i < secs.length; i++) if (tops[i] - y <= vh * 0.5) idx = i;
      if (idx === current) return;
      current = idx;
      const sec = secs[idx];
      const nav = sec ? sec.getAttribute('data-nav') || '' : '';
      setActive(nav);
      emit('site:section', { id: sec ? sec.id : '', nav });
    },
  });
}

function initMenu() {
  const burger = $('#burger'), menu = $('#mobile-menu');
  if (!burger || !menu) return;
  let open = false, timer = 0;
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); set(false); return; }
    trapTab(e, [burger, ...focusables(menu)]);
  };
  const set = (v, { returnFocus = true } = {}) => {
    if (v === open) return;
    open = v;
    clearTimeout(timer);
    burger.setAttribute('aria-expanded', String(v));
    burger.classList.toggle('is-open', v);
    if (v) {
      menu.hidden = false;
      void menu.offsetWidth; // start the CSS transition from the closed state
      menu.classList.add('is-open');
      Site.lock('menu');
      doc.addEventListener('keydown', onKey, true);
    } else {
      const hadFocus = menu.contains(doc.activeElement);
      menu.classList.remove('is-open');
      Site.unlock('menu');
      doc.removeEventListener('keydown', onKey, true);
      timer = setTimeout(() => { if (!open) menu.hidden = true; }, transitionMs(menu));
      if (returnFocus && hadFocus && isShown(burger)) burger.focus();
    }
  };
  burger.addEventListener('click', () => set(!open));
  menu.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (a && !a.hasAttribute('data-contact-open') && a.target !== '_blank') set(false, { returnFocus: false });
  });
  addEventListener('resize', () => { if (open && !isShown(burger)) set(false); });
  menuApi = { close: (o) => set(false, o), isOpen: () => open };
}

function initModal() {
  const modal = $('#contact-modal');
  if (!modal) return;
  let open = false, trigger = null, timer = 0;
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    trapTab(e, focusables(modal));
  };
  const openFn = (t) => {
    if (open) return true;
    if (menuApi && menuApi.isOpen()) menuApi.close({ returnFocus: false });
    open = true;
    trigger = t || doc.activeElement;
    clearTimeout(timer);
    modal.hidden = false;
    void modal.offsetWidth;
    modal.classList.add('is-open');
    Site.lock('contact');
    doc.addEventListener('keydown', onKey, true);
    const first = $('[data-contact-close]', modal) || focusables(modal)[0];
    if (first) { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } } else focusTarget(modal);
    emit('contact:open');
    return true;
  };
  const close = () => {
    if (!open) return;
    open = false;
    modal.classList.remove('is-open');
    Site.unlock('contact');
    doc.removeEventListener('keydown', onKey, true);
    timer = setTimeout(() => { if (!open) modal.hidden = true; }, transitionMs(modal));
    const inMenu = trigger && trigger.closest && trigger.closest('#mobile-menu');
    const back = trigger && isShown(trigger) && !(inMenu && !(menuApi && menuApi.isOpen())) ? trigger : $('#burger');
    if (back && isShown(back)) { try { back.focus({ preventScroll: true }); } catch (e) { back.focus(); } }
    trigger = null;
    emit('contact:close');
  };
  modal.addEventListener('click', (e) => {
    if (e.target === modal || (e.target.closest && e.target.closest('[data-contact-close]'))) close();
  });
  modalApi = { open: openFn, close, isOpen: () => open };
}

// One delegated click handler: contact triggers, then same-page anchors.
function initLinks() {
  doc.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const t = e.target.closest && e.target.closest('[data-contact-open], a[href]');
    if (!t) return;
    if (t.hasAttribute('data-contact-open') && modalApi) {
      e.preventDefault();
      modalApi.open(t);
      return;
    }
    if (t.tagName !== 'A' || (t.target && t.target !== '_self') || t.hasAttribute('download')) return;
    if (!t.hash || t.origin !== location.origin || t.pathname !== location.pathname || t.search !== location.search) return;
    const el = byHash(t.hash);
    if (!el) return;
    e.preventDefault();
    if (menuApi && menuApi.isOpen()) menuApi.close({ returnFocus: false });
    if (location.hash !== t.hash) safe('pushState', () => history.pushState(null, '', t.hash));
    goTo(el, { immediate: t.classList.contains('skip-link') });
  });
  addEventListener('hashchange', () => { const el = byHash(location.hash); if (el) goTo(el, { immediate: true, focus: false }); });
}

function initReveal() {
  $$('[data-stagger]').forEach((g) => Array.from(g.children).forEach((c, i) => c.style.setProperty('--i', String(i))));
  const els = $$('.reveal, .reveal-clip, [data-stagger]');
  if (!els.length) return;
  if (reduced || !hasIO) { els.forEach((el) => el.classList.add('is-in')); return; }
  const vh = innerHeight;
  // Anything already on screen stays visible: no flash when the hidden states switch on.
  els.forEach((el) => { const r = el.getBoundingClientRect(); if (r.bottom > 0 && r.top < vh && r.width) el.classList.add('is-in'); });
  // Chromium may apply a target's own clip-path to IntersectionObserver, so a hidden .reveal-clip reports
  // a ratio of 0 forever. The observer only arms elements near the viewport; the 20% test reads the box.
  // A hidden .reveal-clip is clipped to its top-left corner, so after a jump that leaves that corner above the
  // screen (Tab focus, scroll restore, a deep link) the observer never fires for it: those few cards stay armed.
  const armed = new Set();
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) { if (en.isIntersecting) armed.add(en.target); else armed.delete(en.target); }
    if (armed.size) { scrollDirty = true; kick(); }
  }, { rootMargin: '0px 0px 10% 0px', threshold: 0 });
  els.forEach((el) => {
    if (el.classList.contains('is-in')) return;
    if (el.classList.contains('reveal-clip')) armed.add(el); else io.observe(el);
  });
  root.classList.add('reveal-ready');
  features.push({
    update({ vh: h }) {
      if (!armed.size) return;
      const vw = root.clientWidth, show = [];
      armed.forEach((el) => {
        const r = el.getBoundingClientRect();
        const visH = Math.min(r.bottom, h) - Math.max(r.top, 0), visW = Math.min(r.right, vw) - Math.max(r.left, 0);
        if (visH <= 0 || visW <= 0) return;
        if ((visH * visW) / Math.max(1, r.width * r.height) >= 0.2 || (visH >= h * 0.2 && visW >= Math.min(r.width, vw) * 0.2)) show.push(el);
      });
      show.forEach((el) => { armed.delete(el); io.unobserve(el); el.classList.add('is-in'); });
    },
  });
}

function splitLetters(el) {
  const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
  el.textContent = '';
  Array.from(text).forEach((ch, i) => {
    const s = doc.createElement('span');
    s.className = 'ch';
    s.style.setProperty('--i', String(i));
    s.textContent = ch === ' ' ? '\u00a0' : ch;
    el.appendChild(s);
  });
}

function initRoleSwap() {
  const box = $('[data-role-swap]');
  if (!box || reduced) return;
  const items = $$('[data-role-item]', box);
  if (items.length < 2) return;
  items.forEach((item) => {
    const lines = Array.from(item.children);
    (lines.length ? lines : [item]).forEach(splitLetters);
  });
  let cur = Math.max(0, items.findIndex((it) => it.classList.contains('is-in')));
  items.forEach((it, i) => { it.classList.toggle('is-in', i === cur); it.classList.remove('is-out'); });
  box.setAttribute('data-role-ready', '');
  // Once a word has left upwards, drop its letters back below the line without animating (both are clipped).
  const park = (item) => {
    $$('.ch', item).forEach((c) => { c.style.transition = 'none'; });
    item.classList.remove('is-out');
  };
  const step = () => {
    const prev = items[cur];
    cur = (cur + 1) % items.length;
    const next = items[cur];
    prev.classList.remove('is-in');
    prev.classList.add('is-out');
    if (next.classList.contains('is-out')) { park(next); void next.offsetWidth; } // only if a timer ran late
    $$('.ch', next).forEach((c) => { c.style.transition = ''; });
    next.classList.add('is-in');
    setTimeout(() => { if (items[cur] !== prev) park(prev); }, 2600);
  };
  let timer = 0, onScreen = true;
  const schedule = () => {
    clearTimeout(timer);
    timer = 0;
    if (onScreen && !doc.hidden) timer = setTimeout(() => { step(); schedule(); }, 4000);
  };
  doc.addEventListener('visibilitychange', schedule);
  if (hasIO) {
    new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; schedule(); })
      .observe(box.closest('section') || box);
  }
  schedule();
}

function initTicker() {
  if (reduced) return;
  $$('[data-ticker]').forEach((track) => {
    if (track.hasAttribute('data-ticker-ready')) return;
    const items = Array.from(track.children);
    if (!items.length) return;
    const frag = doc.createDocumentFragment();
    items.forEach((it) => {
      const c = it.cloneNode(true);
      c.setAttribute('aria-hidden', 'true');
      c.removeAttribute('id');
      $$('[id]', c).forEach((n) => n.removeAttribute('id'));
      if (c.matches(FOCUSABLE)) c.setAttribute('tabindex', '-1');
      $$(FOCUSABLE, c).forEach((n) => n.setAttribute('tabindex', '-1'));
      frag.appendChild(c);
    });
    track.appendChild(frag);
    track.setAttribute('data-ticker-ready', '');
  });
}

function initLit() {
  const p = $('[data-lit]');
  if (!p || reduced) return;
  const words = [];
  const asWord = (node) => {
    const w = doc.createElement('span');
    w.className = 'w';
    node.parentNode.replaceChild(w, node);
    w.appendChild(node);
    words.push(w);
  };
  const walk = (node) => {
    Array.from(node.childNodes).forEach((child) => {
      if (child.nodeType === 3) {
        const parts = child.nodeValue.split(/(\s+)/);
        if (!parts.some((x) => x.trim())) return;
        const frag = doc.createDocumentFragment();
        parts.forEach((part) => {
          if (!part) return;
          if (!part.trim()) { frag.appendChild(doc.createTextNode(part)); return; }
          const w = doc.createElement('span');
          w.className = 'w';
          w.textContent = part;
          frag.appendChild(w);
          words.push(w);
        });
        node.replaceChild(frag, child);
      } else if (child.nodeType === 1) {
        if (child.classList.contains('badge') || child.tagName === 'IMG' || child.tagName === 'svg') asWord(child);
        else walk(child);
      }
    });
  };
  walk(p);
  if (!words.length) return;
  p.setAttribute('data-lit-ready', '');
  const sec = p.closest('section') || p;
  let secTop = 0, secH = 0, pTop = 0, pH = 0, desk = false, lit = 0;
  features.push({
    measure() { secTop = docTop(sec); secH = sec.offsetHeight; pTop = docTop(p); pH = p.offsetHeight; desk = isDesktop(); },
    update({ y, vh }) {
      let pr;
      if (desk && secH - vh > 10) pr = (y - secTop) / (secH - vh);
      else pr = (0.85 * vh - (pTop - y)) / (pH + 0.35 * vh);
      const n = Math.round(clamp(pr * 1.2) * words.length);
      if (n === lit) return;
      const a = Math.min(n, lit), b = Math.max(n, lit);
      for (let i = a; i < b; i++) words[i].classList.toggle('is-lit', i < n);
      lit = n;
    },
  });
}

function initAccordions() {
  $$('[data-accordion]').forEach((acc) => {
    const items = $$('[data-acc-item]', acc).map((li) => {
      const btn = $('button[aria-controls]', li) || $('button', li);
      const body = btn && doc.getElementById(btn.getAttribute('aria-controls') || '');
      return { li, btn, body: body || $('.acc__body', li), hoverAt: 0 };
    }).filter((it) => it.btn);
    if (!items.length) return;
    const show = (it, on) => {
      it.li.classList.toggle('is-open', on);
      it.btn.setAttribute('aria-expanded', String(on));
      if (it.body) it.body.inert = !on;
    };
    const set = (target) => items.forEach((it) => show(it, it === target));
    // Opening a card from its header keeps that header where it was: cards above it close at once and the page
    // scrolls by what they gave back, so a tap (or a click) never moves the header out from under the finger.
    const openHere = (target) => {
      const before = target.btn.getBoundingClientRect().top;
      const above = items.slice(0, items.indexOf(target)).filter((it) => it.li.classList.contains('is-open'));
      above.forEach((it) => { if (it.body) it.body.style.transition = 'none'; });
      set(target);
      const fix = () => {
        const d = target.btn.getBoundingClientRect().top - before;
        if (Math.abs(d) > 1) scrollToY(window.scrollY + d, { immediate: true });
      };
      if (above.length) {
        fix();
        above.forEach((it) => { if (it.body) { void it.body.offsetHeight; it.body.style.transition = ''; } });
        requestAnimationFrame(fix); // again after layout, in case scroll anchoring moved the page too
      }
    };
    // The first collapse is instant: animating it would shift everything below while the page (or a deep link) settles.
    items.forEach((it) => { if (it.body) it.body.style.transition = 'none'; });
    set(items[0]);
    acc.setAttribute('data-acc-ready', '');
    void acc.offsetHeight;
    items.forEach((it) => { if (it.body) it.body.style.transition = ''; });
    // Mouse hover opens a card after a short dwell, and only closes the cards below it, so nothing above the pointer
    // moves; once the pointer leaves the list, the last hovered card is the only one left open.
    let dwell = 0, current = items[0];
    const HOVER_MS = 180;
    items.forEach((it) => {
      it.btn.addEventListener('click', () => {
        const isOpen = it.li.classList.contains('is-open');
        if (isOpen && performance.now() - it.hoverAt < 600) return; // the mouse just opened it on the way in
        clearTimeout(dwell);
        if (isOpen) { set(null); return; }
        current = it;
        openHere(it);
      });
      it.li.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'mouse' || !finePointer()) return;
        clearTimeout(dwell);
        if (it.li.classList.contains('is-open')) { current = it; return; }
        dwell = setTimeout(() => {
          if (!it.li.matches(':hover')) return;
          it.hoverAt = performance.now();
          current = it;
          const i = items.indexOf(it);
          items.forEach((o, j) => { if (j >= i) show(o, o === it); });
        }, HOVER_MS);
      });
      it.li.addEventListener('pointerleave', () => clearTimeout(dwell));
    });
    acc.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(dwell);
      if (items.filter((it) => it.li.classList.contains('is-open')).length > 1) set(current);
    });
  });
}

// Count-up: shows 0 just before the number scrolls in, counts at 50% visible, then restores the HTML text exactly.
const counter = { start() {}, prime() {} };
function initCounts() {
  const els = $$('[data-count]');
  if (!els.length || reduced || !hasIO) return;
  const st = new Map();
  els.forEach((el) => {
    const target = parseFloat(el.getAttribute('data-count'));
    if (!isFinite(target)) return;
    st.set(el, {
      final: el.textContent, target, started: false, primed: false,
      dec: parseInt(el.getAttribute('data-dec') || '0', 10) || 0,
      pre: el.getAttribute('data-prefix') || '', suf: el.getAttribute('data-suffix') || '',
    });
  });
  const fmt = (s, v) => s.pre + v.toLocaleString('en-US', { minimumFractionDigits: s.dec, maximumFractionDigits: s.dec }) + s.suf;
  const start = (el) => {
    const s = st.get(el);
    if (!s || s.started) return;
    s.started = true;
    const t0 = performance.now();
    el.textContent = fmt(s, 0);
    const off = Site.onFrame((now) => {
      const k = clamp((now - t0) / 1500);
      if (k >= 1) { el.textContent = s.final; off(); return; }
      el.textContent = fmt(s, s.target * easeOutQuart(k));
    });
  };
  const prime = new IntersectionObserver((entries) => entries.forEach((en) => {
    const s = st.get(en.target);
    if (!s || s.started) return;
    if (en.isIntersecting) {
      if (!s.primed && en.boundingClientRect.top >= innerHeight) { s.primed = true; en.target.textContent = fmt(s, 0); }
    } else if (s.primed) { s.primed = false; en.target.textContent = s.final; }
  }), { rootMargin: '0px 0px 60% 0px', threshold: 0 });
  const go = new IntersectionObserver((entries) => entries.forEach((en) => {
    // Duel figures too: they count once half visible (or at 15% of the pin, whichever comes first), so nobody reads $0.00M.
    if (en.isIntersecting && en.intersectionRatio >= 0.5) start(en.target);
  }), { threshold: [0.5] });
  st.forEach((s, el) => { prime.observe(el); go.observe(el); });
  counter.start = start;
  counter.prime = (el) => {
    const s = st.get(el);
    if (s && !s.started && !s.primed) { s.primed = true; el.textContent = fmt(s, 0); }
  };
}

// Every [data-duel] block (Spend × Revenue head-to-heads) pins on desktop and fills its bars with the scroll.
function initDuels() {
  $$('[data-duel]').forEach((d) => safe('duel', () => initDuel(d)));
}
function initDuel(duel) {
  const note = $('.duel__note', duel);
  let ready = false, top = 0, h = 0, lastP = -1, lastFill = -1, noteIn = null, counted = false;
  features.push({
    mode() {
      const want = isDesktop() && !reduced;
      if (want === ready) return;
      ready = want;
      duel.toggleAttribute('data-duel-ready', want);
      lastP = lastFill = -1; noteIn = null;
      if (!want) {
        duel.style.removeProperty('--duel');
        duel.style.removeProperty('--fill');
        if (note) note.classList.remove('is-in');
        if (!counted) $$('[data-count]', duel).forEach((el) => counter.start(el));
      }
    },
    measure() { top = docTop(duel); h = duel.offsetHeight; },
    update({ y, vh }) {
      if (!ready) return;
      // A pinned duel (taller than the screen) runs on its pin; an unpinned one as it crosses from 85% to 35% of the screen.
      const span = h - vh;
      const p = span > 8 ? clamp((y - top) / span) : clamp((y + vh * 0.85 - top) / (vh * 0.5));
      const fill = round3(clamp((p - 0.15) / 0.5));
      const pr = round3(p);
      if (pr !== lastP) { lastP = pr; duel.style.setProperty('--duel', String(pr)); }
      if (fill !== lastFill) { lastFill = fill; duel.style.setProperty('--fill', String(fill)); }
      if (p >= 0.15 && !counted) { counted = true; $$('[data-count]', duel).forEach((el) => counter.start(el)); }
      else if (!counted && y > top - vh) $$('[data-count]', duel).forEach((el) => counter.prime(el)); // on screen, before the count
      const ni = p >= 0.6;
      if (ni !== noteIn) { noteIn = ni; if (note) note.classList.toggle('is-in', ni); }
    },
  });
}

function initStrip() {
  const box = $('[data-strip]');
  const track = box && $('[data-strip-track]', box);
  if (!track) return;
  const pin = $('.strip__pin', box);
  const hadPrevent = track.hasAttribute('data-lenis-prevent');
  const cols = () => Array.from(track.children);
  let pinned = false, top = 0, maxX = 0, x = 0, lastX = -1, lefts = new Map(), pointerAt = 0, railOff = false;
  // html.strip-on hides the fixed social rail while the full-bleed strip passes under it.
  const setRailOff = (v) => { if (v !== railOff) { railOff = v; root.classList.toggle('strip-on', v); } };

  const columnOf = (el) => {
    let n = el;
    while (n && n.parentElement !== track) n = n.parentElement;
    return n && n.parentElement === track ? n : null;
  };
  const yFor = (col) => top + clamp(lefts.get(col) || 0, 0, maxX);
  const revealNative = (col, smooth) => {
    const cs = getComputedStyle(track);
    const pad = parseFloat(cs.scrollPaddingLeft) || parseFloat(cs.paddingLeft) || 0;
    const delta = col.getBoundingClientRect().left - track.getBoundingClientRect().left - pad;
    if (Math.abs(delta) > 1) track.scrollBy({ left: delta, behavior: smooth && !reduced ? 'smooth' : 'auto' });
  };
  const setPinned = (v) => {
    if (v === pinned) return;
    pinned = v;
    box.toggleAttribute('data-strip-ready', v);
    if (v) {
      track.scrollLeft = 0;
      if (hadPrevent) track.removeAttribute('data-lenis-prevent'); // the page scroll drives it now
    } else {
      box.style.height = '';
      track.style.removeProperty('--x');
      setRailOff(false);
      if (hadPrevent) track.setAttribute('data-lenis-prevent', '');
      lastX = -1; x = 0;
    }
  };
  features.push({
    mode(vh) {
      const list = cols();
      const want = isDesktop() && !reduced && list.length > 0;
      let mx = 0;
      if (want) {
        const shift = pinned ? x : track.scrollLeft; // undo the current translate or native scroll
        const first = list[0].getBoundingClientRect(), last = list[list.length - 1].getBoundingClientRect();
        const fl = first.left + shift;
        mx = Math.max(0, Math.round(last.right + shift + Math.max(0, fl) - root.clientWidth));
        lefts = new Map(list.map((c) => [c, c.getBoundingClientRect().left + shift - fl]));
      }
      setPinned(want && mx > 1);
      maxX = pinned ? mx : 0;
      if (pinned) {
        const hpx = (maxX + vh) + 'px';
        if (box.style.height !== hpx) box.style.height = hpx;
      }
    },
    measure() { top = docTop(box); },
    update({ y, vh }) {
      if (!pinned) return;
      setRailOff(y > top - vh * 0.75 && y < top + maxX + vh * 0.5);
      x = Math.round(clamp(y - top, 0, maxX) * 10) / 10;
      if (x !== lastX) { lastX = x; track.style.setProperty('--x', String(x)); }
    },
  });
  // Keyboard: bring the focused column into view (pinned: move the page; native: the browser scrolls the track).
  box.addEventListener('pointerdown', () => { pointerAt = performance.now(); }, true);
  track.addEventListener('focusin', (e) => {
    if (!pinned || performance.now() - pointerAt < 400) return;
    const col = columnOf(e.target);
    if (!col) return;
    const y = yFor(col);
    if (Math.abs(y - window.scrollY) > 2) { scrollToY(y, { immediate: true }); runScroll(true); }
    if (pin) { pin.scrollLeft = 0; pin.scrollTop = 0; }
  });
  if (pin) pin.addEventListener('scroll', () => { if (pinned && (pin.scrollLeft || pin.scrollTop)) { pin.scrollLeft = 0; pin.scrollTop = 0; } });
  strip = { columnOf, yFor, revealNative, get pinned() { return pinned; } };
}

function initTimeline() {
  const tl = $('[data-timeline]');
  if (!tl) return;
  const jobs = $$('[data-year]', tl);
  if (!jobs.length) return;
  const xp = tl.closest('.xp') || $('.xp');
  const odo = $('[data-odo]');
  const idxEl = $('[data-xp-idx]'), orgEl = $('[data-xp-org]');
  let reels = [];
  const buildOdo = (year) => {
    odo.textContent = '';
    reels = Array.from(year).map((d) => {
      const cell = doc.createElement('span');
      cell.className = 'odo__d';
      const reel = doc.createElement('span');
      reel.className = 'odo__s';
      reel.style.setProperty('--n', d);
      for (let i = 0; i < 10; i++) { const s = doc.createElement('span'); s.textContent = String(i); reel.appendChild(s); }
      cell.appendChild(reel);
      odo.appendChild(cell);
      return reel;
    });
  };
  const setYear = (year) => {
    if (!odo || !/^\d+$/.test(year)) return;
    if (reels.length !== year.length) buildOdo(year);
    else reels.forEach((r, i) => r.style.setProperty('--n', year[i]));
  };
  if (odo) setYear((odo.textContent || '').trim());
  if (xp) xp.setAttribute('data-xp-ready', '');
  let tops = [], hs = [], tlTop = 0, tlH = 1, active = -1, grow = -1;
  const activate = (i) => {
    if (i === active) return;
    if (jobs[active]) jobs[active].classList.remove('is-active');
    active = i;
    const job = jobs[i];
    job.classList.add('is-active');
    if (idxEl) idxEl.textContent = String(i + 1).padStart(2, '0');
    if (orgEl && job.getAttribute('data-org')) orgEl.textContent = job.getAttribute('data-org');
    setYear(job.getAttribute('data-year') || '');
  };
  features.push({
    measure() { tops = jobs.map(docTop); hs = jobs.map((j) => j.offsetHeight); tlTop = docTop(tl); tlH = Math.max(1, tl.offsetHeight); },
    update({ y, vh }) {
      const mid = y + vh * 0.5;
      let best = 0, bd = Infinity;
      for (let i = 0; i < jobs.length; i++) {
        const d = Math.abs(tops[i] + hs[i] / 2 - mid);
        if (d < bd) { bd = d; best = i; }
      }
      activate(best);
      if (reduced) return;
      const g = round3(clamp((mid - tlTop) / tlH));
      if (g !== grow) { grow = g; tl.style.setProperty('--grow', String(g)); }
    },
  });
}

// Camera markers for the avatar (computed here, rendered by js/avatar3d.js). In page order:
// hero (#top) → about (#about) → desk (#services, the avatar at his desk) → away (#numbers, the canvas fades out).
// setShot(name, t, next) blends from `name` towards `next` as t goes 0 → 1.
// The desk shot is used only when the loaded avatar lists it in SHOTS; otherwise the desk marker acts as 'away'.
const deskShot = () => !!(avatar && Array.isArray(avatar.SHOTS) && avatar.SHOTS.includes('desk'));
function shotName(n) {
  const list = avatar && Array.isArray(avatar.SHOTS) ? avatar.SHOTS : null;
  if (!list || list.includes(n)) return n;
  return n === 'desk' ? 'away' : null;
}
function initCamera() {
  const marks = $$('[data-cam]').map((el) => ({ el, name: el.getAttribute('data-cam'), start: 0, end: 0 }));
  if (!marks.length) return null;
  let sentName = null, sentT = -1, sentNext = null;
  features.push({
    measure(vh) {
      marks.forEach((m) => {
        const top = docTop(m.el), h = m.el.offsetHeight, holdAttr = m.el.getAttribute('data-cam-hold') || '';
        m.start = top + (parseFloat(m.el.getAttribute('data-cam-at')) || 0) * vh;
        // data-cam-hold: a number of viewports (capped at the section's own scroll length), or "end" to hold the
        // shot until the section's bottom reaches the bottom of the screen.
        if (holdAttr === 'end') m.end = Math.max(m.start, top + h - vh);
        else m.end = m.start + Math.min(parseFloat(holdAttr) || 0, Math.max(0, (h - vh) / vh)) * vh;
      });
      if (innerWidth !== deskW) { deskW = innerWidth; deskSeen = null; } // new layout: look again on the desk shot
      syncDesk();
    },
    update({ y }) {
      if (!avatar || typeof avatar.setShot !== 'function') return;
      // Marks this avatar can show, with repeats folded into the first one (two 'away' marks fade out at the first).
      const live = [];
      marks.forEach((m) => {
        const n = shotName(m.name);
        if (n && (!live.length || live[live.length - 1].name !== n)) live.push({ name: n, start: m.start, end: m.end });
      });
      if (!live.length) return;
      let name = live[0].name, t = 0, next = live[1] ? live[1].name : name;
      if (y >= live[0].start) {
        for (let i = 0; i < live.length; i++) {
          const a = live[i], b = live[i + 1];
          if (!b || (y >= a.start && y <= a.end)) { name = a.name; next = b ? b.name : a.name; t = 0; break; }
          if (y > a.end && y < b.start) { name = a.name; next = b.name; t = clamp((y - a.end) / Math.max(1, b.start - a.end)); break; }
        }
      }
      if (name === sentName && next === sentNext && Math.abs(t - sentT) <= 0.001) return;
      sentName = name; sentT = t; sentNext = next;
      safe('setShot', () => avatar.setShot(name, t, next));
      // Settled on the desk shot: is the canvas actually showing it? (An avatar may skip the desk on some layouts.)
      if (name === 'desk' && t < 0.3) {
        const o = typeof avatar.opacity === 'number' ? avatar.opacity : parseFloat(root.style.getPropertyValue('--avatar-o'));
        if (isFinite(o) && (o > 0.2) !== deskSeen) { deskSeen = o > 0.2; syncDesk(); }
      }
    },
  });
  return { resend() { sentName = null; scrollDirty = true; kick(); } };
}

// html.has-desk: the 3D desk replaces the 2D monitor art in #services (the monitor stays as a transparent,
// clickable layer over it, so the screenshot still opens in the lightbox). It needs an avatar with a 'desk' shot,
// and it is dropped when that avatar says no: hasDesk() returning false (for example no desk on phones), an
// 'avatar:desk' event with { detail: { on: false } }, or a canvas that is still transparent once the desk shot is on.
let deskSignal = null; // last 'avatar:desk' value, or null when the avatar never sent one
let deskSeen = null;   // canvas visible on the desk shot: true, false, or null (not looked yet)
let deskW = 0;
function syncDesk() {
  let on = deskShot() && root.classList.contains('has-3d');
  if (on && typeof avatar.hasDesk === 'function') on = !!safe('hasDesk', () => avatar.hasDesk());
  if (on && (deskSignal === false || (deskSignal !== true && deskSeen === false))) on = false;
  if (on !== root.classList.contains('has-desk')) root.classList.toggle('has-desk', on);
}
doc.addEventListener('avatar:ready', () => { syncDesk(); });
doc.addEventListener('avatar:fail', () => { root.classList.remove('has-desk'); });
doc.addEventListener('avatar:desk', (e) => {
  const v = e.detail && e.detail.on;
  deskSignal = typeof v === 'boolean' ? v : null;
  syncDesk();
});

// three.js r164 renders with WebGL 2 only, so a WebGL 1 device keeps the still and skips the 3D download.
function hasWebGL() {
  try {
    const c = doc.createElement('canvas');
    const gl = c.getContext('webgl2');
    if (!gl) return false;
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return true;
  } catch (e) { return false; }
}

function initAvatar(camera) {
  const host = $('#avatar-host');
  if (!host || reduced) return;
  const conn = navigator.connection;
  if (conn && conn.saveData) return;
  if (/[?&]no3d(?:[=&]|$)/.test(location.search)) return;
  if (!hasWebGL()) return;
  const bind = (A) => {
    let hiAt = -Infinity;
    const live = () => avatar === A;
    const hi = () => {
      if (!live()) return;
      const now = performance.now();
      if (now - hiAt < 2500) return;
      hiAt = now;
      if (typeof A.sayHi === 'function') safe('sayHi', () => A.sayHi());
    };
    $$('[data-say-hi]').forEach((el) => {
      el.addEventListener('pointerenter', hi);
      el.addEventListener('focus', () => {
        if (!live()) return;
        hi();
        const r = el.getBoundingClientRect();
        if (typeof A.lookAt === 'function') safe('lookAt', () => A.lookAt(r.left + r.width / 2, r.top + r.height / 2));
      });
      el.addEventListener('blur', () => { if (live() && typeof A.lookAt === 'function') safe('lookAt', () => A.lookAt(null)); });
    });
    doc.addEventListener('site:lock', (e) => {
      if (!live()) return;
      const fn = e.detail && e.detail.locked ? A.pause : A.resume;
      if (typeof fn === 'function') safe('pause/resume', () => fn.call(A));
    });
    doc.addEventListener('avatar:ready', () => { if (camera) camera.resend(); }, { once: true });
  };
  const run = () => load().catch((e) => warn('avatar', e));
  const load = async () => {
    let A = null;
    try {
      const mod = await import('./avatar3d.js?v=acd4cb99');
      A = (mod && mod.default) || window.ArthurAvatar || null;
    } catch (e) {
      warn('avatar module', e);
      emit('avatar:fail', { reason: 'import' });
      return;
    }
    if (!A || typeof A.mount !== 'function') { emit('avatar:fail', { reason: 'api' }); return; }
    avatar = A;
    bind(A);
    if (camera) camera.resend(); // setShot before ready is stored by the avatar
    let ok = false;
    try {
      ok = await A.mount(host, { still: doc.getElementById('avatar-still'), lowPower, onFrame: Site.onFrame });
    } catch (e) { warn('avatar mount', e); }
    if (!ok) { avatar = null; return; }
    if (locks.size && typeof A.pause === 'function') safe('pause', () => A.pause());
    if (camera) camera.resend();
  };
  const idle = () => {
    if ('requestIdleCallback' in window) requestIdleCallback(() => { run(); }, { timeout: 2000 });
    else setTimeout(run, 200);
  };
  if (doc.readyState === 'complete') idle(); else addEventListener('load', idle, { once: true });
}

async function initLenis() {
  if (reduced || touchFirst) return false;
  try {
    const mod = await import('../vendor/lenis/lenis.mjs');
    const L = mod.default || mod.Lenis;
    lenis = new L({ lerp: 0.085, wheelMultiplier: 0.9, smoothWheel: true, syncTouch: false, autoRaf: false });
    Site.lenis = lenis;
    if (locks.size) lenis.stop();
    kick();
    return true;
  } catch (e) {
    warn('lenis', e);
    lenis = null;
    Site.lenis = null;
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Boot

function boot() {
  safe('year', initYear);
  safe('reveal', initReveal);
  safe('topbar', initTopbar);
  safe('nav', initNav);
  safe('menu', initMenu);
  safe('modal', initModal);
  safe('links', initLinks);
  safe('role swap', initRoleSwap);
  safe('ticker', initTicker);
  safe('lit', initLit);
  safe('accordion', initAccordions);
  safe('count-up', initCounts);
  safe('duel', initDuels);
  safe('strip', initStrip);
  safe('timeline', initTimeline);
  const camera = safe('camera', initCamera) || null;

  measure();
  runScroll(true);

  // Deep links (old anchors such as #urbanair included) once the pins have their real size.
  let userMoved = false;
  const moved = () => { userMoved = true; };
  ['wheel', 'touchstart', 'keydown', 'pointerdown'].forEach((t) => addEventListener(t, moved, { passive: true, once: true }));
  const jumpToHash = () => { const el = byHash(location.hash); if (el) goTo(el, { immediate: true, focus: false }); };
  if (location.hash) safe('hash', jumpToHash);
  // Late layout (the creatives grid, web fonts) can still move the target after that jump:
  // re-aim while the page settles, until the user takes over or 3 s after load.
  let settleUntil = performance.now() + 3000;
  const reaim = () => {
    if (!location.hash || userMoved || performance.now() > settleUntil) return;
    measure();
    safe('hash', jumpToHash);
  };

  addEventListener('scroll', () => kick(), { passive: true });
  addEventListener('resize', invalidate, { passive: true });
  if ('ResizeObserver' in window && doc.body) new ResizeObserver(() => { invalidate(); reaim(); }).observe(doc.body);
  if (doc.fonts && doc.fonts.ready) doc.fonts.ready.then(() => { invalidate(); reaim(); }, () => {});
  const onLoad = () => {
    measure();
    runScroll(true);
    settleUntil = performance.now() + 3000;
    if (location.hash && !userMoved) safe('hash', jumpToHash);
  };
  if (doc.readyState === 'complete') setTimeout(onLoad, 0); else addEventListener('load', onLoad, { once: true });

  safe('avatar', () => initAvatar(camera));
  initLenis().then((ok) => emit('site:ready', { lenis: !!ok, reduced, lowPower }));
}

if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();

export default Site;
