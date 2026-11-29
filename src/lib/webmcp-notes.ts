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
  const normalized = normalizeRelativePath(requested.trim()).replace(/^(?:\.\/)+/, '');
  if (!normalized) return { path: null, candidates: [] };

  const normalizedFiles = files.map((filePath) => normalizeRelativePath(filePath));
  const lowerRequested = normalized.toLowerCase();
  const hasMdExt = lowerRequested.endsWith('.md');
  const withExt = hasMdExt ? normalized : `${normalized}.md`;
  const lowerWithExt = withExt.toLowerCase();

  const exact =
    normalizedFiles.find(
      (filePath) => filePath === normalized || (!hasMdExt && filePath === withExt)
    ) ??
    normalizedFiles.find((filePath) => {
      const lower = filePath.toLowerCase();
      return lower === lowerRequested || lower === lowerWithExt;
    });
  if (exact) return { path: exact, candidates: [exact] };

  // An explicit folder path (e.g. "Projects/Overview" or "WrongFolder/Unique")
  // must not silently fall back to an unrelated note sharing the basename.
  if (normalized.includes('/')) {
    return { path: null, candidates: [] };
  }

  const requestedName = basenameWithoutExt(normalized).toLowerCase();
  const byName = normalizedFiles.filter(
    (filePath) => basenameWithoutExt(filePath).toLowerCase() === requestedName
  );
  if (byName.length === 1) return { path: byName[0], candidates: byName };
  return { path: null, candidates: byName };
}
