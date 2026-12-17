import { localUserId } from '@/adapters/auth';

// The orbit's brightness for the signed-in client's level, kept on this device so Today opens at
// it instead of fading down once the points load. Small enough for the initial bundle.
const glowKey = (userId: string) => `grw-glow:${userId}`;

/** The last brightness shown on this device; faintest when there's none yet (it then brightens). */
export function savedGlow(): number {
  const userId = localUserId();
  if (!userId) return 0;
  try {
    const raw = localStorage.getItem(glowKey(userId));
    const value = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
  } catch {
    return 0;
  }
}

export function saveGlow(glow: number): void {
  const userId = localUserId();
  if (!userId) return;
  try {
    localStorage.setItem(glowKey(userId), String(glow));
  } catch {
    // Storage full or blocked: Today simply opens faint and brightens.
  }
}
