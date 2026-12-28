import {
  basenameWithoutExt,
  buildNewNotePath,
  sanitizeLinkPath,
  sanitizeLinkTarget,
  stripLinkFragment,
} from './paths';
import { resolveNotePath } from './webmcp-notes';
import { parseWikiLink } from './wiki-link';

export interface WikiLinkResolution {
  /** The single note this link points at, or null when none exists or several match. */
  path: string | null;
  /** Every note whose name matches; more than one entry means the link is ambiguous. */
  candidates: string[];
}

/**
 * Resolve a `[[target]]` (or `[[target|alias]]`) against the vault.
 * Callers that need to open a note should use this so they can tell
 * "missing" (no candidates) apart from "ambiguous" (several candidates).
 */
export function resolveWikiLinkTarget(files: string[], rawTarget: string): WikiLinkResolution {
  const { target } = parseWikiLink(rawTarget);
  if (!target) return { path: null, candidates: [] };
  // A note may really be named "A#B", so only treat #... as a heading when that fails.
  const full = resolveNotePath(files, target);
  if (full.candidates.length > 0) return full;
  const named = resolveNotePath(files, stripLinkFragment(target));
  if (named.candidates.length > 0) return named;
  // [[What next?]] is saved as "What next.md", so look for that name too.
  return resolveNotePath(files, sanitizeLinkTarget(target));
}

/**
 * Find the vault file a `[[target]]` points at, for styling and hover text.
 * When several notes share the name, the first candidate is returned so the
 * link still renders as "exists" rather than "missing".
 */
export function resolveWikiLink(files: string[], rawTarget: string): string | null {
  const { path, candidates } = resolveWikiLinkTarget(files, rawTarget);
  return path ?? candidates[0] ?? null;
}

/** All ambiguous candidates share a basename. Only a literal match keeps the #. */
export function wikiLinkSearchName({ candidates }: WikiLinkResolution): string {
  return basenameWithoutExt(candidates[0] ?? '');
}

/**
 * Where to create the note a missing link names, or null when no usable name is left.
 * [[Folder/Note]] names a path from the vault root; a bare name goes next to the open file.
 */
export function newNoteForLink(
  rawTarget: string,
  activeFile: string | null
): { path: string; title: string } | null {
  const linkPath = sanitizeLinkPath(parseWikiLink(rawTarget).target);
  if (!linkPath) return null;
  const path = buildNewNotePath(linkPath, linkPath.includes('/') ? null : activeFile);
  return { path, title: basenameWithoutExt(path) };
}
