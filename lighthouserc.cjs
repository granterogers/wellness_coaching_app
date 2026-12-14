// Lighthouse CI (full lane). Thresholds come from quality/thresholds.json, which may only get stricter.
// Runs against `vite preview` with Lighthouse's default mobile emulation; the median of 3 runs is asserted.
const { lighthouse: t } = require('./quality/thresholds.json');

module.exports = {
  ci: {
    collect: {
      startServerCommand: 'pnpm preview',
      startServerReadyPattern: 'localhost:4173',
      url: ['http://localhost:4173/today', 'http://localhost:4173/styleguide'],
      numberOfRuns: 3,
      settings: { chromeFlags: '--headless=new --no-sandbox' },
    },
    assert: {
      assertions: {
        'categories:performance': ['error', { minScore: t.performance, aggregationMethod: 'median-run' }],
        'categories:accessibility': ['error', { minScore: t.accessibility, aggregationMethod: 'median-run' }],
        'categories:best-practices': [
          'error',
          { minScore: t.bestPractices, aggregationMethod: 'median-run' },
        ],
      },
    },
    // Reports stay on the runner and go up as a workflow artifact: no third-party upload.
    upload: { target: 'filesystem', outputDir: './lighthouse-report' },
  },
};
