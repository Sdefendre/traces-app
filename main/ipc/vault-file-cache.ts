import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { isMarkdownFile, normalizeRelativePath } from '../../shared/paths';
import { expandFolders, type GraphData } from './vault-parser';
import type { IndexRequest } from './vault-index-worker';

export const IGNORE_DIRS = ['Google-Drive', 'node_modules'];
type Result = GraphData | string[];
type Pending = { resolve(value: Result): void; reject(error: Error): void };

export class VaultIndex {
  private worker: Worker;
  private pending: Pending[] = [];
  private changes = new Map<string, boolean>();
  private failure?: Error;
  private cachedGraph?: Promise<GraphData>;
  private lastGraph?: GraphData;

  constructor(readonly root: string) {
    const helper = process.resourcesPath && process.platform === 'darwin' && process.arch === 'arm64'
      ? path.join(process.resourcesPath, 'traces-index') : undefined;
    this.worker = new Worker(path.join(__dirname, 'vault-index-worker.js'), { workerData: { root, helper } });
    this.worker.on('message', ({ result, error, folders }) => {
      const next = this.pending.shift();
      if (!next) return;
      if (error) next.reject(error);
      else {
        if (folders) expandFolders(result, folders);
        next.resolve(result);
      }
    });
    this.worker.on('error', error => this.close(error));
    this.worker.on('exit', () => this.close());
  }

  change(file: string, present: boolean) {
    const key = normalizeRelativePath(path.normalize(file));
    if (!isMarkdownFile(key) || key.split('/').some(p => p.startsWith('.') || IGNORE_DIRS.includes(p))) return;
    this.cachedGraph = undefined;
    this.changes.set(key, present);
  }

  private request(query?: string, rescan = false): Promise<Result> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.worker.postMessage({ changes: this.changes, query, rescan } satisfies IndexRequest);
      this.changes.clear();
      this.pending.push({ resolve, reject });
    });
  }

  search(query: string) {
    return this.request(query) as Promise<string[]>;
  }

  graph() {
    // Reuse the in-flight or clean graph build until a file changes.
    if (!this.cachedGraph) {
      const graph = this.request() as Promise<GraphData>;
      this.cachedGraph = graph;
      graph.then(
        (data) => {
          this.lastGraph = data;
        },
        () => {
          if (this.cachedGraph === graph) this.cachedGraph = undefined;
        },
      );
    }
    return this.cachedGraph;
  }

  async readGraph() {
    // Prefer the latest build, but keep a successful earlier graph if a
    // follow-up rescan or rebuild fails.
    const first = this.graph();
    try {
      const graph = await first;
      const latest = this.graph();
      if (latest === first) return graph;
      try {
        return await latest;
      } catch {
        return this.lastGraph ?? graph;
      }
    } catch (error) {
      if (this.cachedGraph && this.cachedGraph !== first) {
        try {
          return await this.cachedGraph;
        } catch {
          // Fall through to the last successful graph, if any.
        }
      }
      if (this.lastGraph) return this.lastGraph;
      throw error;
    }
  }

  rescan() {
    // Drop the cached graph and rebuild from disk after the watcher attaches.
    this.cachedGraph = undefined;
    const graph = this.request(undefined, true) as Promise<GraphData>;
    this.cachedGraph = graph;
    graph.then(
      (data) => {
        this.lastGraph = data;
      },
      () => {
        if (this.cachedGraph === graph) this.cachedGraph = undefined;
      },
    );
    return graph;
  }

  close(error = new Error('Vault index closed')) {
    if (this.failure) return;
    this.failure = error;
    this.cachedGraph = undefined;
    this.lastGraph = undefined;
    for (const item of this.pending.splice(0)) item.reject(error);
    void this.worker.terminate();
    if (active === this) active = undefined;
  }
}

let active: VaultIndex | undefined;

export function currentIndex(root: string) {
  return active?.root === path.resolve(root) ? active : undefined;
}

export function ensureIndex(root: string) {
  return currentIndex(root) ?? startIndex(root);
}

export function startIndex(root: string) {
  resetVaultFileCache();
  active = new VaultIndex(path.resolve(root));
  return active;
}

export function resetVaultFileCache() {
  active?.close();
}
