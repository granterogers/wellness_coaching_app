import { describe, expect, it } from 'vitest';
import { afterSave, FIND_WITHIN_MS, linkState, type BookingLink } from './data';

const LINK = 'https://calendly.com/coach/session';
const SAVED = '2026-12-21T10:00:00Z';
const at = (ms: number) => Date.parse(SAVED) + ms;

describe('linkState', () => {
  it('says none, connected, waiting, then not found once the sync has had its chance', () => {
    expect(linkState({ url: null, connected: false, savedAt: null }, at(0))).toBe('none');
    expect(linkState({ url: LINK, connected: true, savedAt: SAVED }, at(FIND_WITHIN_MS * 10))).toBe(
      'connected',
    );
    expect(linkState({ url: LINK, connected: false, savedAt: SAVED }, at(FIND_WITHIN_MS))).toBe('waiting');
    expect(linkState({ url: LINK, connected: false, savedAt: SAVED }, at(FIND_WITHIN_MS + 1))).toBe(
      'not-found',
    );
    expect(linkState({ url: LINK, connected: false, savedAt: null }, at(FIND_WITHIN_MS * 10))).toBe(
      'waiting',
    );
  });
});

describe('afterSave', () => {
  const found: BookingLink = { url: LINK, connected: true, savedAt: SAVED };
  const now = new Date('2026-12-21T12:00:00Z');

  it('keeps the same link as it was', () => {
    expect(afterSave(found, LINK, now)).toBe(found);
  });

  it('a new link waits for the sync, from now', () => {
    expect(afterSave(found, 'https://calendly.com/coach/other', now)).toEqual({
      url: 'https://calendly.com/coach/other',
      connected: false,
      savedAt: '2026-12-21T12:00:00.000Z',
    });
  });

  it('a removed link is none', () => {
    expect(afterSave(found, null, now)).toEqual({ url: null, connected: false, savedAt: null });
  });
});
