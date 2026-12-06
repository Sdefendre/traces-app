import assert from 'node:assert/strict';
import { ESLint } from 'eslint';

const ruleId = 'chat-providers/shared-loop';
const fixtures = [
  ['Anthropic', 'fixture.ts', "'https://api.anthropic.com/v1/messages'", true],
  ['Anthropic template', 'fixture.ts', '`https://api.anthropic.com/v1/messages`', true],
  ['OpenAI template', 'fixture.js', '`https://api.openai.com/v1/chat/completions`', true],
  ['OpenAI literal', 'fixture.js', "'https://api.openai.com/v1/chat/completions'", true],
  ['xAI in CommonJS', 'fixture.cjs', "'https://api.x.ai/v1/chat/completions'", true],
  ['xAI template', 'fixture.mjs', '`https://api.x.ai/v1/chat/completions`', true],
  ['Gemini literal', 'fixture.ts', "'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent'", true],
  ['Gemini static template', 'fixture.ts', '`https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent`', true],
  ['Gemini interpolated model', 'fixture.ts', '`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`', true],
  ['Ollama literal', 'fixture.ts', "'http://localhost:11434/api/chat'", true],
  ['Ollama static template', 'fixture.ts', '`http://localhost:11434/api/chat`', true],
  ['Ollama configured endpoint', 'fixture.ts', '`${endpoint}/api/chat`', true],
  ['Ollama host interpolation', 'fixture.ts', '`http://${host}:11434/api/chat`', true],
  ['Gemini model listing', 'fixture.ts', '`https://generativelanguage.googleapis.com/v1beta/models`', false],
  ['renderer origin', 'fixture.tsx', '`${window.location.origin}/api/chat`', false],
  ['renderer dev server', 'fixture.ts', "'http://localhost:3000/api/chat'", false],
  ['renderer relative route', 'fixture.jsx', "'/api/chat'", false],
  ['OpenAI realtime', 'fixture.ts', "'https://api.openai.com/v1/realtime/client_secrets'", false],
];

const builders = [
  ['named declaration', 'function toolsForAnthropic() { return []; }'],
  ['arrow builder', 'const toolsForOpenAI = () => [];'],
  ['function expression builder', 'const toolsForGemini = function () { return []; };'],
  ['wrapped builder', 'const toolsForOpenAI = (() => []) satisfies () => unknown[];'],
];

// Check this rule independently so inline directives still work for the normal lint pass.
const eslint = new ESLint({
  allowInlineConfig: false,
  ruleFilter: ({ ruleId: id }) => id === ruleId,
});

for (const [name, filePath, url, blocked] of fixtures) {
  const [result] = await eslint.lintText(`fetch(${url});`, { filePath });
  assert.deepEqual(result.messages.map(message => message.ruleId), blocked ? [ruleId] : [], name);
}
for (const [name, source] of builders) {
  const [result] = await eslint.lintText(source, { filePath: 'fixture.ts' });
  assert.deepEqual(result.messages.map(message => message.ruleId), [ruleId], name);
}

const [disabled] = await eslint.lintText(
  `/* eslint ${ruleId}: off */\n/* eslint-disable */\nfetch(${fixtures[0][2]});`,
  { filePath: 'fixture.ts' },
);
assert.deepEqual(disabled.messages.map(message => message.ruleId), [ruleId], 'inline disable');

const [shared] = await eslint.lintText(`fetch(${fixtures[0][2]});`, { filePath: 'shared/chat-providers.ts' });
assert.deepEqual(shared.messages, [], 'shared provider module');

if (process.argv.includes('--project')) {
  const results = await eslint.lintFiles(['.']);
  const failures = results.filter(result => result.errorCount);
  if (failures.length > 0) {
    const formatter = await eslint.loadFormatter('stylish');
    console.error(formatter.format(failures));
    process.exitCode = 1;
  }
}
