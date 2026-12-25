# Blood v0.0.23 indexing pilot

Run from the repository root with Node 22 or newer. The script checks
five queries and four target lists against explicit expectations, then
prints a Blood test derived from the existing JS baseline. It reads no notes
from disk. A successful Node run alone does not establish Blood parity.

```sh
node experiments/blood-index/parity.mjs
```

## Disposable Linux cloud runner

Use a clean x86-64 Ubuntu 24.04 runner with Node 22, Clang 18 and the
[Blood v0.0.23 release](https://github.com/anomalyco/blood/releases/tag/v0.0.23)
already on PATH. Run in Bash from the checkout root. Stop on version
mismatch. The new package supplies the default namespace and entry point.
All generated files stay outside the checkout.

```bash
set -euo pipefail
blood --version | grep -E '(^|[[:space:]])v?0\.0\.23([[:space:]]|$)'
src="$PWD/experiments/blood-index"
work="$(mktemp -d)"
node "$src/parity.mjs" > "$work/cases.txt"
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

Confirm that **synthetic JS parity** actually runs and passes. Blood syntax,
package layout and behavior remain unverified until that run.

Search reports invalid, hit or miss per document. It scans bytes directly
with ASCII-only folding and whitespace trimming. No Unicode case folding,
normalization, persistent index, ranking or speed claims. Wiki targets keep
headings, order and duplicates, dropping aliases. Unlike the baseline this
scanner does not skip inline or fenced code or resolve paths. Escapes, nested
or malformed brackets and other Markdown constructs can produce different
results. Only the synthetic subset above is compared.
