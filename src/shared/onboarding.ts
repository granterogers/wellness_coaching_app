/**
 * Onboarding (brief §8, under two minutes): welcome, the client's name, language and reminder time,
 * health-data consent (voice notes separately), the health screening with the "coaching, not
 * medical treatment" note, then the install guide in a browser or reminders in the installed app.
 * Pure: the screens and the data they read live in src/client.
 */
export type OnboardingStep = 'welcome' | 'you' | 'consent' | 'screening' | 'install' | 'reminders';

export interface OnboardingFacts {
  /** The client's current health-data consent: null when they have never answered. */
  healthConsent: boolean | null;
  /** Whether a screening has been saved. */
  hasScreening: boolean;
}

/**
 * Where onboarding starts for these facts, or 'done'. Never answered: from the beginning. Agreed
 * but no screening yet (the app closed between the two): at the screening. Declined: done (they
 * can agree later in Me, and the screening is health data, so it waits for consent).
 */
export function onboardingStart(facts: OnboardingFacts): OnboardingStep | 'done' {
  if (facts.healthConsent === null) return 'welcome';
  if (facts.healthConsent && !facts.hasScreening) return 'screening';
  return 'done';
}

export interface OnboardingPath {
  /** Running as the installed app (Home Screen), not in a browser tab. */
  standalone: boolean;
}

/**
 * The step after this one. The screening step always shows, for its "coaching, not medical
 * treatment" note; its questions only with consent. Then a browser gets the install guide, and the
 * installed app the reminders question.
 */
export function nextStep(step: OnboardingStep, path: OnboardingPath): OnboardingStep | 'done' {
  switch (step) {
    case 'welcome':
      return 'you';
    case 'you':
      return 'consent';
    case 'consent':
      return 'screening';
    case 'screening':
      return path.standalone ? 'reminders' : 'install';
    case 'install':
    case 'reminders':
      return 'done';
  }
}
