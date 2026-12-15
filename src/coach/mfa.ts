import type { AuthError, SupabaseClient } from '@supabase/supabase-js';
import { forgetCoach, isNetworkFailure, rememberCoach } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';

/**
 * The coach's second step (brief §5): TOTP from an authenticator app. Coach RLS policies require
 * `aal = 'aal2'` in the JWT, so the server refuses coach data without it whatever this screen
 * does; this module only decides which step to show and talks to Supabase Auth's MFA endpoints.
 *
 * - `signed-out`: no session, or one the server no longer accepts: sign in at /join first.
 * - `not-coach`: a signed-in client. Never offered enrolment, so a client can't add a factor here.
 * - `enrol`: a coach with no verified authenticator yet.
 * - `challenge`: a coach with an authenticator who hasn't entered a code in this session.
 * - `ready`: a coach at AAL2.
 * - `offline` / `error`: the checks couldn't run; the screen offers a retry.
 */
export type CoachAccess =
  | { kind: 'signed-out' }
  | { kind: 'not-coach' }
  | { kind: 'enrol' }
  | { kind: 'challenge'; factorId: string }
  | { kind: 'ready' }
  | { kind: 'offline' }
  | { kind: 'error' };

function failure(error: unknown): CoachAccess {
  if (isNetworkFailure(error)) return { kind: 'offline' };
  const status = (error as Partial<AuthError> | null)?.status;
  // A revoked or expired session: getUser answers 401/403 and supabase-js drops the session.
  if (status === 401 || status === 403) return { kind: 'signed-out' };
  return { kind: 'error' };
}

async function client(): Promise<SupabaseClient | CoachAccess> {
  try {
    return await supabase();
  } catch (error) {
    return failure(error);
  }
}

export async function coachAccess(): Promise<CoachAccess> {
  const sb = await client();
  if (!('auth' in sb)) return sb;
  try {
    // An expired access token is refreshed here. If that refresh can't reach the server, auth-js
    // keeps the session but answers with no session and a retryable error: that is offline, never
    // a reason to sign out (which would also clear this device's data).
    const { data: session, error: sessionError } = await sb.auth.getSession();
    if (sessionError && isNetworkFailure(sessionError)) return { kind: 'offline' };
    if (!session.session) return { kind: 'signed-out' };
    // listFactors asks the server (getUser), so a factor enrolled on another device counts and a
    // revoked session is caught here.
    const { data: factors, error: factorsError } = await sb.auth.mfa.listFactors();
    if (factorsError) return failure(factorsError);
    const userId = session.session.user.id;
    const { data: rows, error: roleError } = await sb.from('profiles').select('role').eq('id', userId);
    if (roleError) return failure(roleError);
    const role = Array.isArray(rows) ? (rows as { role?: unknown }[])[0]?.role : undefined;
    // The role decides where client screens send this account (RequireSession): record it either way,
    // so a stale record can never bounce a client between Today and here.
    if (role !== 'coach') {
      forgetCoach(userId);
      return { kind: 'not-coach' };
    }
    rememberCoach(userId);
    const { data: level, error: levelError } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (levelError) return failure(levelError);
    if (level.currentLevel === 'aal2') return { kind: 'ready' };
    const verified = factors.totp[0];
    if (verified) return { kind: 'challenge', factorId: verified.id };
    // Another kind of verified factor (phone, passkey) blocks TOTP enrolment at AAL1, and this app
    // only offers TOTP: show the error state rather than a set-up that can never finish.
    if (factors.all.some((f) => f.status === 'verified')) return { kind: 'error' };
    return { kind: 'enrol' };
  } catch (error) {
    return failure(error);
  }
}

export interface Enrolment {
  factorId: string;
  /** An SVG data URI from Supabase Auth: the QR code to scan. */
  qr: string;
  /** The same secret as text, for typing into the app by hand. */
  secret: string;
}

/**
 * Starts adding an authenticator. A factor left unverified by an earlier, abandoned attempt is
 * removed first: Supabase refuses a second factor with the same name, and an unverified factor is
 * of no use to anyone.
 */
export function startEnrolment(): Promise<Enrolment | 'offline' | 'error'> {
  // One enrolment at a time: a second run (React's development double effect, a quick retry)
  // would remove the first one's factor, and the QR code already on screen would stop working.
  enrolling ??= enrol().finally(() => {
    enrolling = null;
  });
  return enrolling;
}

let enrolling: Promise<Enrolment | 'offline' | 'error'> | null = null;

async function enrol(): Promise<Enrolment | 'offline' | 'error'> {
  const sb = await client();
  if (!('auth' in sb)) return sb.kind === 'offline' ? 'offline' : 'error';
  try {
    const { data: factors, error: listError } = await sb.auth.mfa.listFactors();
    if (listError) return isNetworkFailure(listError) ? 'offline' : 'error';
    for (const factor of factors.all) {
      if (factor.factor_type === 'totp' && factor.status === 'unverified') {
        const { error } = await sb.auth.mfa.unenroll({ factorId: factor.id });
        if (error) return isNetworkFailure(error) ? 'offline' : 'error';
      }
    }
    const { data, error } = await sb.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Authenticator app',
      issuer: 'GR Wellness',
    });
    if (error) return isNetworkFailure(error) ? 'offline' : 'error';
    return { factorId: data.id, qr: svgDataUri(data.totp.qr_code), secret: data.totp.secret };
  } catch (error) {
    return isNetworkFailure(error) ? 'offline' : 'error';
  }
}

const RAW_SVG = 'data:image/svg+xml;utf-8,';

/**
 * supabase-js hands the QR code over as raw SVG behind a loose `;utf-8,` prefix. Percent-encoded
 * with a proper charset, it is a data URI every browser reads the same way, whatever characters
 * the SVG holds.
 */
export function svgDataUri(qr: string): string {
  if (!qr.startsWith(RAW_SVG)) return qr;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr.slice(RAW_SVG.length))}`;
}

/**
 * - `invalid`: the code was wrong or had expired: try the current one.
 * - `limited`: too many tries for now (Supabase Auth's rate limit).
 * - `signed-out`: the session is gone (signed out elsewhere, revoked): sign in again.
 * - `error`: anything else (the factor was removed, a server fault): no code can help, so the
 *   screen says so instead of blaming the code.
 */
export type CodeResult = 'ok' | 'invalid' | 'limited' | 'signed-out' | 'offline' | 'error';

const WRONG_CODE = new Set(['mfa_verification_failed', 'mfa_challenge_expired']);

function codeFailure(error: unknown): CodeResult {
  if (isNetworkFailure(error)) return 'offline';
  const { status, code, name } = (error ?? {}) as Partial<AuthError>;
  if (status === 429) return 'limited';
  if (status === 401 || status === 403 || name === 'AuthSessionMissingError') return 'signed-out';
  if (typeof code === 'string' && WRONG_CODE.has(code)) return 'invalid';
  // Without the API version header auth-js finds no code; a bare 422 is still a refused code.
  if (status === 422 && code === undefined) return 'invalid';
  return 'error';
}

/** Checks a code from the authenticator. Success raises this session to AAL2. */
export async function confirmCode(factorId: string, code: string): Promise<CodeResult> {
  try {
    const sb = await supabase();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code });
    return error ? codeFailure(error) : 'ok';
  } catch (error) {
    return codeFailure(error);
  }
}

/** The secret in groups of four, easier to read across and type into an app. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}
