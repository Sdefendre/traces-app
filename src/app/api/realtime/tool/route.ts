import { NextResponse } from 'next/server';
import fs from 'fs/promises';
import path from 'path';
import { replaceAllLiteral } from '../../../../../shared/replace-text';
import { isMarkdownFile } from '../../../../../shared/paths';
import { realpathInsideRoot } from '../../../../../shared/vault-guard';

const IGNORE_DIRS = ['Google-Drive', 'node_modules'];
const OPENAI_VOICES = ['alloy', 'ash', 'ballad', 'coral', 'echo', 'sage', 'shimmer', 'verse'];
const GROK_VOICES = ['Ara', 'Rex', 'Sal', 'Eve', 'Leo'];

function safePath(vaultRoot: string, filePath: string): Promise<string> {
  return realpathInsideRoot(vaultRoot, filePath);
}

async function listFilesRecursive(dir: string, base?: string): Promise<string[]> {
  const root = base ?? dir;
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files: string[] = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.') || IGNORE_DIRS.includes(entry.name)) continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = await listFilesRecursive(fullPath, root);
      files.push(...sub);
    } else if (entry.isFile() && isMarkdownFile(entry.name)) {
      files.push(path.relative(root, fullPath));
    }
  }

  return files;
}

async function executeTool(
  toolName: string,
  args: Record<string, string>,
  vaultRoot: string,
): Promise<string> {
  switch (toolName) {
    case 'list_files': {
      const files = await listFilesRecursive(vaultRoot);
      return JSON.stringify(files);
    }
    case 'read_file': {
      const fullPath = await safePath(vaultRoot, args.path);
      const content = await fs.readFile(fullPath, 'utf-8');
      return content;
    }
    case 'write_file': {
      const fullPath = await safePath(vaultRoot, args.path);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, args.content, 'utf-8');
      return `File written: ${args.path}`;
    }
    case 'edit_file': {
      if (!args.old_text) return 'Error: old_text is required';
      const fullPath = await safePath(vaultRoot, args.path);
      const content = await fs.readFile(fullPath, 'utf-8');
      const updated = replaceAllLiteral(content, args.old_text, args.new_text ?? '');
      if (updated === null) {
        return `Error: Could not find the specified text in ${args.path}`;
      }
      await fs.writeFile(fullPath, updated, 'utf-8');
      return `File edited: ${args.path}`;
    }
    case 'delete_file': {
      const fullPath = await safePath(vaultRoot, args.path);
      await fs.unlink(fullPath);
      return `File deleted: ${args.path}`;
    }
    case 'search_files': {
      const query = typeof args.query === 'string' ? args.query.trim() : '';
      if (!query) return 'Error: query is required';
      const needle = query.toLowerCase();
      const files = await listFilesRecursive(vaultRoot);
      const results: string[] = [];
      for (const file of files) {
        try {
          const fullPath = await safePath(vaultRoot, file);
          const content = await fs.readFile(fullPath, 'utf-8');
          if (content.toLowerCase().includes(needle)) {
            results.push(file);
          }
        } catch {
          // Skip unreadable or vanished files during search
        }
      }
      return JSON.stringify(results);
    }
    case 'list_voices': {
      const provider = args.provider === 'grok' ? 'grok' : 'openai';
      const voices = provider === 'grok' ? GROK_VOICES : OPENAI_VOICES;
      const current = provider === 'grok' ? 'Ara' : 'verse';
      return JSON.stringify({ provider, voices, current });
    }
    case 'change_voice': {
      const provider = args.provider === 'grok' ? 'grok' : 'openai';
      const voices = provider === 'grok' ? GROK_VOICES : OPENAI_VOICES;
      const requested = args.voice?.trim();
      if (!requested) return 'Error: voice is required';
      if (!voices.includes(requested)) {
        return `Error: Invalid voice "${requested}". Available: ${voices.join(', ')}`;
      }
      return `Voice changed to ${requested}. The new voice will apply to your next response.`;
    }
    default:
      return `Unknown tool: ${toolName}`;
  }
}

export async function POST(req: Request) {
  const body = await req.json();
  const { toolName, args } = body as {
    toolName: string;
    args: Record<string, string>;
  };

  if (!toolName) {
    return NextResponse.json({ error: 'toolName is required' }, { status: 400 });
  }

  const vaultRoot =
    process.env.TRACES_VAULT_DIR ||
    process.env.VAULT_PATH ||
    path.join(process.env.HOME || process.env.USERPROFILE || '', 'Desktop', 'Traces Notes');

  try {
    const result = await executeTool(toolName, args || {}, vaultRoot);
    return NextResponse.json({ result });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Tool execution failed';
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
