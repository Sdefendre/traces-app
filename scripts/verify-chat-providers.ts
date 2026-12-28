import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { mock } from 'node:test';
import {
  MAX_ITERATIONS_MESSAGE,
  runAnthropicChat,
  runGoogleChat,
  runOllamaChat,
  runOpenAIChat,
  runXAIChat,
  type ChatLoopOptions,
  type ToolCallRecord,
} from '../shared/chat-providers';
import { handleChat } from '../main/ipc/chat-handler';
import { getVaultRoot, setVaultRoot } from '../main/ipc/file-system';
import { POST } from '../src/app/api/chat/route';
import { POST as realtimeTool } from '../src/app/api/realtime/tool/route';

interface SentRequest {
  url: string;
  method: string | undefined;
  headers: Headers;
  body: Record<string, unknown>;
}

async function withFetch(
  replies: Response[],
  verify: (sent: SentRequest[]) => Promise<void>,
) {
  const realFetch = globalThis.fetch;
  const sent: SentRequest[] = [];
  globalThis.fetch = async (input, init) => {
    const reply = replies[sent.length];
    assert.ok(reply, `Unexpected fetch to ${input}`);
    sent.push({
      url: String(input),
      method: init?.method,
      headers: new Headers(init?.headers),
      body: JSON.parse(String(init?.body)),
    });
    return reply;
  };
  try {
    await verify(sent);
    assert.equal(sent.length, replies.length, 'All upstream replies were used');
  } finally {
    globalThis.fetch = realFetch;
  }
}

function verifyRequests(sent: SentRequest[], url: URL, count: number) {
  assert.equal(sent.length, count);
  for (const { url: actualURL, method, headers } of sent) {
    assert.equal(actualURL, url.href);
    assert.equal(method, 'POST');
    assert.equal(headers.get('Content-Type'), 'application/json');
  }
}

const readArgs = { path: 'note.md' };
const readResult = 'contents of note.md';
const readCall = { name: 'read_file', args: readArgs, result: readResult };
const userMessage = { role: 'user', content: 'Read my note' } as const;
const options: ChatLoopOptions = {
  messages: [userMessage],
  model: 'model-test',
  systemPrompt: 'Base prompt.',
  executeTool: async (name, args) => {
    assert.equal(name, 'read_file');
    assert.deepEqual(args, readArgs);
    return readResult;
  },
};
const apiKey = 'test-key';

const assistantToolTurn = {
  role: 'assistant',
  content: null,
  tool_calls: [
    { id: 'call_1', function: { name: 'read_file', arguments: '{"path":"note.md"}' } },
    { id: 'call_2', function: { name: 'delete_file', arguments: 'not json' } },
  ],
};
const openAIToolReply = {
  choices: [{ finish_reason: 'tool_calls', message: assistantToolTurn }],
};
const openAITextReply = {
  choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }],
};
const toolRequirements = {
  list_files: [],
  read_file: ['path'],
  write_file: ['path', 'content'],
  edit_file: ['path', 'old_text', 'new_text'],
  delete_file: ['path'],
  search_files: ['query'],
};

async function verifyOpenAI() {
  const executeTool: ChatLoopOptions['executeTool'] = async (name, args) => {
    if (name === 'delete_file') {
      assert.deepEqual(args, {});
      throw new Error('nope');
    }
    return options.executeTool(name, args);
  };
  await withFetch([Response.json(openAIToolReply), Response.json(openAITextReply)], async (sent) => {
    const result = await runOpenAIChat({
      ...options,
      messages: [{ role: 'system', content: 'Extra rules.' }, userMessage],
      apiKey,
      executeTool,
    });

    assert.deepEqual(result, {
      message: 'Done.',
      toolCalls: [readCall, { name: 'delete_file', args: {}, result: 'Error: nope' }],
    });
    verifyRequests(sent, new URL('/v1/chat/completions', 'https://api.openai.com'), 2);
    const firstTurn = [{ role: 'system', content: 'Extra rules.\n\nBase prompt.' }, userMessage];
    assert.deepEqual(sent[0].body.messages, firstTurn);
    assert.deepEqual(sent[1].body.messages, [
      ...firstTurn,
      assistantToolTurn,
      { role: 'tool', tool_call_id: 'call_1', content: readResult },
      { role: 'tool', tool_call_id: 'call_2', content: 'Error: nope' },
    ]);
    for (const { headers, body } of sent) {
      assert.equal(headers.get('Authorization'), `Bearer ${apiKey}`);
      assert.equal(body.model, options.model);
      assert.ok(Array.isArray(body.tools));
      assert.deepEqual(
        body.tools.map(({ type, function: { name, parameters: { required } } }) => [type, name, required]),
        Object.entries(toolRequirements).map(([name, required]) => ['function', name, required]),
      );
    }
  });

  await withFetch(Array.from({ length: 10 }, () => Response.json(openAIToolReply)), async (sent) => {
    const result = await runOpenAIChat({ ...options, apiKey, executeTool });
    assert.equal(result.message, MAX_ITERATIONS_MESSAGE);
    assert.equal(sent.length, 10);
    assert.equal(result.toolCalls.length, 20);
  });
}

