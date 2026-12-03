/**
 * Pure checks for bring-your-own agent fail-closed helpers.
 * These do not call real CLIs and must not invent credentials.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  BYO_AGENTS,
  assertByoReady,
  buildByoPrompt,
  buildChatArgs,
  extractAssistantText,
  failClosedMessage,
  interpretStatusProbe,
  isByoAgentId,
  redactSecrets,
  type ByoAgentStatus,
} from '../shared/byo-agents';
import { resolveWindowsCmdShim } from '../main/ipc/byo-agents';

function expect(condition: boolean, label: string) {
  if (!condition) throw new Error(label);
}

const missingCodex: ByoAgentStatus = {
  id: 'codex',
  label: 'Codex',
  binary: 'codex',
  installed: false,
  signedIn: false,
  resolvedPath: null,
  detail: 'missing',
};

const loggedOutClaude: ByoAgentStatus = {
  id: 'claude',
  label: 'Claude',
  binary: 'claude',
  installed: true,
  signedIn: false,
  resolvedPath: '/usr/local/bin/claude',
  detail: 'not signed in',
};

expect(isByoAgentId('codex'), 'codex is a BYO id');
expect(isByoAgentId('grok-cli'), 'grok-cli is a BYO id');
expect(isByoAgentId('claude'), 'claude is a BYO id');
expect(!isByoAgentId('openai'), 'openai stays an API-key provider');
expect(!isByoAgentId('xai'), 'xai stays an API-key provider');

const missingMessage = failClosedMessage(missingCodex);
expect(missingMessage.includes('not installed'), 'missing CLI message');
expect(missingMessage.includes('will not fall back'), 'missing CLI fail-closed');

const loggedOutMessage = failClosedMessage(loggedOutClaude);
expect(loggedOutMessage.includes('not signed in'), 'logged-out message');
expect(loggedOutMessage.includes('claude auth login'), 'logged-out names the login command');

try {
  assertByoReady(missingCodex);
  throw new Error('missing Codex should fail closed');
} catch (error) {
  expect(error instanceof Error && error.message.includes('will not fall back'), 'assert fail-closed');
}

const redacted = redactSecrets('key sk-proj-ABC123456789 and Bearer abc.def and xai-ZZZZYYYY1111');
expect(!redacted.includes('sk-proj-ABC123456789'), 'redacts openai-shaped keys');
expect(!redacted.includes('abc.def'), 'redacts bearer tokens');
expect(!redacted.includes('xai-ZZZZYYYY1111'), 'redacts xai-shaped keys');

const signedIn = interpretStatusProbe({
  id: 'codex',
  installed: true,
  result: { exitCode: 0, stdout: 'Logged in using ChatGPT', stderr: '' },
});
expect(signedIn.signedIn, 'codex exit 0 is signed in');

const loggedOut = interpretStatusProbe({
  id: 'codex',
  installed: true,
  result: { exitCode: 1, stdout: 'Not logged in', stderr: '' },
});
expect(!loggedOut.signedIn, 'codex exit 1 is logged out');

const grokNeedsLogin = interpretStatusProbe({
  id: 'grok-cli',
  installed: true,
  result: { exitCode: 0, stdout: 'please log in', stderr: '' },
});
expect(!grokNeedsLogin.signedIn, 'login-required text fails closed even on exit 0');

const claudeOk = interpretStatusProbe({
  id: 'claude',
  installed: true,
  result: { exitCode: 0, stdout: '{"loggedIn":true}', stderr: '' },
});
expect(claudeOk.signedIn, 'claude exit 0 is signed in');

const notInstalled = interpretStatusProbe({
  id: 'grok-cli',
  installed: false,
  result: null,
});
expect(!notInstalled.signedIn, 'missing grok is not signed in');

const prompt = buildByoPrompt({
  systemPrompt: 'You are TracesAI.',
  messages: [
    { role: 'system', content: 'ignore' },
    { role: 'user', content: 'List my notes' },
  ],
});
expect(prompt.includes('You are TracesAI.'), 'keeps system prompt');
expect(prompt.includes('User: List my notes'), 'keeps user turn');
expect(!prompt.includes('ignore'), 'drops extra system turns');

const vault = '/tmp/traces-vault';
const codexArgs = buildChatArgs({ id: 'codex', prompt: 'hello', vaultRoot: vault });
expect(codexArgs[0] === 'exec', 'codex uses exec');
expect(codexArgs.includes('--sandbox'), 'codex stays in workspace sandbox');
expect(codexArgs.includes('hello'), 'codex gets the prompt');

const claudeArgs = buildChatArgs({ id: 'claude', prompt: 'hello', vaultRoot: vault });
expect(claudeArgs.includes('-p'), 'claude uses print mode');
expect(claudeArgs.includes('acceptEdits'), 'claude can edit vault files');

const grokArgs = buildChatArgs({ id: 'grok-cli', prompt: 'hello', vaultRoot: vault });
expect(grokArgs.includes('-p'), 'grok uses headless -p');
expect(grokArgs.includes(vault), 'grok gets the vault path');
expect(grokArgs.includes('--always-approve'), 'grok can run non-interactively');

expect(extractAssistantText('{"result":"Vault has 3 notes"}') === 'Vault has 3 notes', 'extracts result');
expect(
  extractAssistantText('{"type":"item","item":{"text":"Done"}}\n{"result":"Final"}') === 'Final',
  'prefers last NDJSON result',
);
expect(extractAssistantText('plain reply') === 'plain reply', 'keeps plain text');

expect(BYO_AGENTS.codex.loginCommand === 'codex login', 'codex login copy');
expect(BYO_AGENTS['grok-cli'].loginCommand === 'grok login', 'grok login copy');
expect(BYO_AGENTS.claude.loginCommand === 'claude auth login', 'claude login copy');

// Verify Windows .cmd shim unwrapping avoids cmd.exe shell execution
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'traces-cmd-shim-'));
try {
  const targetDir = path.join(tmpDir, 'node_modules', '@openai', 'codex', 'bin');
  fs.mkdirSync(targetDir, { recursive: true });
  const targetJs = path.join(targetDir, 'codex.js');
  fs.writeFileSync(targetJs, 'console.log("ok");\n', 'utf8');

  const npmCmd = path.join(tmpDir, 'codex.cmd');
  fs.writeFileSync(
    npmCmd,
    '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\r\n',
    'utf8',
  );
  const unwrappedDefault = resolveWindowsCmdShim(npmCmd);
  expect(unwrappedDefault !== null, 'unwraps standard npm .cmd shim with default runtime');
  expect(
    unwrappedDefault?.prefixArgs.length === 1 && unwrappedDefault.prefixArgs[0] === targetJs,
    'extracts target JS path from npm .cmd shim',
  );
  expect(
    unwrappedDefault?.runAsNode === true || /node\.exe$/i.test(unwrappedDefault?.command ?? ''),
    'production default either resolves node.exe or sets runAsNode for Electron',
  );

  // Sibling node.exe beside the .cmd shim is preferred directly without ELECTRON_RUN_AS_NODE
  const siblingNode = path.join(tmpDir, 'node.exe');
  fs.writeFileSync(siblingNode, 'stub', { mode: 0o755 });
  const unwrappedSibling = resolveWindowsCmdShim(npmCmd);
  expect(unwrappedSibling?.command === siblingNode, 'prefers sibling node.exe when present');
  expect(unwrappedSibling?.runAsNode === false, 'does not need runAsNode when invoking node.exe');

  const unknownCmd = path.join(tmpDir, 'custom.cmd');
  fs.writeFileSync(unknownCmd, '@ECHO off\r\necho custom batch wrapper %*\r\n', 'utf8');
  expect(resolveWindowsCmdShim(unknownCmd) === null, 'unrecognized .cmd fails closed (no shell:true)');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

console.log('verify-byo-agents ok');
