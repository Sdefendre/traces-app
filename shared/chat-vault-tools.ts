import type { ExecuteTool } from './chat-providers';
import { replaceAllLiteral } from './replace-text';

interface VaultToolFiles {
  searchFiles?(query: string): Promise<string[]>;
  listFiles(): Promise<string[]>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
}

export function createVaultToolExecutor(files: VaultToolFiles): ExecuteTool {
  return async (toolName, args) => {
    switch (toolName) {
      case 'list_files': {
        return JSON.stringify(await files.listFiles());
      }
      case 'read_file': {
        return await files.readFile(args.path);
      }
      case 'write_file': {
        await files.writeFile(args.path, args.content);
        return `File written: ${args.path}`;
      }
      case 'edit_file': {
        if (!args.old_text) return 'Error: old_text is required';
        const content = await files.readFile(args.path);
        const updated = replaceAllLiteral(content, args.old_text, args.new_text ?? '');
        if (updated === null) {
          return `Error: Could not find the specified text in ${args.path}`;
        }
        await files.writeFile(args.path, updated);
        return `File edited: ${args.path}`;
      }
      case 'delete_file': {
        await files.deleteFile(args.path);
        return `File deleted: ${args.path}`;
      }
      case 'search_files': {
        const query = typeof args.query === 'string' ? args.query.trim() : '';
        if (!query) return 'Error: query is required';
        if (files.searchFiles) return JSON.stringify(await files.searchFiles(query));
        const needle = query.toLowerCase();
        const paths = await files.listFiles();
        const results: string[] = [];
        for (const file of paths) {
          try {
            const content = await files.readFile(file);
            if (content.toLowerCase().includes(needle)) {
              results.push(file);
            }
          } catch {
            // Skip unreadable or vanished files during search
          }
        }
        return JSON.stringify(results);
      }
      default:
        return `Unknown tool: ${toolName}`;
    }
  };
}
