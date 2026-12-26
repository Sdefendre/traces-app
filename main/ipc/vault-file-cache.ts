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
  private building?: Promise<GraphData>;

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
    this.building = undefined;
    this.changes.set(key, present);
  }

  private request(query?: string): Promise<Result> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.worker.postMessage({ changes: this.changes, query } satisfies IndexRequest);
      this.changes.clear();
      this.pending.push({ resolve, reject });
    });
  }

  search(query: string) {
    return this.request(query) as Promise<string[]>;
  }

  graph() {
    // The renderer and watcher both request the initial graph on vault open.
    if (!this.building) {
      const graph = (this.request() as Promise<GraphData>).finally(() => {
        if (this.building === graph) this.building = undefined;
      });
      this.building = graph;
    }
    return this.building;
  }

  close(error = new Error('Vault index closed')) {
    if (this.failure) return;
    this.failure = error;
    for (const item of this.pending.splice(0)) item.reject(error);
    void this.worker.terminate();
    if (active === this) active = undefined;
  }
}

let active: VaultIndex | undefined;

export function currentIndex(root: string) {
  return active?.root === path.resolve(root) ? active : undefined;
}

export function startIndex(root: string) {
  resetVaultFileCache();
  active = new VaultIndex(path.resolve(root));
  return active;
}

export function resetVaultFileCache() {
  active?.close();
}
