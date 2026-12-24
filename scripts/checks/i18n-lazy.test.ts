import { describe, expect, it } from 'vitest';
import { lazyKeysOutside } from './i18n-parity.ts';

describe('i18n parity: strings of a lazy chunk', () => {
  it('flags them used outside the folder that loads them', () => {
    expect(
      lazyKeysOutside(
        {
          'src/client/calendar/Feed.tsx': "t('calendar.a')",
          'src/client/Me.tsx': "t('calendar.b'); t('sessions.calendar'); t('me.title')",
        },
        'calendar',
        'src/client/calendar/',
      ),
    ).toEqual(['src/client/Me.tsx uses "calendar.b", which loads only with src/client/calendar/']);
  });
});
