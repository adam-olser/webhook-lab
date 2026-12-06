import js from '@eslint/js';
import vitest from '@vitest/eslint-plugin';
import { defineConfig } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      'node_modules/**',
      'docs/**',
      '.dependency-cruiser.cjs',
    ],
  },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: ['*.config.ts', '*.config.js', 'packages/*/*.config.ts'],
        },
      },
    },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/consistent-type-assertions': [
        'error',
        { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' },
      ],
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-expect-error': 'allow-with-description' },
      ],
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/restrict-template-expressions': 'error',
      'no-restricted-syntax': [
        'error',
        { selector: 'TSEnumDeclaration', message: 'Use as-const objects or unions (T8).' },
        {
          selector: 'ExportDefaultDeclaration',
          message: 'No default exports (config files excepted).',
        },
      ],
      'max-lines': ['warn', 300],
      'no-warning-comments': ['error', { terms: ['todo'], location: 'start' }],
    },
  },
  {
    // Rule 2: the domain is pure.
    files: ['packages/core/src/**/domain/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-globals': ['error', 'Date', 'process', 'console', 'fetch'],
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[object.name='Math'][property.name='random']",
          message: 'Inject Random.',
        },
        { selector: "MemberExpression[object.name='Date']", message: 'Inject Clock.' },
        { selector: 'TSEnumDeclaration', message: 'Use as-const objects or unions (T8).' },
        {
          selector: 'ExportDefaultDeclaration',
          message: 'No default exports (config files excepted).',
        },
      ],
    },
  },
  {
    // Rule 17: process.env is read only in shared/config.
    files: ['**/*.ts'],
    // The client package runs on other people's machines and reads their environment.
    ignores: ['packages/core/src/shared/config.ts', 'packages/client/**', '**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'process', property: 'env', message: 'Use loadConfig() (rules §3.17).' },
      ],
    },
  },
  {
    // Rule 16: outbound HTTP only through apps/worker/src/http.
    files: ['**/*.ts'],
    // The one other file is the GitHub login client: two constant hosts, no redirects (ADR 15).
    // And the client package: an HTTP client for the API, for use outside this server.
    ignores: [
      'apps/worker/src/http/**',
      'apps/api/src/github.ts',
      'packages/client/**',
      '**/*.test.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: ['undici', 'node:http', 'node:https', 'http', 'https'].map((name) => ({
            name,
            message: 'Outbound HTTP goes through apps/worker/src/http (rules §3.16).',
          })),
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Outbound HTTP goes through apps/worker/src/http.' },
      ],
    },
  },
  {
    files: ['**/*.test.ts'],
    ...vitest.configs.recommended,
    rules: {
      ...vitest.configs.recommended.rules,
      'vitest/no-focused-tests': 'error',
      'vitest/no-disabled-tests': 'error',
    },
  },
  {
    // Rule 11: raw SQL lives in packages/db/src/sql and nowhere else.
    files: ['apps/**/*.ts', 'packages/**/*.ts'],
    ignores: [
      'packages/db/src/sql/**',
      'packages/db/src/perf/**',
      'packages/db/src/testing/**',
      'apps/api/src/testing/**',
      '**/*.test.ts',
      '**/*.int.test.ts',
      'apps/api/src/scripts/**',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'TSEnumDeclaration', message: 'Use as-const objects or unions (T8).' },
        {
          selector:
            'TemplateElement[value.raw=/^\\s*(SELECT|INSERT|UPDATE|DELETE|WITH|CREATE|DROP)\\b/]',
          message: 'Raw SQL belongs in packages/db/src/sql (rules §3.11).',
        },
        {
          selector: 'Literal[value=/^\\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\\s/]',
          message: 'Raw SQL belongs in packages/db/src/sql (rules §3.11).',
        },
        {
          selector: 'ExportDefaultDeclaration',
          message: 'No default exports (config files excepted).',
        },
      ],
    },
  },
  {
    // The browser app calls our own API with fetch; rule 16 is about server-side outbound HTTP.
    files: ['apps/web/**/*.{ts,tsx}'],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    // Black-box tests act as external clients: they may call out and read their own env.
    files: ['tests/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
    },
  },
  {
    files: ['**/*.config.{js,ts}'],
    rules: {
      'no-restricted-syntax': [
        'error',
        { selector: 'TSEnumDeclaration', message: 'Use as-const objects or unions (T8).' },
      ],
    },
  },
);
