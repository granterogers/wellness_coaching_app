/**
 * The film's stage: one 1920 × 1080 page, served from the preview server's origin, that holds the
 * real app in an iframe (a phone for the client, a browser window for the coach) beside the words
 * for each scene, plus the opening and closing cards and a soft finger that shows each tap.
 * Colours and type come from the app's own tokens (src/styles/tokens.css, inlined), so the film
 * follows the brand.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Device = 'phone' | 'desktop';

/** The app's size inside the frame, in CSS pixels. The frame itself is scaled up a little (1.12–1.13×); the finger is placed from each element's box on the stage, so it still lands on the element. */
export const APP_SIZE: Record<Device, { width: number; height: number }> = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1280, height: 800 },
};

export function stageHtml(root: string, device: Device): string {
  const tokens = readFileSync(join(root, 'src/styles/tokens.css'), 'utf8');
  const fonts = readFileSync(join(root, 'src/styles/fonts.css'), 'utf8');
  const { width, height } = APP_SIZE[device];
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<title>Stage</title>
<style>
${fonts}
${tokens}
* { box-sizing: border-box; }
html, body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; }
body {
  background:
    radial-gradient(closest-side, color-mix(in oklab, var(--color-warm) 34%, transparent), transparent) -260px -320px / 1300px 1300px no-repeat,
    radial-gradient(closest-side, color-mix(in oklab, var(--tint-6) 90%, transparent), transparent) right -320px bottom -420px / 1400px 1400px no-repeat,
    var(--color-bg);
  color: var(--color-ink);
  font-family: var(--font-body);
  -webkit-font-smoothing: antialiased;
}
/* Faint orbits behind everything: the logo's motif, drawn large. */
.orbits { position: absolute; inset: 0; pointer-events: none; }
.orbits circle { fill: none; stroke: var(--color-rule); stroke-width: 1.2; }
.orbits .dot { fill: var(--color-warm); stroke: none; opacity: 0.55; }

/* The words for a scene. Text slides up from behind a line, never fades (the brand's rule). */
.copy { position: absolute; display: grid; align-content: center; gap: 28px; }
body[data-device='phone'] .copy { left: 150px; top: 0; bottom: 0; width: 780px; }
body[data-device='desktop'] .copy { left: 0; right: 0; bottom: 0; height: 104px; padding: 0 110px 6px; gap: 6px; }
.line { overflow: hidden; padding-block: 0.08em; }
.line > span { display: block; transform: translateY(110%); transition: transform 700ms cubic-bezier(0.2, 0.8, 0.2, 1); }
.copy.shown .line > span { transform: translateY(0); }
.copy.shown .line:nth-child(2) > span { transition-delay: 90ms; }
.copy.shown .line:nth-child(3) > span { transition-delay: 180ms; }
.chapter { font-family: var(--font-mono); font-size: 22px; letter-spacing: 0.16em; text-transform: uppercase; color: var(--color-accent); }
.headline { font-family: var(--font-display); font-weight: 400; font-size: 76px; line-height: 1.04; letter-spacing: -0.015em; font-weight: 400; margin: 0; }
.sub { font-size: 30px; line-height: 1.4; color: var(--color-muted); max-width: 30ch; }
body[data-device='desktop'] .chapter { font-size: 16px; }
body[data-device='desktop'] .headline { font-size: 40px; }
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
  left: calc((1920px - ${width}px) / 2); top: 34px;
  transform: scale(1.12); transform-origin: center top;
  border-radius: 18px; overflow: hidden; background: var(--color-surface);
  box-shadow: 0 0 0 1px var(--color-rule), 0 50px 100px -30px color-mix(in oklab, var(--color-ink) 45%, transparent);
}
.bar { display: none; }
body[data-device='desktop'] .bar {
  display: flex; align-items: center; gap: 9px; height: 38px; padding: 0 16px;
  background: var(--color-bg-alt); border-bottom: 1px solid var(--color-rule);
}
.bar i { width: 12px; height: 12px; border-radius: 50%; background: var(--color-rule-strong); opacity: 0.55; }
.bar b { margin-left: 18px; flex: 1; max-width: 520px; height: 24px; border-radius: 8px; background: var(--color-surface); font: 500 13px/24px var(--font-body); color: var(--color-muted); padding: 0 12px; }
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
  transition: transform 640ms cubic-bezier(0.3, 0.7, 0.2, 1), opacity 260ms ease;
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
<div class="finger" id="finger"></div>
<div class="backdrop" id="backdrop"></div>
<div class="card" id="card" hidden>
  <div class="glow"></div>
  <div class="mark"><svg viewBox="0 0 100 100"><circle class="track" cx="50" cy="50" r="47" pathLength="100" transform="rotate(-90 50 50)"/><circle class="planet" cx="50" cy="3" r="1.6"/></svg><div class="logo"></div></div>
  <div class="line"><span class="brand" id="card-brand">Grant Rogers Wellness</span></div>
  <div class="line"><h1 class="title"><span id="card-title"></span></h1></div>
  <div class="line"><span class="subtitle" id="card-subtitle"></span></div>
</div>
<script>
const $ = (id) => document.getElementById(id);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
  fingerTo(x, y) { const f = $('finger'); f.style.setProperty('--x', x + 'px'); f.style.setProperty('--y', y + 'px'); f.classList.add('on'); },
  fingerDown(x, y) { $('finger').classList.add('down'); const r = document.createElement('div'); r.className = 'ripple'; r.style.left = x + 'px'; r.style.top = y + 'px'; document.body.append(r); setTimeout(() => r.remove(), 800); },
  fingerUp() { $('finger').classList.remove('down'); },
  fingerHide() { $('finger').classList.remove('on'); },
  async card(brand, title, subtitle) {
    const card = $('card');
    $('card-brand').textContent = brand; $('card-title').textContent = title; $('card-subtitle').textContent = subtitle;
    card.hidden = false; card.classList.remove('gone', 'shown'); $('backdrop').classList.add('on');
    void card.offsetWidth; card.classList.add('shown');
  },
  async uncard() { const card = $('card'); card.classList.add('gone'); $('backdrop').classList.remove('on'); await wait(750); card.hidden = true; card.classList.remove('shown'); },
};
</script>
</body>
</html>`;
}
