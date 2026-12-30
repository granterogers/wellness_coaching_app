// The free plans' limits the usage panel measures against (docs/DECISIONS.md, "Usage panel";
// sources in docs/research/platform-facts-2026-12.md). Sizes are binary, as Supabase reports them.

const MB = 1024 * 1024;

export const LIMITS = {
  /** Supabase Free: database size per project. */
  databaseBytes: 500 * MB,
  /** Supabase Free: file storage. */
  storageBytes: 1024 * MB,
  /** Resend Free: emails a day (resets at 00:00 UTC) and a month. */
  emailsDay: 100,
  emailsMonth: 3000,
  /** Supabase Free: Edge Function calls a month. */
  callsMonth: 500_000,
  /**
   * Supabase Free: egress (downloads) a month, uncached (DECISIONS 2026-12-30). The coach's daily
   * summary uses the same figure (supabase/functions/_shared/coach_notify.ts, DOWNLOADS_LIMIT_BYTES).
   */
  downloadsBytes: 5 * 1024 * MB,
} as const;

/** From this share of a limit on, the panel says it is getting close. */
export const NEAR = 0.8;

export function isNear(used: number, limit: number): boolean {
  return limit > 0 && used >= limit * NEAR;
}

type Unit = 'kilobyte' | 'megabyte' | 'gigabyte';
const SIZE: Record<Unit, number> = { kilobyte: 1024, megabyte: MB, gigabyte: MB * 1024 };
const NEXT: Record<Unit, Unit | null> = { kilobyte: 'megabyte', megabyte: 'gigabyte', gigabyte: null };

/**
 * A size in kB, MB or GB, to a precision that shows movement without noise: one decimal below
 * ten, none above. A value that rounds to 1,024 of a unit is written in the next one.
 */
export function formatBytes(bytes: number, locale: string): string {
  const format = (value: number, unit: Unit, digits: number) =>
    new Intl.NumberFormat(locale, { style: 'unit', unit, maximumFractionDigits: digits }).format(value);
  if (bytes > 0 && bytes < 512) return `< ${format(1, 'kilobyte', 0)}`;
  const digitsFor = (value: number) => (value < 10 && bytes >= 1024 ? 1 : 0);
  let unit: Unit = bytes >= SIZE.gigabyte ? 'gigabyte' : bytes >= SIZE.megabyte ? 'megabyte' : 'kilobyte';
  const value = bytes / SIZE[unit];
  const factor = 10 ** digitsFor(value);
  const next = NEXT[unit];
  if (next !== null && Math.round(value * factor) / factor >= 1024) unit = next;
  return format(bytes / SIZE[unit], unit, digitsFor(bytes / SIZE[unit]));
}

export function formatCount(n: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(n);
}
