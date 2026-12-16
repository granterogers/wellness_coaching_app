import { beforeEach, describe, expect, it, vi } from 'vitest';

interface Answer {
  error: { code?: string; message: string } | null;
  status: number;
}
const inserts: Record<string, unknown>[] = [];
let next: Answer | 'throw' = { error: null, status: 201 };
const from = () => ({
  insert: (body: Record<string, unknown>) => ({
    abortSignal: () => {
      inserts.push(body);
      return next === 'throw' ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(next);
    },
  }),
});
vi.mock('@/adapters/supabase', () => ({
  AUTH_STORAGE_KEY: 'grw-auth',
  supabase: () => Promise.resolve({ from }),
}));
vi.mock('@/adapters/auth', () => ({ localUserId: () => 'u1' }));

type Data = typeof import('./data');
let saveScreening: Data['saveScreening'];
let onboardedHere: Data['onboardedHere'];
let markOnboarded: Data['markOnboarded'];
let queryClient: (typeof import('@/app/queryClient'))['queryClient'];

const answers = { hasInjury: true, hasCondition: false, isPregnant: false, details: '  Left knee  ' };

beforeEach(async () => {
  vi.resetModules();
  inserts.length = 0;
  next = { error: null, status: 201 };
  localStorage.clear();
  ({ saveScreening, onboardedHere, markOnboarded } = await import('./data'));
  ({ queryClient } = await import('@/app/queryClient'));
});

describe('saveScreening', () => {
  it('saves the answers with the policy version, details trimmed, and notes that one exists', async () => {
    expect(await saveScreening(answers)).toBe('saved');
    expect(inserts).toEqual([
      expect.objectContaining({
        client_id: 'u1',
        has_injury: true,
        has_condition: false,
        is_pregnant: false,
        details: 'Left knee',
        policy_version: '2026-12',
      }),
    ]);
    expect(queryClient.getQueryData(['client', 'u1', 'has-screening'])).toBe(true);
  });

  it('sends empty details as none', async () => {
    await saveScreening({ ...answers, details: '   ' });
    expect(inserts[0]?.details).toBeNull();
  });

  it('after no answer, sends the same screening again with the same id, and a copy that landed counts', async () => {
    next = 'throw';
    expect(await saveScreening(answers)).toBe('failed');
    next = { error: { code: '23505', message: 'duplicate' }, status: 409 };
    expect(await saveScreening(answers)).toBe('saved');
    expect(inserts[1]?.client_generated_id).toBe(inserts[0]?.client_generated_id);
  });

  it('changed answers, or a new screening after an answer, get a new id', async () => {
    next = 'throw';
    await saveScreening(answers);
    await saveScreening({ ...answers, hasInjury: false });
    expect(inserts[1]?.client_generated_id).not.toBe(inserts[0]?.client_generated_id);
    next = { error: { code: '42501', message: 'no consent' }, status: 403 };
    expect(await saveScreening(answers)).toBe('refused');
    next = { error: null, status: 201 };
    await saveScreening(answers);
    expect(inserts[3]?.client_generated_id).not.toBe(inserts[2]?.client_generated_id);
  });
});

describe('the device remembers onboarding', () => {
  it('per account, once marked', () => {
    expect(onboardedHere()).toBe(false);
    markOnboarded();
    expect(onboardedHere()).toBe(true);
    expect(localStorage.getItem('grw-onboarded:u1')).toBe('1');
  });
});
