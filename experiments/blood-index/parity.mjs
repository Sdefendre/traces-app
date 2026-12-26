// Narrow JS baseline checks plus deterministic Blood test emitter.
// Default: run JS assertions and print a short summary.
// --emit-blood: run the same assertions, then print a Blood test block to stdout.
// No filesystem reads, no network, no compiler invocation.

import assert from 'node:assert/strict';
import {
  searchAsciiLiteral,
  extractWikiLinks,
  createWikiResolver,
  resolveWikiLinkIndex,
} from './src/baseline.mjs';
import {
  NOTES,
  SEARCH_CASES,
  WIKI_TARGETS,
  RESOLVE_CASES,
} from './fixtures.mjs';

const paths = NOTES.map((note) => note.path);

for (const { query, matches, error } of SEARCH_CASES) {
  const result = searchAsciiLiteral(NOTES, query);
  if (error) {
    assert.deepEqual(result, { error: 'Error: query is required' });
  } else {
    assert.deepEqual(result, { matches });
  }
}

NOTES.forEach((note, index) => {
  assert.deepEqual(extractWikiLinks(note.content), WIKI_TARGETS[index]);
});

const resolve = createWikiResolver(paths);
for (const { target, index } of RESOLVE_CASES) {
  const expectedPath = index === null ? null : paths[index];
  assert.equal(resolve(target), expectedPath, `resolver target ${JSON.stringify(target)}`);
  assert.equal(resolveWikiLinkIndex(paths, target), index === null ? -1 : index);
}

// Baseline-only limitation check: ASCII folding does not case-fold É/é.
// This stays out of the emitted Blood source and uses no non-ASCII literals.
const unicodeNote = [{ path: 'Unicode.md', content: 'Caf\u00e9' }];
assert.deepEqual(searchAsciiLiteral(unicodeNote, 'caf\u00e9').matches, ['Unicode.md']);
assert.deepEqual(searchAsciiLiteral(unicodeNote, 'CAF\u00c9').matches, []);

const quote = JSON.stringify;
const emit = process.argv.includes('--emit-blood');

if (emit) {
  const out = [];
  out.push('test "synthetic blood parity" {');

  for (const { query, error } of SEARCH_CASES) {
    for (const note of NOTES) {
      const result = searchAsciiLiteral([note], query);
      const expected = error ? '.Invalid' : result.matches.length ? '.Hit' : '.Miss';
      out.push(`    assert search(${quote(note.content)}, ${quote(query)}) == ${expected}`);
    }
  }

  NOTES.forEach((note, index) => {
    const targets = WIKI_TARGETS[index];
    out.push(`    let links_${index} = wiki(${quote(note.content)})`);
    out.push(`    assert links_${index}.len() == ${targets.length}`);
    targets.forEach((target, targetIndex) => {
      out.push(`    assert links_${index}[${targetIndex}] == ${quote(target)}`);
    });
  });

  out.push(`    let paths: Vec<str> = [${paths.map(quote).join(', ')}]`);
  for (const { target, index } of RESOLVE_CASES) {
    const expected = index === null ? 0 : index + 1;
    out.push(`    assert resolve_index(paths, ${quote(target)}) == ${expected}`);
  }

  out.push('}');
  const block = out.join('\n') + '\n';
  assert.match(block, /^[\x00-\x7F]*$/, 'emitted Blood test block must stay ASCII-only');
  process.stdout.write(block);
} else {
  const targetCount = WIKI_TARGETS.reduce((sum, list) => sum + list.length, 0);
  console.log(
    `JS baseline parity passed: ${NOTES.length} notes, ${SEARCH_CASES.length} queries ` +
      `(${NOTES.length * SEARCH_CASES.length} search asserts), ${targetCount} wiki targets, ` +
      `${RESOLVE_CASES.length} resolve cases.`
  );
}
