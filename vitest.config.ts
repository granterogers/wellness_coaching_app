import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config.ts';
import thresholds from './quality/thresholds.json' with { type: 'json' };

const { lines, branches, functions, statements } = thresholds.coverage;

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test-setup.ts'],
      include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts', '.claude/hooks/**/*.test.ts'],
      retry: thresholds.retries.vitest,
      coverage: {
        provider: 'v8',
        include: [thresholds.coverage.path],
        exclude: ['src/**/*.test.{ts,tsx}'],
        reporter: ['text-summary', 'json-summary', 'html'],
        thresholds: { lines, branches, functions, statements },
      },
    },
  }),
);
