# Pages marketing site

The public site is static files in `docs/`, deployed to https://sdefendre.github.io/traces-app/. It describes Traces, links to desktop releases, and shows how to build from source. It has no vault.

## Sub-features

- `pages-live` serves the live Pages URL.
- `pages-hero` shows the eyebrow `A DESKTOP WORKSPACE, NOT A CLOUD VAULT`, the Traces hero, and the `Download release` / `Build from source` CTAs.
- `pages-principles` shows the three-item strip `Plain markdown`, `Visible connections`, `Bring your own AI` under the hero.
- `pages-sections` exposes `#overview`, `#features`, and `#run`.
- `pages-clone` shows the clone and `pnpm dev` commands.
- `pages-copy` copies those commands from the `Copy` button.
- `pages-local-docs` can be checked from `docs/index.html` in this checkout when live Pages is not enough or when you need the branch copy.

## How to get to it (user POV)

- Open https://sdefendre.github.io/traces-app/ in a browser.
- Choose `Build from source` or scroll to `#run`.
- Choose `Download release` (or `Releases` / `GitHub` in the nav, or the footer GitHub link).
- Choose `Copy` next to the clone commands.

## Driving it with verify-traces

Preconditions:

- Network can reach `sdefendre.github.io`. This check does not launch Electron and does not need `run.env`.
- Do not send vault files anywhere.

- **Live fetch.** Run `.cursor/skills/verify-traces/helpers/pages-check.sh` (with no argument it writes to `$TRACES_VERIFY_EVIDENCE/pages` when `run.env` is sourced, or `.cursor/skills/verify-traces/evidence/pages` when run standalone — do not pass `"$TRACES_VERIFY_EVIDENCE/pages"` without `run.env` sourced, as it expands to `/pages`). Exit code 0. The script writes `pages.html` and asserts the title `Traces. Local-first knowledge workspace`, section ids `overview`, `features`, `run`, `data-copy`, `id="clone"`, `git clone https://github.com/Sdefendre/traces-app.git`, `pnpm dev`, `https://sdefendre.github.io/traces-app/`, `Download release`, `Build from source`, `Download or build it.`, `Node 22`, `pnpm 10`, `Galaxy, Terrain, Cluster, and Particle`, the copy fallback label `Select + Cmd/Ctrl+C`, the hero eyebrow `A DESKTOP WORKSPACE, NOT A CLOUD VAULT`, and the principles strip `aria-label="Traces principles"`.
- **Hero.** Open the live URL in a browser if you have one. The eyebrow above the H1 reads `A DESKTOP WORKSPACE, NOT A CLOUD VAULT`. The H1 is `Traces`. Primary CTA text is `Download release` and points at `https://github.com/Sdefendre/traces-app/releases`. Ghost CTA is `Build from source` and points at `#run`. Tabbing onto either CTA or `Copy` shows a focus outline.
- **Principles.** Under the hero, `section.principles` lists `01 Plain markdown`, `02 Visible connections`, `03 Bring your own AI`. On narrow viewports the three stack vertically.
- **Sections.** `#features` cards include GRAPH, EDITOR, TRACESAI, and LOCAL-FIRST. GRAPH copy names Galaxy, Terrain, Cluster, and Particle. `#run` heading is `Download or build it.` The blurb links to GitHub Releases and asks for Node 22 and pnpm 10.
- **Copy button.** Choose `Copy` (`[data-copy]`). The label becomes `Copied`, then `Copy` again after 1.4 s. If both the clipboard API and `execCommand("copy")` fail, the clone block is selected and the label becomes `Select + Cmd/Ctrl+C` for 2.4 s; since `1d86c86`, the fallback restores keyboard focus to the `Copy` button and `#clone` wraps without overlapping it. That clipboard fallback is an environment limit, not a product bug, as long as the button stays present and focused.
- **Local docs.** If you need this branch rather than deployed Pages, read `docs/index.html` in the checkout or serve `docs/` with `python3 -m http.server` from that directory and run `TRACES_PAGES_URL=http://127.0.0.1:8000/ .cursor/skills/verify-traces/helpers/pages-check.sh` (pass an explicit output directory if you do not want to overwrite the live `pages.html`). To verify copy-fallback focus and narrow/wide wrapping in a browser, serve the repo root on localhost and open `/scripts/verify-pages.html` (added in `1d86c86`), which prints `PASS`. Do not treat a local serve as proof that GitHub Pages deployed.
- **Proof.** Keep `pages.html` from `pages-check.sh` and, if a browser was used, a screenshot of `#run` under `$TRACES_VERIFY_EVIDENCE/pages/`. Record whether the proof used the live URL or `docs/`.

Module support, not a substitute: `pnpm verify:webmcp` registers marketing tools `get-product-info`, `get-install-instructions`, `get-github-url`, `get-contact`, and `jump-to-section` against a fake `document.modelContext`. Ordinary browsers have no WebMCP. The page must stay usable without it.

## Gotchas

- The desktop app and the Pages site are different surfaces. A green Pages check does not prove Electron.
- Live Pages deploys from `main` via `.github/workflows/pages.yml`. A branch change in `docs/` is not live until it lands.
- The only GitHub slugs this map uses are `Sdefendre/traces-app` and `sdefendre.github.io/traces-app`.
- The page and `docs/webmcp.js` `get-install-instructions` both say Node 22 and pnpm 10. If they disagree again, report the mismatch. Do not change this map to match a stale tool answer.
- `docs/webmcp.js` never reads a vault. If a tool returned note text, that would be a product bug. Current tools return public product facts only.
