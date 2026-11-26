export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      [
        'api',
        'worker',
        'web',
        'core',
        'db',
        'delivery',
        'ingestion',
        'routing',
        'identity',
        'ci',
        'deps',
        'docs',
        'e2e',
      ],
    ],
    'scope-empty': [2, 'never'],
    'subject-case': [2, 'always', 'lower-case'],
    'header-max-length': [2, 'always', 72],
  },
};
