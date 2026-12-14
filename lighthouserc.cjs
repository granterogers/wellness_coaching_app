// Lighthouse CI (full lane). Thresholds come from quality/thresholds.json, which may only get stricter.
// Runs against `vite preview` with Lighthouse's default mobile emulation; the median of 3 runs is asserted.
const { lighthouse: t } = require('./quality/thresholds.json');

module.exports = {
  ci: {
    collect: {
      startServerCommand: 'pnpm preview',
      // Vite prints "Local" once the server listens; with CI=true its output is coloured, so the URL
      // itself ("localhost:\x1b[1m4173") never matches a plain pattern.
      startServerReadyPattern: 'Local',
      // /join, not /today: Lighthouse runs signed out, and /today sends a signed-out visitor to /join
      // (docs/DECISIONS.md), so auditing it would only measure the redirect.
      url: ['http://localhost:4173/join', 'http://localhost:4173/styleguide'],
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
