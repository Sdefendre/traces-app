import type { EditorTab } from '../types';

/** First `# ` heading with text on its own line, ignoring fenced code blocks. */
export function extractTitle(content: string): string | null {
  const prose = content.replace(/```[\s\S]*?(?:```|$)/g, '');
  const match = prose.match(/^#[ \t]+(\S.*)$/m);
  return match ? match[1].trim() : null;
}

/** A different filename alone is never a request to rename a note. */
export function pendingTitle(tab: EditorTab): string | null {
  const title = extractTitle(tab.content);
  return title === tab.syncedTitle ? null : title;
}
