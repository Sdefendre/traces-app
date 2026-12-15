// before-after check: every UI PR needs real GitHub-hosted Before and After screenshots,
// and any After image must be fresh (proof-freshness.mjs). Run by .github/workflows/ui-screenshots.yml.
// Escape hatch: a human adds the "no-screenshots" label.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkProofFreshness, extractImages } from './proof-freshness.mjs';

export const NO_SCREENSHOTS_LABEL = 'no-screenshots';
// UI = the desktop renderer (src/app, src/components) and the Pages site (docs/*.html|css|svg).
const UI = /^src\/(app|components)\/.+\.(tsx|jsx|css)$|^docs\/[^/]+\.(html|css|svg)$/;
const IGNORE = /(^|\/)(__tests__|tests?|e2e)\/|\.(test|spec)\.[jt]sx?$|^src\/app\/api\//;

// GitHub-hosted image: PR uploads, or a raw/blob image path in this repo.
function hosted(u, owner, repo) {
  let x;
  try { x = new URL(u); } catch { return false; }
  const h = x.hostname.toLowerCase();
  const p = decodeURIComponent(x.pathname).toLowerCase();
  const here = `/${owner}/${repo}/`.toLowerCase();
  const img = /\.(png|jpe?g|gif|webp|svg)$/.test(p);
  if (x.protocol !== 'https:') return false;
  if (h === 'user-images.githubusercontent.com' || h === 'private-user-images.githubusercontent.com') return p.length > 1;
  if (h === 'github.com') return /^\/user-attachments\/assets\/[\w-]+$/.test(p) || (img && p.startsWith(here) && /^\/[^/]+\/[^/]+\/(blob|raw)\//.test(p));
  if (h === 'raw.githubusercontent.com') return img && p.startsWith(here);
  return false;
}

// An image is Before/After by its alt text, its table column header, or the nearest label line above it.
const kind = (s) => (String(s).match(/\b(before|after)\b/i) || [])[1]?.toLowerCase();
const both = (s) => ['before', 'after'].filter((k) => new RegExp(`\\b${k}\\b`, 'i').test(s));

/** Before/After images in a PR body: [{ url, kind, context: [alt, table header, label line] }]. */
export function findBeforeAfterImages(body, owner, repo) {
  const found = [];
  let label;
  let labelLine = '';
  let header;
  for (const line of (body || '').replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
    const row = /^\s*\|/.test(line);
    if (!row) header = undefined;
    const imgs = [...extractImages(line)];
    if (!imgs.length) {
      if (row && !header && !/^[\s|:-]+$/.test(line)) header = line.split('|');
      else if (!row && /^\W*(\w+\W+){0,2}(before|after)\b/i.test(line)) [label, labelLine] = [kind(line), line];
      continue;
    }
    for (const { url, alt, index } of imgs) {
      if (!hosted(url, owner, repo)) continue;
      const column = (row && header?.[line.slice(0, index).split('|').length - 1]) || '';
      const columnKinds = both(column);
      let ks = both(alt);
      if (!ks.length) ks = columnKinds;
      if (!ks.length && label) ks = [label];
      ks.forEach((k) => found.push({
        url, kind: k, context: [alt, !columnKinds.length || columnKinds.includes(k) ? column : '', label === k ? labelLine : ''],
      }));
    }
  }
  return found;
}

/** UI-files rule only; returns a failure message or null. */
export function checkUiScreenshots(files, body, owner, repo) {
  const ui = files.filter((f) => UI.test(f) && !IGNORE.test(f));
  if (!ui.length) return null;
  const found = new Set(findBeforeAfterImages(body, owner, repo).map((i) => i.kind));
  const missing = ['Before', 'After'].filter((k) => !found.has(k.toLowerCase()));
  if (!missing.length) return null;
  const list = ui.slice(0, 10).join(', ') + (ui.length > 10 ? `, +${ui.length - 10} more` : '');
  return `UI files changed (${list}) but PR body lacks GitHub-hosted Before/After images (missing: ${missing.join(', ')}). Add a "Before" and "After" section with images uploaded to this PR, or a human may add label ${NO_SCREENSHOTS_LABEL}.`;
}

async function main() {
  const token = process.env.GITHUB_TOKEN;
  const [owner, repo] = (process.env.GITHUB_REPOSITORY || '').split('/');
  const number = Number(process.env.PR_NUMBER);
  if (!token || !owner || !repo || !number) throw new Error('GITHUB_TOKEN, GITHUB_REPOSITORY and PR_NUMBER are required');
  const api = async (path) => {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}${path}`, {
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
    });
    if (!res.ok) throw new Error(`GitHub ${path} failed (${res.status})`);
    return res.json();
  };
  const pull = await api(`/pulls/${number}`);
  if (pull.labels.some((l) => l.name === NO_SCREENSHOTS_LABEL)) return console.log(`Label "${NO_SCREENSHOTS_LABEL}" present: screenshot check skipped.`);
  const prFiles = [];
  for (let page = 1; ; page += 1) {
    const batch = await api(`/pulls/${number}/files?per_page=100&page=${page}`);
    prFiles.push(...batch.map(({ filename, sha, status, previous_filename }) => ({ filename, sha, status, previous_filename })));
    if (batch.length < 100) break;
  }
  const failures = [checkUiScreenshots(prFiles.map((f) => f.filename), pull.body, owner, repo)].filter(Boolean);
  const fresh = await checkProofFreshness({
    images: findBeforeAfterImages(pull.body, owner, repo),
    headSha: pull.head.sha,
    pullNumber: number,
    owner,
    repo,
    prFiles,
    // Same shapes as DefendreSolutions scripts/pr-review/github.ts fetchCompare / fetchRecentPullBodies / fetchFileBlobSha / fetchTree.
    compare: async (base, head) => {
      const c = await api(`/compare/${base}...${head}`);
      return {
        status: c.status,
        files: (c.files ?? []).flatMap(({ filename, previous_filename }) =>
          previous_filename ? [filename, previous_filename] : [filename]
        ),
      };
    },
    listOtherPullBodies: async () => {
      const pulls = [];
      for (let page = 1; page <= 2; page += 1) {
        const batch = await api(`/pulls?state=all&sort=created&direction=desc&per_page=100&page=${page}`);
        pulls.push(...batch.map((p) => ({ number: p.number, body: p.body })));
        if (batch.length < 100) break;
      }
      return pulls;
    },
    getPinnedBlob: async (ref, path) => {
      const file = await api(`/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
      if (file.type !== 'file' || !file.sha) throw new Error(`No file blob for ${path} at ${ref}`);
      return file.sha;
    },
    getBaseTree: async () => (await api(`/git/trees/${pull.base.sha}?recursive=1`)).tree,
  });
  failures.push(...fresh.failures);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else console.log('Before/After check passed.');
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
