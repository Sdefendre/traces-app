import fs from 'fs/promises';
import path from 'path';
import { getCategoryForPath } from '../../shared/vault-categories';
import { realpathInsideRoot } from '../../shared/vault-guard';
import { basenameWithoutExt, normalizeRelativePath, parseNoteTarget, sanitizeLinkTarget, stripLinkFragment } from '../../shared/paths';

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

const WIKI_LINK_REGEX = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;

function stripCodeForWikiLinks(markdown: string): string {
  // Strip fenced code blocks (``` or ~~~) first, then inline code spans (`...`).
  // A backtick fence cannot have backticks in its info string (```code``` is inline),
  // and an inline span cannot cross a blank line, so a stray backtick stays harmless.
  return markdown
    .replace(/\r\n?/g, '\n')
    .replace(
      /(^|\n)[ \t]*(`{3,}(?=[^`\n]*\n)|~{3,})[^\n]*\n(?:(?:[\s\S]*?\n)??[ \t]*\2[ \t]*(?=\n|$)|[\s\S]*$)/g,
      '$1',
    )
    .replace(/(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g, '');
}

function fileId(filePath: string): string {
  // Full normalized relative path — prevents basename collisions in the graph.
  return normalizeRelativePath(filePath);
}

export async function parseVault(
  vaultRoot: string,
  files: string[],
  contentCache?: Map<string, string>
): Promise<GraphData> {
  const notes = new Map<string, NoteMetadata>();
  for (const file of files) {
    const normalized = normalizeRelativePath(file);
    let content: string | undefined;
    if (contentCache?.has(normalized)) {
      content = contentCache.get(normalized);
    } else {
      try {
        const safeFullPath = await realpathInsideRoot(vaultRoot, normalized);
        content = await fs.readFile(safeFullPath, 'utf-8');
        contentCache?.set(normalized, content);
      } catch {
        continue;
      }
    }
    if (content === undefined) continue;

    notes.set(normalized, parseNote(content));
  }
  return buildGraph(files, notes);
}

export interface NoteMetadata {
  fileSize: number;
  targets: string[];
}

export function parseNote(content: string): NoteMetadata {
  const targets = Array.from(stripCodeForWikiLinks(content).matchAll(WIKI_LINK_REGEX), m => m[1].replace(/\\$/, '').trim());
  return { fileSize: content.length, targets };
}

// Transfer dense folder edges as offsets. Only wiki and orphan edges need
// structured cloning between the index worker and the Electron main process.
export interface FolderEdges { ids: Uint32Array; siblingEnd: number; offset: number }

export function expandFolders(graph: GraphData, { ids, siblingEnd, offset }: FolderEdges) {
  const tail = graph.edges.splice(offset);
  for (let i = 0; i < ids.length; i += 2) {
    const sibling = i < siblingEnd;
    graph.edges.push({
      source: graph.nodes[ids[i]].id, target: graph.nodes[ids[i + 1]].id,
      type: sibling ? 'folder-sibling' : 'cross-folder', strength: sibling ? 0.3 : 0.15,
    });
  }
  for (const edge of tail) graph.edges.push(edge);
}

