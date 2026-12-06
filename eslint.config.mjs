import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';
import sharedChatLoop from './scripts/eslint-chat-providers.mjs';

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

/** @type {import('eslint').Linter.Config[]} */
const config = [
  {
    ignores: [
      '.next/**',
      'out/**',
      'dist/**',
      'main/dist/**',
      'docs/**',
      'node_modules/**',
      'scripts/.verify-out/**',
      'next-env.d.ts',
    ],
  },
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    rules: {
      // scripts/check-ts-nocheck.mjs checks whole-file directives independently of ESLint.
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-nocheck': false, 'ts-ignore': 'allow-with-description' },
      ],
    },
  },
  {
    // Both adapters delegate to the shared loop. Check ordinary endpoint
    // spellings and declarations using the shared builders' names.
    files: ['**/*.{ts,tsx,js,jsx,mjs,cjs}'],
    ignores: ['shared/chat-providers.ts'],
    plugins: { 'chat-providers': { rules: { 'shared-loop': sharedChatLoop } } },
    rules: { 'chat-providers/shared-loop': 'error' },
  },
  {
    // Ambient shims for untyped third-party libraries have to use `any`.
    files: ['src/types/**/*.d.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
];

export default config;
