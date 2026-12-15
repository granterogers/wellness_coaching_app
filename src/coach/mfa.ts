import type { AuthError, SupabaseClient } from '@supabase/supabase-js';
import { isNetworkFailure } from '@/adapters/auth';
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
    const { data: session } = await sb.auth.getSession();
    if (!session.session) return { kind: 'signed-out' };
    // listFactors asks the server (getUser), so a factor enrolled on another device counts and a
    // revoked session is caught here.
    const { data: factors, error: factorsError } = await sb.auth.mfa.listFactors();
    if (factorsError) return failure(factorsError);
    const userId = session.session.user.id;
    const { data: rows, error: roleError } = await sb.from('profiles').select('role').eq('id', userId);
    if (roleError) return failure(roleError);
    if ((rows as { role: string }[])[0]?.role !== 'coach') return { kind: 'not-coach' };
    const { data: level, error: levelError } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (levelError) return failure(levelError);
    if (level.currentLevel === 'aal2') return { kind: 'ready' };
    const verified = factors.totp[0];
    return verified ? { kind: 'challenge', factorId: verified.id } : { kind: 'enrol' };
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
export async function startEnrolment(): Promise<Enrolment | 'offline' | 'error'> {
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

/** `limited`: too many tries for now (Supabase Auth's rate limit). */
export type CodeResult = 'ok' | 'invalid' | 'limited' | 'offline';

/** Checks a code from the authenticator. Success raises this session to AAL2. */
export async function confirmCode(factorId: string, code: string): Promise<CodeResult> {
  try {
    const sb = await supabase();
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code });
    if (!error) return 'ok';
    if (isNetworkFailure(error)) return 'offline';
    return error.status === 429 ? 'limited' : 'invalid';
  } catch (error) {
    return isNetworkFailure(error) ? 'offline' : 'invalid';
  }
}

/** The secret in groups of four, easier to read across and type into an app. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}
