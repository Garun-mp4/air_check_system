import ts from 'typescript-eslint'
import next from '@next/eslint-plugin-next'
import hooks from 'eslint-plugin-react-hooks'

export default [{
  files: ['**/*.ts', '**/*.tsx'],
  languageOptions: { parser: ts.parser },
  plugins: { '@typescript-eslint': ts.plugin, 'react-hooks': hooks, '@next/next': next },
  rules: {
    ...next.configs.recommended.rules,
    'react-hooks/rules-of-hooks': 'error',
    'react-hooks/exhaustive-deps': 'warn',
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/no-unused-vars': ['warn', {args: 'none'}],
    '@typescript-eslint/no-duplicate-enum-values': 'error',
    'no-dupe-keys': 'error', 'no-unreachable': 'error', 'no-debugger': 'error'
  }
}]
