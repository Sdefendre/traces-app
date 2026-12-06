/**
 * Drives the shared provider chat loop (shared/chat-providers.ts) with a fake
 * fetch and a fake executeTool. Both the Electron IPC handler and the Next
 * route call this loop, so one test covers the tool loop for both paths.
 */
import assert from 'node:assert/strict';
import { runOpenAIChat, toolsForOpenAI, type ExecuteTool } from '../shared/chat-providers';

interface SentBody {
  model: string;
  messages: Array<{ role: string; content?: string | null; tool_call_id?: string }>;
  tools: unknown;
}

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function toolCallTurn(): unknown {
  return {
    choices: [
      {
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [
            { id: 'call_1', function: { name: 'read_file', arguments: '{"path":"note.md"}' } },
            { id: 'call_2', function: { name: 'delete_file', arguments: 'not json' } },
          ],
        },
      },
    ],
  };
}

async function main() {
  const realFetch = globalThis.fetch;
  const sent: Array<{ url: string; auth: string | null; body: SentBody }> = [];
  const replies: unknown[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    sent.push({ url: String(input), auth: headers.get('Authorization'), body: JSON.parse(String(init?.body)) });
    return jsonResponse(replies.shift());
  }) as typeof fetch;

  const executed: Array<{ name: string; args: Record<string, string> }> = [];
  const executeTool: ExecuteTool = async (name, args) => {
    executed.push({ name, args });
    if (name === 'delete_file') throw new Error('nope');
    return `contents of ${args.path}`;
  };

  try {
    // 1. One tool turn, then a final answer.
    replies.push(toolCallTurn(), {
      choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'Done.' } }],
    });
    const result = await runOpenAIChat({
      messages: [
        { role: 'system', content: 'Extra rules.' },
        { role: 'user', content: 'Read my note' },
      ],
      model: 'gpt-test',
      apiKey: 'sk-test',
      systemPrompt: 'Base prompt.',
      executeTool,
      maxIterationsMessage: 'max reached',
    });

    assert.equal(result.message, 'Done.');
    assert.deepEqual(result.toolCalls, [
      { name: 'read_file', args: { path: 'note.md' }, result: 'contents of note.md' },
      { name: 'delete_file', args: {}, result: 'Error: nope' },
    ]);
    assert.deepEqual(executed, [
      { name: 'read_file', args: { path: 'note.md' } },
      { name: 'delete_file', args: {} },
    ]);

    assert.equal(sent.length, 2);
    assert.ok(sent[0].url.includes('api.openai.com') && sent[0].url.endsWith('/v1/chat/completions'));
    assert.equal(sent[0].auth, 'Bearer sk-test');
    assert.equal(sent[0].body.model, 'gpt-test');
    assert.deepEqual(sent[0].body.tools, toolsForOpenAI());
    assert.deepEqual(sent[0].body.messages[0], { role: 'system', content: 'Extra rules.\n\nBase prompt.' });
    // Second request carries the assistant tool call and both tool results.
    const followUp = sent[1].body.messages;
    assert.deepEqual(
      followUp.slice(-2).map((m) => [m.role, m.tool_call_id, m.content]),
      [
        ['tool', 'call_1', 'contents of note.md'],
        ['tool', 'call_2', 'Error: nope'],
      ],
    );

    // 2. A model that never stops calling tools ends with the caller's message.
    sent.length = 0;
    executed.length = 0;
    for (let i = 0; i < 10; i++) replies.push(toolCallTurn());
    const capped = await runOpenAIChat({
      messages: [{ role: 'user', content: 'loop' }],
      model: 'gpt-test',
      apiKey: 'sk-test',
      systemPrompt: 'Base prompt.',
      executeTool,
      maxIterationsMessage: 'max reached',
    });
    assert.equal(capped.message, 'max reached');
    assert.equal(sent.length, 10);
    assert.equal(capped.toolCalls.length, 20);
  } finally {
    globalThis.fetch = realFetch;
  }

  console.log('chat-providers verification passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
