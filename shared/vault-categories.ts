import { normalizeRelativePath } from './paths';

export type BuiltinCategory = 'journal' | 'personal' | 'business' | 'workspace' | 'archive';

export const BUILTIN_CATEGORY_COLORS: Record<BuiltinCategory, string> = {
  journal: '#4a90f7',   // vivid blue
  personal: '#a855f7',  // vivid purple
  business: '#f97316',  // vivid orange
  workspace: '#22c55e', // vivid green
  archive: '#94a3b8',   // slate gray
};

const DYNAMIC_PALETTE = [
  '#4a90f7', // blue
  '#a855f7', // purple
  '#22c55e', // green
  '#f97316', // orange
  '#ec4899', // pink
  '#14b8a6', // teal
  '#eab308', // amber
  '#38bdf8', // sky
] as const;

/**
 * Derive a graph/sidebar category from a vault-relative note path.
 * Preserves legacy Memory/* and Workspace/* buckets while giving any open-source
 * vault meaningful per-folder categories instead of collapsing everything to archive.
 */
export function getCategoryForPath(filePath: string): string {
  const normalized = normalizeRelativePath(filePath);
  const parts = normalized.split('/').filter(Boolean);
  if (parts.length === 0) return 'notes';

  if (parts[0] === 'Memory') {
    if (parts[1] === 'journal') return 'journal';
    if (parts[1] === 'personal') return 'personal';
    if (parts[1] === 'business') return 'business';
    if (parts[1] === 'archive') return 'archive';
    return 'journal';
  }
  if (parts[0] === 'Workspace') return 'workspace';

  // Root-level notes (no parent folder) share a clean "notes" bucket.
  if (parts.length === 1) return 'notes';

  // Any top-level folder becomes its own category (lowercased for stability).
  return parts[0].trim().toLowerCase() || 'notes';
}

/** Deterministic vibrant color for both built-in and arbitrary folder categories. */
export function getCategoryColor(category: string): string {
  const key = category.trim().toLowerCase();
  if (Object.prototype.hasOwnProperty.call(BUILTIN_CATEGORY_COLORS, key)) {
    return BUILTIN_CATEGORY_COLORS[key as BuiltinCategory];
  }
  if (key === 'notes' || !key) {
    return '#60a5fa';
  }
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return DYNAMIC_PALETTE[(hash >>> 0) % DYNAMIC_PALETTE.length];
}
