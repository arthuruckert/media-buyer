/* Pre-sell page: the cover loops in silence, one click plays the film with sound. */
const box = document.querySelector('[data-player]'), $ = (s) => box.querySelector(s);
const cover = $('.player__cover'), film = $('.player__film'), play = $('.player__play'), cta = $('.player__cta');
const net = navigator.connection || {}, saver = !!net.saveData || /2g|3g/.test(net.effectiveType || '');
const small = saver || net.downlink < 8 || matchMedia('(max-width: 820px)').matches, pick = (el) => el.dataset[small ? 'small' : 'large'];
const light = new URL(film.dataset.small, location.href).href, BUTTON_AT = 55.1;   // second of the film where the drawn button is in place

film.src = pick(film); film.controls = false;   // off while the cover is on top, so Tab goes straight to the play button
if (!saver && !matchMedia('(prefers-reduced-motion: reduce)').matches) { cover.src = pick(cover); cover.play().catch(() => {}); }
/* a little head start, only when somebody is about to press play */
for (const e of ['pointerenter', 'touchstart', 'focusin']) box.addEventListener(e, () => { if (film.preload === 'none') film.preload = 'auto'; }, { once: true, passive: true });

const show = () => { box.classList.remove('is-loading'); box.classList.add('is-on'); cover.pause(); film.controls = true; film.focus({ preventScroll: true }); };
const start = () => {
  if (box.classList.contains('is-on') || box.classList.contains('is-loading')) return;
  box.classList.add('is-loading'); film.addEventListener('playing', show, { once: true });
  film.play().catch(show);   // if the browser refuses, the film is on screen with its own controls
};
play.addEventListener('click', start); cover.addEventListener('click', start);
film.addEventListener('error', () => { if (film.src !== light) { film.src = film.dataset.small; film.play().catch(show); } else show(); });

const picks = [...document.querySelectorAll('.pick[data-from]')], go = document.querySelectorAll('.btn-bubble--go');
const follow = () => {
  const t = film.currentTime, end = t >= BUTTON_AT; cta.hidden = !end;
  for (const b of go) b.classList.toggle('is-hot', end);
  for (const p of picks) p.classList.toggle('is-now', !film.paused && t >= +p.dataset.from && t < +p.dataset.to);
};
for (const e of ['timeupdate', 'pause', 'play', 'seeked', 'ended']) film.addEventListener(e, follow);

/* a slow line: after the second stop to load, go on with the light file from the same second */
let stops = 0;
film.addEventListener('waiting', () => {
  if (film.seeking || film.src === light || !box.classList.contains('is-on') || ++stops < 2) return;
  const t = film.currentTime; film.src = light; film.currentTime = t; film.play().catch(() => {});
});
/* the 3D files of the portfolio, fetched while the film runs, so it opens fast after the button */
const warm = () => {
  if (film.currentTime < 12) return; film.removeEventListener('timeupdate', warm); if (saver) return;
  for (const href of ['../vendor/three/build/three.module.min.js', '../assets/models/arthur.glb']) document.head.append(Object.assign(document.createElement('link'), { rel: 'prefetch', href }));
};
film.addEventListener('timeupdate', warm);
