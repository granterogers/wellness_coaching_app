import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import type { Theme } from '@/app/preferences';
import type { Locale } from '@/i18n';
import { CONSENT_POLICY_VERSION, type Consent, type ConsentKind } from '@/shared/consent';

export interface MeData {
  fullName: string;
  locale: Locale;
  timezone: string;
  /** 'HH:MM', or null for no reminder time yet. */
  reminderTime: string | null;
  remindersEnabled: boolean;
  theme: Theme;
  consents: Consent[];
  /**
   * Their profile photo's path in the profile-photos bucket, or null for their initial (missing in a
   * copy kept on the device by an app from before photos).
   */
  photoPath?: string | null;
}

class LoadFailed extends Error {
  constructor(what: string) {
    super(`Me: couldn't load ${what}`);
    this.name = 'LoadFailed';
  }
}

async function loadMe(userId: string): Promise<MeData> {
  const sb = await supabase();
  const [profile, settings, consents] = await Promise.all([
    sb
      .from('profiles')
      .select('full_name, locale, timezone, reminder_time, avatar_path')
      .eq('id', userId)
      .maybeSingle<{
        full_name: string;
        locale: Locale;
        timezone: string;
        reminder_time: string | null;
        avatar_path?: string | null;
      }>(),
    sb
      .from('client_settings')
      .select('reminders_enabled, theme')
      .eq('client_id', userId)
      .maybeSingle<{ reminders_enabled: boolean; theme: Theme }>(),
    sb
      .from('current_consents')
      .select('kind, granted, policy_version, granted_at, withdrawn_at')
      .eq('user_id', userId)
      .overrideTypes<Consent[], { merge: false }>(),
  ]);
  if (profile.error || !profile.data) throw new LoadFailed('profile');
  if (settings.error) throw new LoadFailed('settings');
  if (consents.error) throw new LoadFailed('consents');
  return {
    fullName: profile.data.full_name,
    locale: profile.data.locale,
    timezone: profile.data.timezone,
    reminderTime: profile.data.reminder_time?.slice(0, 5) ?? null,
    remindersEnabled: settings.data?.reminders_enabled ?? true,
    theme: settings.data?.theme ?? 'system',
    consents: consents.data,
    photoPath: profile.data.avatar_path ?? null,
  };
}

export function useMe() {
  const userId = localUserId();
  return useQuery({
    queryKey: clientKey('me'),
    queryFn: () => {
      if (!userId) throw new LoadFailed('session');
      return loadMe(userId);
    },
    enabled: userId !== null,
  });
}

/** Saved; refused by the server (it answered no); or not sent (offline, or no answer). */
export type SaveResult = 'saved' | 'refused' | 'failed';

type Change = Partial<
  Pick<MeData, 'fullName' | 'locale' | 'timezone' | 'reminderTime' | 'remindersEnabled' | 'theme'>
>;

/** A save with no answer by then counts as not sent, so one stalled request can't hold the rest. */
export const SAVE_TIMEOUT_MS = 15_000;

/** Saves go one after another, so two quick taps reach the server in the order they were made. */
let queue: Promise<unknown> = Promise.resolve();
/** Writes not yet answered. The server's view is reloaded once they all are, never between two. */
let pending = 0;
/** Something since the last reload changes more than Me (a time zone, a consent). */
let widen = false;

/**
 * Called as each write is answered. A reload while another write is on its way could answer
 * before that write lands and undo it on screen for a moment, so only the last one reloads. Not
 * awaited: offline, its retry waits for the connection, and the write's answer is known already.
 */
function answered(userId: string, everything: boolean) {
  pending -= 1;
  widen ||= everything;
  if (pending > 0) return;
  const key = widen ? ['client', userId] : clientKey('me');
  widen = false;
  void queryClient.invalidateQueries({ queryKey: key });
}

/**
 * Changes the client's own settings: shown at once, then saved. If the server says no (or can't be
 * reached), only the fields this change set are put back, and only where nothing newer has
 * replaced them. Profile fields and client settings live in two tables.
 */
export function saveMe(change: Change): Promise<SaveResult> {
  const userId = localUserId();
  if (!userId) return Promise.resolve('failed');
  const key = clientKey('me');
  // Shown in the same tick as the tap (a controlled checkbox needs that). A load on its way is
  // cancelled first: that puts its earlier state back at once, and this change goes on top.
  void queryClient.cancelQueries({ queryKey: key });
  const before = queryClient.getQueryData<MeData>(key);
  queryClient.setQueryData<MeData>(key, (d) => d && { ...d, ...change });
  const result = queue.then(() => send(userId, change));
  queue = result;
  pending += 1;
  return result.then((outcome) => {
    if (outcome !== 'saved' && before) {
      queryClient.setQueryData<MeData>(key, (d) => {
        if (!d) return d;
        const back: Change = {};
        for (const field of Object.keys(change) as (keyof Change)[])
          if (d[field] === change[field]) Object.assign(back, { [field]: before[field] });
        return { ...d, ...back };
      });
    }
    // A new time zone moves "today" on every screen; otherwise only Me needs the server's view.
    answered(userId, outcome === 'saved' && change.timezone !== undefined);
    return outcome;
  });
}

