import { basenameWithoutExt, normalizeRelativePath } from './paths';

export interface NotePathMatch {
  path: string;
  name: string;
}

export interface ResolvedNotePath {
  path: string | null;
  candidates: string[];
}

/**
 * Filter vault file paths by a case-insensitive substring.
 * Returns paths and names only. Never reads note bodies.
 */
export function matchNotePaths(files: string[], query: string): NotePathMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  return files
    .map((filePath) => normalizeRelativePath(filePath))
    .filter((filePath) => filePath.toLowerCase().includes(needle))
    .map((filePath) => ({
      path: filePath,
      name: basenameWithoutExt(filePath),
    }));
}

/**
 * Resolve a user-supplied path or note name to one vault file.
 * Ambiguous names are not opened.
 */
export function resolveNotePath(files: string[], requested: string): ResolvedNotePath {
  const input = normalizeRelativePath(requested.trim());
  const normalized = input.replace(/^(?:\.\/)+/, '');
  if (!normalized) return { path: null, candidates: [] };

  const normalizedFiles = files.map((filePath) => normalizeRelativePath(filePath));
  const lowerRequested = normalized.toLowerCase();
  const hasMdExt = lowerRequested.endsWith('.md');
  const withExt = hasMdExt ? normalized : `${normalized}.md`;
  const lowerWithExt = withExt.toLowerCase();

  // A bare name must consider every folder, even if one match is at the root.
  // Use ./Index or Index.md to choose the root note explicitly.
  if (input.includes('/') || hasMdExt) {
    const exact =
      normalizedFiles.find((filePath) => filePath === normalized || filePath === withExt) ??
      normalizedFiles.find((filePath) => {
        const lower = filePath.toLowerCase();
        return lower === lowerRequested || lower === lowerWithExt;
      });
    if (exact) return { path: exact, candidates: [exact] };
    if (input.includes('/')) return { path: null, candidates: [] };
  }

  const requestedName = basenameWithoutExt(normalized).toLowerCase();
  const byName = normalizedFiles.filter(
    (filePath) => basenameWithoutExt(filePath).toLowerCase() === requestedName
  );
  if (byName.length === 1) return { path: byName[0], candidates: byName };
  return { path: null, candidates: byName };
}
