const expo = require('eslint-config-expo/flat')

module.exports = [
  ...expo,
  { ignores: ['android/**', 'ios/**', 'docs/**', 'dist/**', 'dist-web/**', '.expo/**', 'node_modules/**'] },
  {
    files: ['src/**/*.{ts,tsx}', 'modules/**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-explicit-any': 'error',
      'no-console': 'error',
      // the pure engine and its tests use Array<T> in places; kept as written
      '@typescript-eslint/array-type': 'off',
    },
  },
]
