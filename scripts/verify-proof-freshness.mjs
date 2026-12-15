// Same cases as DefendreSolutions scripts/pr-review/proof-freshness.test.ts, plus real traces-app PRs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkProofFreshness, pinFromText, pinFromUrl } from './pr-review/proof-freshness.mjs';
import { checkUiScreenshots, findBeforeAfterImages } from './pr-review/ui-screenshots.mjs';

const OWNER = 'Sdefendre';
const REPO = 'traces-app';
const HEAD = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
const OLD = '0f1e2d3c4b5a69788796a5b4c3d2e1f001234567';
const blob = (sha, path) => `https://github.com/${OWNER}/${REPO}/blob/${sha}/${path}?raw=true`;
const attachment = (id) => `https://github.com/user-attachments/assets/${id}`;
const fixture = (n) => JSON.parse(readFileSync(new URL(`./pr-review/fixtures/pr-${n}.json`, import.meta.url), 'utf8'));

async function check(body, o = {}) {
  return (await checkProofFreshness({
    images: findBeforeAfterImages(body, OWNER, REPO),
    headSha: o.headSha ?? HEAD,
    pullNumber: o.pullNumber ?? 900,
    owner: OWNER,
    repo: REPO,
    prFiles: o.prFiles ?? [],
    compare: async (base) => {
      if (!o.compare?.[base]) throw new Error('404');
      return o.compare[base];
    },
    listOtherPullBodies: async () => o.others ?? [],
    getBaseTree: async () => o.tree ?? [],
    getPinnedBlob: async (ref, path) => o.pinnedBlobs?.[`${ref}:${path}`],
  })).failures;
}

// Pins: URL path SHAs, label SHAs, never branch names.
assert.equal(pinFromUrl(blob(HEAD, 'docs/qa/a.png')), HEAD);
assert.equal(pinFromUrl(`https://raw.githubusercontent.com/o/r/${OLD}/a.png`), OLD);
assert.equal(pinFromUrl(blob('main', 'docs/qa/a.png')), null);
assert.equal(pinFromText('After @ a1b2c3d'), 'a1b2c3d');

// Pinned at head passes (URL, label line, table header).
assert.deepEqual(await check(`![Before](${attachment('aaa')})\n![After](${blob(HEAD, 'docs/evidence/after.png')})`), []);
assert.deepEqual(await check(`![Before](${attachment('aaa')})\nAfter @ a1b2c3d\n![desktop](${attachment('bbb')})`), []);
assert.deepEqual(await check(`| Before | After @ a1b2c3d |\n| --- | --- |\n| ![x](${attachment('aaa')}) | ![y](${attachment('bbb')}) |`), []);

// Older pin followed by code changes fails, naming pin, head and the fix.
let failures = await check(`![After](${blob(OLD, 'docs/evidence/after.png')})`, {
  compare: { [OLD]: { status: 'ahead', files: ['docs/evidence/after.png', 'src/app/page.tsx'] } },
});
assert.equal(failures.length, 1);
assert.match(failures[0], /pinned to 0f1e2d3 but head is a1b2c3d/);
assert.match(failures[0], /src\/app\/page\.tsx/);
assert.match(failures[0], /Recapture the After screenshot at head a1b2c3d, upload it, and put the SHA in the label \(e\.g\. 'After @ a1b2c3d'\)/);

// Ancestor pin followed only by proof files passes.
assert.deepEqual(await check(`![After](${blob(OLD, 'docs/evidence/after.png')})`, {
  compare: { [OLD]: { status: 'ahead', files: ['docs/evidence/after.png', 'docs/qa/notes.md'] } },
}), []);

// No pin fails.
failures = await check(`![Before](${attachment('aaa')})\n![After](${attachment('bbb')})`);
assert.equal(failures.length, 1);
assert.match(failures[0], /is not pinned to a commit \(head is a1b2c3d\)/);

// URL reused from another PR fails.
failures = await check(`![Before](${attachment('aaa')})\n![After @ a1b2c3d](${attachment('bbb')})`, {
  others: [{ number: 900, body: attachment('aaa') }, { number: 812, body: `![After](${attachment('bbb')})` }],
});
assert.equal(failures.length, 1);
assert.ok(failures[0].startsWith(`Image ${attachment('bbb')} is recycled: it already appears in PR #812.`));

// Only whole image destinations count: a longer URL sharing a prefix in another PR is not reuse.
assert.deepEqual(await check(`![Before](${attachment('aaa')})\n![After @ a1b2c3d](${attachment('bbb')})`, {
  others: [{ number: 812, body: `![After](${attachment('bbb')}-2)` }],
}), []);

// Committed image whose blob SHA copies a different base file fails; fresh content passes.
const committed = `![After](${blob(HEAD, 'docs/evidence/pr-900/after.png')})`;
failures = await check(committed, {
  prFiles: [{ filename: 'docs/evidence/pr-900/after.png', sha: 'feed' }],
  tree: [{ path: 'docs/evidence/pr-850/after.png', sha: 'feed' }],
});
assert.equal(failures.length, 1);
assert.match(failures[0], /its content matches docs\/evidence\/pr-850\/after\.png/);
assert.deepEqual(await check(committed, {
  prFiles: [{ filename: 'docs/evidence/pr-900/after.png', sha: 'cafe' }],
  tree: [{ path: 'docs/evidence/pr-850/after.png', sha: 'feed' }],
}), []);

