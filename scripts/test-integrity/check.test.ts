import { describe, expect, it } from 'vitest';
import {
  checkIntegrity,
  compareThresholds,
  countTests,
  findMarkers,
  isTestFile,
  type Input,
} from './check.ts';

// Marker fixtures are assembled at runtime so this file does not trip its own check.
const dot = (a: string, b: string) => `${a}.${b}(`;

const thresholds = JSON.stringify({
  coverage: { lines: 90 },
  bundle: { clientInitialJsGzipKb: 170 },
  retries: { playwright: 0 },
});
const base = (over: Partial<Input> = {}): Input => ({
  changes: [],
  baseFiles: {
    'quality/thresholds.json': thresholds,
    'src/a.test.ts': "it('a', () => {}); it('b', () => {});",
  },
  headFiles: {
    'quality/thresholds.json': thresholds,
    'src/a.test.ts': "it('a', () => {}); it('b', () => {});",
    'playwright.config.ts': 'retries: thresholds.retries.playwright,',
    'vitest.config.ts': 'retry: thresholds.retries.vitest,',
  },
  testChangesDiff: '',
  labels: [],
  isRelease: false,
  ...over,
});

describe('isTestFile', () => {
  it('recognises every layer', () => {
    expect(isTestFile('src/shared/time.test.ts')).toBe(true);
    expect(isTestFile('e2e/smoke.spec.ts')).toBe(true);
    expect(isTestFile('supabase/tests/rls.sql')).toBe(true);
    expect(isTestFile('supabase/functions/ics/index_test.ts')).toBe(true);
    expect(isTestFile('src/shared/time.ts')).toBe(false);
  });
});

describe('findMarkers', () => {
  it.each([
    dot('it', 'only'),
    dot('test', 'skip'),
    dot('describe', 'skip'),
    dot('test', 'fixme'),
    dot('test', 'fail'),
    dot('test.describe', 'only'),
    'x' + 'it(',
    'select ' + 'skip(1)',
    'Deno.test({ name: "x", ' + 'ig' + 'nore: true })',
    're' + 'tries: 2',
  ])('flags %s', (src) => {
    expect(findMarkers('x.test.ts', src)).not.toEqual([]);
  });

  it('allows ordinary tests', () => {
    expect(
      findMarkers('x.test.ts', "test('ok', () => {}); test.describe('g', () => {}); test.step('s', fn)"),
    ).toEqual([]);
  });
});

describe('countTests', () => {
  it('counts per layer', () => {
    expect(countTests('src/a.test.ts', "it('a'); test('b'); test.describe('c'); foo.it('d')")).toEqual({
      layer: 'unit',
      count: 2,
    });
    expect(countTests('e2e/a.spec.ts', "test('a')")).toEqual({ layer: 'e2e', count: 1 });
    expect(countTests('supabase/tests/a.sql', 'select plan(12);')).toEqual({ layer: 'pgtap', count: 12 });
    expect(countTests('supabase/functions/x/a_test.ts', 'Deno.test("a"); Deno.test("b")')).toEqual({
      layer: 'deno',
      count: 2,
    });
  });
});

describe('compareThresholds', () => {
  it('allows tightening and new keys', () => {
    expect(
      compareThresholds(
        { coverage: { lines: 90 }, maxSerious: 1 },
        { coverage: { lines: 95 }, maxSerious: 0, extra: 1 },
      ),
    ).toEqual([]);
  });
  it('flags loosening in both directions and removed keys', () => {
    expect(
      compareThresholds(
        {
          coverage: { lines: 90 },
          bundle: { clientInitialJsGzipKb: 170 },
          axe: { maxSerious: 0 },
          path: 'src/shared/**',
        },
        { coverage: { lines: 89 }, bundle: { clientInitialJsGzipKb: 180 }, path: 'src/**' },
      ),
    ).toEqual([
      'coverage.lines loosened from 90 to 89',
      'bundle.clientInitialJsGzipKb loosened from 170 to 180',
      'axe removed',
      'path changed from "src/shared/**" to "src/**"',
    ]);
  });
});

describe('checkIntegrity', () => {
  it('passes an unchanged suite', () => {
    expect(checkIntegrity(base())).toEqual([]);
  });

  it('passes added tests without a TEST_CHANGES entry', () => {
    const input = base({ changes: [{ status: 'M', path: 'src/a.test.ts', deletions: 0 }] });
    input.headFiles['src/a.test.ts'] = "it('a', () => {}); it('b', () => {}); it('c', () => {});";
    expect(checkIntegrity(input)).toEqual([]);
  });

  it('fails when the test count drops', () => {
    const input = base();
    input.headFiles['src/a.test.ts'] = "it('a', () => {});";
    expect(checkIntegrity(input)).toContain('unit test count dropped from 2 to 1');
  });

  it('fails when an existing test loses lines without a TEST_CHANGES entry, and passes with one', () => {
    const changes = [{ status: 'M', path: 'src/a.test.ts', deletions: 3 }];
    expect(checkIntegrity(base({ changes }))).toEqual([
      'src/a.test.ts: existing test changed without a docs/TEST_CHANGES.md entry',
    ]);
    expect(
      checkIntegrity(base({ changes, testChangesDiff: '+ - src/a.test.ts: assertion was wrong because …' })),
    ).toEqual([]);
  });

  it('fails when a protected file changes', () => {
    const changes = [{ status: 'M', path: 'scripts/test-integrity/check.ts', deletions: 1 }];
    expect(checkIntegrity(base({ changes }))[0]).toMatch(/protected integrity file/);
  });

  it('allows protected files to be created', () => {
    const changes = [{ status: 'A', path: '.github/workflows/test-integrity.yml', deletions: 0 }];
    expect(checkIntegrity(base({ changes }))).toEqual([]);
  });

  it('requires the label and an entry for baseline changes', () => {
    const changes = [{ status: 'M', path: 'e2e/__baselines__/a.png', deletions: 1 }];
    expect(checkIntegrity(base({ changes }))).toHaveLength(2);
    expect(
      checkIntegrity(
        base({ changes, labels: ['update-baselines'], testChangesDiff: '+ e2e/__baselines__/a.png' }),
      ),
    ).toEqual([]);
  });

  it('fails when thresholds loosen or retries are added', () => {
    const input = base();
    input.headFiles['quality/thresholds.json'] = JSON.stringify({
      coverage: { lines: 80 },
      bundle: { clientInitialJsGzipKb: 170 },
      retries: { playwright: 1 },
    });
    input.headFiles['playwright.config.ts'] = 're' + 'tries: 2,';
    const problems = checkIntegrity(input);
    expect(problems).toContain('coverage.lines loosened from 90 to 80');
    expect(problems).toContain('retries.playwright loosened from 0 to 1');
    expect(problems).toContain('retries.playwright must be 0');
    expect(problems).toContain('playwright.config.ts: retries must come from quality/thresholds.json');
  });

  it('blocks releases while a test is quarantined', () => {
    const input = base({ isRelease: true });
    input.headFiles['docs/TEST_CHANGES.md'] = '- QUARANTINED: e2e/x.spec.ts (#12)';
    expect(checkIntegrity(input)).toEqual(['a test is quarantined: releases are blocked']);
  });
});
