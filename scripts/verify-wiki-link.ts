/**
 * Wiki-link aliases must resolve to the note name, not the display label.
 * Preview and click-to-open share this helper so [[Note|label]] works.
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { parseVault } from '../main/ipc/vault-parser';
import { parseWikiLink, applyWikiLinks } from '../src/lib/wiki-link';
import { matchNotePaths, resolveNotePath } from '../src/lib/webmcp-notes';
import {
  newNoteForLink,
  resolveWikiLink as resolveWikiLinkPath,
  resolveWikiLinkTarget,
} from '../src/lib/wiki-links';

function repoRoot(start: string): string {
  let dir = start;
  while (true) {
    if (existsSync(path.join(dir, 'package.json')) && existsSync(path.join(dir, 'src'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) throw new Error('Could not find the traces-app repo root');
    dir = parent;
  }
}

const root = repoRoot(__dirname);

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function resolveWikiLink(files: string[], raw: string) {
  const { target } = parseWikiLink(raw);
  return resolveNotePath(files, target);
}

assert.deepEqual(parseWikiLink('Architecture'), {
  target: 'Architecture',
  display: 'Architecture',
});
assert.deepEqual(parseWikiLink('Architecture|the architecture'), {
  target: 'Architecture',
  display: 'the architecture',
});
assert.deepEqual(parseWikiLink('  Foo | Bar  '), {
  target: 'Foo',
  display: 'Bar',
});
assert.deepEqual(parseWikiLink('Foo|'), {
  target: 'Foo',
  display: 'Foo',
});

const files = ['Memory/Architecture.md', 'Projects/Traces.md'];
assert.equal(
  resolveWikiLink(files, 'Architecture|the architecture').path,
  'Memory/Architecture.md'
);
assert.equal(resolveWikiLink(files, 'Traces').path, 'Projects/Traces.md');
assert.equal(resolveWikiLink(files, 'Projects/Traces.md').path, 'Projects/Traces.md');

const aliased = applyWikiLinks('See [[Architecture|the architecture]].', escapeAttr);
assert.match(aliased, /data-wiki-target="Architecture"/);
assert.match(aliased, />the architecture<\/a>/);
assert.equal(aliased.includes('Architecture|the architecture'), false);

const quoted = applyWikiLinks('[[Note "one"|label]]', escapeAttr);
assert.match(quoted, /data-wiki-target="Note &quot;one&quot;"/);

// resolveWikiLink (src/lib/wiki-links.ts) is what the editor click handler and the
// preview use. It must honour aliases, be case-insensitive, and never return a
// duplicate-creating null when the name is merely ambiguous.
assert.equal(resolveWikiLinkPath(files, 'Architecture|the architecture'), 'Memory/Architecture.md');
assert.equal(resolveWikiLinkPath(files, 'architecture'), 'Memory/Architecture.md');
assert.equal(resolveWikiLinkPath(files, 'Projects/Traces.md'), 'Projects/Traces.md');
assert.equal(resolveWikiLinkPath(files, 'Missing Note'), null);
assert.equal(resolveWikiLinkPath(files, '   '), null);
const ambiguous = ['A/Index.md', 'B/Index.md'];
assert.equal(
  resolveWikiLinkPath(ambiguous, 'Index'),
  'A/Index.md',
  'Ambiguous names open the first candidate instead of creating a third note'
);

// Disambiguated folder/note paths must resolve exact path (with or without .md, case-insensitively)
// and must NOT fall back to bare basename matching when the requested folder does not exist.
const disambigFiles = ['Projects/Overview.md', 'Concepts/Overview.md', 'Projects/Unique.md'];
assert.deepEqual(resolveNotePath(disambigFiles, 'Projects/Overview'), {
  path: 'Projects/Overview.md',
  candidates: ['Projects/Overview.md'],
});
assert.deepEqual(resolveNotePath(disambigFiles, 'Concepts/Overview'), {
  path: 'Concepts/Overview.md',
  candidates: ['Concepts/Overview.md'],
});
assert.deepEqual(resolveNotePath(disambigFiles, './concepts/overview'), {
  path: 'Concepts/Overview.md',
  candidates: ['Concepts/Overview.md'],
});
assert.deepEqual(resolveNotePath(disambigFiles, 'Projects\\Overview.md'), {
  path: 'Projects/Overview.md',
  candidates: ['Projects/Overview.md'],
});
assert.deepEqual(resolveNotePath(disambigFiles, 'WrongFolder/Unique'), {
  path: null,
  candidates: [],
});
assert.equal(
  resolveWikiLinkPath(disambigFiles, 'Projects/Overview|Proj Overview'),
  'Projects/Overview.md'
);
assert.equal(
  resolveWikiLinkPath(disambigFiles, 'WrongFolder/Unique'),
  null,
  'Explicit folder path with non-existent folder must not fall back to bare basename'
);

// Clicking a missing link creates a note. The link must then open that note, not stay
// unresolved and fail with "already exists" on the next click.
const created: [link: string, path: string, title: string][] = [
  ['Missing Note', 'Daily/Missing Note.md', 'Missing Note'],
  ['./Missing|label', 'Daily/Missing.md', 'Missing'],
  ['What next?', 'Daily/What next.md', 'What next'],
  ['Re: Meeting|the meeting', 'Daily/Re Meeting.md', 'Re Meeting'],
  ['Projects/Plan', 'Projects/Plan.md', 'Plan'],
  ['Projects/Plan.md#Goals', 'Projects/Plan.md', 'Plan'],
  ['Bad:/name?|alias text', 'Bad/name.md', 'name'],
  ['../../Outside', 'Daily/Outside.md', 'Outside'],
];
for (const [link, notePath, title] of created) {
  assert.equal(resolveWikiLinkPath(['Daily/Today.md'], link), null);
  assert.deepEqual(newNoteForLink(link, 'Daily/Today.md'), { path: notePath, title });
  assert.equal(resolveWikiLinkPath(['Daily/Today.md', notePath], link), notePath, link);
}
assert.equal(newNoteForLink('***', null), null, 'a title made only of illegal characters is rejected');
assert.equal(newNoteForLink('Projects/???', null), null);
assert.equal(
  resolveWikiLinkPath(['What next.md', 'What next?.md'], 'What next?'),
  'What next?.md',
  'a note with the literal name wins'
);

// macOS apps save accented names decomposed (NFD); links and searches are typed composed (NFC).
const decomposed = ['Memory/Café.md'.normalize('NFD'), 'Résumé.md'.normalize('NFD')];
const composed = decomposed.map((file) => file.normalize('NFC'));
assert.notDeepEqual(decomposed, composed);
for (const [files, form] of [[decomposed, 'NFC'], [composed, 'NFD']] as const) {
  assert.equal(resolveWikiLinkPath(files, 'café'.normalize(form)), files[0]);
  assert.equal(resolveWikiLinkPath(files, 'Memory/Café'.normalize(form)), files[0]);
  assert.equal(resolveWikiLinkPath(files, './Résumé.md'.normalize(form)), files[1]);
  assert.deepEqual(matchNotePaths(files, 'CAFÉ'.normalize(form)).map((file) => file.path), [files[0]]);
}
assert.equal(resolveWikiLinkPath(decomposed, 'Cafe'), null, 'an accent still tells two names apart');

const previewSource = readFileSync(
  path.join(root, 'src/components/editor/MarkdownPreview.tsx'),
  'utf8'
);
assert.match(
  previewSource,
  /parseWikiLink/,
  'Preview must use parseWikiLink so aliases do not become the click target'
);
assert.match(
  previewSource,
  /is-unresolved/,
  'Preview must mark links to missing notes so users can tell them apart'
);

const editorSource = readFileSync(
  path.join(root, 'src/components/editor/EditorPanel.tsx'),
  'utf8'
);
assert.match(
  editorSource,
  /resolveWikiLink/,
  'Editor wiki-link clicks must resolve through the shared helper'
);
assert.match(
  editorSource,
  /newNoteForLink/,
  'Editor must sanitize the link target before creating a missing note'
);

const widgetSource = readFileSync(
  path.join(root, 'src/components/editor/extensions/wikiLink.ts'),
  'utf8'
);
assert.match(widgetSource, /is-unresolved/, 'Editor widget must mark unresolved links');

async function verifyRootDuplicates() {
  const paths = ['Index.md', 'Projects/Index.md', 'Unique.md'];
  for (const ordered of [paths, [...paths].reverse()]) {
    const candidates = ordered.filter((file) => file.endsWith('Index.md'));
    assert.deepEqual(resolveNotePath(ordered, 'index'), { path: null, candidates });
    assert.deepEqual(resolveWikiLinkTarget(ordered, 'Index|overview'), { path: null, candidates });
    assert.deepEqual(resolveNotePath(ordered, '/Index'), { path: 'Index.md', candidates: ['Index.md'] });
    assert.equal(resolveWikiLinkTarget(ordered, 'Index.md').path, 'Index.md');
    assert.equal(resolveWikiLinkTarget(ordered, './Index').path, 'Index.md');
    assert.equal(resolveWikiLinkTarget(ordered, 'Projects/Index').path, 'Projects/Index.md');
    assert.equal(resolveWikiLinkTarget(ordered, 'Unique').path, 'Unique.md');
  }

  const notes = new Map([
    ['Index.md', ''],
    ['Projects/Index.md', ''],
    ['Ambiguous.md', '[[index|overview]]'],
    ['Root.md', '[[./Index]]'],
    ['Explicit.md', '[[Index.md]]'],
    ['Nested.md', '[[Projects/Index]]'],
  ]);
  const graph = await parseVault('unused', [...notes.keys()], notes);
  assert.deepEqual(
    graph.edges.filter((edge) => edge.type === 'wiki-link').map(({ source, target }) => [source, target]),
    [['Root.md', 'Index.md'], ['Explicit.md', 'Index.md'], ['Nested.md', 'Projects/Index.md']],
    'only explicit references may choose among duplicate names',
  );
}

async function verifyAccentedGraph() {
  for (const file of [...decomposed, ...composed]) {
    const name = file.replace(/\.md$/, '');
    for (const target of [name.normalize('NFC'), name.normalize('NFD')]) {
      const notes = new Map([[file, ''], ['Source.md', `[[${target}]]`]]);
      const graph = await parseVault('unused', [...notes.keys()], notes);
      assert.deepEqual(
        graph.edges.filter((edge) => edge.type === 'wiki-link').map((edge) => edge.target),
        [file],
      );
    }
  }
}

const nestedOnly = ['Projects/Index.md', 'Alpha.md'];
const withRoot = [...nestedOnly, 'Index.md'];
const prefixedCases = [
  { target: './Index', files: nestedOnly, expected: 'Projects/Index.md' },
  { target: './Index', files: withRoot, expected: 'Index.md' },
  { target: './Index', files: [...ambiguous, 'Alpha.md'], expected: null },
  { target: '/Index', files: withRoot, expected: 'Index.md' },
  { target: '\\Index', files: withRoot, expected: 'Index.md' },
];

async function verifyCreatedLinksInGraph() {
  // ./ and .md still choose the root note once the name has been cleaned up.
  const sameName = ['What next.md', 'Daily/What next.md'];
  for (const link of ['./What next?', '/What next?', 'What next?.md', './What next?#Goals']) {
    assert.equal(resolveWikiLinkTarget(sameName, link).path, 'What next.md', link);
    const notes = new Map([['Today.md', `[[${link}]]`], ...sameName.map((file): [string, string] => [file, ''])]);
    const graph = await parseVault('unused', [...notes.keys()], notes);
    assert.deepEqual(
      graph.edges.filter((edge) => edge.type === 'wiki-link').map((edge) => edge.target),
      ['What next.md'],
      `the graph links ${link} to the root note`,
    );
  }
  assert.deepEqual(resolveWikiLinkTarget(sameName, 'What next?'), { path: null, candidates: sameName });

  for (const [link, notePath] of created) {
    const notes = new Map([['Daily/Today.md', `[[${link}]]`], [notePath, '']]);
    const graph = await parseVault('unused', [...notes.keys()], notes);
    assert.deepEqual(
      graph.edges.filter((edge) => edge.type === 'wiki-link').map((edge) => edge.target),
      [notePath],
      `the graph links ${link} to the note it created`,
    );
  }
}

async function verifyPrefixedLinks() {
  for (const { target, files, expected } of prefixedCases) {
    assert.deepEqual(resolveWikiLinkTarget(files, target), {
      path: expected,
      candidates: expected ? [expected] : ambiguous,
    });
    const notes = new Map(files.map((file) => [file, file === 'Alpha.md' ? `[[${target}]]` : '']));
    const graph = await parseVault('unused', files, notes);
    assert.deepEqual(
      graph.edges.filter((edge) => edge.type === 'wiki-link').map((edge) => edge.target),
      expected ? [expected] : [],
    );
  }

  assert.deepEqual(matchNotePaths(ambiguous, 'Index').map((file) => file.path), ambiguous);
  assert.deepEqual(resolveWikiLinkTarget(nestedOnly, './Other/Index'), { path: null, candidates: [] });
}

async function verifyOpenNote() {
  // Load the real renderer stores and registered tool in Node, without an Electron bridge.
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const id = specifier.startsWith('@/') ? path.join(__dirname, '../src', specifier.slice(2)) : specifier;
      return nextResolve(id, context);
    },
  });
  const tools = new Map<string, WebMCP.ModelContextTool>();
  const modelContext = { registerTool: (tool: WebMCP.ModelContextTool) => tools.set(tool.name, tool) };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { modelContext } });
  let unregister: (() => void) | undefined;
  try {
    const { registerTracesAppWebMcp } = await import('../src/lib/webmcp');
    const { useVaultStore } = await import('../src/stores/vault-store');
    const { useEditorStore } = await import('../src/stores/editor-store');
    unregister = registerTracesAppWebMcp();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const openNote = tools.get('open-note');
    assert.ok(openNote);
    const options = { signal: new AbortController().signal };
    for (const { target, files, expected } of prefixedCases) {
      useEditorStore.getState().clearTabs();
      useVaultStore.setState({ files, activeFile: null });
      const result = await openNote.execute({ path: target }, options);
      if (expected) {
        assert.deepEqual(result, { opened: true, path: expected });
      } else {
        assert.deepEqual(result, {
          opened: false,
          path: target,
          candidates: ambiguous,
          reason: 'Several notes share that name. Pass a full vault-relative path.',
        });
      }
      assert.equal(useVaultStore.getState().activeFile, expected);
      assert.equal(useEditorStore.getState().getActiveTab()?.path ?? null, expected);
    }
  } finally {
    unregister?.();
    Reflect.deleteProperty(globalThis, 'document');
    hooks.deregister();
  }
}

verifyRootDuplicates()
  .then(verifyAccentedGraph)
  .then(verifyOpenNote)
  .then(verifyPrefixedLinks)
  .then(verifyCreatedLinksInGraph)
  .then(() => console.log('wiki-link verification passed'));