async function verifyIpcIterationLimit() {
  const toolReply = {
    choices: [{
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        tool_calls: [{ id: 'call_1', function: { name: 'unknown_tool', arguments: '{}' } }],
      },
    }],
  };
  await withFetch(Array.from({ length: 10 }, () => Response.json(toolReply)), async () => {
    const result = await handleChat({ ...options, provider: 'openai', apiKey });
    assert.equal(
      result.message,
      'Reached maximum tool call iterations. Please try again with a simpler request.',
    );
    assert.equal(result.toolCalls.length, 10);
  });
}

async function verifyCutOffReplies() {
  const executeTool = async () => assert.fail('a cut-off tool call must not run');
  const skipped =
    '[Reply cut off at the length limit, so write_file did not run. Try asking for it in smaller parts.]';
  const args = '{"path":"Long.md","content":"# Lo';
  const openAI = (content: string | null, tool_calls?: unknown[]) =>
    Response.json({ choices: [{ finish_reason: 'length', message: { role: 'assistant', content, tool_calls } }] });
  await withFetch(
    [
      openAI(null, [{ id: 'call_1', function: { name: 'write_file', arguments: args } }]),
      openAI('Half an ans'),
    ],
    async () => {
      const cut = await runOpenAIChat({ ...options, apiKey, executeTool });
      assert.deepEqual(cut, { message: skipped, toolCalls: [] });
      const text = await runOpenAIChat({ ...options, apiKey, executeTool });
      assert.equal(text.message, 'Half an ans\n\n[Reply cut off at the length limit.]');
    },
  );

  const intro = { type: 'text', text: "I'll write that note now." };
  const write = { type: 'tool_use', id: 'toolu_1', name: 'write_file', input: { path: 'Long.md' } };
  await withFetch(
    [
      Response.json({ stop_reason: 'max_tokens', content: [intro, write] }),
      Response.json({ stop_reason: 'model_context_window_exceeded', content: [intro] }),
    ],
    async () => {
      const cut = await runAnthropicChat({ ...options, apiKey, executeTool });
      assert.deepEqual(cut, { message: `${intro.text}\n\n${skipped}`, toolCalls: [] });
      const text = await runAnthropicChat({ ...options, apiKey, executeTool });
      assert.equal(text.message, `${intro.text}\n\n[Reply cut off at the length limit.]`);
    },
  );
}

async function verifyXAI() {
  const url = new URL('/v1/chat/completions', 'https://api.x.ai');
  // Call the actual route with no body key to exercise dispatch and the environment fallback.
  const previous = process.env.XAI_API_KEY;
  process.env.XAI_API_KEY = apiKey;
  try {
    await withFetch([Response.json(openAITextReply)], async (sent) => {
      const response = await POST(new Request('http://localhost/api/chat', {
        method: 'POST',
        body: JSON.stringify({ provider: 'xai', model: options.model, messages: options.messages }),
      }));
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { message: 'Done.', toolCalls: [] });
      verifyRequests(sent, url, 1);
      assert.equal(sent[0].headers.get('Authorization'), `Bearer ${apiKey}`);
    });
  } finally {
    if (previous === undefined) delete process.env.XAI_API_KEY;
    else process.env.XAI_API_KEY = previous;
  }

  await withFetch([Response.json({ error: 'Bad request' }, { status: 400 })], async (sent) => {
    await assert.rejects(runXAIChat({ ...options, apiKey }), {
      message: 'xAI request failed (400). Bad request.',
    });
    verifyRequests(sent, url, 1);
  });
}

async function verifyOllama() {
  const base = 'http://localhost:11434';
  await withFetch([
    Response.json({ error: 'model does not support tools' }, { status: 400 }),
    Response.json({ message: { role: 'assistant', content: 'Retried.' } }),
  ], async (sent) => {
    assert.deepEqual(await runOllamaChat({ ...options, endpoint: base }), {
      message: 'Retried.', toolCalls: [],
    });
    verifyRequests(sent, new URL('/api/chat', base), 2);
    const { tools, ...firstBody } = sent[0].body;
    assert.ok(Array.isArray(tools) && tools.length > 0);
    assert.equal(firstBody.stream, false);
    assert.deepEqual(sent[1].body, firstBody);
  });
}

