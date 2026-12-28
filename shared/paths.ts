// Shared path utilities (main + renderer).
/** Normalize vault-relative paths to forward slashes for cross-platform use. */
export function normalizeRelativePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
}

/**
 * Key for comparing or searching note names. macOS apps save "é" as "e" plus an accent
 * mark, while the keyboard types one character. Both spell the same name.
 */
export function noteNameKey(name: string): string {
  return name.normalize('NFC').toLowerCase();
}

export function isMarkdownFile(filePath: string): boolean {
  return /\.md$/i.test(filePath);
}

/** ./Index prefers the root, but the prefix alone doesn't restrict basename lookup. */
export function parseNoteTarget(target: string) {
  const input = normalizeRelativePath(target.trim());
  const path = input.replace(/^(?:\.\/)+/, '');
  const hasMdExt = path.toLowerCase().endsWith('.md');
  return {
    path,
    withExt: hasMdExt ? path : `${path}.md`,
    // Normalization strips leading separators, but /Index still requests the root note.
    preferExact: /[/\\]/.test(target) || hasMdExt,
  };
}

export function basenameWithoutExt(filePath: string): string {
  const normalized = normalizeRelativePath(filePath);
  const name = normalized.split('/').pop() || normalized;
  return name.replace(/\.md$/i, '');
}

export function dirnameRelative(filePath: string): string {
  const normalized = normalizeRelativePath(filePath);
  const idx = normalized.lastIndexOf('/');
  return idx === -1 ? '' : normalized.slice(0, idx);
}

/** Title shown in the new note, without a leftover .md suffix. */
export function noteTitleFromName(name: string): string {
  return name.replace(/\.md$/i, '').trim();
}

/**
 * Strip characters that are illegal in file names, plus leading dots:
 * the vault hides dotfiles, so a note named ".foo" would vanish from the app.
 */
export function sanitizeNoteName(name: string): string {
  return name.replace(/[<>:"/\\|?*]/g, '').replace(/^[\s.]+/, '').trim();
}

/** `Note#Heading` → `Note`. A trailing `#` stays, so a note called "C#" still works. */
export function stripLinkFragment(target: string): string {
  return target.replace(/#.+$/, '').trim();
}

/**
 * The vault path a link names, without the characters a file name cannot hold.
 * Empty when nothing usable is left of the note name.
 */
export function sanitizeLinkPath(target: string): string {
  const parts = parseNoteTarget(stripLinkFragment(target)).path.split('/').map(sanitizeNoteName);
  return parts[parts.length - 1] ? parts.filter(Boolean).join('/') : '';
}

/** What to look up for a link whose note was saved under its cleaned-up name. ./Name still asks for the root. */
export function sanitizeLinkTarget(target: string): string {
  const path = sanitizeLinkPath(target);
  return path && parseNoteTarget(stripLinkFragment(target)).preferExact ? `./${path}` : path;
}

/**
 * Put a new note next to the open file, or at the vault root.
 * Older code always wrote into Memory/, which created a Memory folder in every vault.
 */
export function buildNewNotePath(name: string, activeFile: string | null): string {
  const title = noteTitleFromName(name);
  const fileName = `${title}.md`;
  if (!activeFile) return fileName;
  const dir = dirnameRelative(activeFile);
  return dir ? `${dir}/${fileName}` : fileName;
}