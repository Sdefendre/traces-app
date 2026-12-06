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
      // Several react-three-fiber components opt out of type checking because R3F's JSX
      // intrinsics are not typed for React 19. Require an explanation on each one.
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-nocheck': 'allow-with-description', 'ts-ignore': 'allow-with-description' },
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
