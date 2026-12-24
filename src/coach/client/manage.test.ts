import { describe, expect, it } from 'vitest';
import { changesFrom, landed, manageState } from './manage';

describe('manage: app members (DECISIONS 2026-12-24)', () => {
  it('reads a member only on an open link', () => {
    expect(manageState('active', true)).toBe('member');
    expect(manageState('paused', true)).toBe('member');
    expect(manageState('ended', true)).toBe('ended');
    expect(manageState('active', false)).toBe('active');
  });

  it('offers membership from active coaching, and back to coaching or an end from it', () => {
    expect(changesFrom('active')).toEqual(['paused', 'member', 'ended']);
    expect(changesFrom('member')).toEqual(['coaching', 'ended']);
    expect(changesFrom('paused')).toEqual(['active', 'ended']);
    expect(changesFrom('invited')).toEqual(['withdrawn']);
    expect(changesFrom('ended')).toEqual([]);
    expect(changesFrom('withdrawn')).toEqual([]);
  });

  it('says a change landed once the link stands where it was meant to go', () => {
    expect(landed('member', 'member')).toBe(true);
    expect(landed('member', 'active')).toBe(false);
    expect(landed('coaching', 'active')).toBe(true);
    expect(landed('coaching', 'paused')).toBe(true);
    expect(landed('coaching', 'member')).toBe(false);
    expect(landed('ended', 'ended')).toBe(true);
  });
});