async function verifyOllamaEndpointPrecedence() {
  const previous = process.env.OLLAMA_ENDPOINT;
  const request = { messages: options.messages, model: options.model, provider: 'ollama' } as const;
  const cases = [
    {
      name: 'configured endpoint wins over environment',
      configured: ' https://configured.example.test/ollama/// ',
      env: 'https://env.example.test',
      expected: 'https://configured.example.test/ollama/api/chat',
    },
    {
      name: 'environment wins over default',
      configured: undefined,
      env: ' https://env.example.test/ollama/// ',
      expected: 'https://env.example.test/ollama/api/chat',
    },
    {
      name: 'blank configuration uses environment',
      configured: '   ',
      env: 'https://env.example.test/',
      expected: 'https://env.example.test/api/chat',
    },
    {
      name: 'unset environment uses localhost default',
      configured: undefined,
      env: undefined,
      expected: new URL('/api/chat', 'http://localhost:11434').href,
    },
  ];

  try {
    for (const { name, configured, env, expected } of cases) {
      if (env === undefined) delete process.env.OLLAMA_ENDPOINT;
      else process.env.OLLAMA_ENDPOINT = env;

      const body = { ...request, ollamaEndpoint: configured };
      const reply = { message: { role: 'assistant', content: 'Pong.' } };
      await withFetch([Response.json(reply), Response.json(reply)], async (sent) => {
        assert.equal((await handleChat(body)).message, 'Pong.');
        const response = await POST(new Request('http://localhost/api/chat', {
          method: 'POST',
          body: JSON.stringify(body),
        }));
        assert.equal(response.status, 200);
        assert.equal((await response.json()).message, 'Pong.');
        assert.deepEqual(sent.map(({ url }) => url), [expected, expected], name);
      });
    }
  } finally {
    if (previous === undefined) delete process.env.OLLAMA_ENDPOINT;
    else process.env.OLLAMA_ENDPOINT = previous;
  }
}

async function verifyAnthropic() {
  const blocks = [
    { type: 'text', text: 'Reading.' },
    { type: 'tool_use', id: 'toolu_1', name: 'read_file', input: readArgs },
  ];
  await withFetch([
    Response.json({ stop_reason: 'tool_use', content: blocks }),
    Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done.' }] }),
  ], async (sent) => {
    assert.deepEqual(await runAnthropicChat({ ...options, apiKey }), {
      message: 'Done.', toolCalls: [readCall],
    });
    verifyRequests(sent, new URL('/v1/messages', 'https://api.anthropic.com'), 2);
    assert.equal(sent[0].headers.get('x-api-key'), apiKey);
    assert.deepEqual(sent[0].body.messages, [userMessage]);
    assert.deepEqual(sent[1].body.messages, [
      userMessage,
      { role: 'assistant', content: blocks },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: readResult }] },
    ]);
  });
}

async function verifyGemini() {
  const parts = [{ functionCall: { name: 'read_file', args: readArgs } }];
  await withFetch([
    Response.json({ candidates: [{ content: { parts } }] }),
    Response.json({ candidates: [{ content: { parts: [{ thought: true, text: 'Private.' }, { text: 'Done.' }] } }] }),
  ], async (sent) => {
    assert.deepEqual(await runGoogleChat({ ...options, apiKey }), {
      message: 'Done.', toolCalls: [readCall],
    });
    verifyRequests(sent, new URL(`/v1beta/models/${options.model}:generateContent`, 'https://generativelanguage.googleapis.com'), 2);
    assert.equal(sent[0].headers.get('x-goog-api-key'), apiKey);
    const firstTurn = [{ role: 'user', parts: [{ text: userMessage.content }] }];
    assert.deepEqual(sent[0].body.contents, firstTurn);
    assert.deepEqual(sent[1].body.contents, [
      ...firstTurn,
      { role: 'model', parts },
      { role: 'user', parts: [{ functionResponse: { name: 'read_file', response: { result: readResult } } }] },
    ]);
  });
}

function toolReply(calls: Array<Pick<ToolCallRecord, 'name' | 'args'>>) {
  return Response.json({
    choices: [{
      finish_reason: 'tool_calls',
      message: {
        role: 'assistant',
        tool_calls: calls.map(({ name, args }, index) => ({
          id: `call_${index}`,
          function: { name, arguments: JSON.stringify(args) },
        })),
      },
    }],
  });
}

