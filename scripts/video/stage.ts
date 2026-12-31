/**
 * The film's stage: one 1920 × 1080 page, served from the preview server's origin, that holds the
 * real app in an iframe (a phone for the client, a browser window for the coach) beside the words
 * for each scene, plus the opening and closing cards and a soft finger that shows each tap.
 * Colours and type come from the app's own tokens (src/styles/tokens.css, inlined), so the film
 * follows the brand.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** phone: beside the words, landscape; desktop: a browser window, landscape; portrait: the phone's own screen, full frame, for watching on a phone. */
export type Device = 'phone' | 'desktop' | 'portrait';

/** The stage's size: the film's frame. */
export const STAGE_SIZE: Record<Device, { width: number; height: number }> = {
  phone: { width: 1920, height: 1080 },
  desktop: { width: 1920, height: 1080 },
  portrait: { width: 1080, height: 1920 },
};
/**
 * Subtitles: their usual height, the room kept below them (portrait: the tab bar; desktop: the
 * chapter line under the window) and above them, and the gap they keep from what they avoid.
 */
const SUBS: Record<Device, { tall: number; foot: number; head: number; gap: number; finger: number }> = {
  portrait: { tall: 190, foot: 230, head: 70, gap: 36, finger: 90 },
  phone: { tall: 190, foot: 230, head: 70, gap: 36, finger: 90 },
  // Desktop: on their own line between the window and the chapter, so they never cover the app.
  desktop: { tall: 54, foot: 132, head: 880, gap: 18, finger: 36 },
};
/** The most characters a subtitle shows at once: a few words on the phone, a line on the desktop. */
export const CUE_LENGTH: Record<Device, number> = { portrait: 30, phone: 30, desktop: 64 };
/** Portrait shows a 390-wide phone screen scaled to fill the 1080 × 1920 frame. */
const PORTRAIT_SCALE = 1080 / 390;

/** The app's size inside the frame, in CSS pixels. The frame itself is scaled up a little (1.1–1.13×); the finger is placed from each element's box on the stage, so it still lands on the element. */
export const APP_SIZE: Record<Device, { width: number; height: number }> = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1180, height: 740 },
  portrait: { width: 390, height: Math.round(1920 / PORTRAIT_SCALE) },
};

