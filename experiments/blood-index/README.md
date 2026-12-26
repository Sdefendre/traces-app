# Blood v0.0.23 indexing pilot

Standalone pure in-memory prototype for ASCII literal search and Markdown
wiki-link extraction/resolution, targeting `anomalyco/blood` v0.0.23 pre-alpha.
No app code, filesystem indexing, dependencies, or production paths change.

It mirrors the ASCII subset of current TypeScript behavior in:

- `search_files` in `shared/chat-vault-tools.ts`, `main/ipc/handlers.ts`, and `main/ipc/chatgpt-chat.ts`
- wiki-link extraction and target resolution in `main/ipc/vault-parser.ts` and `shared/paths.ts`

## Files

- `scanner.blood` — pure Blood prototype: `search`, `wiki`, `resolve_index`
- `src/baseline.mjs` — pure JS parity baseline
- `fixtures.mjs` — synthetic ASCII notes, queries, wiki targets, and resolver cases
- `parity.mjs` — JS assertions plus optional ASCII Blood test emitter
- `bench.mjs` — deterministic equivalent-input benchmark harness (JS baseline + Blood verifier)
- `bench-driver.blood` — Blood benchmark driver reading generated 1024-byte records

## Local JS checks (Mini)

Run from the repository root with Node 22 or newer:

```sh
node experiments/blood-index/parity.mjs
node experiments/blood-index/parity.mjs --emit-blood > /tmp/blood-cases.txt
node experiments/blood-index/bench.mjs
node experiments/blood-index/bench.mjs --emit-notes /tmp/blood-notes.txt
```

These call no compiler and read/write no notes except the explicit `/tmp`
fixture outputs above. Local checks cover the JS baseline and emitted Blood
test source only; they do not establish Blood parity.

## Cloud Blood parity (v0.0.23)

Native verification is **pending on cloud** because no Blood v0.0.23 compiler
is available on the Mini. Use a clean Linux x86-64 runner with Node 22 and
Bash from this branch checkout. Install the v0.0.23 pre-alpha compiler on
`PATH` (release asset `blood-0.0.23-linux-x86_64.tar.gz`), then stop on any
version mismatch. All generated files stay outside the checkout.

```bash
set -euo pipefail
src="$PWD/experiments/blood-index"
work="$(mktemp -d)"
blood --version | grep -E '(^|[[:space:]])v?0\.0\.23([[:space:]]|$)'
node "$src/parity.mjs"
node "$src/parity.mjs" --emit-blood > "$work/cases.txt"
cd "$work"
blood new pilot
cd pilot
test -f main.blood
printf '\n' >> main.blood
cat "$src/scanner.blood" >> main.blood
printf '\n' >> main.blood
cat "$work/cases.txt" >> main.blood
blood test
```

Confirm that **synthetic Blood parity** actually runs and passes. The
generated `test` block asserts every search case, wiki target list, and
resolver index.

## Cloud Blood benchmark

Same runner/compiler assumptions. Equivalent input is deterministic; both
runs emit/check the same per-query hits, total wiki targets, and resolved
target count. Timing deltas are raw clock values and are not a speed claim.

```bash
set -euo pipefail
src="$PWD/experiments/blood-index"
work="$(mktemp -d)"
blood --version | grep -E '(^|[[:space:]])v?0\.0\.23([[:space:]]|$)'
node "$src/bench.mjs"
cd "$work"
blood new benchpkg
cd benchpkg
test -f main.blood
node "$src/bench.mjs" --emit-notes "$PWD/notes.txt"
printf '\n' >> main.blood
cat "$src/scanner.blood" >> main.blood
printf '\n' >> main.blood
cat "$src/bench-driver.blood" >> main.blood
blood run --release > results.txt
node "$src/bench.mjs" --verify results.txt
```

Use the same `--notes N` (1–65536, default 512) on `--emit-notes` and
`--verify` to change corpus size. `--verify` checks `Q`, `CHECK`, and seven
`TIME` lines and fails on any count mismatch.

## Intended behavior

Search is literal, in-memory, whitespace-trimmed, and ASCII case-insensitive;
an empty trimmed query is invalid. Wiki extraction returns targets in document
order, drops `|alias`, keeps `#headings` for resolution, and keeps duplicates.
Fenced ```` ``` ````/`~~~` blocks and inline backtick spans are skipped.
Resolution strips `#heading`, normalizes separators and leading `./` or `/`,
prefers exact paths for explicit or `.md` targets, and resolves bare names
only when exactly one note has that basename. Duplicate basenames are
ambiguous and unresolved. Unlike `src/lib/wiki-links.ts` preview helpers, the
graph resolver mirrored here does not pick the first ambiguous candidate.

## Limitations (do not over-claim)

- **Native compiler state:** `scanner.blood` and `bench-driver.blood` have not
  been compiled or run with Blood v0.0.23 on the Mini. Syntax/API expectations
  may need cloud-side adjustment; no native pass is claimed until cloud runs
  succeed.
- **Unicode unsupported:** search, trim, and folding are ASCII-only, not full
  JS `toLowerCase()` or Unicode whitespace/normalization. Baseline fixtures
  confirm no `É`/`é` folding. Non-ASCII bytes pass through unfiltered.
- **Markdown edge cases:** only the synthetic subset is compared. Escaped or
  nested/malformed brackets, whitespace-only targets, links across unusual
  line breaks, HTML/comments, indented code blocks, blockquote/list
  indentation, mismatched fence markers/lengths, unbalanced or overlapping
  inline backtick runs, and other CommonMark/GFM constructs may differ from a
  full Markdown parser. Embeds are not treated specially.
- **Resolver edge cases:** path inputs are assumed normalized; case-distinct
  duplicate paths may differ because the baseline uses map overwrite while
  Blood scans in order. Internal `..`, trailing slashes, URL decoding,
  symlinks, and filesystem canonicalization are not resolved. No persistent
  index, incremental update, ranking, or relevance search is implemented.
- **Benchmark:** the synthetic corpus is deterministic and ASCII, and the
  resolver check is untimed because baseline uses maps while Blood scans
  linearly. Clock units/behavior still need cloud confirmation; no speed
  claim is made.
