// Lint: regras recomendadas do ESLint, com os globais de cada ambiente.
import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';

export default defineConfig([
  { ignores: ['node_modules/', 'assets/', 'coverage/', 'tmp/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    rules: {
      // Variável não usada costuma ser resto de refatoração; "_" no início marca o proposital
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrors: 'none' }],
      eqeqeq: ['error', 'smart'],
      'prefer-const': 'error',
      'no-var': 'error',
    },
  },
  {
    // Código que roda no navegador (página do painel do operador)
    files: ['painel/**/*.js'],
    languageOptions: { sourceType: 'script', globals: { ...globals.browser } },
  },
]);