export function stageHtml(root: string, device: Device): string {
  const tokens = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8');
  const fonts = readFileSync(join(root, 'src/styles/fonts.css'), 'utf8');
  const { width, height } = APP_SIZE[device];
  const stage = STAGE_SIZE[device];
  const {
    tall: SUBS_TALL,
    foot: SUBS_FOOT,
    head: SUBS_HEAD,
    gap: SUBS_GAP,
    finger: FINGER_CLEAR,
  } = SUBS[device];
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<title>Stage</title>
<style>
${fonts}
${tokens}
* { box-sizing: border-box; }
html, body { margin: 0; width: ${stage.width}px; height: ${stage.height}px; overflow: hidden; }
body {
  background:
    radial-gradient(closest-side, color-mix(in oklab, var(--color-warm) 34%, transparent), transparent) -260px -320px / 1300px 1300px no-repeat,
    radial-gradient(closest-side, color-mix(in oklab, var(--tint-6) 90%, transparent), transparent) right -320px bottom -420px / 1400px 1400px no-repeat,
    var(--color-bg);
  color: var(--color-ink);
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
}
/* Faint orbits behind everything: the logo's motif, drawn large. */
.orbits { position: absolute; inset: 0; pointer-events: none; }
.orbits circle { fill: none; stroke: var(--color-rule); stroke-width: 1.2; }
.orbits .dot { fill: var(--color-warm); stroke: none; opacity: 0.55; }

/* The words for a scene. Text slides up from behind a line, never fades (the brand's rule). */
.copy { position: absolute; display: grid; align-content: center; gap: 28px; }
body[data-device='phone'] .copy { left: 150px; top: 0; bottom: 0; width: 780px; }
body[data-device='desktop'] .copy { left: 0; right: 0; bottom: 0; height: 104px; padding: 0 0 8px ${Math.round((1920 - width * 1.1) / 2)}px; gap: 4px; }
.line { overflow: hidden; padding-block: 0.08em; }
.line > span { display: block; transform: translateY(110%); transition: transform 700ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.copy.shown .line > span { transform: translateY(0); }
.copy.shown .line:nth-child(2) > span { transition-delay: 90ms; }
.copy.shown .line:nth-child(3) > span { transition-delay: 180ms; }
.chapter { font-family: var(--font-mono); font-size: 22px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--color-accent); }
.headline { font-family: var(--font-display); font-weight: 400; font-size: 76px; line-height: 1.04; letter-spacing: -0.015em; font-weight: 400; margin: 0; }
.sub { font-size: 30px; line-height: 1.4; color: var(--color-muted); max-width: 30ch; }
body[data-device='desktop'] .chapter { font-size: 16px; }
body[data-device='desktop'] .headline { font-size: 34px; }
body[data-device='desktop'] .sub { display: none; }

/* The device. */
.device { position: absolute; }
body[data-device='phone'] .device {
  left: 1130px; top: calc((1080px - ${height}px - 28px) / 2);
  transform: scale(1.13); transform-origin: center;
  padding: 14px; border-radius: 64px; background: var(--color-ink);
  box-shadow: 0 2px 0 1px color-mix(in oklab, var(--color-sheen) 30%, transparent) inset, 0 60px 120px -30px color-mix(in oklab, var(--color-ink) 55%, transparent), 0 20px 40px -20px color-mix(in oklab, var(--color-accent) 50%, transparent);
}
body[data-device='phone'] .screen { border-radius: 50px; }
body[data-device='desktop'] .device {
  left: calc((1920px - ${width}px) / 2); top: 14px;
  transform: scale(1.1); transform-origin: center top;
  border-radius: 18px; overflow: hidden; background: var(--color-surface);
  box-shadow: 0 0 0 1px var(--color-rule), 0 50px 100px -30px color-mix(in oklab, var(--color-ink) 45%, transparent);
}
.bar { display: none; }
body[data-device='desktop'] .bar {
  display: flex; align-items: center; gap: 9px; height: 38px; padding: 0 16px;
  background: var(--color-bg-alt); border-bottom: 1px solid var(--color-rule);
}
.bar i { width: 12px; height: 12px; border-radius: 50%; background: var(--color-rule-strong); opacity: 0.55; }
.bar b { margin-left: 18px; flex: 1; max-width: 520px; height: 24px; border-radius: 8px; background: var(--color-surface); font: 500 13px/24px var(--font-sans); color: var(--color-muted); padding: 0 12px; }
.screen { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; background: var(--color-bg); }
.screen iframe { display: block; width: ${width}px; height: ${height}px; border: 0; }
.screen .veil { position: absolute; inset: 0; background: var(--color-bg); opacity: 0; transition: opacity 380ms ease; pointer-events: none; }
.screen.veiled .veil { opacity: 1; }

/* The finger: a soft disc that glides to each tap and presses. */
.finger {
  position: absolute; left: 0; top: 0; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%;
  background: color-mix(in oklab, var(--color-ink) 22%, transparent);
  box-shadow: 0 0 0 2px color-mix(in oklab, var(--color-sheen) 75%, transparent), 0 8px 24px -6px color-mix(in oklab, var(--color-ink) 45%, transparent);
  opacity: 0; transform: translate(var(--x, 960px), var(--y, 540px)) scale(1);
  transition: transform var(--glide, 640ms) cubic-bezier(0.3, 0.7, 0.2, 1), opacity 260ms ease;
  pointer-events: none; z-index: 10;
}
.finger.on { opacity: 1; }
body[data-device='desktop'] .finger { width: 30px; height: 30px; margin: -15px 0 0 -15px; }
.finger.down { transform: translate(var(--x), var(--y)) scale(0.78); transition-duration: 120ms; }
.ripple {
  position: absolute; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%;
  border: 2px solid var(--color-warm); pointer-events: none; z-index: 9;
  animation: ripple 700ms cubic-bezier(0.2, 0.7, 0.2, 1) forwards;
}
@keyframes ripple { from { transform: scale(0.6); opacity: 0.9; } to { transform: scale(2.4); opacity: 0; } }

/* Opening and closing cards. */
.card { position: absolute; inset: 0; display: grid; place-items: center; align-content: center; gap: 34px; text-align: center; z-index: 20; pointer-events: none; }
.card .glow { position: absolute; width: 900px; height: 900px; border-radius: 50%; left: calc(50% - 450px); top: calc(50% - 560px);
  background: radial-gradient(closest-side, color-mix(in oklab, var(--color-warm) 45%, transparent), transparent); opacity: 0; transform: scale(0.8); transition: opacity 1600ms ease, transform 2400ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.card .mark { position: relative; width: 260px; height: 260px; margin-bottom: 56px; }
.card .mark svg { position: absolute; inset: -52px; width: 364px; height: 364px; }
.card .mark circle.track { fill: none; stroke: var(--color-rule-strong); stroke-width: 0.6; stroke-dasharray: 100; stroke-dashoffset: 100; transition: stroke-dashoffset 2200ms cubic-bezier(0.4, 0, 0.2, 1); }
.card .mark circle.planet { fill: var(--color-warm); opacity: 0; transition: opacity 600ms ease 1600ms; }
.card .logo { position: absolute; inset: 0; background: var(--color-logo); -webkit-mask: url('/brand/logo.svg') center / contain no-repeat; mask: url('/brand/logo.svg') center / contain no-repeat; opacity: 0; transform: scale(0.94); transition: opacity 1200ms ease 300ms, transform 1800ms cubic-bezier(0.2, 0.8, 0.2, 1) 300ms; }
.card .title { font-family: var(--font-display); font-weight: 400; font-size: 92px; line-height: 1.05; letter-spacing: -0.015em; margin: 0; }
.card .subtitle { font-size: 30px; color: var(--color-muted); letter-spacing: 0.04em; }
.card .brand { font-family: var(--font-mono); font-size: 20px; letter-spacing: 0.3em; text-transform: uppercase; color: var(--color-accent); }
.card .line > span { transition-duration: 900ms; }
.card.shown .glow { opacity: 1; transform: scale(1); }
.card.shown .logo { opacity: 1; transform: scale(1); }
.card.shown .mark circle.track { stroke-dashoffset: 0; }
.card.shown .mark circle.planet { opacity: 1; }
.card.shown .line > span { transform: translateY(0); }
.card.shown .line:nth-of-type(1) > span { transition-delay: 900ms; }
.card.shown .line:nth-of-type(2) > span { transition-delay: 1050ms; }
.card.shown .line:nth-of-type(3) > span { transition-delay: 1200ms; }
.card.gone { opacity: 0; transition: opacity 700ms ease; }
.backdrop { position: absolute; inset: 0; background: var(--color-bg); z-index: 15; opacity: 0; transition: opacity 800ms ease; pointer-events: none; }
.backdrop.on { opacity: 1; }

/* Portrait: the app is the whole frame. */
body[data-device='portrait'] .orbits, body[data-device='portrait'] .copy { display: none; }
body[data-device='portrait'] .device { left: 0; top: 0; transform: scale(${PORTRAIT_SCALE}); transform-origin: 0 0; }
body[data-device='portrait'] .finger { width: 84px; height: 84px; margin: -42px 0 0 -42px; }
body[data-device='portrait'] .ripple { width: 84px; height: 84px; margin: -42px 0 0 -42px; border-width: 4px; }
body[data-device='portrait'] .card .glow { width: 1100px; height: 1100px; left: calc(50% - 550px); top: calc(50% - 760px); }
body[data-device='portrait'] .card .mark { width: 330px; height: 330px; }
body[data-device='portrait'] .card .mark svg { inset: -66px; width: 462px; height: 462px; }
body[data-device='portrait'] .card .title { font-size: 104px; max-width: 9ch; }
body[data-device='portrait'] .card .subtitle { font-size: 40px; }
body[data-device='portrait'] .card .brand { font-size: 26px; }
.credit { position: absolute; left: 0; right: 0; bottom: 120px; text-align: center; font: 500 28px/1 var(--font-sans); letter-spacing: 0.08em; color: var(--color-muted); opacity: 0; transition: opacity 900ms ease 1400ms; }
.card.shown .credit:not(:empty) { opacity: 1; }

/* The glow: a warm light round what the voice is talking about, the rest of the screen dimmed. */
.glow-box {
  position: absolute; left: 0; top: 0; width: 0; height: 0; border-radius: 24px; z-index: 8; pointer-events: none;
  box-shadow:
    0 0 0 3px color-mix(in oklab, var(--color-warm) 95%, transparent),
    0 0 28px 6px color-mix(in oklab, var(--color-warm) 70%, transparent),
    0 0 90px 24px color-mix(in oklab, var(--color-warm) 40%, transparent),
    0 0 0 4000px color-mix(in oklab, var(--color-ink) 26%, transparent);
  opacity: 0; transform: scale(1.08);
  transition: opacity 360ms ease, transform 520ms cubic-bezier(0.2, 0.8, 0.2, 1), left 520ms cubic-bezier(0.3, 0.7, 0.2, 1), top 520ms cubic-bezier(0.3, 0.7, 0.2, 1), width 520ms cubic-bezier(0.3, 0.7, 0.2, 1), height 520ms cubic-bezier(0.3, 0.7, 0.2, 1);
}
.glow-box.on { opacity: 1; transform: scale(1); }

/* Subtitles: a few words at a time on a dark pill, the word being said lit in the warm colour. */
/* Placed by placeSubs() so they never cover what is lit, tapped or arriving: above or below it. */
.subs { position: absolute; left: 64px; right: 64px; z-index: 21; display: grid; justify-items: center; pointer-events: none; transition: top 420ms cubic-bezier(0.3, 0.7, 0.2, 1); top: ${stage.height - SUBS_FOOT - SUBS_TALL}px; }
.subs .cue {
  max-width: 100%; padding: 22px 34px 26px; border-radius: 30px; text-align: center;
  background: color-mix(in oklab, var(--color-night) 86%, transparent);
  -webkit-backdrop-filter: blur(16px); backdrop-filter: blur(16px);
  box-shadow: 0 18px 50px -18px color-mix(in oklab, var(--color-ink) 70%, transparent), inset 0 1px 0 color-mix(in oklab, var(--color-sheen) 25%, transparent);
  font: 700 60px/1.18 var(--font-sans); letter-spacing: -0.01em; color: var(--color-night-ink);
  /* Every cue of a line waits in one place, hidden until its moment (subtitles()). */
  grid-area: 1 / 1; align-self: end; opacity: 0;
}
.subs.below .cue { align-self: start; }
body[data-device='desktop'] .subs { left: 260px; right: 260px; }
body[data-device='desktop'] .subs .cue { padding: 10px 26px 12px; border-radius: 20px; font: 600 32px/1.3 var(--font-sans); letter-spacing: 0; }
/* A word not said yet; its lit and said colours lie over it, shown in turn. */
.subs .w { position: relative; display: inline-block; color: color-mix(in oklab, var(--color-night-ink) 62%, transparent); }
.subs .w > span { position: absolute; left: 0; top: 0; opacity: 0; }
.subs .w > .now { color: var(--color-warm); }
.subs .w > .said { color: var(--color-night-ink); }

/* A reminder arriving, as the phone shows a notification. */
.notice {
  position: absolute; left: 40px; right: 40px; top: 48px; z-index: 11; display: grid; grid-template-columns: 112px 1fr auto; gap: 8px 30px; align-items: center;
  padding: 30px 34px; border-radius: 52px; pointer-events: none;
  background: color-mix(in oklab, var(--color-surface) 82%, transparent); -webkit-backdrop-filter: blur(30px) saturate(170%); backdrop-filter: blur(30px) saturate(170%);
  box-shadow: 0 30px 70px -20px color-mix(in oklab, var(--color-ink) 50%, transparent), inset 0 1px 0 var(--color-glass-edge);
  transform: translateY(-140%); transition: transform 700ms cubic-bezier(0.2, 0.9, 0.25, 1.05);
}
.notice.on { transform: none; }
.notice .icon { grid-row: span 2; width: 112px; height: 112px; border-radius: 26px; background: var(--color-bg); position: relative; box-shadow: inset 0 0 0 1px var(--color-rule); }
.notice .icon::after { content: ''; position: absolute; inset: 14px; background: var(--color-logo); -webkit-mask: url('/brand/logo.svg') center / contain no-repeat; mask: url('/brand/logo.svg') center / contain no-repeat; }
.notice b { font: 700 40px/1.2 var(--font-sans); }
.notice small { font: 500 32px/1 var(--font-sans); color: var(--color-muted); }
.notice p { grid-column: 2 / span 2; margin: 0; font: 400 38px/1.3 var(--font-sans); }
</style>
</head>
<body data-device="${device}">
<svg class="orbits" viewBox="0 0 1920 1080" aria-hidden="true">
  <circle cx="${device === 'phone' ? 1360 : 960}" cy="540" r="620" />
  <circle cx="${device === 'phone' ? 1360 : 960}" cy="540" r="860" />
  <circle class="dot" cx="${device === 'phone' ? 1360 : 960}" cy="-80" r="9" />
</svg>
<div class="copy" id="copy">
  <div class="line"><span class="chapter" id="chapter"></span></div>
  <div class="line"><h1 class="headline"><span id="headline"></span></h1></div>
  <div class="line"><span class="sub" id="sub"></span></div>
</div>
<div class="device">
  <div class="bar"><i></i><i></i><i></i><b>app.grantrogerswellness.com</b></div>
  <div class="screen veiled" id="screen"><iframe id="app" title="The app"></iframe><div class="veil"></div></div>
</div>
<div class="glow-box" id="glow"></div>
<div class="finger" id="finger"></div>
<div class="subs" id="subs"></div>
<div class="notice" id="notice"><div class="icon"></div><b id="notice-title"></b><small>now</small><p id="notice-body"></p></div>
<div class="backdrop" id="backdrop"></div>
<div class="card" id="card" hidden>
  <div class="glow"></div>
  <div class="mark"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="47" pathLength="100" transform="rotate(-90 50 50)"/><circle class="planet" cx="50" cy="3" r="1.6"/></svg><div class="logo"></div></div>
  <div class="line"><span class="brand" id="card-brand">Grant Rogers Wellness</span></div>
  <div class="line"><h1 class="title"><span id="card-title"></span></h1></div>
  <div class="line"><span class="subtitle" id="card-subtitle"></span></div>
  <div class="credit" id="card-credit"></div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * What the subtitles must keep clear of, as [top, bottom] bands of the frame: the lit part, the
 * finger and what it's about to tap, a notification, the app's snackbar. They sit low (above the tab bar) by default,
 * high when that's in the way, else just above or below whatever is.
 */
const clear = { glow: null, finger: null, notice: null, keep: null, snackbar: null };
/**
 * The app's own snackbar ("Rest day removed · Undo", "Saved"): watched, as it comes and goes by
 * itself, and kept clear like a notification. The app is on the stage's origin, so its page can be
 * read.
 */
setInterval(() => {
  let band = null;
  try {
    const frame = $('app');
    const bar = frame.contentDocument && frame.contentDocument.querySelector('.snackbar');
    if (bar) {
      const r = bar.getBoundingClientRect();
      const f = frame.getBoundingClientRect();
      const k = f.width / frame.offsetWidth;
      if (r.height > 0) band = [Math.round(f.top + r.top * k), Math.round(f.top + r.bottom * k)];
    }
  } catch { band = null; }
  const was = clear.snackbar;
  if ((was && was.join()) !== (band && band.join())) { clear.snackbar = band; placeSubs(); }
}, 120);
function placeSubs() {
  const subs = $('subs');
  const cue = subs.firstElementChild;
  // The tallest of the line's cues, all in one place.
  const tall = cue ? subs.offsetHeight : ${SUBS_TALL};
  const lowest = ${stage.height - SUBS_FOOT} - tall;
  const highest = ${SUBS_HEAD};
  const bands = Object.values(clear).filter(Boolean);
  const cost = (y) => bands.reduce((n, [a, b]) => n + Math.max(0, Math.min(b + ${SUBS_GAP}, y + tall) - Math.max(a - ${SUBS_GAP}, y)), 0);
  // The two usual places first (low, then high), then just above or below each band.
  const spots = [lowest, highest];
  for (const [a, b] of bands) spots.push(a - ${SUBS_GAP} - tall, b + ${SUBS_GAP});
  let best = spots[0]; let least = Infinity;
  for (const y of spots) {
    if (y < highest || y > lowest) continue;
    const c = cost(y);
    if (c < least) { least = c; best = y; }
    if (c === 0) break;
  }
  subs.style.top = best + 'px';
  // Below what it keeps clear of (or at the top): a shorter cue sits at the top of the place.
  subs.classList.toggle('below', best === highest || bands.some(([, b]) => best === b + ${SUBS_GAP}));
}
window.stage = {
  async caption(chapter, headline, sub) {
    const copy = $('copy');
    if (copy.classList.contains('shown')) { copy.classList.remove('shown'); await wait(520); }
    $('chapter').textContent = chapter; $('headline').textContent = headline; $('sub').textContent = sub || '';
    void copy.offsetWidth; copy.classList.add('shown');
  },
  async hideCaption() { $('copy').classList.remove('shown'); await wait(520); },
  async load(src) {
    const screen = $('screen'); screen.classList.add('veiled'); await wait(400);
    const frame = $('app');
    await new Promise((resolve) => { frame.onload = resolve; frame.src = src; });
  },
  unveil() { $('screen').classList.remove('veiled'); },
  veil() { $('screen').classList.add('veiled'); },
  fingerTo(x, y, ms = 640) { const f = $('finger'); f.style.setProperty('--glide', ms + 'ms'); f.style.setProperty('--x', x + 'px'); f.style.setProperty('--y', y + 'px'); f.classList.add('on'); clear.finger = [y - ${FINGER_CLEAR}, y + ${FINGER_CLEAR}]; placeSubs(); },
  fingerDown(x, y) { $('finger').classList.add('down'); const r = document.createElement('div'); r.className = 'ripple'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.append(r); setTimeout(() => r.remove(), 800); },
  fingerUp() { $('finger').classList.remove('down'); },
  fingerHide() { $('finger').classList.remove('on'); clear.finger = null; placeSubs(); },
  async card(brand, title, subtitle, credit) {
    const card = $('card');
    $('card-brand').textContent = brand; $('card-title').textContent = title; $('card-subtitle').textContent = subtitle; $('card-credit').textContent = credit || '';
    card.hidden = false; card.classList.remove('gone', 'shown'); $('backdrop').classList.add('on');
    void card.offsetWidth; card.classList.add('shown');
  },
  glow(x, y, w, h, r) {
    const g = $('glow');
    // Moving from one lit part to the next glides; a new glow starts where it belongs.
    const fresh = !g.classList.contains('on');
    if (fresh) g.style.transition = 'none';
    Object.assign(g.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', borderRadius: r + 'px' });
    if (fresh) { void g.offsetWidth; g.style.transition = ''; }
    g.classList.add('on');
    clear.glow = [y, y + h];
    placeSubs();
  },
  unglow() { $('glow').classList.remove('on'); clear.glow = null; placeSubs(); },
  /** Keeps the subtitles clear of a band without lighting it (null: none). */
  keep(band) { clear.keep = band; placeSubs(); },
  /**
   * Shows a line's cues in time: each cue is { start, end, words: [{ text, start, end }] }, in
   * seconds from now + lead. Every cue and word is made at once and shown by animations of opacity
   * and transform from one start time, which the compositor draws on time even while the page is
   * busy: a tab's entrance kept the timer-driven subtitles half a second behind the voice.
   */
  subtitles(cues, lead) {
    const subs = $('subs');
    subs.replaceChildren();
    const t0 = document.timeline.currentTime + lead * 1000;
    const length = ((cues.at(-1)?.end ?? 0) + 0.2) * 1000;
    const play = (el, keyframes, options) => { const a = el.animate(keyframes, { fill: 'both', ...options }); a.startTime = t0; };
    // Shown from a to b (ms from t0), arriving over ramp.
    const shown = (el, a, to, ramp) => {
      const at = (ms) => Math.min(1, ms / length);
      const b = Math.max(a, to);
      play(el, [
        { opacity: 0, offset: 0 }, { opacity: 0, offset: at(a) }, { opacity: 1, offset: at(Math.min(a + ramp, b)) },
        { opacity: 1, offset: at(b) }, { opacity: 0, offset: at(b + ramp) }, { opacity: 0, offset: 1 },
      ], { duration: length });
    };
    for (const c of cues) {
      const el = document.createElement('div'); el.className = 'cue';
      c.words.forEach((w, k) => {
        const word = document.createElement('span'); word.className = 'w'; word.textContent = w.text;
        const now = document.createElement('span'); now.className = 'now'; now.textContent = w.text;
        const said = document.createElement('span'); said.className = 'said'; said.textContent = w.text;
        word.append(now, said); el.append(word);
        if (k < c.words.length - 1) el.append(' ');
        shown(now, w.start * 1000, w.end * 1000, 120);
        shown(said, w.end * 1000, c.end * 1000, 120);
      });
      subs.append(el);
      shown(el, c.start * 1000, c.end * 1000, 0);
      play(el, [{ transform: 'translateY(16px) scale(0.96)' }, { transform: 'none' }],
        { duration: 220, delay: c.start * 1000, easing: 'cubic-bezier(0.2, 0.9, 0.3, 1.2)' });
    }
    placeSubs();
  },
  notify(title, body) {
    $('notice-title').textContent = title; $('notice-body').textContent = body; $('notice').classList.add('on');
    // Its layout box: it is still sliding in (a transform) as it's measured.
    const n = $('notice'); clear.notice = [0, n.offsetTop + n.offsetHeight + 40]; placeSubs();
  },
  unnotify() { $('notice').classList.remove('on'); clear.notice = null; placeSubs(); },
  async uncard() { const card = $('card'); card.classList.add('gone'); $('backdrop').classList.remove('on'); await wait(750); card.hidden = true; card.classList.remove('shown'); },
};
</script>
</body>
</html>`;
}
