import { defineConfig, devices } from '@playwright/test';
import thresholds from './quality/thresholds.json' with { type: 'json' };

const CI = !!process.env.CI;
// On pull requests, Pixel/desktop Chromium run only @core tests (minutes budget, docs/PLAN.md).
const CORE_ONLY = process.env.E2E_CHROMIUM_SCOPE === 'core';

export default defineConfig({
  testDir: './e2e',
  snapshotPathTemplate: '{testDir}/__baselines__/{testFilePath}/{arg}-{projectName}{ext}',
  fullyParallel: true,
  forbidOnly: true,
  retries: thresholds.retries.playwright,
  workers: CI ? 2 : undefined,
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
    {
      name: 'iphone-15-webkit',
      use: { ...devices['iPhone 15'] },
      // Platform limits only, each listed in docs/TESTING.md. Not a way to hide failures.
      grepInvert: /@chromium-only/,
    },
    { name: 'pixel-7-chromium', use: { ...devices['Pixel 7'] }, ...(CORE_ONLY ? { grep: /@core/ } : {}) },
    {
      name: 'desktop-chromium',
      use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } },
      ...(CORE_ONLY ? { grep: /@core/ } : {}),
    },
  ],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : { command: 'pnpm preview', url: 'http://localhost:4173', reuseExistingServer: !CI, timeout: 60_000 },
});
