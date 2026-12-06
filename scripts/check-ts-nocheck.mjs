import { readFileSync } from 'node:fs';
import ts from 'typescript';

const pragma = /^\/\/\/?\s*@ts-nocheck(?=\s|:|$)/i;
const files = process.argv.slice(2);
const paths = files.length ? files : ts.sys.readDirectory(
  '.',
  ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'],
  ['**/node_modules', '.git', '.next', 'out', 'out 2', 'dist', 'main/dist', 'release', 'scripts/.verify-out'],
).sort();

for (const path of paths) {
  const source = readFileSync(path, 'utf8');
  for (const { kind, pos, end } of ts.getLeadingCommentRanges(source, 0) ?? []) {
    if (kind !== ts.SyntaxKind.SingleLineCommentTrivia || !pragma.test(source.slice(pos, end))) {
      continue;
    }

    const line = ts.computeLineStarts(source.slice(0, pos)).length;
    console.error(`${path}:${line}: Remove @ts-nocheck and fix the underlying type errors.`);
    process.exitCode = 1;
  }
}
