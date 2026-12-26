// Synthetic ASCII fixtures for the Blood v0.0.23 indexing pilot.
// No filesystem input: every note and expectation is explicit.

const lines = (...parts) => parts.join('\n');

export const NOTES = [
  {
    path: 'Alpha.md',
    content: lines(
      '# Alpha',
      'BloodPilot appears in prose with [[Alpha#Part|alias one]] and [[Projects/Beta]].',
      'Dup duplicates [[Dup]] and ambiguous [[Shared]].',
    ),
  },
  {
    path: 'Projects/Beta.md',
    content:
      'Literal bloodpilot and a.b literal. [[Alpha]][[Alpha]] [[Projects/Beta#Overview|Beta section]]',
  },
  {
    path: 'Archive/Dup.md',
    content: 'Dup one. [[Missing]] and [[Alpha]].',
  },
  {
    path: 'Other/Dup.md',
    content: 'Dup two. [[Archive/Dup|archive dup]]',
  },
  {
    path: 'Shared/Index.md',
    content: 'Index one. [[Shared/Index]]',
  },
  {
    path: 'Other/Index.md',
    content: 'Index two. [[Alpha#Heading|label]] [[#OnlyHeading]]',
  },
  {
    path: 'Empty.md',
    content: '',
  },
  {
    path: 'Code.md',
    content: lines(
      'Keep [[Alpha]] here.',
      '```ts',
      'const x = "[[Hidden]]";',
      '```',
      'Inline `[[InlineHidden]]` and [[Beta|inline kept]].',
      '~~~',
      '[[TildeHidden]]',
      '~~~',
      'Spaced [[  Alpha  |  alias  ]] and after [[Archive/Dup#Section|deeper]] plus [[Alpha#Part]].',
    ),
  },
  {
    path: 'NoLinks.md',
    content: 'plain literal bloodpilot searchable',
  },
  {
    path: 'Projects/Unique.md',
    content: 'Unique. [[Beta]]',
  },
];

// Each query is run over every note in order; `matches` lists matching paths.
export const SEARCH_CASES = [
  {
    query: '  bLOODpilot  ',
    matches: ['Alpha.md', 'Projects/Beta.md', 'NoLinks.md'],
  },
  {
    query: 'a.b',
    matches: ['Projects/Beta.md'],
  },
  {
    query: '[[',
    matches: [
      'Alpha.md',
      'Projects/Beta.md',
      'Archive/Dup.md',
      'Other/Dup.md',
      'Shared/Index.md',
      'Other/Index.md',
      'Code.md',
      'Projects/Unique.md',
    ],
  },
  {
    query: '[[hidden]]',
    matches: ['Code.md'],
  },
  {
    query: 'blood*pilot',
    matches: [],
  },
  {
    query: '   \t\n',
    error: true,
  },
  {
    query: '',
    error: true,
  },
  {
    query: '  ',
    error: true,
  },
];

// Wiki targets in document order, aliases removed, headings kept, duplicates kept.
// Fenced code (``` and ~~~) and inline backtick spans are ignored.
export const WIKI_TARGETS = [
  ['Alpha#Part', 'Projects/Beta', 'Dup', 'Shared'],
  ['Alpha', 'Alpha', 'Projects/Beta#Overview'],
  ['Missing', 'Alpha'],
  ['Archive/Dup'],
  ['Shared/Index'],
  ['Alpha#Heading', '#OnlyHeading'],
  [],
  ['Alpha', 'Beta', 'Alpha', 'Archive/Dup#Section', 'Alpha#Part'],
  [],
  ['Beta'],
];

// Expected 0-based path index from createWikiResolver, or null when unresolved.
// Duplicate basenames (Dup, Index) are ambiguous and must not guess.
export const RESOLVE_CASES = [
  { target: 'Alpha', index: 0 },
  { target: 'Alpha#Part', index: 0 },
  { target: 'alpha', index: 0 },
  { target: 'beta', index: 1 },
  { target: 'Projects/Beta', index: 1 },
  { target: 'Projects/Beta.md', index: 1 },
  { target: 'Projects/Beta#Overview', index: 1 },
  { target: 'Beta.md', index: 1 },
  { target: './Alpha', index: 0 },
  { target: '/Alpha', index: 0 },
  { target: 'alpha #part', index: 0 },
  { target: 'Alpha/', index: null },
  { target: 'Dup', index: null },
  { target: ' DUP ', index: null },
  { target: 'Archive/Dup', index: 2 },
  { target: 'Archive/Dup#Section', index: 2 },
  { target: 'Other/Dup', index: 3 },
  { target: 'Shared/Index', index: 4 },
  { target: 'Index', index: null },
  { target: 'Wrong/Unique', index: null },
  { target: 'Projects/Unique', index: 9 },
  { target: 'Unique', index: 9 },
  { target: 'Missing', index: null },
  { target: '#OnlyHeading', index: null },
  { target: '  ', index: null },
  { target: 'Empty', index: 6 },
  { target: 'Code', index: 7 },
  { target: 'NoLinks', index: 8 },
  { target: 'Projects\\Beta', index: 1 },
];
