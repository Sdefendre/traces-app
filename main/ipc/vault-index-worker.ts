import { existsSync } from 'node:fs';
import { BloodIndex } from './blood-index';
import { parentPort, workerData } from 'node:worker_threads';
import { setTimeout as delay } from 'node:timers/promises';
import { listFiles, readFile, setVaultRoot } from './file-system';
import { buildGraph, parseNote, type NoteMetadata, type GraphData, type FolderEdges } from './vault-parser';

export interface IndexRequest {
  changes: Map<string, boolean>;
  query?: string;
  rescan?: boolean;
}

setVaultRoot(workerData.root);
const required = process.env.TRACES_INDEX_ENGINE === 'required';
function createBlood() {
  return workerData.helper && existsSync(workerData.helper) && process.env.TRACES_INDEX_ENGINE !== 'js'
    ? new BloodIndex(workerData.helper) : undefined;
}
let blood = createBlood();
parentPort!.on('close', () => blood?.close());
const notes = new Map<string, NoteMetadata & { text: string }>();
let paths: string[] | undefined;

async function refresh(file: string) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const content = await readFile(file);
      const text = content.toLowerCase();
      notes.set(file, { ...parseNote(content), text });
      blood?.change(file, text);
      return;
    } catch {
      if (!attempt) await delay(100);
    }
  }
  notes.delete(file);
  blood?.change(file);
}

const recent = new Map<string, string[]>();

async function run({ changes, query, rescan }: IndexRequest): Promise<{ result: GraphData | string[]; folders?: FolderEdges }> {
  if (rescan) {
    // The watcher may attach after an earlier scan. Rebuild from disk so
    // files created, edited, or removed in that gap are not cached forever.
    recent.clear();
    notes.clear();
    paths = undefined;
    blood?.close();
    blood = createBlood();
  }
  if (changes.size) recent.clear();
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
      blood?.change(file);
      (membership ??= new Set(paths)).delete(file);
    }
  }
  if (membership) paths = [...membership].sort();
  if (blood) {
    try {
      if (query !== undefined) {
        const key = query.toLowerCase();
        const cached = recent.get(key);
        if (cached) return { result: cached };
        const result = await blood.search(paths, key);
        // Reuse recent searches as the user backspaces. Any file event
        // invalidates all hits before the next request.
        if (recent.size >= 16) recent.delete(recent.keys().next().value!);
        recent.set(key, result);
        return { result };
      }
      const relationships = await blood.relationships(paths);
      return { result: buildGraph(paths, notes, relationships), folders: relationships };
    } catch (error) {
      blood.close();
      blood = undefined;
      recent.clear();
      if (required) throw error;
      // The JS cache already contains this batch, including deletions.
    }
  }
  if (required) throw new Error('Expected packaged Blood helper');
  if (query === undefined) return { result: buildGraph(paths, notes) };
  const needle = query.toLowerCase();
  return { result: paths.filter(file => notes.get(file)?.text.includes(needle)) };
}

// One request at a time; no query sees a partially applied batch.
let queue = Promise.resolve();
parentPort!.on('message', (request: IndexRequest) => {
  queue = queue.then(async () => {
    try {
      const response = await run(request);
      parentPort!.postMessage(response, response.folders ? [response.folders.ids.buffer as ArrayBuffer] : []);
    } catch (error) {
      parentPort!.postMessage({ error });
    }
  });
});
