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
} as const;

/** From this share of a limit on, the panel says it is getting close. */
export const NEAR = 0.8;

export function isNear(used: number, limit: number): boolean {
  return limit > 0 && used >= limit * NEAR;
}

/** A size in KB, MB or GB, to a precision that shows movement without noise. */
export function formatBytes(bytes: number, locale: string): string {
  const units = [
    ['gigabyte', MB * 1024],
    ['megabyte', MB],
    ['kilobyte', 1024],
  ] as const;
  const [unit, size] = units.find(([, s]) => bytes >= s) ?? units[2];
  const value = bytes / size;
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    maximumFractionDigits: value < 10 && bytes >= 1024 ? 1 : 0,
  }).format(value);
}

export function formatCount(n: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(n);
}
