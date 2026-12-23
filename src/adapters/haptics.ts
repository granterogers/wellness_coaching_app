/**
 * Haptics adapter (DECISIONS 2026-12-23, "Touch"). Web for now; Capacitor's Haptics plugin later.
 *
 * - Android (and any browser with `navigator.vibrate`): a short pulse, a length for each kind of
 *   moment.
 * - iOS Safari has no vibration API. Since iOS 18 a switch (`<input type="checkbox" switch>`)
 *   gives the system's selection tick when it is toggled from a tap, including through a click on
 *   its label in the same gesture. Where `switch` is supported and there is no vibration, a hidden
 *   label and switch are added, the label clicked and both removed at once: nothing is shown,
 *   focused or announced. Outside a tap iOS gives nothing, which is fine.
 * - Elsewhere: nothing, silently.
 */
export type HapticKind = 'tick' | 'select' | 'snap' | 'long';

export interface Haptics {
  /** A practice ticked (or put back): the most satisfying one. */
  tick(): void;
  /** A tab or a choice changed. */
  select(): void;
  /** A sheet dismissed by a drag. */
  snap(): void;
  /** A long press recognised. */
  long(): void;
}

/** Vibration patterns in ms, per kind. */
export const VIBRATION: Record<HapticKind, number | number[]> = {
  tick: 10,
  select: 6,
  snap: 8,
  long: [0, 14],
};

interface HapticEnv {
  navigator?: Partial<Pick<Navigator, 'vibrate'>> | undefined;
  document?: Document | undefined;
}

function supportsSwitch(doc: Document): boolean {
  const view = doc.defaultView;
  return Boolean(view && 'switch' in view.HTMLInputElement.prototype);
}

export function haptic(kind: HapticKind, env: HapticEnv = globalThis): void {
  const nav = env.navigator;
  if (typeof nav?.vibrate === 'function') {
    try {
      nav.vibrate(VIBRATION[kind]);
    } catch {
      // Refused outside a gesture: no haptic then.
    }
    return;
  }
  const doc = env.document;
  if (!doc?.body || !supportsSwitch(doc)) return;
  const label = doc.createElement('label');
  label.hidden = true;
  label.setAttribute('aria-hidden', 'true');
  const input = doc.createElement('input');
  input.type = 'checkbox';
  input.tabIndex = -1;
  input.setAttribute('switch', '');
  label.append(input);
  doc.body.append(label);
  try {
    label.click();
  } finally {
    label.remove();
  }
}

export const webHaptics: Haptics = {
  tick: () => {
    haptic('tick');
  },
  select: () => {
    haptic('select');
  },
  snap: () => {
    haptic('snap');
  },
  long: () => {
    haptic('long');
  },
};
