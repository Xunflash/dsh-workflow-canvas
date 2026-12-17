import globals from 'globals'

export const unusedRule = ['error', { vars: 'all', args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }]

export default [
  {
    files: ['**/*.{js,mjs,cjs}'],
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: 'error' },
    languageOptions: { ecmaVersion: 'latest' },
    rules: {
      'no-unused-vars': unusedRule,
      'no-undef': 'error',
      'no-unreachable': 'error',
      'no-dupe-args': 'error',
      'no-dupe-keys': 'error',
      'no-duplicate-case': 'error',
      'no-func-assign': 'error',
      'no-import-assign': 'error',
      'no-unsafe-finally': 'error',
      'valid-typeof': 'error',
    },
  },
  {
    files: ['**/*.{js,mjs,cjs}'],
    ignores: ['client.js', 'client.*.js'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['client.js', 'client.*.js'],
    languageOptions: { sourceType: 'script', globals: globals.browser },
  },
]
