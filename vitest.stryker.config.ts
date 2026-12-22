// Vitest for Stryker (heavy lane): only the pure domain logic in src/shared and its tests, in Node
// (src/shared imports nothing from React or the browser), with no coverage thresholds of its own.
import { defineConfig } from 'vitest/config';
import thresholds from './quality/thresholds.json' with { type: 'json' };

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/shared/**/*.test.ts'],
    retry: thresholds.retries.vitest,
  },
});
