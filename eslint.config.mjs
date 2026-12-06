import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FlatCompat } from '@eslint/eslintrc';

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
      // Whole-file `@ts-nocheck` is banned. R3F intrinsics are typed by @react-three/fiber v9
      // itself (it augments React 19's JSX); use `threeLine`/`threeAudio`/`threeSource`/`threePath`
      // where a three.js name collides with a DOM element (e.g. <line> is typed as SVG).
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-nocheck': true, 'ts-ignore': 'allow-with-description' },
      ],
    },
  },
  {
    // Ambient shims for untyped third-party libraries have to use `any`.
    files: ['src/types/**/*.d.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
];

export default config;
