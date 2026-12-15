// Proof freshness: fail stale or recycled Before/After screenshots.
// Pure and dependency-free so it can be copied verbatim between repos. All
// GitHub access is injected as callbacks; see checkProofFreshness.

const SHA = /^[0-9a-f]{7,40}$/i
const SHA_IN_TEXT = /\b[0-9a-f]{7,40}\b/i
const MARKDOWN_OR_HTML_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]*)|<img\b([^>]*)>/gi
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i

// Files a commit may touch after the pinned SHA without making the shot stale.
export const DEFAULT_PROOF_PATH = /^docs\/(qa|evidence|screenshots|proof)\//i

/** Image destinations, alt text and offsets from Markdown and HTML. */
export function* extractImages(body) {
  const visible = (body || '').replace(/<!--[\s\S]*?-->/g, '')
  for (const match of visible.matchAll(MARKDOWN_OR_HTML_IMAGE)) {
    const htmlAttributes = match[3]
    const attr = (name) =>
      (htmlAttributes?.match(new RegExp(`\\b${name}\\s*=\\s*["']?([^"'>]*)`, 'i')) || [])[1]
    const url = htmlAttributes === undefined ? match[2] : attr('src')
    const alt = htmlAttributes === undefined ? match[1] : attr('alt') || ''
    if (url) yield { url, alt, index: match.index }
  }
}

const short = (sha) => String(sha).slice(0, 7)

function parse(url) {
  try {
    return new URL(url.startsWith('//') ? `https:${url}` : url)
  } catch {
    return undefined
  }
}

/** Ref and repo path of an image under github.com/<o>/<r>/(blob|raw)/<ref>/ or raw.githubusercontent.com/<o>/<r>/<ref>/. */
function githubRef(url, owner, repo) {
  const parsed = parse(url)
  if (!parsed) return undefined
  const parts = decodeURIComponent(parsed.pathname).split('/').filter(Boolean)
  const host = parsed.hostname.toLowerCase()
  const sameRepo = (o, r) =>
    (!owner || o?.toLowerCase() === owner.toLowerCase()) &&
    (!repo || r?.toLowerCase() === repo.toLowerCase())
  if (
    host === 'github.com' &&
    /^(blob|raw)$/.test(parts[2] || '') &&
    sameRepo(parts[0], parts[1])
  ) {
    return { ref: parts[3], path: parts.slice(4).join('/') }
  }
  if (host === 'raw.githubusercontent.com' && sameRepo(parts[0], parts[1])) {
    return { ref: parts[2], path: parts.slice(3).join('/') }
  }
  return undefined
}

/** SHA the image URL path is pinned to, or null (branch names are not pins). */
export function pinFromUrl(url) {
  const ref = githubRef(url)?.ref
  return ref && SHA.test(ref) ? ref.toLowerCase() : null
}

/** First 7-40 hex SHA in alt text / table header / label line, or null. */
export function pinFromText(text) {
  const match = String(text || '').match(SHA_IN_TEXT)
  return match ? match[0].toLowerCase() : null
}

