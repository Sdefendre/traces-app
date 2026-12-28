/** Regressions for note naming, wiki links, preview, vault listing, chat history, and voice tools. */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { buildByoPrompt, buildChatArgs, extractAssistantText } from '../shared/byo-agents';
import { sanitizeNoteName } from '../shared/paths';
import { getCategoryColor } from '../shared/vault-categories';
import { listFiles, listFolders, setVaultRoot } from '../main/ipc/file-system';
import { parseNote, parseVault } from '../main/ipc/vault-parser';
import { createVoiceToolBatch, noteResponseDone, noteToolFinished, noteToolStarted } from '../src/hooks/voice-tool-batch';
import { extractTitle, pendingTitle } from '../src/lib/note-title';
import { parseWikiLink } from '../src/lib/wiki-link';
import { matchNotePaths } from '../src/lib/webmcp-notes';
import { resolveWikiLink, resolveWikiLinkTarget, newNoteForLink, wikiLinkSearchName } from '../src/lib/wiki-links';
import { toRequestMessages } from '../src/stores/chat-store';
import { createEditorStore } from '../src/stores/create-editor-store';

function verifyAgents() {
  const args = buildChatArgs({ id: 'codex', prompt: 'hello', vaultRoot: '/tmp/vault' });
  assert.ok(!args.includes('--ask-for-approval'), 'codex exec rejects --ask-for-approval');
  assert.ok(args.includes('--skip-git-repo-check'), 'vaults are usually not git repos');
  assert.ok(args.includes('approval_policy=never'));

  const prompt = buildByoPrompt({ systemPrompt: '- Be brief', messages: [] });
  assert.ok(!prompt.startsWith('-'), 'a prompt starting with "-" is parsed as a CLI flag');

  const plain = 'See:\n\n[[Note]]\n\n{"text":"sample"}\n\nDone.';
  assert.equal(extractAssistantText(plain), plain, 'plain replies stay intact');
  assert.equal(extractAssistantText('starting up\n{"text":"a"}\n{"result":"b"}\n{"type":"end"}'), 'b');
}

