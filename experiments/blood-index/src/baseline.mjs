// JS parity baseline for the Blood v0.0.23 experiment.
// Mirrors the ASCII subset of:
//   - search_files in shared/chat-vault-tools.ts and main/ipc/handlers.ts
//   - wiki-link extraction/resolution in main/ipc/vault-parser.ts and shared/paths.ts
// This is intentionally limited to ASCII case folding and ASCII whitespace.

const ASCII_WS_TRIM = /^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g;
const WIKI_LINK_SOURCE = '\\[\\[([^\\]|]+)(?:\\|[^\\]]+)?\\]\\]';
const FENCED_CODE =
  /(^|\n)[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\2[ \t]*(?=\n|$)|$)/g;
const INLINE_CODE = /(`+)([\s\S]*?)\1/g;

export function asciiTrim(value) {
  return value.replace(ASCII_WS_TRIM, '');
}

export function asciiLower(value) {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      out += String.fromCharCode(code + 32);
    } else {
      out += value[i];
    }
  }
  return out;
}

export function asciiEndsWith(value, suffix) {
  return value.length >= suffix.length && value.slice(-suffix.length) === suffix;
}

export function searchAsciiLiteral(notes, query) {
  const trimmed = typeof query === 'string' ? asciiTrim(query) : '';
  if (!trimmed) return { error: 'Error: query is required' };
  const needle = asciiLower(trimmed);
  const matches = [];
  for (const note of notes) {
    if (asciiLower(note.content).includes(needle)) {
      matches.push(note.path);
    }
  }
  return { matches };
}

export function normalizeRelativePath(filePath) {
  return filePath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
}

export function basenameWithoutExt(filePath) {
  const normalized = normalizeRelativePath(filePath);
  const name = normalized.split('/').pop() || normalized;
  return asciiEndsWith(asciiLower(name), '.md') ? name.slice(0, -3) : name;
}

export function parseNoteTarget(target) {
  const input = normalizeRelativePath(asciiTrim(target));
  let path = input;
  while (path.startsWith('./')) path = path.slice(2);
  const hasMdExt = asciiEndsWith(asciiLower(path), '.md');
  return {
    path,
    withExt: hasMdExt ? path : `${path}.md`,
    preferExact: /[/\\]/.test(target) || hasMdExt,
  };
}

export function stripCodeForWikiLinks(markdown) {
  return markdown.replace(FENCED_CODE, '$1').replace(INLINE_CODE, '');
}

export function extractWikiLinks(markdown) {
  const linkable = stripCodeForWikiLinks(markdown);
  const regex = new RegExp(WIKI_LINK_SOURCE, 'g');
  const targets = [];
  let match;
  while ((match = regex.exec(linkable)) !== null) {
    targets.push(asciiTrim(match[1]));
  }
  return targets;
}

export function createWikiResolver(paths) {
  const pathToId = new Map();
  const lowerPathToId = new Map();
  const pathsByName = new Map();

  for (const file of paths) {
    const normalized = normalizeRelativePath(file);
    pathToId.set(normalized, normalized);
    lowerPathToId.set(asciiLower(normalized), normalized);
    const nameKey = asciiLower(basenameWithoutExt(normalized));
    const named = pathsByName.get(nameKey) ?? [];
    named.push(normalized);
    pathsByName.set(nameKey, named);
  }

  return function resolveWikiLink(rawTarget) {
    const trimmed = asciiTrim(rawTarget);
    const { path: asPath, withExt, preferExact } = parseNoteTarget(trimmed.split('#')[0]);
    if (!asPath) return null;

    if (preferExact) {
      const exact =
        pathToId.get(asPath) ??
        pathToId.get(withExt) ??
        lowerPathToId.get(asciiLower(asPath)) ??
        lowerPathToId.get(asciiLower(withExt)) ??
        null;
      if (exact || asPath.includes('/')) return exact;
    }

    const matches = pathsByName.get(asciiLower(basenameWithoutExt(asPath))) ?? [];
    if (matches.length === 1) {
      return pathToId.get(matches[0]) ?? null;
    }
    return null;
  };
}

export function runParityCases(notes) {
  const paths = notes.map((note) => note.path);
  const resolve = createWikiResolver(paths);
  const queries = [
    '  bLOODpilot  ',
    'alpha',
    '[[',
    'café',
    'CAFÉ',
    '   ',
  ];

  const literalSearch = {};
  for (const query of queries) {
    literalSearch[query] = searchAsciiLiteral(notes, query);
  }

  const wikiLinks = {};
  for (const note of notes) {
    if (note.path === 'Projects/Beta.md' || note.path === 'Inbox.md' || note.path === 'Code.md') {
      wikiLinks[note.path] = extractWikiLinks(note.content);
    }
  }

  const targets = [
    'Alpha',
    'Alpha#Section',
    'Projects/Beta',
    'Beta#Overview',
    'Dup',
    'Archive/Dup',
    'Other/Dup',
    './Alpha',
    '/Alpha',
    'Beta.md',
    'missing',
    'Hidden',
  ];
  const resolved = {};
  for (const target of targets) resolved[target] = resolve(target);

  return {
    literalSearch,
    wikiLinks,
    resolved,
    stripCodeSample: extractWikiLinks(
      'keep [[One]]\n```\n[[Fenced]]\n```\ninline `[[Inline]]` and [[Two|alias]]'
    ),
  };
}
