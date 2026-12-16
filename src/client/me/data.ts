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

export type SaveResult = 'saved' | 'failed';

/**
 * Changes the client's own settings: shown at once, then saved; put back if the server says no
 * (offline included). Profile fields and client settings live in two tables.
 */
export async function saveMe(
  change: Partial<Pick<MeData, 'locale' | 'timezone' | 'reminderTime' | 'remindersEnabled' | 'theme'>>,
): Promise<SaveResult> {
  const userId = localUserId();
  if (!userId) return 'failed';
  const key = clientKey('me');
  // Shown in the same tick as the tap (a controlled checkbox needs that); a load on its way is
  // stopped without putting its old state back over this change.
  void queryClient.cancelQueries({ queryKey: key }, { revert: false });
  const before = queryClient.getQueryData<MeData>(key);
  queryClient.setQueryData<MeData>(key, (d) => d && { ...d, ...change });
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
    if (results.some((r) => r && (r.error || r.data.length === 0))) throw new Error('not saved');
    return 'saved';
  } catch {
    queryClient.setQueryData(key, before);
    return 'failed';
  }
}

/** Gives or withdraws a consent: a new event, never an edit (the history stays). */
export async function setConsent(kind: ConsentKind, granted: boolean): Promise<SaveResult> {
  const userId = localUserId();
  if (!userId) return 'failed';
  try {
    const sb = await supabase();
    const { error } = await sb.from('consents').insert({
      user_id: userId,
      client_generated_id: crypto.randomUUID(),
      kind,
      granted,
      policy_version: CONSENT_POLICY_VERSION,
    });
    if (error) return 'failed';
    // Consent decides what the client can log and what the coach sees: every screen reloads.
    await queryClient.invalidateQueries({ queryKey: ['client', userId] });
    return 'saved';
  } catch {
    return 'failed';
  }
}
