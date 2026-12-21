import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { bookingUrl, normaliseBookingLink } from './booking';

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

  it('is idempotent', () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        const once = normaliseBookingLink(input);
        if (once !== null) expect(normaliseBookingLink(once)).toBe(once);
      }),
    );
  });

  it('only ever keeps a calendly.com link', () => {
    fc.assert(
      fc.property(fc.webUrl(), (url) => {
        const kept = normaliseBookingLink(url);
        if (kept !== null) expect(new URL(kept).host).toBe('calendly.com');
      }),
    );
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
