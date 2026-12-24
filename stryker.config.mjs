// Mutation testing (brief §19.2 layer 12, heavy lane): Stryker on src/shared/**, which must kill at least
// quality/thresholds.json's mutation.minScore per cent of the mutants it makes.
import { readFileSync } from 'node:fs';

const thresholds = JSON.parse(readFileSync(new URL('./quality/thresholds.json', import.meta.url), 'utf8'));
const min = thresholds.mutation.minScore;

/** @type {import('@stryker-mutator/api/core').PartialStrykerOptions} */
export default {
  plugins: ['@stryker-mutator/vitest-runner'],
  testRunner: 'vitest',
  vitest: { configFile: 'vitest.stryker.config.ts' },
  mutate: ['src/shared/**/*.ts', '!src/shared/**/*.test.ts'],
  coverageAnalysis: 'perTest',
  thresholds: { high: Math.max(min, 85), low: min, break: min },
  reporters: ['clear-text', 'progress', 'html', 'json'],
  htmlReporter: { fileName: 'reports/mutation/index.html' },
  jsonReporter: { fileName: 'reports/mutation/mutation.json' },
  tempDirName: '.stryker-tmp',
  timeoutMS: 10000,
};