/** Repo-relative path for an image committed to this repo, or null. */
export function repoPathFromUrl(url, owner, repo) {
  const trimmed = String(url).trim()
  const hosted = githubRef(trimmed, owner, repo)
  if (hosted) return hosted.path || null
  if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) return null
  const path = decodeURIComponent(trimmed.split(/[?#]/)[0] || '').replace(/^\.?\//, '')
  return path && !path.includes('..') && IMAGE_EXT.test(path) ? path : null
}

/** URL without query/fragment, for comparing across PR bodies. */
export function normalizeImageUrl(url) {
  const path = String(url).trim().split(/[?#]/)[0]
  return path.startsWith('//') ? `https:${path}` : path.replace(/^\.?\//, '')
}

function recaptureHint(headSha) {
  const s = short(headSha)
  return `Recapture the After screenshot at head ${s}, upload it, and put the SHA in the label (e.g. 'After @ ${s}') or commit it under a path pinned to that SHA.`
}

/**
 * @param {object} input
 * @param {Array<{url: string, kind: 'before'|'after', context?: string[]}>} input.images
 *   Before/After images found in the PR body; context = [alt, table header, label line].
 * @param {string} input.headSha  pull_request.head.sha
 * @param {number} input.pullNumber
 * @param {string} input.owner
 * @param {string} input.repo
 * @param {Array<{filename: string, sha?: string, status?: string, previous_filename?: string}>} [input.prFiles]
 * @param {(base: string, head: string) => Promise<{status: string, files: string[]}>} input.compare
 * @param {() => Promise<Array<{number: number, body: string|null}>>} input.listOtherPullBodies
 * @param {(ref: string, path: string) => Promise<string|undefined>} input.getPinnedBlob
 * @param {() => Promise<Array<{path: string, sha: string, type?: string}>>} input.getBaseTree
 * @param {RegExp} [input.proofPath]
 * @returns {Promise<{failures: string[]}>}
 */
export async function checkProofFreshness(input) {
  const { images, headSha, owner, repo, prFiles = [], proofPath = DEFAULT_PROOF_PATH } = input
  const head = String(headSha).toLowerCase()
  const failures = []
  // A branch ref shows whatever the branch holds now, not the commit the label pins.
  // Only Afters prove the change; a Before may show the base branch as it is.
  const branchRefs = new Set()
  for (const image of images) {
    if (image.kind !== 'after') continue
    const ref = githubRef(image.url, owner, repo)?.ref
    if (ref === undefined || SHA.test(ref)) continue
    branchRefs.add(image)
    failures.push(
      `Image ${image.url} uses branch ref '${ref}' instead of a commit; use a commit-pinned URL (blob/<sha>/... or raw.githubusercontent.com/${owner}/${repo}/<sha>/...). ${recaptureHint(head)}`
    )
  }
  const afters = images.filter((image) => image.kind === 'after' && !branchRefs.has(image))
  if (!afters.length) return { failures }

  // a) Pin: every After must be pinned to head, or to an ancestor followed only by proof files.
  const verdicts = new Map()
  for (const image of afters) {
    const pin = pinFromUrl(image.url) || (image.context || []).map(pinFromText).find(Boolean)
    if (!pin) {
      failures.push(
        `After image ${image.url} is not pinned to a commit (head is ${short(head)}). ${recaptureHint(head)}`
      )
      continue
    }
    if (head.startsWith(pin)) continue
    if (!verdicts.has(pin)) {
      verdicts.set(
        pin,
        input.compare(pin, head).then(
          ({ status, files }) => {
            if (status !== 'ahead' && status !== 'identical') return `is not an ancestor of head`
            const code = files.filter((file) => !proofPath.test(file))
            return code.length
              ? `has code changes after it (${code.slice(0, 5).join(', ')}${code.length > 5 ? `, +${code.length - 5} more` : ''})`
              : null
          },
          () => `could not be compared with head`
        )
      )
    }
    const problem = await verdicts.get(pin)
    if (problem) {
      failures.push(
        `After image ${image.url} is stale: pinned to ${short(pin)} but head is ${short(head)}; ${short(pin)} ${problem}. ${recaptureHint(head)}`
      )
    }
  }

  // b1) Recycled URL: the same image already appears in another PR's body.
  const urls = [...new Set(images.map((image) => normalizeImageUrl(image.url)))]
  const urlsInOtherPulls = new Map()
  for (const pull of await input.listOtherPullBodies()) {
    if (pull.number === input.pullNumber) continue
    for (const { url } of extractImages(pull.body)) {
      const normalized = normalizeImageUrl(url)
      if (!urlsInOtherPulls.has(normalized)) urlsInOtherPulls.set(normalized, pull.number)
    }
  }
  for (const url of urls) {
    const other = urlsInOtherPulls.get(url)
    if (other) {
      failures.push(
        `Image ${url} is recycled: it already appears in PR #${other}. ${recaptureHint(head)}`
      )
    }
  }

  // b2) Recycled content: a committed proof image that is a byte copy of a file already at base.
  // An After keeps the full rule and wins a revision:path shared with a Before. A Before may be
  // its own path's base file (updating a proof image), but not a copy of another base file.
  const changed = new Map()
  const goneAtHead = new Set()
  for (const { filename, sha, status, previous_filename } of prFiles) {
    if (status === 'removed') goneAtHead.add(filename)
    else changed.set(filename, sha)
    if (status === 'renamed' && previous_filename) goneAtHead.add(previous_filename)
  }
  const committed = new Map()
  for (const image of images) {
    if (branchRefs.has(image)) continue
    const { url, kind } = image
    const hosted = githubRef(url, owner, repo)
    const path = hosted?.path ?? repoPathFromUrl(url, owner, repo)
    if (!path) continue
    const ref = hosted?.ref
    const pin = ref && SHA.test(ref) ? ref.toLowerCase() : null
    const revision = pin && head.startsWith(pin) ? head : pin || ref || head
    const key = `${revision}:${path}`
    if (kind === 'before' && committed.has(key)) continue
    committed.set(key, { path, revision, kind, url, branch: Boolean(ref && !pin) })
  }
  if (committed.size) {
    const tree = (await input.getBaseTree()).filter((entry) => entry.type !== 'tree')
    for (const entry of committed.values()) {
      const { revision, kind, url, branch } = entry
      let { path } = entry
      let sha
      let lookupError
      if (revision === head) {
        sha = changed.get(path)
        if (!sha && goneAtHead.has(path)) {
          const problem = `image ${url} points at ${path}, which this PR removed or renamed.`
          failures.push(
            kind === 'before'
              ? `Before ${problem} Pin it to the base commit or recapture it.`
              : `After ${problem} ${recaptureHint(head)}`
          )
          continue
        }
        if (!sha && kind === 'before') sha = tree.find((entry) => entry.path === path)?.sha
      } else if (kind === 'after') {
        sha = await input.getPinnedBlob(revision, path)
      } else {
        // A branch may span several URL segments (codex/x or refs/heads/main).
        const parts = branch ? [revision, ...path.split('/')] : [revision, path]
        for (let i = 1; i < parts.length && !sha; i += 1) {
          const candidatePath = parts.slice(i).join('/')
          try {
            sha = await input.getPinnedBlob(parts.slice(0, i).join('/'), candidatePath)
            if (sha) path = candidatePath
          } catch (error) {
            lookupError ??= error
          }
        }
      }
      if (!sha && kind === 'before') {
        const reason = lookupError?.message ? ` ${lookupError.message}` : ''
        failures.push(
          `Could not resolve Before image ${url}. Check the path and use a commit-pinned URL.${reason}`
        )
        continue
      }
      const copy = sha
        ? tree.find((entry) => entry.sha === sha && (kind === 'after' || entry.path !== path))
        : tree.find((entry) => entry.path === path)
      if (copy) {
        const what = sha ? `its content matches ${copy.path}` : `it was not added by this PR`
        failures.push(
          `Committed image ${path} is recycled: ${what}, already on the base branch. ${recaptureHint(head)}`
        )
      }
    }
  }

  return { failures }
}
