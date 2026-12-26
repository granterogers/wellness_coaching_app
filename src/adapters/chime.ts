/**
 * The soft chime that ends a timer (DECISIONS 2026-12-26): two sine tones a fifth apart, fading
 * over two seconds, made with Web Audio, so there is no file to fetch. Quiet by design; nothing
 * where Web Audio is missing. The context is made on the tap that starts a timer (`prepareChime`),
 * since iOS lets audio start only from a gesture.
 */
type Ctx = Pick<
  AudioContext,
  'currentTime' | 'destination' | 'createOscillator' | 'createGain' | 'resume' | 'state'
>;

let ctx: Ctx | null = null;

function make(): Ctx | null {
  const C =
    (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
      .AudioContext ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!C) return null;
  try {
    return new C();
  } catch {
    return null;
  }
}

/** Call from the tap that starts a timer. */
export function prepareChime(): void {
  ctx ??= make();
  if (ctx?.state === 'suspended') void ctx.resume().catch(() => undefined);
}

/** The chime, if Web Audio was prepared. */
export function chime(): void {
  const c = ctx;
  if (!c) return;
  try {
    const now = c.currentTime;
    for (const [freq, delay] of [
      [528, 0],
      [792, 0.12],
    ] as const) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + delay);
      gain.gain.linearRampToValueAtTime(0.12, now + delay + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 2);
      osc.connect(gain).connect(c.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 2.1);
    }
  } catch {
    // A chime is a courtesy; a timer never fails for want of one.
  }
}
