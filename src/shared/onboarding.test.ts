import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { nextStep, onboardingStart, type OnboardingStep } from './onboarding';

const STEPS: OnboardingStep[] = ['welcome', 'you', 'consent', 'screening', 'install', 'reminders'];

describe('onboardingStart', () => {
  it('starts at the beginning for a client who has never answered the consent', () => {
    expect(onboardingStart({ healthConsent: null, hasScreening: false })).toBe('welcome');
    expect(onboardingStart({ healthConsent: null, hasScreening: true })).toBe('welcome');
  });

  it('picks up at the screening when consent was given but the screening never saved', () => {
    expect(onboardingStart({ healthConsent: true, hasScreening: false })).toBe('screening');
  });

  it('is done once the screening is saved, or when the client declined', () => {
    expect(onboardingStart({ healthConsent: true, hasScreening: true })).toBe('done');
    expect(onboardingStart({ healthConsent: false, hasScreening: false })).toBe('done');
    expect(onboardingStart({ healthConsent: false, hasScreening: true })).toBe('done');
  });
});

describe('nextStep', () => {
  it('goes welcome, you, consent, screening, then the install guide in a browser', () => {
    const seen: (OnboardingStep | 'done')[] = [];
    let step: OnboardingStep | 'done' = 'welcome';
    while (step !== 'done') {
      seen.push(step);
      step = nextStep(step, { standalone: false });
    }
    expect(seen).toEqual(['welcome', 'you', 'consent', 'screening', 'install']);
  });

  it('asks about reminders instead in the installed app', () => {
    expect(nextStep('screening', { standalone: true })).toBe('reminders');
    expect(nextStep('reminders', { standalone: true })).toBe('done');
  });

  it('always ends, from any step, in at most five moves', () => {
    fc.assert(
      fc.property(fc.constantFrom(...STEPS), fc.boolean(), (start, standalone) => {
        let step: OnboardingStep | 'done' = start;
        let moves = 0;
        while (step !== 'done' && moves < 10) {
          step = nextStep(step, { standalone });
          moves += 1;
        }
        expect(step).toBe('done');
        expect(moves).toBeLessThanOrEqual(5);
      }),
    );
  });
});
