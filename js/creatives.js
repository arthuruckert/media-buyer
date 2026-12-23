const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const saveData = !!(navigator.connection && navigator.connection.saveData);
const failed = () => { const g = $('#cr-grid'); if (g && !g.children.length) g.innerHTML = '<p class="sec-sub cr-fail">The creative cards did not load. Reload the page to try again.</p>'; };
const openLb = (imgs, i) => window.Gallery
  ? window.Gallery.open(imgs.map(x => ({ src: x.src, alt: x.alt })), i)
  : window.open(imgs[i].src, '_blank', 'noopener');
  (async () => {
    let data; try { const r = await fetch('assets/creatives/creatives.json', { cache: 'no-cache' }); if (!r.ok) { failed(); return; } data = await r.json(); } catch (e) { failed(); return; }
    const esc = t => String(t ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const N = v => parseFloat(String(v || '').replace(/[^0-9.]/g, '')) || 0;
    const fmt0 = n => n.toLocaleString('en-US', { maximumFractionDigits: 0 });
    const m2 = n => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const brands = (data.brands || []).filter(b => b.cards && b.cards.length); if (!brands.length) { failed(); return; }
    const grid = $('#cr-grid');
    const fmtName = { UGC: 'UGC video', video: 'video', static: 'static', carousel: 'carousel' };
    const SHOW = 3; // cards per brand shown until the visitor asks for all of them
    /* What a card shows: the creative and four lifetime figures. Everything else sits in its "Details". */
    const life = c => c.lifetime || c;
    const order = cards => {
      const seen = new Set(), hooks = new Set(), first = [], again = [];
      [...cards].sort((x, y) => N(life(y).orders) - N(life(x).orders)).forEach(c => {
        const l = life(c), k = [l.spend, l.orders, c.currency].join('|');
        if (seen.has(k)) return; seen.add(k); // two versions that share one ad name share one lifetime total: shown once
        const h = (c.hook || c.slug || '').toLowerCase();
        (hooks.has(h) ? again : first).push(c); hooks.add(h); // the same creative in another ad goes after the first ones
      });
      return first.concat(again);
    };
    const line = (o, C) => `${esc(o.orders)} purchases · ${C}${fmt0(N(o.revenue))} revenue · ${C}${esc(o.cpa)} CPA · ${esc(o.roas)} ROAS`;
    const print = (src, cap, label) => src ? `<button type="button" class="tw" data-lb="${esc(src)}" data-cap="${esc(cap)}">${esc(label)}</button>` : '';
    let total = 0;
    brands.forEach(b => {
      const g = order(b.cards), sum = {}; total += g.length;
      g.forEach(c => { sum[c.currency] = (sum[c.currency] || 0) + N(life(c).revenue); });
      const h = document.createElement('div'); h.className = 'cr-brand';
      h.innerHTML = `<h3 class="nm">${esc(b.brand)}</h3><p class="st"><b>${fmt0(g.reduce((s, c) => s + N(life(c).orders), 0))}</b> purchases <b>${Object.entries(sum).map(([k, v]) => esc(k) + fmt0(v)).join(' + ')}</b> revenue</p>`;
      grid.append(h);
      g.forEach((c, ci) => {
        const el = document.createElement('article'); el.className = ci < SHOW ? 'cr-card' : 'cr-card cr-extra';
        const m = c.media || {}, C = esc(c.currency), l = life(c), lt = c.lifetime, win = c.window || 'Last 90 days', id = `${c.brand} ${c.market} · Triple Whale · `;
        const media = m.type === 'video'
          ? `<video muted loop playsinline preload="none" data-poster="${esc(m.poster)}" data-src="${esc(m.src)}" aria-label="${esc(c.alt)}"></video>${saveData ? '<button type="button" class="cr-play">Play video</button>' : ''}`
          : m.src ? `<img loading="lazy" src="${esc(m.src)}" alt="${esc(c.alt)}">` : '';
        const row = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : '';
        el.innerHTML = `<div class="cr-media">${media}<span class="fmt">${esc(c.market)} · ${esc(fmtName[c.format] || c.format)}</span></div>
          <div class="cr-body">
            <p class="hook">${c.hook ? `“${esc(c.hook)}”` : esc(c.angle)}</p>
            <dl class="cr-stats">
              <div><dt>purchases</dt><dd>${esc(l.orders)}</dd></div>
              <div><dt>revenue</dt><dd>${C}${fmt0(N(l.revenue))}</dd></div>
              <div><dt>CPA</dt><dd>${C}${esc(l.cpa)}</dd></div>
              <div><dt>ROAS</dt><dd>${esc(l.roas)}</dd></div>
            </dl>
            <details class="more cr-det"><summary>Details</summary><div>
              <dl class="cr-info">
                ${row('angle', c.hook ? esc(c.angle) : '')}
                ${row(esc(win), `${line(c, C)}<br>${esc(c.period)}`)}
                ${lt ? row('lifetime covers', `${esc(lt.period)}${lt.scope ? ', ' + esc(lt.scope) : ''}`) : ''}
              </dl>
              <div class="cr-actions">${lt ? print(lt.tw, id + lt.label + ' · ' + lt.period, 'Lifetime print') : ''}${print(c.tw, id + win + ' · ' + c.period, win + ' print')}</div>
            </div></details>
          </div>`;
        grid.append(el);
      });
    });
    grid.addEventListener('click', e => { const b = e.target.closest('[data-lb]'); if (b) openLb([{ src: b.dataset.lb, alt: b.dataset.cap }], 0); });
    const TL = data.trestique_lifetime, tlBox = $('#tq-life');
    if (TL && TL.items && TL.items.length) {
      const T = TL.totals, cur = esc(TL.currency);
      tlBox.innerHTML = `<summary>${TL.items.length} Trestique creatives, lifetime</summary>
        <div class="tl-tot"><div><b>${fmt0(T.orders)}</b> purchases</div><div><b>${cur}${fmt0(T.revenue)}</b> revenue</div><div><b>${cur}${fmt0(T.spend)}</b> spend</div><div><b>${esc(T.roas)}</b> ROAS</div></div>
        <p class="tl-note">${esc(TL.period)}. ${esc(TL.note)}</p>
        <div class="tl-wrap"><table class="tl"><thead><tr><th>#</th><th>creative</th><th>purchases</th><th>spend</th><th>revenue</th><th>CPA</th><th>ROAS</th><th>CTR</th><th></th></tr></thead><tbody>
        ${TL.items.map(i => `<tr><td>${String(i.rank).padStart(2, '0')}</td><td class="nm">${esc(i.name)}</td><td>${fmt0(i.orders)}</td><td>${cur}${m2(i.spend)}</td><td>${cur}${m2(i.revenue)}</td><td>${cur}${m2(i.cpa)}</td><td>${esc(i.roas)}</td><td>${esc(i.ctr)}</td>
          <td><button type="button" class="tw" data-lb="${esc(i.tw)}" data-cap="${esc('Trestique · ' + i.name + ' · ' + TL.period)}">print</button></td></tr>`).join('')}
        </tbody></table></div>`;
      tlBox.hidden = false;
      tlBox.addEventListener('click', e => { const b = e.target.closest('[data-lb]'); if (b) openLb([{ src: b.dataset.lb, alt: b.dataset.cap }], 0); });
    }
    // Posters load about a screen ahead; videos load and play at 35% visible (with Save-Data on, only on a tap).
    const pio = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { const v = e.target; v.poster = v.dataset.poster; pio.unobserve(v); } }), { rootMargin: '1000px 0px' });
    const vio = new IntersectionObserver(es => es.forEach(e => { const v = e.target; if (e.isIntersecting) { if (!v.src) { if (saveData) return; v.src = v.dataset.src; } if (!reduce) v.play().catch(() => {}); } else v.pause(); }), { threshold: 0.35 });
    $$('video[data-src]', grid).forEach(v => { if (v.dataset.poster) pio.observe(v); vio.observe(v); });
    grid.addEventListener('click', e => { const b = e.target.closest('.cr-play'); if (!b) return; const v = b.parentElement.querySelector('video'); if (!v) return; if (!v.src) v.src = v.dataset.src; v.play().catch(() => {}); b.remove(); });
    const extra = $$('.cr-extra', grid).length, more = document.createElement('button');
    if (extra) {
      more.type = 'button'; more.className = 'cr-more'; more.setAttribute('aria-controls', 'cr-grid');
      const setMore = open => { grid.classList.toggle('cr-collapsed', !open); more.setAttribute('aria-expanded', String(open)); more.textContent = open ? `Show the top ${SHOW} per brand` : `Show all ${total} creatives`; };
      setMore(false);
      more.addEventListener('click', () => {
        const open = grid.classList.contains('cr-collapsed'), before = more.getBoundingClientRect().top;
        setMore(open);
        if (open) return;
        const d = more.getBoundingClientRect().top - before; // keep the button under the pointer when the list shrinks
        if (Math.abs(d) > 1) { if (window.Site && window.Site.scrollTo) window.Site.scrollTo(window.scrollY + d, { immediate: true }); else window.scrollBy(0, d); }
      });
      grid.after(more);
    }
    grid.classList.remove('stagger'); grid.classList.add('in');
  })();
