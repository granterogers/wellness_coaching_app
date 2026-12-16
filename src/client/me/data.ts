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
      .select('full_name, locale, timezone, reminder_time')
      .eq('id', userId)
      .maybeSingle<{ full_name: string; locale: Locale; timezone: string; reminder_time: string | null }>(),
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

type Change = Partial<Pick<MeData, 'locale' | 'timezone' | 'reminderTime' | 'remindersEnabled' | 'theme'>>;

/** Saves go one after another, so two quick taps reach the server in the order they were made. */
let queue: Promise<unknown> = Promise.resolve();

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
  return result.then(async (outcome) => {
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
    await queryClient.invalidateQueries({
      queryKey: outcome === 'saved' && change.timezone !== undefined ? ['client', userId] : key,
    });
    return outcome;
  });
}

async function send(userId: string, change: Change): Promise<SaveResult> {
  try {
    const sb = await supabase();
    const profile = {
      ...(change.locale !== undefined && { locale: change.locale }),
      ...(change.timezone !== undefined && { timezone: change.timezone }),
      ...(change.reminderTime !== undefined && { reminder_time: change.reminderTime }),
    };
    const settings = {
      ...(change.remindersEnabled !== undefined && { reminders_enabled: change.remindersEnabled }),
      ...(change.theme !== undefined && { theme: change.theme }),
    };
    const results = await Promise.all([
      Object.keys(profile).length > 0
        ? sb.from('profiles').update(profile).eq('id', userId).select('id')
        : null,
      Object.keys(settings).length > 0
        ? sb.from('client_settings').update(settings).eq('client_id', userId).select('client_id')
        : null,
    ]);
    return outcomeOf(results.filter((r) => r !== null));
  } catch {
    return 'failed';
  }
}

/** No answer (status 0) is offline; any other error, or no row changed, is the server saying no. */
function outcomeOf(results: { error: unknown; status: number; data?: unknown[] | null }[]): SaveResult {
  if (results.some((r) => r.error && r.status === 0)) return 'failed';
  if (results.some((r) => r.error || (r.data && r.data.length === 0))) return 'refused';
  return 'saved';
}

/** Gives or withdraws a consent: a new event, never an edit (the history stays). */
export async function setConsent(kind: ConsentKind, granted: boolean): Promise<SaveResult> {
  const userId = localUserId();
  if (!userId) return 'failed';
  try {
    const sb = await supabase();
    const inserted = await sb.from('consents').insert({
      user_id: userId,
      client_generated_id: crypto.randomUUID(),
      kind,
      granted,
      policy_version: CONSENT_POLICY_VERSION,
    });
    const outcome = outcomeOf([inserted]);
    if (outcome !== 'saved') return outcome;
    // Consent decides what the client can log and what the coach sees: every screen reloads.
    await queryClient.invalidateQueries({ queryKey: ['client', userId] });
    return 'saved';
  } catch {
    return 'failed';
  }
}
