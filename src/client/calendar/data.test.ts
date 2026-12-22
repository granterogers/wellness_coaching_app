import { describe, expect, it } from 'vitest';
import { feedUrl, webcalUrl } from './data';

const TOKEN = 'A'.repeat(43);

describe('calendar feed links', () => {
  it('names the ics function under the back end, whatever its trailing slashes', () => {
    expect(feedUrl(TOKEN, 'https://project.supabase.co/')).toBe(
      `https://project.supabase.co/functions/v1/ics/${TOKEN}.ics`,
    );
    expect(feedUrl(TOKEN, 'https://project.supabase.co')).toBe(
      `https://project.supabase.co/functions/v1/ics/${TOKEN}.ics`,
    );
  });

  it('opens in a calendar app as webcal, with nothing else changed', () => {
    expect(webcalUrl(`https://p.test/functions/v1/ics/${TOKEN}.ics`)).toBe(
      `webcal://p.test/functions/v1/ics/${TOKEN}.ics`,
    );
    expect(webcalUrl('http://127.0.0.1:54321/x.ics')).toBe('webcal://127.0.0.1:54321/x.ics');
  });
});