function verifyNames() {
  assert.equal(sanitizeNoteName('.env setup'), 'env setup');
  assert.equal(sanitizeNoteName('/.foo'), 'foo');
  assert.equal(sanitizeNoteName('...'), '');
  assert.equal(sanitizeNoteName('v1.2 notes'), 'v1.2 notes');

  assert.equal(extractTitle('# Title\n\nbody'), 'Title');
  assert.equal(extractTitle('# \n\nbody'), null, 'an empty heading must not take its title from the body');
  assert.equal(extractTitle('```\n# comment\n```\n# Real'), 'Real');

  assert.match(getCategoryColor('constructor'), /^#[0-9a-f]{6}$/);
}

async function verifyHeadingRenames() {
  let disk = '# Monday';
  const store = createEditorStore({
    readFile: async () => disk,
    writeFile: async (_, content) => { disk = content; },
  });
  const { openFile, setTabContent, getActiveTab, saveTab, reloadTab, renameTab } = store.getState();
  await openFile('Journal.md');
  const id = getActiveTab()!.id;
  const pending = () => pendingTitle(getActiveTab()!);
  setTabContent(id, '# Monday\nBody');
  assert.equal(pending(), null, 'body edits preserve a custom filename');

  setTabContent(id, '# Tuesday');
  await saveTab(id);
  await reloadTab('Journal.md');
  const firstTitle = pending();
  assert.equal(firstTitle, 'Tuesday', 'an autosave notification must not consume the heading edit');
  await openFile('Other.md');
  await openFile('Journal.md');
  setTabContent(id, '# Wednesday');
  renameTab('Journal.md', 'Tuesday.md', firstTitle);
  assert.equal(getActiveTab()!.path, 'Tuesday.md');
  assert.equal(pending(), 'Wednesday', 'finishing the first rename must leave the next edit pending');
  renameTab('Tuesday.md', 'Wednesday.md', 'Wednesday');
  assert.equal(pending(), null);

  setTabContent(id, '# Thursday');
  renameTab('Wednesday.md', 'Custom.md');
  setTabContent(id, '# Thursday\nBody');
  assert.equal(pending(), null, 'a later sidebar rename wins even after a body edit');
  setTabContent(id, '# Friday');
  assert.equal(pending(), 'Friday', 'a new heading edit can rename the file again');
  await saveTab(id);
  disk = '# External edit';
  await reloadTab('Custom.md');
  assert.equal(pending(), null, 'an external edit must not trigger a rename');
}

async function verifyLinks() {
  const files = ['Note.md', 'C#.md', 'A#B.md', 'A.md', 'Source.md'];
  assert.equal(resolveWikiLink(files, 'Note#Heading'), 'Note.md');
  assert.equal(resolveWikiLink(files, 'Note#a/b|label'), 'Note.md');
  assert.equal(resolveWikiLink(files, 'C#'), 'C#.md');
  assert.equal(resolveWikiLink(files, 'A#B'), 'A#B.md', 'an exact name wins over a heading');
  assert.equal(newNoteForLink('Missing#Heading', null)?.title, 'Missing');
  const duplicates = ['left/Note.md', 'right/Note.md', 'left/A#B.md', 'right/A#B.md', 'A.md'];
  for (const [target, expected] of [['Note#Heading|label', 'Note'], ['./Note.md#Heading', 'Note'], ['A#B', 'A#B']]) {
    const resolution = resolveWikiLinkTarget(duplicates, target);
    const query = wikiLinkSearchName(resolution);
    assert.equal(query, expected);
    assert.deepEqual(matchNotePaths(duplicates, query).map((file) => file.path), resolution.candidates);
  }
  assert.deepEqual(parseWikiLink('Note\\|label'), { target: 'Note', display: 'label' });

  const source = '[[Note#Heading]] [[C#]] [[A#B]]';
  const graph = await parseVault('unused', files, new Map(files.map((f) => [f, f === 'Source.md' ? source : ''])));
  assert.deepEqual(
    graph.edges.filter((e) => e.type === 'wiki-link').map((e) => e.target),
    ['Note.md', 'C#.md', 'A#B.md'],
    'the graph links the same notes as the editor',
  );

  const ambiguous = ['a/A#B.md', 'b/A#B.md', 'A.md', 'Src.md'];
  const ambGraph = await parseVault(
    'unused',
    ambiguous,
    new Map(ambiguous.map((f) => [f, f === 'Src.md' ? '[[A#B]]' : ''])),
  );
  assert.deepEqual(
    ambGraph.edges.filter((e) => e.type === 'wiki-link').map((e) => e.target),
    [],
    'an ambiguous A#B link must not fall back to A',
  );

  const targets = (text: string) => parseNote(text).targets;
  assert.deepEqual(targets('| [[Note\\|label]] |'), ['Note']);
  assert.deepEqual(targets('stray ` tick\n\n[[One]]\n\nanother ` tick'), ['One']);
  assert.deepEqual(targets('```inline```\n[[Two]]'), ['Two']);
  assert.deepEqual(targets('```\r\n[[No]]\r\n```\r\n[[Three]]'), ['Three'], 'CRLF fences close');
  assert.deepEqual(targets('```\n```\n[[Four]]\n```\n[[No]]\n```'), ['Four'], 'empty fences close');
  assert.deepEqual(targets('`[[No]]` ``a ` [[No]]`` [[Five]]'), ['Five']);
  assert.deepEqual(targets('```\n[[No]]'), [], 'an unclosed fence runs to the end');
}

async function verifyListing() {
  // Permission bits do not stop root or Windows from reading.
  const canLock = process.platform !== 'win32' && process.getuid?.() !== 0;
  const vault = await fs.mkdtemp(path.join(os.tmpdir(), 'traces-locked-'));
  const locked = path.join(vault, 'Locked');
  try {
    await fs.mkdir(locked);
    await fs.writeFile(path.join(vault, 'Open.md'), '');
    if (canLock) await fs.chmod(locked, 0);
    setVaultRoot(vault);
    assert.deepEqual(await listFiles(), ['Open.md'], 'a locked folder must not hide the vault');
    assert.deepEqual(await listFolders(), ['Locked']);
    setVaultRoot(path.join(vault, 'missing'));
    await assert.rejects(listFiles(), 'a missing vault is still an error');
  } finally {
    await fs.chmod(locked, 0o700);
    await fs.rm(vault, { recursive: true, force: true });
  }
}

function verifyChat() {
  assert.deepEqual(
    toRequestMessages([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: '', toolCalls: [], source: 'voice' },
    ]),
    [{ role: 'user', content: 'hi' }],
  );

  const batch = createVoiceToolBatch();
  let sent = 0;
  const send = () => { sent += 1; };
  noteResponseDone(batch, send); // spoken reply, no tools
  noteToolStarted(batch);
  noteToolFinished(batch, send);
  assert.equal(sent, 0, 'the follow-up waits for the current reply to finish');
  noteResponseDone(batch, send);
  assert.equal(sent, 1);
}

async function verifyPreview() {
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const id = specifier.startsWith('@/') ? path.join(__dirname, '../src', specifier.slice(2)) : specifier;
      return nextResolve(id, context);
    },
  });
  try {
    const { renderMarkdown } = await import('../src/components/editor/MarkdownPreview');
    const render = (text: string) => renderMarkdown(text, () => true);
    assert.equal(
      render('**`a*b`** and `[[No]]`'),
      '<p class="md-p"><strong><code class="md-inline-code">a*b</code></strong> and <code class="md-inline-code">[[No]]</code></p>',
    );
    assert.match(render('3. three\n4. four'), /<ol class="md-list" start="3">/);
    assert.match(render('1. one'), /<ol class="md-list"><li>/);
    assert.equal(render('<code-0> `x`').includes('&lt;code-0&gt;'), true, 'user text cannot forge a token');
    assert.match(render('**[[Note|label]]**'), /<strong><a class="md-wiki-link" data-wiki-target="Note"/);
  } finally {
    hooks.deregister();
  }
}

async function main() {
  verifyAgents();
  verifyNames();
  await verifyHeadingRenames();
  await verifyLinks();
  await verifyListing();
  verifyChat();
  await verifyPreview();
  console.log('bug-sweep verification passed');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