export function buildGraph(
  files: string[], notes: ReadonlyMap<string, NoteMetadata>,
  relationships?: FolderEdges,
): GraphData {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const edgeSet = new Set<string>();

  // Note name → every file with that name. One entry means the link is clear.
  const pathsByName = new Map<string, string[]>();
  const pathToId = new Map<string, string>();
  const lowerPathToId = new Map<string, string>();
  const fileSizeById = new Map<string, number>();

  // Build node list
  for (const file of files) {
    const normalized = normalizeRelativePath(file);
    const id = fileId(normalized);
    nodes.push({
      id,
      label: basenameWithoutExt(normalized),
      category: getCategoryForPath(normalized),
      path: normalized,
      fileSize: 0,
    });
    const nameKey = basenameWithoutExt(normalized).toLowerCase();
    const named = pathsByName.get(nameKey) ?? [];
    named.push(normalized);
    pathsByName.set(nameKey, named);
    pathToId.set(normalized, id);
    lowerPathToId.set(normalized.toLowerCase(), id);
  }

  function addEdge(source: string, target: string, type: GraphEdge['type'], strength: number) {
    const key = [source, target].sort().join('::') + '::' + type;
    if (!edgeSet.has(key) && source !== target) {
      edgeSet.add(key);
      edges.push({ source, target, type, strength });
    }
  }

  /** Match the editor: a note may be named "A#B", otherwise #... points at a heading. */
  function resolveLink(rawTarget: string): string | null {
    const full = resolveTarget(rawTarget);
    // Several notes share the full name: the link is ambiguous, not a note "A".
    if (full.id || full.ambiguous) return full.id;
    const named = resolveTarget(stripLinkFragment(rawTarget));
    if (named.id || named.ambiguous) return named.id;
    return resolveTarget(sanitizeLinkTarget(rawTarget)).id;
  }

  function resolveTarget(target: string): { id: string | null; ambiguous: boolean } {
    const { path: asPath, withExt, preferExact } = parseNoteTarget(target);
    if (!asPath) return { id: null, ambiguous: false };
    // Only explicit paths can prefer a root file over other notes of the same name.
    if (preferExact) {
      const exact =
        pathToId.get(asPath) ??
        pathToId.get(withExt) ??
        lowerPathToId.get(asPath.toLowerCase()) ??
        lowerPathToId.get(withExt.toLowerCase()) ??
        null;
      if (exact || asPath.includes('/')) return { id: exact, ambiguous: false };
    }

    const matches = pathsByName.get(basenameWithoutExt(asPath).toLowerCase()) ?? [];
    // Two notes can share a name. Don't guess which one the link means.
    if (matches.length === 1) {
      return { id: pathToId.get(matches[0]) ?? null, ambiguous: false };
    }
    return { id: null, ambiguous: matches.length > 1 };
  }

  // Re-resolve targets when the path set changes, including basename collisions.
  for (const file of files) {
    const sourceId = normalizeRelativePath(file);
    const note = notes.get(sourceId);
    if (!note) continue;
    fileSizeById.set(sourceId, note.fileSize);
    for (const target of note.targets) {
      const targetId = resolveLink(target);
      if (targetId) addEdge(sourceId, targetId, 'wiki-link', 1.0);
    }
  }

  // Folder-sibling edges: files in the same directory
  const folderGroups = new Map<string, string[]>();
  for (const file of files) {
    const normalized = normalizeRelativePath(file);
    const dir = path.posix.dirname(normalized);
    if (!folderGroups.has(dir)) folderGroups.set(dir, []);
    folderGroups.get(dir)!.push(pathToId.get(normalized)!);
  }

  // Cross-folder bridge edges: connect closest files between different top-level folders
  const topLevelGroups = new Map<string, string[]>();
  for (const file of files) {
    const normalized = normalizeRelativePath(file);
    const topDir = normalized.split('/')[0];
    if (!topLevelGroups.has(topDir)) topLevelGroups.set(topDir, []);
    topLevelGroups.get(topDir)!.push(pathToId.get(normalized)!);
  }

  if (relationships) {
    relationships.offset = edges.length;
  } else {
    for (const [, siblings] of folderGroups) {
      for (let i = 0; i < siblings.length; i++) {
        for (let j = i + 1; j < siblings.length; j++) {
          addEdge(siblings[i], siblings[j], 'folder-sibling', 0.3);
        }
      }
    }

    const topDirs = [...topLevelGroups.keys()];
    for (let i = 0; i < topDirs.length; i++) {
      for (let j = i + 1; j < topDirs.length; j++) {
        const groupA = topLevelGroups.get(topDirs[i])!;
        const groupB = topLevelGroups.get(topDirs[j])!;
        // Connect first 3 nodes of each group as bridges
        const bridgeCount = Math.min(3, groupA.length, groupB.length);
        for (let k = 0; k < bridgeCount; k++) {
          addEdge(groupA[k], groupB[k], 'cross-folder', 0.15);
        }
      }
    }
  }

  // --- Orphan-node elimination pass ---
  // Ensure every node has at least one edge so the graph is fully connected.
  const connectedIds = new Set<string>();
  if (relationships) {
    for (const id of relationships.ids) connectedIds.add(nodes[id].id);
  }
  for (const edge of edges) {
    connectedIds.add(edge.source);
    connectedIds.add(edge.target);
  }

  const orphanNodes = nodes.filter((n) => !connectedIds.has(n.id));

  if (orphanNodes.length > 0) {
    // Pre-compute lookup helpers for orphan resolution
    const idToFile = new Map<string, string>();
    for (const file of files) {
      const normalized = normalizeRelativePath(file);
      idToFile.set(pathToId.get(normalized)!, normalized);
    }

    for (const orphan of orphanNodes) {
      const orphanFile = idToFile.get(orphan.id);
      if (!orphanFile) continue;

      const orphanDir = path.posix.dirname(orphanFile);
      const orphanTopDir = orphanFile.split('/')[0];
      let connected = false;

      // 1st preference: folder-sibling in the same directory
      const sameDirSiblings = folderGroups.get(orphanDir);
      if (sameDirSiblings) {
        for (const siblingId of sameDirSiblings) {
          if (siblingId !== orphan.id && connectedIds.has(siblingId)) {
            addEdge(orphan.id, siblingId, 'folder-sibling', 0.3);
            connectedIds.add(orphan.id);
            connected = true;
            break;
          }
        }
      }

      if (connected) continue;

      // 2nd preference: any file in the same top-level directory
      const sameTopDirNodes = topLevelGroups.get(orphanTopDir);
      if (sameTopDirNodes) {
        for (const nodeId of sameTopDirNodes) {
          if (nodeId !== orphan.id && connectedIds.has(nodeId)) {
            addEdge(orphan.id, nodeId, 'cross-folder', 0.2);
            connectedIds.add(orphan.id);
            connected = true;
            break;
          }
        }
      }

      if (connected) continue;

      // Last resort: connect to the first node in the graph
      if (nodes.length > 0) {
        const fallbackTarget = nodes[0].id !== orphan.id ? nodes[0].id : (nodes.length > 1 ? nodes[1].id : null);
        if (fallbackTarget) {
          addEdge(orphan.id, fallbackTarget, 'cross-folder', 0.1);
          connectedIds.add(orphan.id);
        }
      }
    }
  }

  for (const node of nodes) {
    node.fileSize = fileSizeById.get(node.id) ?? 0;
  }

  return { nodes, edges };
}
