export interface GraphNode {
  id: string;
  label: string;
  category: string;
  path: string;
  /** Loaded markdown content length used for relative node sizing; 0 when unavailable. */
  fileSize: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  type: 'wiki-link' | 'folder-sibling' | 'cross-folder';
  strength: number;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface VaultFile {
  path: string;
  name: string;
  directory: string;
  category: string;
}

export interface EditorTab {
  id: string;
  path: string;
  name: string;
  content: string;
  /** Heading at open, external reload, or the last completed rename. */
  syncedTitle: string | null;
  isDirty: boolean;
  /** Set when a save-on-close attempt fails; cleared on edit or successful save. */
  saveError?: string | null;
}

export interface CloseTabOptions {
  /** Skip save attempt and remove the tab (e.g. file already deleted on disk). */
  discard?: boolean;
}

import { BUILTIN_CATEGORY_COLORS, getCategoryColor, getCategoryForPath } from '../../shared/vault-categories';

export type NodeCategory = 'journal' | 'personal' | 'business' | 'workspace' | 'archive';

export const CATEGORY_COLORS: Record<NodeCategory, string> = BUILTIN_CATEGORY_COLORS;

export { getCategoryColor, getCategoryForPath };
