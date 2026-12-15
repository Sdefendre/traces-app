// Same cases as DefendreSolutions scripts/pr-review/proof-freshness.test.ts, plus real traces-app PRs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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

const check = (body, options = {}) => checkImages(findBeforeAfterImages(body, OWNER, REPO), options);

async function checkImages(images, o = {}) {
  return (await checkProofFreshness({
    images,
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

// A removed or renamed-away path exists at base, but cannot resolve at head.
const removed = { filename: page, status: 'removed', sha: 'original' };
const renamed = { filename: 'new.png', previous_filename: page, status: 'renamed', sha: 'original' };
const headUrl = blob(HEAD, page);
const headBefore = `![Before](${headUrl})\n${after}`;
for (const file of [removed, renamed]) {
  for (const url of [headUrl, page]) {
    failures = await checkImages([{ kind: 'before', url }, ...findBeforeAfterImages(after, OWNER, REPO)], {
      prFiles: [file], tree,
    });
    assert.equal(failures.length, 1);
    assert.ok(failures[0].includes(`Before image ${url}`));
    assert.match(failures[0], /removed or renamed/);
  }
  assert.deepEqual(await check(`${before}\n${after}`, { prFiles: [file], pinnedBlobs, tree }), []);
  assert.deepEqual(await check(headBefore, {
    prFiles: [file, { filename: page, status: 'added', sha: 'replacement' }], tree,
  }), []);
}
assert.deepEqual(await check(headBefore, { tree }), []);

// A deleted After still fails when base moved the file, even if the Before shares its URL.
for (const url of [attachment('aaa'), headUrl]) {
  failures = await check(`![Before](${url})\n![After](${headUrl})`, {
    prFiles: [removed], tree: [{ path: 'archived.png', sha: 'original' }],
  });
  assert.equal(failures.length, 1);
  assert.ok(failures[0].includes(`After image ${headUrl}`));
  assert.match(failures[0], /Recapture the After screenshot at head a1b2c3d/);
}

// Exercise relative paths directly because traces-app only accepts hosted URLs in PR bodies.
const other = 'docs/qa/other.png';
for (const url of [blob(OLD, page), blob(HEAD, page), page]) {
  failures = await checkImages([{ kind: 'before', url }, ...findBeforeAfterImages(after, OWNER, REPO)], {
    pinnedBlobs, tree: [...tree, { path: other, sha: 'original' }],
  });
  assert.equal(failures.length, 1);
  assert.ok(failures[0].includes(`its content matches ${other}`));
}

// An After keeps its stricter rules when a Before shares its revision and path.
for (const ref of [HEAD, 'main']) {
  failures = await check(`![After](${blob(HEAD, page)})\n![Before](${blob(ref, page)})`, {
    tree, pinnedBlobs: { [`main:${page}`]: 'original' },
  });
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

// A unique branch-ref Before is allowed in a README PR with or without a pinned After.
const beforePath = 'docs/qa/before.png';
const branchBefore = `![Before](${blob('evidence', beforePath)})`;
const readme = {
  prFiles: [{ filename: 'README.md', sha: 'updated' }],
  pinnedBlobs: { [`evidence:${beforePath}`]: 'unique' },
  tree: [{ path: other, sha: 'original' }],
};
assert.deepEqual(await check(branchBefore, readme), []);
assert.deepEqual(await check(`${branchBefore}\n${after}`, readme), []);

// A branch Before can copy a base image even when it is outside the PR diff.
const copyPath = 'docs/qa/pr-900/before.png';
for (const ref of ['evidence', 'codex/fix-x']) {
  failures = await check(`![Before](${blob(ref, copyPath)})\n${after}`, {
    pinnedBlobs: { [`${ref}:${copyPath}`]: 'copy' },
    tree: [{ path: 'docs/qa/pr-850/after.png', sha: 'copy' }],
  });
  assert.equal(failures.length, 1);
  assert.match(failures[0], /its content matches docs\/qa\/pr-850\/after\.png/);
}

// A Before on main uses its own bytes even when head replaces the file.
const onMain = `![Before](${blob('main', page)})\n${after}`;
const replacement = {
  prFiles: [{ filename: page, sha: 'replacement' }],
  pinnedBlobs: { [`main:${page}`]: 'original' },
};
assert.deepEqual(await check(onMain, { ...replacement, tree: [...tree, { path: other, sha: 'replacement' }] }), []);
failures = await check(onMain, { ...replacement, tree: [{ path: other, sha: 'original' }] });
assert.equal(failures.length, 1);
assert.ok(failures[0].includes(`its content matches ${other}`));

// A README-only PR can omit the After. With an After, the Before must resolve.
const slashUrl = blob('feature/one', beforePath);
const slashBefore = `![Before](${slashUrl})`;
assert.deepEqual(await check(slashBefore, { prFiles: [{ filename: 'README.md' }] }), []);
failures = await check(`${slashBefore}\n${after}`);
assert.equal(failures.length, 1);
assert.ok(failures[0].includes(`Could not resolve Before image ${slashUrl}`));
assert.match(failures[0], /use a commit-pinned URL/);
assert.deepEqual(await check(`${slashBefore}\n${after}`, {
  pinnedBlobs: { [`feature/one:${beforePath}`]: 'unique' },
}), []);

// Raw refs/heads links use the resolved file path for the same-path exception.
for (const prefix of [
  `https://github.com/${OWNER}/${REPO}/raw/refs/heads/main`,
  `https://raw.githubusercontent.com/${OWNER}/${REPO}/refs/heads/main`,
]) {
  assert.deepEqual(await check(`![Before](${prefix}/${beforePath})\n${after}`, {
    pinnedBlobs: { [`refs/heads/main:${beforePath}`]: 'original' },
    tree: [{ path: beforePath, sha: 'original' }],
  }), []);
}

// A rejected branch After should not also fail the content check.
failures = await check(`![After](${blob('main', branchPath)})\n${after}`, {
  tree: [{ path: branchPath, sha: 'original' }],
});
assert.equal(failures.length, 1);
assert.match(failures[0], /uses branch ref 'main'/);

// An After identified by alt text cannot borrow a Before heading's pin.
const label = '### Before @ a1b2c3d';
const body = `${label}\n![desktop](${attachment('aaa')})\n![After](${attachment('bbb')})`;
const [beforeImage, afterImage] = findBeforeAfterImages(body, OWNER, REPO);
assert.ok(beforeImage.context.includes(label));
assert.ok(!afterImage.context.includes(label));
failures = await check(body);
assert.equal(failures.length, 1);
assert.ok(failures[0].includes(`After image ${attachment('bbb')} is not pinned`));

// A Before column cannot pin an After in the same cell.
failures = await check(`| Before @ a1b2c3d |\n| --- |\n| ![Before](${attachment('aaa')}) ![After](${attachment('bbb')}) |`);
assert.equal(failures.length, 1);
assert.ok(failures[0].includes(`After image ${attachment('bbb')} is not pinned`));

// A column without a Before/After kind can pin an image identified by its alt text.
assert.deepEqual(await check(`| Desktop @ a1b2c3d |\n| --- |\n| ![After](${attachment('bbb')}) |`), []);

// Non-UI PR without an After image passes; UI PR missing Before/After still fails.
assert.deepEqual(await check('No UI here.'), []);
assert.equal(checkUiScreenshots(['README.md'], '', OWNER, REPO), null);
assert.match(checkUiScreenshots(['src/components/layout/AppShell.tsx'], `![After @ a1b2c3d](${attachment('bbb')})`, OWNER, REPO), /missing: Before\)/);

// Exercise the CLI's GitHub adapters with local responses in an isolated process.
function inspect(body, expectedStatus = 1, files = []) {
  const responses = {
    '/pulls/900': { body, head: { sha: 'a1b2c3d' }, base: { sha: '1234567' }, labels: [] },
    '/pulls/900/files': [{ filename: 'src/app/page.tsx' }, ...files],
    '/pulls': [],
    '/git/trees/1234567': { tree: [] },
    '/compare/0f1e2d3...a1b2c3d': {
      status: 'ahead',
      files: [{ status: 'renamed', filename: 'docs/evidence/old-page.tsx', previous_filename: 'src/app/page.tsx' }],
    },
  };
  const stub = `globalThis.fetch = async (url) => {
    const { pathname, searchParams } = new URL(url);
    const path = pathname.slice('/repos/${OWNER}/${REPO}'.length);
    if (path === '/contents/docs/qa/before.png' && searchParams.get('ref') === 't3/x')
      return Response.json({ type: 'file', sha: 'unique' });
    if (path.startsWith('/contents/')) return new Response(null, { status: 404 });
    const replies = ${JSON.stringify(responses)};
    if (!(path in replies)) throw new Error('Unexpected request for ' + path);
    return Response.json(replies[path]);
  };`;
  const result = spawnSync(process.execPath, [
    '--import', `data:text/javascript,${encodeURIComponent(stub)}`, 'pr-review/ui-screenshots.mjs',
  ], {
    cwd: new URL('.', import.meta.url),
    env: { GITHUB_REPOSITORY: `${OWNER}/${REPO}`, PR_NUMBER: '900', GITHUB_TOKEN: 'unused' },
    encoding: 'utf8',
  });
  assert.equal(result.status, expectedStatus, result.stderr);
  return result.stderr;
}
// The PR files adapter must preserve both removal status and the source of a rename.
for (const file of [removed, renamed]) {
  const message = inspect(`![Before](${attachment('aaa')})\n![After](${blob('a1b2c3d', page)})`, 1, [file]);
  assert.match(message, /removed or renamed/);
}
inspect(`![Before](${blob('t3/x', beforePath)})\n${after}`, 0);
const missingUrl = blob('missing', beforePath);
const missing = inspect(`![Before](${missingUrl})\n${after}`);
assert.ok(missing.includes(`Could not resolve Before image ${missingUrl}`));
assert.match(missing, /404/);
assert.match(missing, /use a commit-pinned URL/);
assert.match(inspect(`![Before](${attachment('aaa')})\n![After @ 0f1e2d3](${attachment('bbb')})`),
  /has code changes after it \(src\/app\/page\.tsx\)/);

// Real traces-app PRs. Unchanged paths have the same blob at the pin and head.
function real(pr, body = pr.body) {
  const pinnedBlobs = Object.fromEntries(Object.entries(pr.compare).flatMap(([pin, diff]) =>
    pr.prFiles.filter(({ filename }) => !diff.files.includes(filename)).map(({ filename, sha }) => [`${pin}:${filename}`, sha])
  ));
  return check(body, { headSha: pr.headSha, pullNumber: pr.number, compare: pr.compare, prFiles: pr.prFiles, pinnedBlobs, tree: pr.baseTreeImages });
}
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
