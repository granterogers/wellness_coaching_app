/**
 * Pure helpers for /join (brief §5): which path a device takes, the invite email carried in the
 * URL fragment, the 6-digit code and the resend timer.
 */

export const CODE_LENGTH = 6;
export const RESEND_COOLDOWN_S = 60;

/**
 * - `ios-browser`: a Safari (or other iOS browser) tab. Home Screen apps keep their own storage on
 *   iOS, so a sign-in here would not carry over: show the install guide first.
 * - `ios-app`: already running from the Home Screen: go straight to email and code.
 * - `other`: Android or desktop: go straight to email and code.
 */
export type JoinPlatform = 'ios-browser' | 'ios-app' | 'other';

export interface DeviceHints {
  userAgent: string;
  /** navigator.maxTouchPoints: iPadOS reports a Mac user agent but has touch. */
  maxTouchPoints: number;
  /** display-mode: standalone, or the legacy navigator.standalone on iOS. */
  standalone: boolean;
}

export function isIOS({
  userAgent,
  maxTouchPoints,
}: Pick<DeviceHints, 'userAgent' | 'maxTouchPoints'>): boolean {
  if (/\b(iPhone|iPad|iPod)\b/.test(userAgent)) return true;
  return /\bMacintosh\b/.test(userAgent) && maxTouchPoints > 1;
}

export function joinPlatform(hints: DeviceHints): JoinPlatform {
  if (!isIOS(hints)) return 'other';
  return hints.standalone ? 'ios-app' : 'ios-browser';
}

// Deliberately loose: the server decides; this only stops obvious typos before a request.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function normaliseEmail(value: string): string {
  return value.trim().toLowerCase();
}

export function isPlausibleEmail(value: string): boolean {
  const v = normaliseEmail(value);
  return v.length <= 254 && EMAIL_RE.test(v);
}

/** The invite link is /join#email=… (in the fragment, so it never reaches server logs). */
export function emailFromHash(hash: string): string | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
  const raw = params.get('email');
  if (raw === null) return null;
  const email = normaliseEmail(raw);
  return isPlausibleEmail(email) ? email : null;
}

/** Keeps digits only (pasted "123 456", "123-456", full-width digits) and at most six of them. */
export function normaliseCode(input: string): string {
  return input.normalize('NFKC').replace(/\D/g, '').slice(0, CODE_LENGTH);
}

export function isCompleteCode(code: string): boolean {
  return code.length === CODE_LENGTH && /^\d+$/.test(code);
}

/** Whole seconds until another code may be requested (0 = now). */
export function resendRemaining(sentAtMs: number, nowMs: number, cooldownS = RESEND_COOLDOWN_S): number {
  const elapsed = Math.max(0, nowMs - sentAtMs);
  return Math.max(0, Math.ceil(cooldownS - elapsed / 1000));
}

/**
 * Where /join sends someone once they are signed in: back to the coach area when they came from
 * it (`/join?next=coach`), otherwise Today. Only this one fixed value is honoured, so the link
 * can never send anyone to another site.
 */
export function afterSignIn(search: string): '/coach' | '/today' {
  return new URLSearchParams(search).get('next') === 'coach' ? '/coach' : '/today';
}
