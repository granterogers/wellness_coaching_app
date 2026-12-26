/**
 * The one audio element that plays a practice's recording (DECISIONS 2026-12-26). Never in the page:
 * the sheet draws its own controls in the app's type and language. iOS lets an element play only
 * once a tap has touched it, and a recording arrives seconds after the tap that asked for it (the
 * link, then the download), so every tap that may lead to sound calls `unlockPlayer` first: the
 * card's Start, and the sheet's Listen.
 */
let element: HTMLAudioElement | null = null;

export function player(): HTMLAudioElement | null {
  if (element) return element;
  if (typeof Audio === 'undefined') return null;
  element = new Audio();
  element.preload = 'auto';
  return element;
}

/** Call within a tap. */
export function unlockPlayer(): void {
  const el = player();
  // Loading an element with nothing in it, within the tap, is enough for Safari to let it play later.
  if (el && !el.getAttribute('src')) el.load();
}

/** Stops it and lets go of the file. */
export function stopPlayer(): void {
  const el = element;
  if (!el) return;
  el.pause();
  el.removeAttribute('src');
  el.load();
}

/** Tests only. */
export function forgetPlayer(): void {
  element = null;
}
