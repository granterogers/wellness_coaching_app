import { describe, expect, it } from 'vitest';
import { bookingUrl, normaliseBookingLink } from './link';

describe('normaliseBookingLink', () => {
  it('keeps a scheduling link as the server does', () => {
    expect(normaliseBookingLink(' https://calendly.com/Grant/Coaching-1/?utm_source=x#top ')).toBe(
      'https://calendly.com/grant/coaching-1',
    );
    expect(normaliseBookingLink('https://calendly.com/grant')).toBe('https://calendly.com/grant');
    expect(normaliseBookingLink('https://calendly.com/d/abc_12/coaching')).toBe(
      'https://calendly.com/d/abc_12/coaching',
    );
  });

  it('refuses anything else', () => {
    for (const bad of [
      '',
      'calendly.com/grant',
      'http://calendly.com/grant',
      'https://calendly.com/',
      'https://evil.example/calendly.com/grant',
      'https://calendly.com.evil.example/grant',
      'https://calendly.com/grant me',
      'https://calendly.com//grant',
    ])
      expect(normaliseBookingLink(bad)).toBeNull();
  });
});

describe('bookingUrl', () => {
  it('fills in the name, email and client id', () => {
    const url = new URL(
      bookingUrl('https://calendly.com/grant/coaching', {
        name: 'Ana López',
        email: 'ana@example.test',
        clientId: 'c1',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://calendly.com/grant/coaching');
    expect(url.searchParams.get('name')).toBe('Ana López');
    expect(url.searchParams.get('email')).toBe('ana@example.test');
    expect(url.searchParams.get('utm_content')).toBe('c1');
  });

  it('leaves out what it does not have', () => {
    const url = new URL(
      bookingUrl('https://calendly.com/grant/coaching', { name: '', email: null, clientId: 'c1' }),
    );
    expect([...url.searchParams.keys()]).toEqual(['utm_content']);
  });
});
