import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  afterSignIn,
  CODE_LENGTH,
  emailFromHash,
  isCompleteCode,
  isIOS,
  isPlausibleEmail,
  joinPlatform,
  normaliseCode,
  resendRemaining,
} from './join';

const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  ipadDesktopMode:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  pixel:
    'Mozilla/5.0 (Linux; Android 15; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1',
};

describe('joinPlatform', () => {
  it('sends an iPhone Safari tab to the install guide first', () => {
    expect(joinPlatform({ userAgent: UA.iphone, maxTouchPoints: 5, standalone: false })).toBe('ios-browser');
  });
  it('treats other iOS browsers the same way (they share Safari’s storage rules)', () => {
    expect(joinPlatform({ userAgent: UA.iphoneChrome, maxTouchPoints: 5, standalone: false })).toBe(
      'ios-browser',
    );
  });
  it('goes straight to the code when already installed on iOS', () => {
    expect(joinPlatform({ userAgent: UA.iphone, maxTouchPoints: 5, standalone: true })).toBe('ios-app');
  });
  it('recognises iPadOS in desktop mode by its touch points', () => {
    expect(isIOS({ userAgent: UA.ipadDesktopMode, maxTouchPoints: 5 })).toBe(true);
    expect(isIOS({ userAgent: UA.mac, maxTouchPoints: 0 })).toBe(false);
  });
  it('goes straight to the code on Android and desktop', () => {
    expect(joinPlatform({ userAgent: UA.pixel, maxTouchPoints: 5, standalone: false })).toBe('other');
    expect(joinPlatform({ userAgent: UA.mac, maxTouchPoints: 0, standalone: true })).toBe('other');
  });
});

describe('emailFromHash', () => {
  it('reads and normalises the invite email', () => {
    expect(emailFromHash('#email=Ana.Hughes%40Example.com')).toBe('ana.hughes@example.com');
    expect(emailFromHash('email=ana%2Btag%40example.com')).toBe('ana+tag@example.com');
  });
  it('ignores a missing or implausible email', () => {
    expect(emailFromHash('')).toBeNull();
    expect(emailFromHash('#other=1')).toBeNull();
    expect(emailFromHash('#email=not-an-email')).toBeNull();
    expect(emailFromHash(`#email=${'a'.repeat(250)}%40ex.com`)).toBeNull();
  });
  it('round-trips any plausible email through an encoded fragment', () => {
    fc.assert(
      fc.property(fc.emailAddress(), (email) => {
        const parsed = emailFromHash(`#email=${encodeURIComponent(email)}`);
        if (isPlausibleEmail(email)) expect(parsed).toBe(email.trim().toLowerCase());
        else expect(parsed).toBeNull();
      }),
    );
  });
});

describe('normaliseCode', () => {
  it('keeps digits from pasted codes', () => {
    expect(normaliseCode('123 456')).toBe('123456');
    expect(normaliseCode('123-456')).toBe('123456');
    expect(normaliseCode('Your code: 987654.')).toBe('987654');
    expect(normaliseCode('１２３４５６')).toBe('123456');
  });
  it('never returns more than six digits or anything but digits', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary' }), (s) => {
        const code = normaliseCode(s);
        expect(code.length).toBeLessThanOrEqual(CODE_LENGTH);
        expect(code).toMatch(/^\d*$/);
      }),
    );
  });
  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        expect(normaliseCode(normaliseCode(s))).toBe(normaliseCode(s));
      }),
    );
  });
  it('completes only at six digits', () => {
    expect(isCompleteCode('12345')).toBe(false);
    expect(isCompleteCode('123456')).toBe(true);
    expect(isCompleteCode('12345a')).toBe(false);
  });
});

describe('resendRemaining', () => {
  it('counts down from 60 seconds to 0', () => {
    expect(resendRemaining(0, 0)).toBe(60);
    expect(resendRemaining(0, 500)).toBe(60);
    expect(resendRemaining(0, 1000)).toBe(59);
    expect(resendRemaining(0, 59_001)).toBe(1);
    expect(resendRemaining(0, 60_000)).toBe(0);
    expect(resendRemaining(0, 120_000)).toBe(0);
  });
  it('treats a clock that went backwards as just sent', () => {
    expect(resendRemaining(10_000, 5_000)).toBe(60);
  });
  it('never increases as time passes and stays within 0..cooldown', () => {
    fc.assert(
      fc.property(fc.nat(), fc.nat(200_000), fc.nat(200_000), (sent, a, b) => {
        const [early, late] = a <= b ? [a, b] : [b, a];
        const r1 = resendRemaining(sent, sent + early);
        const r2 = resendRemaining(sent, sent + late);
        expect(r2).toBeLessThanOrEqual(r1);
        expect(r1).toBeGreaterThanOrEqual(0);
        expect(r1).toBeLessThanOrEqual(60);
      }),
    );
  });
});

describe('afterSignIn', () => {
  it('returns to the coach area only for next=coach', () => {
    expect(afterSignIn('?next=coach')).toBe('/coach');
    expect(afterSignIn('next=coach')).toBe('/coach');
    expect(afterSignIn('')).toBe('/today');
    expect(afterSignIn('?next=today')).toBe('/today');
    expect(afterSignIn('?next=https://example.com')).toBe('/today');
    expect(afterSignIn('?next=/coach')).toBe('/today');
  });

  it('never returns anything but the two app paths', () => {
    fc.assert(
      fc.property(fc.string(), (search) => {
        expect(['/coach', '/today']).toContain(afterSignIn(search));
      }),
    );
  });
});
