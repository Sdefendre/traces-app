import { parentPort, workerData } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { listFiles, readFile, setVaultRoot } from './file-system';
import { buildGraph, parseNote, type NoteMetadata } from './vault-parser';

export interface IndexRequest {
  changes: Map<string, boolean>;
  query?: string;
}

setVaultRoot(workerData);
const notes = new Map<string, NoteMetadata & { text: string }>();
let paths: string[] | undefined;

async function refresh(file: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const content = await readFile(file);
      notes.set(file, { ...parseNote(content), text: content.toLowerCase() });
      return;
    } catch {
      if (!attempt) await delay(100);
    }
  }
  notes.delete(file);
}

async function run({ changes, query }: IndexRequest) {
  if (!paths) {
    const files = await listFiles();
    // Bound concurrent filesystem work on cold open.
    for (let i = 0; i < files.length; i += 16) {
      await Promise.all(files.slice(i, i + 16).map(refresh));
    }
    paths = files;
  }
  let membership: Set<string> | undefined;
  for (const [file, present] of changes) {
    if (present) {
      const known = notes.has(file);
      await refresh(file);
      if (!known && notes.has(file)) (membership ??= new Set(paths)).add(file);
    } else {
      notes.delete(file);
      (membership ??= new Set(paths)).delete(file);
    }
  }
  if (membership) paths = [...membership].sort();
  if (query === undefined) return buildGraph(paths, notes);
  const needle = query.toLowerCase();
  return paths.filter(file => notes.get(file)?.text.includes(needle));
}

// One request at a time; no query sees a partially applied batch.
let queue = Promise.resolve();
parentPort!.on('message', (request: IndexRequest) => {
  queue = queue.then(async () => {
    try {
      parentPort!.postMessage({ result: await run(request) });
    } catch (error) {
      parentPort!.postMessage({ error });
    }
  });
});
