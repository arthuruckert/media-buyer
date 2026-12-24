// Case pages with evidence sections (only loaded when the case JSON has "sections"; see scripts/build_cases.py).
// 1. Store / time-window switches: each button toggles aria-pressed and shows the panel it controls (aria-controls).
//    Prints in the other panels get the hidden attribute, so the shared lightbox (js/gallery.js keeps only
//    visible items) steps through the selected store or window only.
//    Switches with the same label ("Store") move together: choosing AU in one section shows AU in every section
//    that has it, and the button that was pressed stays where it was on screen.
//    Without JS every panel stays visible with its own label and the switch is hidden (css/case.css).
// 2. A #shot-n deep link opens the collapsed "All screenshots" gallery so the lightbox returns focus to a visible print.

const doc = document;
const switches = [];

function initSwitch(group) {
  const buttons = Array.from(group.querySelectorAll('button[aria-controls]'));
  const panels = buttons.map(b => doc.getElementById(b.getAttribute('aria-controls')));
  if (!buttons.length || panels.some(p => !p)) return;
  const sw = {
    name: group.getAttribute('aria-label') || '',
    labels: buttons.map(b => b.textContent.trim()),
    select(i) {
      buttons.forEach((b, j) => b.setAttribute('aria-pressed', String(i === j)));
      panels.forEach((p, j) => {
        p.classList.toggle('is-on', i === j);
        p.querySelectorAll('[data-shot]').forEach(li => { li.hidden = i !== j; });
      });
    },
  };
  const choose = (i, from) => {
    const before = from.getBoundingClientRect().top;
    sw.select(i);
    for (const other of switches) {
      if (other === sw || other.name !== sw.name) continue;
      const j = other.labels.indexOf(sw.labels[i]);
      if (j >= 0) other.select(j);
    }
    keepInPlace(from, before);
  };
  buttons.forEach((b, i) => {
    b.addEventListener('click', () => choose(i, b));
    b.addEventListener('keydown', e => {
      const k = e.key;
      let to = -1;
      if (k === 'ArrowRight' || k === 'ArrowDown') to = (i + 1) % buttons.length;
      else if (k === 'ArrowLeft' || k === 'ArrowUp') to = (i - 1 + buttons.length) % buttons.length;
      else if (k === 'Home') to = 0;
      else if (k === 'End') to = buttons.length - 1;
      if (to < 0) return;
      e.preventDefault();
      choose(to, buttons[to]);
      buttons[to].focus({ preventScroll: true });
    });
  });
  switches.push(sw);
  sw.select(Math.max(0, buttons.findIndex(b => b.getAttribute('aria-pressed') === 'true')));
}

// Panels above the pressed button can change height when the other switches follow it: scroll by the
// difference so the button does not jump. Native scroll anchoring is paused for that frame so it does not
// add its own correction on top.
function keepInPlace(el, before) {
  const root = doc.documentElement;
  const prev = root.style.overflowAnchor;
  root.style.overflowAnchor = 'none';
  const delta = el.getBoundingClientRect().top - before;
  if (Math.abs(delta) > 1) {
    const S = window.Site, lenis = S && S.lenis;
    if (lenis && typeof lenis.scrollTo === 'function') {
      if (typeof lenis.resize === 'function') lenis.resize();
      lenis.scrollTo(window.scrollY + delta, { immediate: true, force: true });
    } else {
      window.scrollBy(0, delta);
    }
  }
  requestAnimationFrame(() => { root.style.overflowAnchor = prev; });
}

function openForHash() {
  if (!/^#shot-\d+$/.test(location.hash)) return;
  const el = doc.getElementById(location.hash.slice(1));
  const box = el && el.closest('details');
  if (box && !box.open) box.open = true;
}

function boot() {
  doc.querySelectorAll('.ev__switch').forEach(initSwitch);
  openForHash();
  window.addEventListener('hashchange', openForHash);
}

if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot, { once: true });
else boot();
