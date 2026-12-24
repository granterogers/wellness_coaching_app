import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { notificationFor, openMessagePath, sameOriginUrl, windowForTap } from './push';

const ORIGIN = 'https://app.grantrogerswellness.com';

describe('notificationFor', () => {
  it('reads the declarative fields first', () => {
    expect(
      notificationFor(
        {
          title: 'Classic',
          body: 'Classic body',
          url: '/week',
          badge: 1,
          web_push: 8030,
          notification: {
            title: 'Hola',
            body: 'Te queda una práctica',
            navigate: `${ORIGIN}/today`,
            lang: 'es',
            tag: 'daily',
          },
          app_badge: 2,
        },
        ORIGIN,
        'GR Wellness',
      ),
    ).toEqual({
      title: 'Hola',
      body: 'Te queda una práctica',
      lang: 'es',
      tag: 'daily',
      url: `${ORIGIN}/today`,
      badge: 2,
    });
  });

  it('falls back to the classic fields, then to a plain notification to Today', () => {
    expect(
      notificationFor({ title: 'Hi', body: 'One left', url: '/week', badge: 3 }, ORIGIN, 'GR Wellness'),
    ).toEqual({
      title: 'Hi',
      body: 'One left',
      lang: undefined,
      tag: undefined,
      url: `${ORIGIN}/week`,
      badge: 3,
    });
    for (const nothing of [null, undefined, 'text', 42, [], { notification: null }, { title: '  ' }])
      expect(notificationFor(nothing, ORIGIN, 'GR Wellness')).toEqual({
        title: 'GR Wellness',
        body: '',
        lang: undefined,
        tag: undefined,
        url: `${ORIGIN}/today`,
        badge: undefined,
      });
  });

  it('ignores a badge that isn’t a small whole number, and an unknown language', () => {
    for (const badge of [-1, 1.5, 1000, '2', Number.NaN])
      expect(notificationFor({ app_badge: badge }, ORIGIN, 'T').badge).toBeUndefined();
    expect(notificationFor({ notification: { lang: 'fr' } }, ORIGIN, 'T').lang).toBeUndefined();
  });

  it('keeps titles and bodies short', () => {
    const n = notificationFor({ title: 'x'.repeat(500), body: 'y'.repeat(900) }, ORIGIN, 'T');
    expect([n.title.length, n.body.length]).toEqual([120, 400]);
  });
});

describe('sameOriginUrl', () => {
  it('stays on this origin whatever the push says', () => {
    expect(sameOriginUrl('/sessions', ORIGIN)).toBe(`${ORIGIN}/sessions`);
    expect(sameOriginUrl('https://evil.example.test/today', ORIGIN)).toBe(`${ORIGIN}/today`);
    expect(sameOriginUrl('//evil.example.test/x', ORIGIN)).toBe(`${ORIGIN}/today`);
    expect(sameOriginUrl('javascript:alert(1)', ORIGIN)).toBe(`${ORIGIN}/today`);
    expect(sameOriginUrl('http://[', ORIGIN)).toBe(`${ORIGIN}/today`);
    fc.assert(
      fc.property(fc.string(), (raw) => {
        expect(new URL(sameOriginUrl(raw, ORIGIN)).origin).toBe(ORIGIN);
      }),
    );
  });
});

describe('windowForTap', () => {
  it('uses one of this app’s windows, the one in front first, and never another site’s', () => {
    expect(windowForTap([], ORIGIN)).toBeNull();
    expect(windowForTap([{ url: 'https://evil.example.test/today', focused: true }], ORIGIN)).toBeNull();
    expect(windowForTap([{ url: 'not a url', focused: true }], ORIGIN)).toBeNull();
    expect(
      windowForTap(
        [
          { url: 'https://evil.example.test/', focused: true },
          { url: `${ORIGIN}/week`, focused: false },
          { url: `${ORIGIN}/me`, focused: true },
        ],
        ORIGIN,
      ),
    ).toBe(2);
    expect(
      windowForTap(
        [
          { url: `${ORIGIN}/week`, focused: false },
          { url: `${ORIGIN}/me`, focused: false },
        ],
        ORIGIN,
      ),
    ).toBe(0);
  });
});

describe('openMessagePath', () => {
  it('turns the worker’s message into a path on this site, and ignores anything else', () => {
    expect(openMessagePath({ type: 'open', url: '/sessions?x=1#a' }, ORIGIN)).toBe('/sessions?x=1#a');
    expect(openMessagePath({ type: 'open', url: `${ORIGIN}/week` }, ORIGIN)).toBe('/week');
    expect(openMessagePath({ type: 'open', url: 'https://evil.example.test/me' }, ORIGIN)).toBe('/today');
    for (const no of [null, 'open', { type: 'other', url: '/me' }, { type: 'open', url: 3 }, 7])
      expect(openMessagePath(no, ORIGIN)).toBeNull();
  });
});