async function verifyVaultTools() {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-chat-tools-'));
  const vaultRoot = path.join(temp, 'vault');
  const outside = path.join(temp, 'outside.md');
  const previousRouteRoot = process.env.TRACES_VAULT_DIR;
  const previousIpcRoot = getVaultRoot();
  const request = { messages: options.messages, model: options.model, provider: 'openai', apiKey } as const;
  const routeChat = () => POST(new Request('http://localhost/api/chat', {
    method: 'POST',
    body: JSON.stringify(request),
  }));

  try {
    await fs.mkdir(vaultRoot);
    await fs.writeFile(outside, 'Outside the vault');
    await fs.symlink(outside, path.join(vaultRoot, 'outside-link.md'));
    process.env.TRACES_VAULT_DIR = vaultRoot;
    setVaultRoot(vaultRoot);

    const calls: ToolCallRecord[] = [
      {
        name: 'write_file',
        args: { path: 'notes/note.md', content: 'Cat cat Cat' },
        result: 'File written: notes/note.md',
      },
      { name: 'list_files', args: {}, result: '["notes/note.md"]' },
      {
        name: 'edit_file',
        args: { path: 'notes/note.md', old_text: '', new_text: 'dog' },
        result: 'Error: old_text is required',
      },
      {
        name: 'edit_file',
        args: { path: 'notes/note.md', old_text: 'CAT', new_text: 'dog' },
        result: 'Error: Could not find the specified text in notes/note.md',
      },
      {
        name: 'edit_file',
        args: { path: 'notes/note.md', old_text: 'Cat', new_text: '$&' },
        result: 'File edited: notes/note.md',
      },
      { name: 'read_file', args: { path: 'notes/note.md' }, result: '$& cat $&' },
      { name: 'search_files', args: { query: ' cAt ' }, result: '["notes/note.md"]' },
      { name: 'search_files', args: { query: 'dog' }, result: '[]' },
      { name: 'search_files', args: { query: ' ' }, result: 'Error: query is required' },
      {
        name: 'read_file',
        args: { path: '../outside.md' },
        result: 'Error: Path traversal blocked: ../outside.md',
      },
      {
        name: 'edit_file',
        args: { path: 'outside-link.md', old_text: 'Outside', new_text: 'Changed' },
        result: 'Error: Path traversal blocked: outside-link.md',
      },
      { name: 'delete_file', args: { path: 'notes/note.md' }, result: 'File deleted: notes/note.md' },
      {
        name: 'write_file',
        args: { path: 'Guide.MD', content: 'Mixed case' },
        result: 'File written: Guide.MD',
      },
      { name: 'list_files', args: {}, result: '["Guide.MD"]' },
      { name: 'search_files', args: { query: 'Mixed' }, result: '["Guide.MD"]' },
    ];
    const expected = { message: 'Done.', toolCalls: calls };

    await withFetch([toolReply(calls), Response.json(openAITextReply)], async () => {
      assert.deepEqual(await handleChat(request), expected);
    });
    await fs.unlink(path.join(vaultRoot, 'Guide.MD'));
    await withFetch([toolReply(calls), Response.json(openAITextReply)], async () => {
      const response = await routeChat();
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), expected);
    });
    const search = await realtimeTool(new Request('http://localhost/api/realtime/tool', {
      method: 'POST',
      body: JSON.stringify({ toolName: 'search_files', args: { query: 'mixed' } }),
    }));
    assert.deepEqual(await search.json(), { result: '["Guide.MD"]' });
    assert.equal(await fs.readFile(outside, 'utf8'), 'Outside the vault');

    // Change the link after the edit read so the write must check it again.
    const inside = await fs.realpath(vaultRoot);
    const note = path.join(inside, 'target.md');
    const link = path.join(vaultRoot, 'edit-link.md');
    await fs.writeFile(note, 'Original');
    await fs.symlink(note, link);
    const readFile = fs.readFile;
    const readThenMoveLink = mock.method(fs, 'readFile', async (...args: Parameters<typeof readFile>) => {
      const content = await readFile(...args);
      if (args[0] === note) {
        await fs.unlink(link);
        await fs.symlink(outside, link);
      }
      return content;
    });
    try {
      const edit = { name: 'edit_file', args: { path: 'edit-link.md', old_text: 'Original', new_text: 'Changed' } };
      await withFetch([toolReply([edit]), Response.json(openAITextReply)], async () => {
        const response = await routeChat();
        assert.equal(response.status, 200);
        assert.deepEqual((await response.json()).toolCalls, [
          { ...edit, result: 'Error: Path traversal blocked: edit-link.md' },
        ]);
      });
    } finally {
      readThenMoveLink.mock.restore();
    }
    assert.equal(await fs.readFile(note, 'utf8'), 'Original');
    assert.equal(await fs.readFile(outside, 'utf8'), 'Outside the vault');
  } finally {
    if (previousRouteRoot === undefined) delete process.env.TRACES_VAULT_DIR;
    else process.env.TRACES_VAULT_DIR = previousRouteRoot;
    if (previousIpcRoot) setVaultRoot(previousIpcRoot);
    await fs.rm(temp, { recursive: true, force: true });
  }
}

async function main() {
  await verifyOpenAI();
  await verifyIpcIterationLimit();
  await verifyCutOffReplies();
  await verifyXAI();
  await verifyOllama();
  await verifyOllamaEndpointPrecedence();
  await verifyAnthropic();
  await verifyGemini();
  await verifyVaultTools();
  console.log('chat-providers verification passed');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
