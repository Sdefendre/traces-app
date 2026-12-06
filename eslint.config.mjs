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
      // Several react-three-fiber components opt out of type checking because R3F's JSX
      // intrinsics are not typed for React 19. Require an explanation on each one.
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-nocheck': 'allow-with-description', 'ts-ignore': 'allow-with-description' },
      ],
    },
  },
  {
    // The provider chat loops used to live in two places (main/ipc/chat-handler.ts and
    // src/app/api/chat/route.ts) and every change had to be made twice. They now live
    // only in shared/chat-providers.ts; block a third copy from appearing anywhere else.
    files: ['**/*.ts', '**/*.tsx', '**/*.js', '**/*.mjs'],
    ignores: ['shared/chat-providers.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            "Literal[value=/^https:\\/\\/api\\.(anthropic\\.com\\/v1\\/messages|openai\\.com\\/v1\\/chat\\/completions|x\\.ai\\/v1\\/chat\\/completions)/]",
          message:
            'Provider chat loops live in shared/chat-providers.ts. Call runAnthropicChat / runOpenAIChat / runXAIChat with your own executeTool instead of calling the chat endpoint here.',
        },
        {
          selector: "TemplateElement[value.raw=/generativelanguage\\.googleapis\\.com|^\\/api\\/chat$/]",
          message:
            'Provider chat loops live in shared/chat-providers.ts. Call runGoogleChat / runOllamaChat with your own executeTool instead of calling the chat endpoint here.',
        },
        {
          selector: 'FunctionDeclaration[id.name=/^toolsFor(OpenAI|Anthropic|Gemini)$/]',
          message:
            'Chat tool definitions live in shared/chat-providers.ts. Import toolsForOpenAI / toolsForAnthropic / toolsForGemini from there instead of redefining them.',
        },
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
