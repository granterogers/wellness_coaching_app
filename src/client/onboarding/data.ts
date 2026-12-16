import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { localUserId } from '@/adapters/auth';
import { supabase } from '@/adapters/supabase';
import { clientKey, queryClient } from '@/app/queryClient';
import { CONSENT_POLICY_VERSION } from '@/shared/consent';
import { onboardingStart, type OnboardingStep } from '@/shared/onboarding';
import { outcomeOf, SAVE_TIMEOUT_MS, useMe, type SaveResult } from '../me/data';

/**
 * Set on this device once onboarding is complete (consent given and the screening saved), so the
 * app never waits on the network to open. A client who declined isn't marked: agreeing later in Me
 * brings the screening up the next time the app opens.
 */
const onboardedKey = (userId: string) => `grw-onboarded:${userId}`;
/** "Not now": the rest of onboarding waits until the app is next opened. */
const laterKey = (userId: string) => `grw-onboarding-later:${userId}`;

export function onboardedHere(): boolean {
  const id = localUserId();
  return id !== null && localStorage.getItem(onboardedKey(id)) === '1';
}

export function markOnboarded(): void {
  const id = localUserId();
  if (id) localStorage.setItem(onboardedKey(id), '1');
}

/** Leaves onboarding for now: the app opens, and asks again next time. Never a dead end. */
export function onboardLater(): void {
  const id = localUserId();
  if (id) sessionStorage.setItem(laterKey(id), '1');
}

function laterHere(): boolean {
  const id = localUserId();
  return id !== null && sessionStorage.getItem(laterKey(id)) === '1';
}

const CHECK_TIMEOUT_MS = 5000;

/** Asks the server whether a screening exists now (after a save that didn't say "saved"). */
export async function screeningSaved(): Promise<boolean> {
  try {
    const sb = await supabase();
    const { data, error } = await sb
      .from('screenings')
      .select('id')
      .eq('client_id', localUserId() ?? '')
      .limit(1)
      // The client library retries reads; a hanging connection mustn't hold the step.
      .abortSignal(AbortSignal.timeout(CHECK_TIMEOUT_MS));
    if (error) return false;
    queryClient.setQueryData(clientKey('has-screening'), data.length > 0);
    return data.length > 0;
  } catch {
    return false;
  }
}

/** Whether the client has saved a screening (any version). */
export function useHasScreening(enabled: boolean) {
  const userId = localUserId();
  return useQuery({
    queryKey: clientKey('has-screening'),
    queryFn: async () => {
      const sb = await supabase();
      const { data, error } = await sb
        .from('screenings')
        .select('id')
        .eq('client_id', userId ?? '')
        .limit(1);
      if (error) throw new Error('Onboarding: couldn’t check the screening');
      return data.length > 0;
    },
    enabled: enabled && userId !== null,
  });
}

/**
 * Where this client's onboarding stands: 'loading'; 'unknown' when it can't be told (offline with
 * nothing saved, or the server didn't answer: the app opens anyway rather than wait); 'done'; or
 * the step to start at.
 */
export function useOnboarding(): 'loading' | 'unknown' | 'done' | OnboardingStep {
  const here = onboardedHere() || laterHere();
  const me = useMe();
  const screening = useHasScreening(!here);
  const health = me.data?.consents.find((c) => c.kind === 'health_data');
  const complete = health?.granted === true && screening.data === true;
  useEffect(() => {
    if (complete) markOnboarded();
  }, [complete]);
  if (here) return 'done';
  if (me.data && screening.data !== undefined) {
    const start = onboardingStart({
      healthConsent: health ? health.granted : null,
      hasScreening: screening.data,
    });
    if (start === 'done') return start;
    // A saved copy may be from before onboarding on another device: "not done" needs the server's
    // own answer. Offline (a paused reload), the app opens on what it has instead.
    if (me.fetchStatus === 'paused' || screening.fetchStatus === 'paused') return 'unknown';
    if (!(me.isFetching || screening.isFetching)) return start;
  }
  const stuck = (q: { isError: boolean; fetchStatus: string }) => q.isError || q.fetchStatus === 'paused';
  return stuck(me) || stuck(screening) ? 'unknown' : 'loading';
}

export interface ScreeningAnswers {
  hasInjury: boolean;
  hasCondition: boolean;
  isPregnant: boolean;
  details: string;
}

/** The screening being sent, with its id: sent again after no answer, it lands at most once. */
let intent: { answers: string; id: string } | null = null;

/** Saves the client's first screening (later changes are new versions, made elsewhere). */
export async function saveScreening(answers: ScreeningAnswers): Promise<SaveResult> {
  const userId = localUserId();
  if (!userId) return 'failed';
  const key = JSON.stringify(answers);
  if (intent?.answers !== key) intent = { answers: key, id: crypto.randomUUID() };
  let outcome: SaveResult;
  try {
    const sb = await supabase();
    const details = answers.details.trim();
    const inserted = await sb
      .from('screenings')
      .insert({
        client_id: userId,
        client_generated_id: intent.id,
        has_injury: answers.hasInjury,
        has_condition: answers.hasCondition,
        is_pregnant: answers.isPregnant,
        details: details || null,
        policy_version: CONSENT_POLICY_VERSION,
      })
      .abortSignal(AbortSignal.timeout(SAVE_TIMEOUT_MS));
    // The same id twice means the first copy landed.
    outcome = inserted.error?.code === '23505' ? 'saved' : outcomeOf([inserted]);
  } catch {
    outcome = 'failed';
  }
  if (outcome !== 'failed') intent = null;
  if (outcome === 'saved') queryClient.setQueryData(clientKey('has-screening'), true);
  return outcome;
}
