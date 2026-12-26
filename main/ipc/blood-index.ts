import { spawn } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';

interface Edit { id: number; text: string; active: boolean }

function groups(paths: string[], key: (file: string) => string) {
  const buckets = new Map<string, number[]>();
  paths.forEach((file, i) => {
    const name = key(file);
    const group = buckets.get(name);
    if (group) group.push(i);
    else buckets.set(name, [i]);
  });
  return [...buckets.values()];
}

// Only the serialized vault worker calls this. No filesystem paths, environment
// credentials or vault handle are passed to the sidecar.
export class BloodIndex {
  private slots = new Map<string, number>();
  private free: number[] = [];
  private edits = new Map<number, Edit>();
  private child;
  private pending?: { resolve: (ids: number[]) => void; reject: (err: Error) => void };
  private closed = false;

  constructor(executable: string) {
    this.child = spawn(executable, [], { cwd: '/', env: {}, stdio: ['pipe', 'pipe', 'ignore'] });
    const stop = () => this.close();
    this.child.on('error', stop);
    this.child.on('exit', stop);
    this.child.stdin.on('error', stop);
    this.child.stdout.on('error', stop);
    const lines = createInterface({ input: this.child.stdout });
    lines.on('error', stop);
    lines.on('line', line => {
      try {
        const ids = JSON.parse(line);
        if (!this.pending || !Array.isArray(ids) || !ids.every(Number.isSafeInteger)) return stop();
        this.pending.resolve(ids);
        this.pending = undefined;
      } catch { stop(); }
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.pending?.reject(new Error('Blood index unavailable'));
    this.pending = undefined;
    this.child.kill();
  }

  change(file: string, text?: string) {
    let id = this.slots.get(file);
    if (text === undefined) {
      if (id === undefined) return;
      this.slots.delete(file);
      this.free.push(id);
    } else if (id === undefined) {
      id = this.free.pop() ?? this.slots.size;
      this.slots.set(file, id);
    }
    this.edits.set(id, { id, text: text ?? '', active: text !== undefined });
  }

  private async send(query: string | undefined, folders: number[][] = [], roots: number[][] = []) {
    if (this.closed) throw new Error('Blood index closed');
    const batch = [...this.edits.values()];
    const edits = batch.map(({ id, text, active }) => ({ id, size: Buffer.byteLength(text), active }));
    const message = JSON.stringify({
      edits, search: query !== undefined, query: query ?? '', folders, roots,
    });
    this.edits.clear();
    const timer = setTimeout(() => this.close(), 15000);
    try {
      return await new Promise<number[]>((resolve, reject) => {
        this.pending = { resolve, reject };
        const stream = this.child.stdin;
        stream.cork();
        stream.write(message + '\n');
        for (const edit of batch) if (edit.text) stream.write(edit.text);
        stream.uncork();
      });
    } finally { clearTimeout(timer); }
  }

  async search(paths: string[], query: string) {
    const hits = new Set(await this.send(query));
    return paths.filter(file => hits.has(this.slots.get(file) ?? -1));
  }

  async relationships(paths: string[]) {
    const folders = groups(paths, path.posix.dirname);
    const roots = groups(paths, file => file.split('/')[0]);
    const siblingEnd = folders.reduce((sum, g) => sum + g.length * (g.length - 1), 0);
    let expected = siblingEnd;
    for (let i = 0; i < roots.length; i++) {
      for (let j = i + 1; j < roots.length; j++) {
        expected += 2 * Math.min(3, roots[i].length, roots[j].length);
      }
    }
    const ids = await this.send(undefined, folders, roots);
    if (ids.length !== expected || ids.some(i => i < 0 || i >= paths.length)) throw new Error('Invalid Blood graph');
    return { ids: Uint32Array.from(ids), siblingEnd, offset: 0 };
  }
}
