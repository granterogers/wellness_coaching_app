/** Haptics adapter. Web: 10 ms vibration where supported (Android); iOS Safari has no API. */
export interface Haptics {
  tick(): void;
}

export const webHaptics: Haptics = {
  tick() {
    if (typeof navigator !== 'undefined' && 'vibrate' in navigator) navigator.vibrate(10);
  },
};
