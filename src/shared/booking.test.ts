import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bookingUrl, LINK_MAX, normaliseBookingLink } from './booking';

const segment = fc.stringMatching(/^[a-z0-9_-]{1,12}$/);

describe('normaliseBookingLink (properties)', () => {
  it('keeps any calendly.com path, whatever case, spaces, query or trailing slash', () => {
    fc.assert(
      fc.property(
        fc.array(segment, { minLength: 1, maxLength: 3 }),
        fc.boolean(),
        fc.boolean(),
        (parts, upper, extras) => {
          const path = parts.join('/');
          const typed = `https://calendly.com/${upper ? path.toUpperCase() : path}${extras ? '/?utm_source=x#top' : ''}`;
          expect(normaliseBookingLink(` ${typed} `)).toBe(`https://calendly.com/${path}`);
        },
      ),
    );
  });

  // Inputs that are sometimes links worth keeping and sometimes near misses, so both outcomes run.
  const candidate = fc
    .tuple(
      fc.constantFrom(
        'https://calendly.com/',
        'HTTPS://Calendly.com/',
        'http://calendly.com/',
        'https://calendly.com.evil.example/',
        'https://evil.example/calendly.com/',
        'https://user@calendly.com/',
        'https://calendly.com:8443/',
        'calendly.com/',
      ),
      fc.array(fc.oneof(segment, fc.constantFrom('', 'a b', 'ñ', '..', 'x?y')), {
        minLength: 0,
        maxLength: 3,
      }),
      fc.constantFrom('', '/', '?utm_source=x', '#top', '  '),
    )
    .map(([start, parts, end]) => ` ${start}${parts.join('/')}${end}`);

  it('is idempotent, and keeps only a calendly.com link made of plain segments', () => {
    let kept = 0;
    let refused = 0;
    fc.assert(
      fc.property(candidate, (input) => {
        const once = normaliseBookingLink(input);
        if (once === null) {
          refused++;
          return;
        }
        kept++;
        expect(normaliseBookingLink(once)).toBe(once);
        const url = new URL(once);
        expect(url.protocol + url.host).toBe('https:calendly.com');
        expect(url.username + url.port + url.search + url.hash).toBe('');
        expect(
          url.pathname
            .split('/')
            .slice(1)
            .every((part) => /^[a-z0-9_-]+$/.test(part)),
        ).toBe(true);
      }),
      { numRuns: 500 },
    );
    expect(kept).toBeGreaterThan(0);
    expect(refused).toBeGreaterThan(0);
  });

  it('refuses a link longer than the server keeps', () => {
    const long = `https://calendly.com/${'a'.repeat(LINK_MAX)}`;
    expect(normaliseBookingLink(long)).toBeNull();
    expect(normaliseBookingLink(long.slice(0, LINK_MAX))).toBe(long.slice(0, LINK_MAX));
  });
});

describe('bookingUrl (properties)', () => {
  it('always carries the client id, and the name and email exactly as given', () => {
    fc.assert(
      fc.property(
        fc.string(),
        fc.option(fc.emailAddress(), { nil: null }),
        fc.uuid(),
        (name, email, clientId) => {
          const url = new URL(bookingUrl('https://calendly.com/grant/coaching', { name, email, clientId }));
          expect(url.host + url.pathname).toBe('calendly.com/grant/coaching');
          expect(url.searchParams.get('utm_content')).toBe(clientId);
          expect(url.searchParams.get('name')).toBe(name === '' ? null : name);
          expect(url.searchParams.get('email')).toBe(email);
        },
      ),
    );
  });
});
