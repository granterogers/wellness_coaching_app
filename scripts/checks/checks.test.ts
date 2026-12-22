import { describe, expect, it } from 'vitest';
import { checkParity, coachKeysOutsideCoach, flattenKeys, lazyKeysOutside, usedKeys } from './i18n-parity.ts';
import { findRawTokens } from './no-raw-tokens.ts';
import { checkBundle, type Manifest, type ManifestChunk } from './bundle-budget.ts';

describe('i18n parity', () => {
  it('flags coach strings used outside the coach area', () => {
    expect(
      coachKeysOutsideCoach({
        'src/coach/A.tsx': "t('coach.a')",
        'src/client/B.tsx': "t('coach.b'); t('today.c')",
      }),
    ).toEqual(['src/client/B.tsx uses "coach.b", which loads only with the coach area']);
  });
  it('flags a lazy chunk’s strings used outside the folder that loads them', () => {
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
  it('flattens nested keys', () => {
    expect(flattenKeys({ a: { b: 'x', c: { d: 'y' } }, e: 'z' })).toEqual(['a.b', 'a.c.d', 'e']);
  });
  it('finds t() and i18nKey usages', () => {
    expect(usedKeys(`t('a.b'); i18n.t("c"); <Trans i18nKey="d.e" />`)).toEqual(['a.b', 'c', 'd.e']);
  });
  it('passes matching locales', () => {
    expect(checkParity({ en: { a: 'A' }, es: { a: 'Á' } }, { 'x.tsx': "t('a')" })).toEqual([]);
  });
  it('accepts plural forms for a used base key', () => {
    expect(
      checkParity(
        {
          en: { days_one: '1 day', days_other: '{{count}} days' },
          es: { days_one: '1 día', days_other: '{{count}} días' },
        },
        { 'x.tsx': "t('days')" },
      ),
    ).toEqual([]);
  });
  it('fails on a missing key, an unknown used key and an empty value', () => {
    const problems = checkParity({ en: { a: 'A', b: 'B' }, es: { a: '' } }, { 'x.tsx': "t('nope')" });
    expect(problems).toEqual(['"b" missing in es', 'x.tsx uses unknown key "nope"', '"a" is empty in es']);
  });
});

describe('no raw tokens', () => {
  it('allows the tokens file', () => {
    expect(findRawTokens('src/styles/tokens.css', 'a { color: #fff; width: 4px }')).toEqual([]);
  });
  it('flags hex, px and colour functions elsewhere', () => {
    expect(
      findRawTokens('src/a.tsx', `<div className="w-[13px] bg-[#abcdef]" style={{ color: 'rgb(1,2,3)' }} />`),
    ).toHaveLength(3);
  });
  it('flags every CSS colour function', () => {
    expect(
      findRawTokens(
        'src/a.css',
        'a { color: lab(50% 40 59); b: lch(52 72 50); c: hwb(0 0% 0%); d: color(display-p3 1 0 0) }',
      ),
    ).toHaveLength(4);
  });
  it('ignores comments and non-colour hashes', () => {
    expect(
      findRawTokens('src/a.ts', `/* #fff 4px */\n// 12px\nconst id = 'item#2'; const url = "a#b";`),
    ).toEqual([]);
  });
});

describe('bundle budget', () => {
  const manifest: Manifest = {
    'index.html': {
      file: 'assets/index.js',
      isEntry: true,
      imports: ['_vendor.js'],
      dynamicImports: ['src/coach/CoachApp.tsx'],
    },
    '_vendor.js': { file: 'assets/vendor.js' },
    'src/coach/CoachApp.tsx': { file: 'assets/coach.js', src: 'src/coach/CoachApp.tsx' },
  };
  it('counts only eager chunks', () => {
    const { problems, totalKb } = checkBundle(manifest, () => 1024, 170);
    expect(problems).toEqual([]);
    expect(totalKb).toBe(2);
  });
  it('fails when over budget', () => {
    expect(checkBundle(manifest, () => 200 * 1024, 170).problems[0]).toMatch(/budget/);
  });
  it('fails when a coach module is merged into an initial chunk', () => {
    const problems = checkBundle(
      manifest,
      () => 1,
      170,
      (f) => (f === 'assets/vendor.js' ? ['src/coach/roster.ts'] : []),
    ).problems;
    expect(problems).toEqual(['coach module src/coach/roster.ts merged into initial chunk assets/vendor.js']);
  });
  it('fails when coach code is imported eagerly', () => {
    const bad: Manifest = {
      ...manifest,
      'index.html': {
        ...(manifest['index.html'] as ManifestChunk),
        imports: ['_vendor.js', 'src/coach/CoachApp.tsx'],
      },
    };
    expect(checkBundle(bad, () => 1, 170).problems).toContain(
      'coach code in initial bundle: src/coach/CoachApp.tsx',
    );
  });
});
