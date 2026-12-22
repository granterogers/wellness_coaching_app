import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'coverage',
      'node_modules',
      'playwright-report',
      'test-results',
      'artifacts',
      '.stryker-tmp/**',
      'reports/**',
      '.shots',
      'supabase/functions/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      ecmaVersion: 2023,
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'MemberExpression[property.name=/^(only|skip|skipIf|runIf|fixme|todo|fail|fails)$/]:matches([object.name=/^(describe|it|test|bench|suite)$/], [object.object.name=/^(describe|it|test|bench|suite)$/], [object.object.object.name=/^(describe|it|test|bench|suite)$/])',
          message: 'Focused, skipped or expected-to-fail tests are not allowed. See docs/TESTING.md.',
        },
      ],
    },
  },
  {
    // CommonJS tool configs (Lighthouse CI loads lighthouserc.cjs with require).
    files: ['**/*.cjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { sourceType: 'commonjs' },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
  {
    // ES module tool configs outside the TypeScript projects (Stryker loads stryker.config.mjs).
    files: ['**/*.mjs'],
    extends: [tseslint.configs.disableTypeChecked],
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks, 'jsx-a11y': jsxA11y },
    rules: { ...reactHooks.configs.recommended.rules, ...jsxA11y.flatConfigs.strict.rules },
  },
  {
    // Client code must never import coach code (the coach bundle is lazy and role-gated).
    files: ['src/client/**', 'src/shared/**', 'src/adapters/**', 'src/ui/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/coach', '@/coach/*', '**/coach/**'],
              message: 'Client/shared code must not import coach code.',
            },
          ],
        },
      ],
    },
  },
  {
    // Shared domain logic stays pure: no React, no Supabase, no browser adapters.
    files: ['src/shared/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/coach', '@/coach/*', '**/coach/**'],
              message: 'Shared code must not import coach code.',
            },
            {
              group: ['react', 'react-dom', '@supabase/*', '@/client/*', '@/adapters/*', '@/app/*', '@/ui/*'],
              message: 'src/shared must stay pure.',
            },
          ],
        },
      ],
    },
  },
  { files: ['**/*.js'], ...tseslint.configs.disableTypeChecked },
);
