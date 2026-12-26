// Reproducible synthetic benchmark harness for the Blood v0.0.23 pilot.
// No filesystem reads except --verify; --emit-notes writes the generated corpus.
// Default mode runs the JS baseline on deterministic in-memory notes.
// Timing output is environment-specific and is not a speed claim.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import {
  searchAsciiLiteral,
  extractWikiLinks,
  createWikiResolver,
} from './src/baseline.mjs';

export const RECORD_BYTES = 1024;
const DEFAULT_NOTE_COUNT = 512;
const TIMED_ROUNDS = 7;
const QUERIES = ['the', 'bLOODpilot', 'absentXYZ', '[[', 'a.b'];
const RESOLVE_PATHS = [
  'Alpha.md',
  'Projects/Beta.md',
  'Archive/Dup.md',
  'Other/Dup.md',
  'Shared/Index.md',
  'Other/Index.md',
];

function makeNote(i) {
  const tail = [
    '`[[InlineHidden]]` and [[ Alpha#Part' + (i % 7) + ' |alias]] plus [[Projects/Beta]].\n',
    '```js\nconst hidden = "[[Hidden]]";\n```\n',
    '~~~\n[[TildeHidden]]\n~~~\n',
    '[[Dup]] [[Archive/Dup#Sec]] [[  Beta  ]] [[Shared/Index]] end.\n',
  ].join('');
  const headLimit = RECORD_BYTES - tail.length;
  let head =
    'Note ' + i + ': The plan for Task ' + i +
    ' is to review meeting notes and discuss next steps with our Team. ';
  head += (i % 5 === 0 ? 'BloodPilot' : 'checkpoint') + ' says a.b literal alpha. ';
  if (head.length > headLimit) throw new Error('generated header exceeds record size');
  while (head.length < headLimit) head += ' ';
  const note = head + tail;
  assert.equal(note.length, RECORD_BYTES);
  assert.match(note, /^[\x00-\x7F]*$/, 'benchmark notes must stay ASCII-only');
  return note;
}

export function emitNotes(noteCount) {
  let out = '';
  for (let i = 0; i < noteCount; i += 1) out += makeNote(i);
  return out;
}

function buildScenario(noteCount) {
  const notes = Array.from({ length: noteCount }, (_, i) => ({
    path: 'note-' + i,
    content: makeNote(i),
  }));
  const resolver = createWikiResolver(RESOLVE_PATHS);
  const perQuery = QUERIES.map(
    (query) => searchAsciiLiteral(notes, query).matches.length
  );
  let links = 0;
  let resolved = 0;
  for (const note of notes) {
    const targets = extractWikiLinks(note.content);
    links += targets.length;
    for (const target of targets) {
      if (resolver(target) !== null) resolved += 1;
    }
  }
  return {
    notes,
    perQuery,
    totalHits: perQuery.reduce((sum, count) => sum + count, 0),
    links,
    resolved,
  };
}

function parseNoteCount(raw) {
  const value = Number(raw ?? DEFAULT_NOTE_COUNT);
  if (!Number.isInteger(value) || value < 1 || value > 65536) {
    throw new Error('--notes must be an integer between 1 and 65536');
  }
  return value;
}

function argValue(args, flag) {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  if (index + 1 >= args.length) throw new Error(`${flag} requires a value`);
  return args[index + 1];
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function runJsBenchmark(noteCount) {
  const scenario = buildScenario(noteCount);
  const searchMs = [];
  const wikiMs = [];

  for (let round = 0; round < TIMED_ROUNDS; round += 1) {
    const t0 = process.hrtime.bigint();
    let hits = 0;
    for (const query of QUERIES) {
      hits += searchAsciiLiteral(scenario.notes, query).matches.length;
    }
    const t1 = process.hrtime.bigint();
    let links = 0;
    for (const note of scenario.notes) {
      links += extractWikiLinks(note.content).length;
    }
    const t2 = process.hrtime.bigint();
    assert.equal(hits, scenario.totalHits);
    assert.equal(links, scenario.links);
    searchMs.push(Number(t1 - t0) / 1e6);
    wikiMs.push(Number(t2 - t1) / 1e6);
  }

  console.log(
    `JS baseline self-check passed: ${noteCount} notes x ${RECORD_BYTES} bytes, ` +
      `${QUERIES.length} queries, hits ${scenario.perQuery.join('/')}, ` +
      `wiki targets ${scenario.links}, resolved ${scenario.resolved}.`
  );
  console.log(
    `JS local baseline timing (not a speed claim): search median ` +
      `${median(searchMs).toFixed(2)} ms, wiki median ${median(wikiMs).toFixed(2)} ms, ` +
      `${TIMED_ROUNDS} rounds.`
  );
}

function verifyBloodResults(resultsPath, noteCount) {
  const scenario = buildScenario(noteCount);
  const lines = readFileSync(resultsPath, 'utf8').trim().split('\n').filter(Boolean);
  let expectedQuery = 0;
  let sawCheck = false;
  let timeRounds = 0;

  for (const line of lines) {
    const parts = line.split(' ');
    if (parts[0] === 'Q') {
      assert.equal(expectedQuery < QUERIES.length, true, 'too many Q lines');
      assert.equal(Number(parts[1]), expectedQuery);
      assert.equal(Number(parts[2]), scenario.perQuery[expectedQuery]);
      expectedQuery += 1;
    } else if (parts[0] === 'CHECK') {
      assert.equal(sawCheck, false, 'duplicate CHECK line');
      assert.equal(Number(parts[1]), scenario.links);
      assert.equal(Number(parts[2]), scenario.resolved);
      sawCheck = true;
    } else if (parts[0] === 'TIME') {
      assert.equal(sawCheck, true, 'TIME before CHECK');
      assert.equal(Number(parts[1]), timeRounds);
      assert.equal(Number(parts[4]), scenario.totalHits);
      assert.equal(Number(parts[5]), scenario.links);
      timeRounds += 1;
    } else {
      throw new Error(`unexpected Blood benchmark output line: ${line}`);
    }
  }

  assert.equal(expectedQuery, QUERIES.length, 'missing Q lines');
  assert.equal(sawCheck, true, 'missing CHECK line');
  assert.equal(timeRounds, TIMED_ROUNDS, 'missing TIME rounds');
  console.log(
    `Blood benchmark matched JS baseline: ${noteCount} notes, hits ` +
      `${scenario.perQuery.join('/')}, wiki targets ${scenario.links}, ` +
      `resolved ${scenario.resolved}, ${timeRounds} TIME rounds recorded.`
  );
  console.log('Clock deltas are left in the raw results file; units are not validated and no speed claim is made.');
}

const args = process.argv.slice(2);
const noteCount = parseNoteCount(argValue(args, '--notes'));

if (args.includes('--emit-notes')) {
  const outputPath = argValue(args, '--emit-notes');
  writeFileSync(outputPath, emitNotes(noteCount), 'utf8');
  console.log(`Wrote ${noteCount * RECORD_BYTES} bytes to ${outputPath}`);
} else if (args.includes('--verify')) {
  verifyBloodResults(argValue(args, '--verify'), noteCount);
} else {
  runJsBenchmark(noteCount);
}
