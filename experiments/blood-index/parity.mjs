import assert from 'node:assert/strict';
import { searchAsciiLiteral, extractWikiLinks } from './src/baseline.mjs';

const notes = [
  { path: 'Alpha.md', content: 'BloodPilot [[ Alpha#Part |alias]] and [[Projects/Beta]]' },
  { path: 'Beta.md', content: 'a.b BLOODPILOT bloodpilot [[Alpha]][[Alpha]]' },
  { path: 'Empty.md', content: '' },
  { path: 'Broken.md', content: 'axb [[missing' },
];

const searches = [
  ['  bloodPILOT\t', [0, 1]], ['a.b', [1]], ['[[', [0, 1, 3]],
  ['absent', []], ['\n ', null],
];
const links = [['Alpha#Part', 'Projects/Beta'], ['Alpha', 'Alpha'], [], []];

const quote = JSON.stringify;
const tests = ['test "synthetic JS parity" {'];
for (const [query, indices] of searches) {
  const result = searchAsciiLiteral(notes, query);
  assert.deepEqual(result, indices === null
    ? { error: 'Error: query is required' }
    : { matches: indices.map(i => notes[i].path) });
  for (const { path, content } of notes) {
    const expected = result.error ? '.Invalid' : result.matches.includes(path) ? '.Hit' : '.Miss';
    tests.push('    assert search(' + quote(content) + ', ' + quote(query) + ') == ' + expected);
  }
}
notes.forEach(({ content }, i) => {
  const targets = extractWikiLinks(content);
  assert.deepEqual(targets, links[i]);
  tests.push('    let links' + i + ' = wiki(' + quote(content) + ')');
  tests.push('    assert links' + i + '.len() == ' + targets.length);
  targets.forEach((target, j) => {
    tests.push('    assert links' + i + '[' + j + '] == ' + quote(target));
  });
});
tests.push('}');
console.log(tests.join('\n'));
