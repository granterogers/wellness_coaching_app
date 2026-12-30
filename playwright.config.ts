import { defineConfig, devices } from '@playwright/test';
import thresholds from './quality/thresholds.json' with { type: 'json' };

const CI = !!process.env.CI;
// On pull requests, Pixel/desktop Chromium run only @core tests (minutes budget, docs/PLAN.md).
const CORE_ONLY = process.env.E2E_CHROMIUM_SCOPE === 'core';
// Live tests (e2e/live) run against the local Supabase stack, only when asked (CI's e2e-live job).
const LIVE = !!process.env.E2E_LIVE;
const LIVE_TESTS = /[\\/]e2e[\\/]live[\\/][^\\/]+\.spec\.ts$/;

export default defineConfig({
  testDir: './e2e',
  snapshotPathTemplate: '{testDir}/__baselines__/{testFilePath}/{arg}-{projectName}{ext}',
  fullyParallel: true,
  forbidOnly: true,
  retries: thresholds.retries.playwright,
  // The live tests share one client, so they run one at a time.
  workers: LIVE ? 1 : CI ? 2 : undefined,
  reporter: CI ? [['github'], ['html', { open: 'never' }]] : [['list'], ['html', { open: 'never' }]],
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: thresholds.visual.maxDiffPixelRatio, animations: 'disabled' },
  },
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:4173',
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // One tab change in a browser of its own before the WebKit tests, so Mesa's shaders for view
    // transitions are compiled before any test taps a tab (e2e/webkit-warm-up.setup.ts).
    { name: 'webkit-warm-up', testMatch: /webkit-warm-up\.setup\.ts$/, use: { ...devices['iPhone 15'] } },
    {
      name: 'iphone-15-webkit',
      use: { ...devices['iPhone 15'] },
      dependencies: ['webkit-warm-up'],
      testIgnore: LIVE_TESTS,
      // Platform limits only, each listed in docs/TESTING.md. Not a way to hide failures.
      grepInvert: /@chromium-only/,
    },
    {
      name: 'pixel-7-chromium',
      use: { ...devices['Pixel 7'] },
      testIgnore: LIVE_TESTS,
      ...(CORE_ONLY ? { grep: /@core/ } : {}),
    },
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      testIgnore: LIVE_TESTS,
      ...(CORE_ONLY ? { grep: /@core/ } : {}),
    },
    // The service worker is blocked so every call to the back end passes through the test's routes
    // (which add the local anon key); these tests are about the write queue, not the worker.
    ...(LIVE
      ? [
          {
            name: 'live-webkit',
            testMatch: LIVE_TESTS,
            use: { ...devices['iPhone 15'], serviceWorkers: 'block' as const },
          },
          {
            name: 'live-chromium',
            testMatch: LIVE_TESTS,
            use: { ...devices['Pixel 7'], serviceWorkers: 'block' as const },
          },
        ]
      : []),
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: 'pnpm preview', url: 'http://localhost:4173', reuseExistingServer: !CI, timeout: 60_000 },
});
