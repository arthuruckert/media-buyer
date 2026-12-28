/* Pre-sell page: the cover loops in silence, one click plays the film with sound. */
const box = document.querySelector('[data-player]'), $ = (s) => box.querySelector(s);
const cover = $('.player__cover'), film = $('.player__film'), play = $('.player__play'), cta = $('.player__cta');
const net = navigator.connection || {}, saver = !!net.saveData || /2g|3g/.test(net.effectiveType || '');
const phone = matchMedia('(max-width: 820px)').matches, sharp = Math.max(screen.width, screen.height) * devicePixelRatio >= 2200;
/* the film in three sizes: 720 for a weak line, 1080 for phones and plain screens, 2K for sharp screens on a good line */
const sizes = ['small', 'large', 'sharp'].map((k) => film.dataset[k]), BUTTON_AT = 55.1;   // second of the film where the drawn button is in place
let size = saver || net.downlink < 3 ? 0 : phone || !sharp || net.downlink < 9 ? 1 : 2;

film.src = sizes[size]; film.controls = false;   // off while the cover is on top, so Tab goes straight to the play button
if (!saver && !matchMedia('(prefers-reduced-motion: reduce)').matches) { cover.src = cover.dataset[phone || !size ? 'small' : size > 1 && cover.dataset.sharp ? 'sharp' : 'large']; cover.play().catch(() => {}); }
/* a little head start, only when somebody is about to press play */
for (const e of ['pointerenter', 'touchstart', 'focusin']) box.addEventListener(e, () => { if (film.preload === 'none') film.preload = 'auto'; }, { once: true, passive: true });

const show = () => { box.classList.remove('is-loading'); box.classList.add('is-on'); cover.pause(); film.controls = true; film.focus({ preventScroll: true }); };
const start = () => {
  if (box.classList.contains('is-on') || box.classList.contains('is-loading')) return;
  box.classList.add('is-loading'); film.addEventListener('playing', show, { once: true });
  film.play().catch(show);   // if the browser refuses, the film is on screen with its own controls
};
play.addEventListener('click', start); cover.addEventListener('click', start);
/* a slow line: one long stop to load, or the second short one, and the film goes on with the next lighter file from the same second */
let stops = 0, timer = 0;
const lighter = () => {
  clearTimeout(timer); stops = 0; if (!size) return;
  const t = film.currentTime, on = !film.paused || box.classList.contains('is-loading'); film.src = sizes[--size]; film.currentTime = t;
  film.addEventListener('loadedmetadata', () => { if (Math.abs(film.currentTime - t) > 0.5) film.currentTime = t; }, { once: true });
  if (on) film.play().catch(() => {});
};
film.addEventListener('waiting', () => {
  clearTimeout(timer);
  if (!film.seeking && box.classList.contains('is-on') && ++stops > 1) lighter(); else timer = setTimeout(lighter, 4000);
});
for (const e of ['playing', 'pause']) film.addEventListener(e, () => clearTimeout(timer));
film.addEventListener('error', () => { if (size) lighter(); else show(); });

const picks = [...document.querySelectorAll('.pick[data-from]')], go = document.querySelectorAll('.btn-bubble--go');
const follow = () => {
  const t = film.currentTime, end = t >= BUTTON_AT; cta.hidden = !end;
  for (const b of go) b.classList.toggle('is-hot', end);
  for (const p of picks) p.classList.toggle('is-now', !film.paused && t >= +p.dataset.from && t < +p.dataset.to);
};
for (const e of ['timeupdate', 'pause', 'play', 'seeked', 'ended']) film.addEventListener(e, follow);

/* the 3D files of the portfolio, fetched while the film runs, so it opens fast after the button */
const warm = () => {
  if (film.currentTime < 12) return; film.removeEventListener('timeupdate', warm); if (saver) return;
  for (const href of ['../vendor/three/build/three.module.min.js', '../assets/models/arthur.glb']) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', href }));
};
film.addEventListener('timeupdate', warm);
