/**
 * Verifies:
 * 1. Switching defaultProvider in Settings resolves a valid defaultModel for the new provider.
 * 2. Custom Ollama endpoints are normalized and actually used by handleChat.
 * 3. ChatPanel checks for a missing API key before setting sendingRef.current = true.
 */
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SETTINGS,
  BYO_DEFAULT_MODEL,
  VALID_PROVIDERS,
  isValidProvider,
  getEnabledModelsFor,
  resolveDefaultModelForProvider,
} from '../src/stores/settings-store';
import { isChatGptUsageLimitMessage } from '../shared/chatgpt-auth';
import { createChatStore } from '../src/stores/chat-store';
import { createUIStore } from '../src/stores/create-ui-store';
import { DEFAULT_OLLAMA_ENDPOINT, normalizeOllamaEndpoint } from '../shared/ollama';
import { handleChat } from '../main/ipc/chat-handler';

async function main() {
  // 1. resolveDefaultModelForProvider
  assert.equal(
    resolveDefaultModelForProvider(DEFAULT_SETTINGS, 'openai'),
    DEFAULT_SETTINGS.enabledModels.openai[0],
    'switching from anthropic to openai selects the first enabled OpenAI model',
  );
  assert.equal(
    resolveDefaultModelForProvider(
      { ...DEFAULT_SETTINGS, defaultProvider: 'codex', defaultModel: BYO_DEFAULT_MODEL },
      'google',
    ),
    DEFAULT_SETTINGS.enabledModels.google[0],
    'switching from BYO agent to google selects the first enabled Google model',
  );
  assert.equal(
    resolveDefaultModelForProvider(
      { ...DEFAULT_SETTINGS, defaultProvider: 'openai', defaultModel: 'gpt-4o' },
      'openai',
    ),
    'gpt-4o',
    'keeping the same provider preserves an already-valid defaultModel',
  );
  assert.equal(
    resolveDefaultModelForProvider(DEFAULT_SETTINGS, 'claude'),
    BYO_DEFAULT_MODEL,
    'switching to a BYO agent selects default',
  );
  assert.equal(
    resolveDefaultModelForProvider(DEFAULT_SETTINGS, 'ollama'),
    '',
    'switching to ollama clears API-provider defaultModel',
  );
  assert.equal(
    resolveDefaultModelForProvider(
      {
        ...DEFAULT_SETTINGS,
        enabledModels: { ...DEFAULT_SETTINGS.enabledModels, xai: [] },
      },
      'xai',
    ),
    '',
    'provider with no enabled models falls back to empty string',
  );
  assert.equal(DEFAULT_SETTINGS.chatgptPlanConfirmed, false, 'chatgptPlanConfirmed defaults to false');
  assert.ok(VALID_PROVIDERS.includes('chatgpt'), 'VALID_PROVIDERS includes chatgpt');
  assert.equal(isValidProvider('chatgpt'), true, 'isValidProvider accepts chatgpt');
  assert.equal(isValidProvider('unknown-provider'), false, 'isValidProvider rejects unknown provider');
  assert.equal(
    getEnabledModelsFor(DEFAULT_SETTINGS, 'chatgpt'),
    null,
    'chatgpt models are dynamic and not gated by static enabledModels',
  );
  assert.equal(
    resolveDefaultModelForProvider(DEFAULT_SETTINGS, 'chatgpt'),
    '',
    'switching to chatgpt without fetched models falls back to empty string',
  );
  assert.equal(
    resolveDefaultModelForProvider(DEFAULT_SETTINGS, 'chatgpt', [
      { slug: 'gpt-5.2' },
      { slug: 'gpt-5.1' },
    ]),
    'gpt-5.2',
    'switching to chatgpt with fetched models selects the first slug',
  );
  assert.equal(
    resolveDefaultModelForProvider(
      { ...DEFAULT_SETTINGS, defaultProvider: 'chatgpt', defaultModel: 'gpt-5.1' },
      'chatgpt',
      [{ slug: 'gpt-5.2' }, { slug: 'gpt-5.1' }],
    ),
    'gpt-5.1',
    'keeping chatgpt preserves an already-valid ChatGPT model slug',
  );
  assert.equal(
    isChatGptUsageLimitMessage('subscription_sharing_usage_limit_exceeded'),
    true,
    'detects ChatGPT subscription usage limit error codes',
  );
  assert.equal(
    isChatGptUsageLimitMessage('ChatGPT plan usage limit reached'),
    true,
    'detects human-readable ChatGPT usage limit errors',
  );
  assert.equal(
    isChatGptUsageLimitMessage('Network timeout'),
    false,
    'ignores non-limit errors',
  );

  // 2. normalizeOllamaEndpoint
  assert.equal(normalizeOllamaEndpoint(), DEFAULT_OLLAMA_ENDPOINT);
  assert.equal(normalizeOllamaEndpoint('   '), DEFAULT_OLLAMA_ENDPOINT);
  assert.equal(normalizeOllamaEndpoint('http://127.0.0.1:11435///'), 'http://127.0.0.1:11435');
  assert.equal(normalizeOllamaEndpoint('https://ollama.example.com/'), 'https://ollama.example.com');
  assert.throws(() => normalizeOllamaEndpoint('not a url'), /Invalid Ollama endpoint URL/);
  assert.throws(() => normalizeOllamaEndpoint('file:///etc/passwd'), /Invalid Ollama endpoint protocol/);

  // 3. handleChat routes Ollama requests to the configured custom endpoint
  let hitPath = '';
  let receivedModel = '';
  const server = http.createServer((req, res) => {
    hitPath = req.url ?? '';
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body) as { model?: string };
      receivedModel = parsed.model ?? '';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: { role: 'assistant', content: 'pong from custom ollama' } }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const customEndpoint = `http://127.0.0.1:${address.port}/`;

  try {
    const result = await handleChat({
      messages: [{ role: 'user', content: 'ping' }],
      provider: 'ollama',
      model: 'llama3.2',
      ollamaEndpoint: customEndpoint,
    });
    assert.equal(hitPath, '/api/chat');
    assert.equal(receivedModel, 'llama3.2');
    assert.equal(result.message, 'pong from custom ollama');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }

  // 4. Regression guard: ChatPanel checks missing API key before acquiring persistent request lock
  const chatPanelPath = path.resolve(__dirname, '../../../src/components/chat/ChatPanel.tsx');
  const chatSource = readFileSync(chatPanelPath, 'utf8');
  const submitStart = chatSource.indexOf('const handleSubmit = async () => {');
  assert.ok(submitStart !== -1, 'handleSubmit exists in ChatPanel.tsx');
  const submitSlice = chatSource.slice(submitStart, submitStart + 700);
  const keyGuardIdx = submitSlice.indexOf("Add an API key for this provider");
  const lockSetIdx = submitSlice.indexOf('useChatStore.getState().beginRequest()');
  assert.ok(keyGuardIdx !== -1 && lockSetIdx !== -1, 'missing key guard and beginRequest lock present');
  assert.ok(
    keyGuardIdx < lockSetIdx,
    'ChatPanel must check for missing API key before calling beginRequest()',
  );
  assert.ok(
    submitSlice.includes("provider !== 'chatgpt'"),
    'ChatPanel exempts ChatGPT from the API key requirement',
  );

  // 5. chat-store preserves history across chat panel close unless clearChatOnClose is enabled
  let clearChatOnClose = false;
  const chatStore = createChatStore();
  const uiStore = createUIStore(undefined, () => {
    if (clearChatOnClose) chatStore.getState().clearChat();
  });

  uiStore.getState().setChatOpen(true);
  chatStore.getState().setMessages([
    { id: 'u1', role: 'user', content: 'Hello' },
    { id: 'a1', role: 'assistant', content: 'Hi there' },
  ]);
  chatStore.getState().setError('Transient error');

  // Closing with clearChatOnClose = false preserves history & error
  uiStore.getState().toggleChat();
  assert.equal(uiStore.getState().chatOpen, false);
  assert.equal(chatStore.getState().messages.length, 2, 'chat history survives close when clearChatOnClose is false');
  assert.equal(chatStore.getState().error, 'Transient error');

  // Reopen, enable clearChatOnClose, and close via setChatOpen(false)
  uiStore.getState().setChatOpen(true);
  clearChatOnClose = true;
  uiStore.getState().setChatOpen(false);
  assert.equal(chatStore.getState().messages.length, 0, 'chat history clears on close when clearChatOnClose is true');
  assert.equal(chatStore.getState().error, null, 'chat error clears on close when clearChatOnClose is true');

  // 6. Stale in-flight request completions are rejected after clearChat(), and concurrent sends are blocked
  const req1 = chatStore.getState().beginRequest();
  assert.notEqual(req1, null, 'first request acquires persistent loading lock');
  assert.equal(chatStore.getState().loading, true);
  assert.equal(chatStore.getState().beginRequest(), null, 'concurrent request blocked while loading');
  chatStore.getState().applyForConversation(req1!, () => ({
    messages: [{ id: 'u-live', role: 'user', content: 'In-flight turn' }],
  }));
  // User closes Chat with clearChatOnClose = true before the response arrives
  chatStore.getState().clearChat();
  assert.equal(chatStore.getState().loading, false);
  assert.equal(chatStore.getState().messages.length, 0);
  // Stale response from req1 arrives later — must be ignored
  const applied = chatStore.getState().applyForConversation(req1!, (state) => ({
    messages: [...state.messages, { role: 'assistant', content: 'Orphan reply' }],
  }));
  assert.equal(applied, false, 'stale request completion rejected after clearChat');
  assert.equal(chatStore.getState().messages.length, 0, 'cleared chat remains empty');
  // Starting a fresh request req2 must not be cleared by req1.finishRequest()
  const req2 = chatStore.getState().beginRequest();
  assert.notEqual(req2, null);
  chatStore.getState().finishRequest(req1!);
  assert.equal(chatStore.getState().loading, true, 'stale finishRequest does not clear newer loading state');
  chatStore.getState().finishRequest(req2!);
  assert.equal(chatStore.getState().loading, false);

  // 7. Regression guard: voice hooks sync instructions when connection transitions to connected
  const realtimeSource = readFileSync(
    path.resolve(__dirname, '../../../src/hooks/useRealtimeVoice.ts'),
    'utf8',
  );
  const grokSource = readFileSync(
    path.resolve(__dirname, '../../../src/hooks/useGrokVoice.ts'),
    'utf8',
  );
  assert.match(realtimeSource, /\[instructions,\s*voice,\s*state\]/, 'useRealtimeVoice syncs on state change');
  assert.match(grokSource, /\[instructions,\s*voice,\s*state\]/, 'useGrokVoice syncs on state change');
  assert.ok(
    chatSource.includes('voiceConnect(freshInstructions)'),
    'ChatPanel populates voice note context before connecting',
  );

  // 8. Regression guard: saveSettings strips incoming vaultPath so renderer cannot overwrite active vault
  const handlersSource = readFileSync(
    path.resolve(__dirname, '../../../main/ipc/handlers.ts'),
    'utf8',
  );
  assert.ok(
    handlersSource.includes('delete merged.vaultPath;'),
    'saveSettings treats vaultPath as main-process-owned',
  );

  console.log('chat-settings verification passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
