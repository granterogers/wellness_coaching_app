import { describe, expect, it } from 'vitest';
import { checkParity, flattenKeys, usedKeys } from './i18n-parity.ts';
import { findRawTokens } from './no-raw-tokens.ts';
import { checkBundle, type Manifest, type ManifestChunk } from './bundle-budget.ts';

describe('i18n parity', () => {
  it('flattens nested keys', () => {
    expect(flattenKeys({ a: { b: 'x', c: { d: 'y' } }, e: 'z' })).toEqual(['a.b', 'a.c.d', 'e']);
  });
  it('finds t() and i18nKey usages', () => {
    expect(usedKeys(`t('a.b'); i18n.t("c"); <Trans i18nKey="d.e" />`)).toEqual(['a.b', 'c', 'd.e']);
  });
  it('passes matching locales', () => {
    expect(checkParity({ en: { a: 'A' }, es: { a: 'Á' } }, { 'x.tsx': "t('a')" })).toEqual([]);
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