// Head replaces a base image: the pinned blob is checked, so the old bytes still fail.
failures = await check(`![After](${blob(OLD, 'docs/evidence/after.png')})`, {
  compare: { [OLD]: { status: 'ahead', files: ['docs/evidence/after.png'] } },
  pinnedBlobs: { [`${OLD}:docs/evidence/after.png`]: 'original' },
  prFiles: [{ filename: 'docs/evidence/after.png', sha: 'replacement' }],
  tree: [{ path: 'docs/evidence/after.png', sha: 'original' }],
});
assert.equal(failures.length, 1);
assert.match(failures[0], /its content matches docs\/evidence\/after\.png/);

// A Before can show the base image that the After replaces at the same path.
const page = 'docs/qa/page.png';
const before = `![Before](${blob(OLD, page)})`;
const after = `![After @ a1b2c3d](${attachment('bbb')})`;
const pinnedBlobs = { [`${OLD}:${page}`]: 'original' };
const tree = [{ path: page, sha: 'original' }];
assert.deepEqual(await check(`${before}\n![After](${blob(HEAD, page)})`, {
  pinnedBlobs, prFiles: [{ filename: page, sha: 'replacement' }], tree,
}), []);

// Identical content at a different base path still counts as recycled.
failures = await check(`${before}\n${after}`, {
  pinnedBlobs, tree: [...tree, { path: 'docs/qa/other.png', sha: 'original' }],
});
assert.equal(failures.length, 1);
assert.match(failures[0], /its content matches docs\/qa\/other\.png/);

// An After keeps its stricter rules when a Before shares its revision and path.
for (const ref of [HEAD, 'main']) {
  failures = await check(`![After](${blob(HEAD, page)})\n![Before](${blob(ref, page)})`, { tree });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /it was not added by this PR/);
}

// Branch-ref repo image fails even with a text pin; the same image SHA-pinned passes.
const branchPath = 'docs/qa/after.png';
const branchFiles = [{ filename: branchPath, sha: 'cafe' }];
failures = await check(`![After @ a1b2c3d](${blob('main', branchPath)})`, { prFiles: branchFiles });
assert.equal(failures.length, 1);
assert.ok(failures[0].includes(`Image ${blob('main', branchPath)} uses branch ref 'main' instead of a commit`));
assert.ok(failures[0].includes('Recapture the After screenshot at head a1b2c3d'));
assert.deepEqual(await check(`![After @ a1b2c3d](${blob(HEAD, branchPath)})`, { prFiles: branchFiles }), []);

// A branch-ref Before is allowed with or without a pinned After.
const branchBefore = `![Before](${blob('main', 'docs/qa/before.png')})`;
const branchTree = [{ path: 'docs/qa/before.png', sha: 'original' }];
assert.deepEqual(await check(branchBefore, { tree: branchTree }), []);
assert.deepEqual(await check(`${branchBefore}\n${after}`, { tree: branchTree }), []);

// An After identified by alt text cannot borrow a Before heading's pin.
const label = '### Before @ a1b2c3d';
const body = `${label}\n![desktop](${attachment('aaa')})\n![After](${attachment('bbb')})`;
const [beforeImage, afterImage] = findBeforeAfterImages(body, OWNER, REPO);
assert.ok(beforeImage.context.includes(label));
assert.ok(!afterImage.context.includes(label));
failures = await check(body);
assert.equal(failures.length, 1);
assert.ok(failures[0].includes(`After image ${attachment('bbb')} is not pinned`));

// Non-UI PR without an After image passes; UI PR missing Before/After still fails.
assert.deepEqual(await check('No UI here.'), []);
assert.equal(checkUiScreenshots(['README.md'], '', OWNER, REPO), null);
assert.match(checkUiScreenshots(['src/components/layout/AppShell.tsx'], `![After @ a1b2c3d](${attachment('bbb')})`, OWNER, REPO), /missing: Before\)/);

// Real traces-app PRs.
const real = (pr, body = pr.body) =>
  check(body, { headSha: pr.headSha, pullNumber: pr.number, compare: pr.compare, prFiles: pr.prFiles, tree: pr.baseTreeImages });
const pr72 = fixture(72);
failures = await real(pr72);
assert.ok(failures.length > 0 && failures.every((f) => /pinned to 7da4b82 but head is 225cb72; 7da4b82 is not an ancestor of head/.test(f)));
const pr84 = fixture(84);
failures = await real(pr84);
assert.equal(failures.length, 2);
assert.match(failures[0], /after-1280\.png\?raw=true is stale: pinned to 5ffb9d6 but head is 0ff890b; 5ffb9d6 has code changes after it \(main\/ipc\/file-system\.ts/);
assert.deepEqual(await real(fixture(82)), []);
assert.deepEqual(await real(pr84, pr84.body.split('5ffb9d676b0d6833705b24c4626ad4f641cd9a0c').join(pr84.headSha)), []);

console.log('verify-proof-freshness: all checks passed');
