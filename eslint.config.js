import js from '@eslint/js'
import prettier from 'eslint-config-prettier/flat'
import reactHooks from 'eslint-plugin-react-hooks'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const applicationFiles = ['server/src/**/*.ts', 'admin/**/*.ts', 'admin/**/*.tsx']

export default [
  { ignores: ['dist/', 'coverage/', '.agents/', '.codex/', '.aws/'] },
  js.configs.recommended,
  ...tseslint.configs.recommended.map((config) => ({
    ...config,
    files: ['scripts/**/*.ts'],
  })),
  ...tseslint.configs.recommendedTypeChecked.map((config) => ({
    ...config,
    files: applicationFiles,
  })),
  {
    files: applicationFiles,
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ['**/*.js', '**/*.mjs', 'scripts/**/*.ts', 'server/**/*.ts', 'admin/vite.config.ts'],
    languageOptions: { globals: globals.node },
  },
  {
    files: ['admin/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'error',
    },
  },
  {
    files: ['admin/src/**/*.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/admin-api'],
              importNames: ['adminRequest'],
              message: 'Import the section API instead of calling the transport from a component.',
            },
          ],
        },
      ],
      'no-restricted-globals': ['error', { name: 'fetch', message: 'Use the section API.' }],
    },
  },
  {
    files: applicationFiles,
    ignores: ['**/constants.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            ':matches(Literal[value=/[А-Яа-яЁё]/], TemplateElement[value.cooked=/[А-Яа-яЁё]/], JSXText[value=/[А-Яа-яЁё]/])',
          message: 'Move Cyrillic text to constants.ts.',
        },
      ],
    },
  },
  {
    files: [
      'server/src/admin/index.ts',
      'server/src/app.ts',
      'server/src/messaging/{telegram,test-adapter}.ts',
    ],
    rules: {
      // Эти обработчики реализуют асинхронный контракт без обязательного ввода-вывода.
      '@typescript-eslint/require-await': 'off',
    },
  },
  prettier,
  {
    rules: {
      curly: ['error', 'all'],
      eqeqeq: ['error', 'always'],
    },
  },
]