async function send(userId: string, change: Change): Promise<SaveResult> {
  try {
    const sb = await supabase();
    const profile = {
      ...(change.fullName !== undefined && { full_name: change.fullName }),
      ...(change.locale !== undefined && { locale: change.locale }),
      ...(change.timezone !== undefined && { timezone: change.timezone }),
      ...(change.reminderTime !== undefined && { reminder_time: change.reminderTime }),
    };
    const settings = {
      ...(change.remindersEnabled !== undefined && { reminders_enabled: change.remindersEnabled }),
      ...(change.theme !== undefined && { theme: change.theme }),
    };
    const signal = AbortSignal.timeout(SAVE_TIMEOUT_MS);
    const results = await Promise.all([
      Object.keys(profile).length > 0
        ? sb.from('profiles').update(profile).eq('id', userId).select('id').abortSignal(signal)
        : null,
      Object.keys(settings).length > 0
        ? sb
            .from('client_settings')
            .update(settings)
            .eq('client_id', userId)
            .select('client_id')
            .abortSignal(signal)
        : null,
    ]);
    return outcomeOf(results.filter((r) => r !== null));
  } catch {
    return 'failed';
  }
}

/** No answer (status 0) is offline; any other error, or no row changed, is the server saying no. */
export function outcomeOf(
  results: { error: unknown; status: number; data?: unknown[] | null }[],
): SaveResult {
  if (results.some((r) => r.error && r.status === 0)) return 'failed';
  if (results.some((r) => r.error || (r.data && r.data.length === 0))) return 'refused';
  return 'saved';
}

/**
 * The change the client means, per consent, with its id. Sent again after an answer that never
 * came (even from a screen opened again since), it lands at most once: the database refuses the
 * second copy, which means the first one landed. A new direction, an answer, or a newer consent
 * event than the one it started from (given or withdrawn elsewhere since) starts a new one.
 */
const intents = new Map<ConsentKind, { granted: boolean; id: string; basis: string }>();

/** The consent event a change starts from, as last loaded. */
function basisOf(kind: ConsentKind): string {
  const c = queryClient.getQueryData<MeData>(clientKey('me'))?.consents.find((x) => x.kind === kind);
  return c ? `${String(c.granted)}|${c.granted_at ?? ''}|${c.withdrawn_at ?? ''}` : 'none';
}

/** Gives or withdraws a consent: a new event, never an edit (the history stays). */
export async function setConsent(kind: ConsentKind, granted: boolean): Promise<SaveResult> {
  const userId = localUserId();
  if (!userId) return 'failed';
  const basis = basisOf(kind);
  let intent = intents.get(kind);
  if (intent?.granted !== granted || intent.basis !== basis) {
    intent = { granted, id: crypto.randomUUID(), basis };
    intents.set(kind, intent);
  }
  pending += 1;
  let outcome: SaveResult;
  try {
    const sb = await supabase();
    const inserted = await sb
      .from('consents')
      .insert({
        user_id: userId,
        client_generated_id: intent.id,
        kind,
        granted,
        policy_version: CONSENT_POLICY_VERSION,
      })
      .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
    outcome = isDuplicate(inserted.error) ? 'saved' : outcomeOf([inserted]);
  } catch {
    outcome = 'failed';
  }
  if (outcome !== 'failed') intents.delete(kind);
  if (outcome === 'saved') {
    // Shown now; the reload brings the server's own dates.
    const at = new Date().toISOString();
    queryClient.setQueryData<MeData>(clientKey('me'), (d) =>
      d
        ? {
            ...d,
            consents: [
              ...d.consents.filter((c) => c.kind !== kind),
              {
                kind,
                granted,
                policy_version: CONSENT_POLICY_VERSION,
                granted_at: granted ? at : null,
                withdrawn_at: granted ? null : at,
              },
            ],
          }
        : d,
    );
  }
  // Consent decides what the client can log and what the coach sees: every screen reloads. Also
  // after no answer, since the event may have landed all the same.
  answered(userId, outcome !== 'refused');
  return outcome;
}

const isDuplicate = (error: unknown) =>
  typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
