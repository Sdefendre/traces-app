import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type * as Electron from 'electron';
import {
  CHATGPT_API_RESOURCE,
  CHATGPT_CALLBACK_PATH,
  CHATGPT_JWKS_URI,
  CHATGPT_REVOCATION_ENDPOINT,
  CHATGPT_TOKEN_ENDPOINT,
  buildAuthorizeUrl,
  extractChatGptErrorBody,
  formatChatGptError,
  hasPlanUsageScope,
  parseCallbackParams,
  parseChatGptModelsResponse,
  parseJwtParts,
  parseScopes,
  TERMINAL_REFRESH_ERROR_CODES,
  verifyIdTokenClaims,
  type ChatGptAccountSummary,
  type ChatGptAuthStatus,
  type ChatGptModelInfo,
  type ChatGptSignInOptions,
  type ChatGptSignInResult,
  type ChatGptSignOutResult,
  type IdTokenClaimsExpectation,
  type VerifiedIdTokenClaims,
} from '../../shared/chatgpt-auth';
import {
  decryptSecret,
  diskSecretWhileEncryptionUnavailable,
  encryptSecret,
  getSecretStorageStatus,
  type SafeStorageLike,
} from './secret-storage';

const SIGN_IN_TIMEOUT_MS = 3 * 60 * 1000;
const REFRESH_LEEWAY_MS = 90 * 1000;
const JWKS_CACHE_TTL_MS = 15 * 60 * 1000;

/** Client IDs whose tokens must be wiped from disk even if ciphertext is present. */
const forceClearSecretClientIds = new Set<string>();

function getElectron(): typeof Electron {
  // Lazy require so pure helpers (e.g. JWKS verification) can be unit-tested in Node without Electron.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('electron') as typeof Electron;
}

// ---------------------------------------------------------------------------
// Types & Persisted State
// ---------------------------------------------------------------------------

interface StoredChatGptAccount {
  clientId: string;
  email: string | null;
  name: string | null;
  subject: string;
  idToken: string | null;
  accessToken: string | null;
  refreshToken: string | null;
  tokenType: string | null;
  expiresAt: number | null;
  scopes: string[];
  savedAt: string | null;
}

interface StoredChatGptAuthState {
  version: 1;
  extAgentHostId: string;
  activeClientId: string | null;
  accounts: Record<string, StoredChatGptAccount>;
}

export interface JwkKey {
  kty?: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

export interface JwkSet {
  keys: JwkKey[];
}

// ---------------------------------------------------------------------------
// Pure Cryptographic Helpers (also unit-tested directly under Node)
// ---------------------------------------------------------------------------

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

function selectJwkForToken(jwks: JwkSet, kid: string | undefined): JwkKey {
  const keys = Array.isArray(jwks.keys) ? jwks.keys : [];
  const rsaSigKeys = keys.filter(
    (k) => k && k.kty === 'RSA' && (!k.use || k.use === 'sig'),
  );

  if (kid) {
    const match = rsaSigKeys.find((k) => k.kid === kid);
    if (!match) {
      const err = new Error(`No matching RSA signing key found in JWKS for kid "${kid}".`) as Error & {
        code?: string;
      };
      err.code = 'jwks_kid_not_found';
      throw err;
    }
    return match;
  }

  if (rsaSigKeys.length === 1) {
    return rsaSigKeys[0];
  }

  const err = new Error('ID token header is missing kid and JWKS has multiple or zero RSA keys.') as Error & {
    code?: string;
  };
  err.code = 'jwks_kid_not_found';
  throw err;
}

export function verifyIdTokenWithJwks(
  idToken: string,
  jwks: JwkSet,
  expected: IdTokenClaimsExpectation,
): VerifiedIdTokenClaims {
  const { header, payload, signingInput, signatureB64Url } = parseJwtParts(idToken);

  if (header.alg !== 'RS256') {
    throw new Error(`Unsupported ID token signing algorithm: expected RS256, got ${String(header.alg)}.`);
  }

  const kid = typeof header.kid === 'string' && header.kid.trim() ? header.kid.trim() : undefined;
  const jwk = selectJwkForToken(jwks, kid);

  const publicKey = crypto.createPublicKey({
    key: jwk as crypto.JsonWebKey,
    format: 'jwk',
  });

  const signature = Buffer.from(signatureB64Url, 'base64url');
  const isValid = crypto.verify(
    'RSA-SHA256',
    Buffer.from(signingInput, 'utf8'),
    publicKey,
    signature,
  );
  if (!isValid) {
    throw new Error('ID token cryptographic signature verification failed.');
  }

  return verifyIdTokenClaims(payload, expected);
}

// ---------------------------------------------------------------------------
// JWKS Cache
// ---------------------------------------------------------------------------

let cachedJwks: { fetchedAt: number; data: JwkSet } | null = null;

async function fetchOpenAiJwks(forceRefresh = false): Promise<JwkSet> {
  if (!forceRefresh && cachedJwks && Date.now() - cachedJwks.fetchedAt < JWKS_CACHE_TTL_MS) {
    return cachedJwks.data;
  }

  const res = await fetch(CHATGPT_JWKS_URI, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch OpenAI JWKS (${res.status}).`);
  }

  const data = (await res.json()) as Partial<JwkSet>;
  if (!data || !Array.isArray(data.keys)) {
    throw new Error('OpenAI JWKS endpoint returned an invalid key set.');
  }

  const jwks: JwkSet = { keys: data.keys };
  cachedJwks = { fetchedAt: Date.now(), data: jwks };
  return jwks;
}

async function verifyIdTokenRemote(
  idToken: string,
  expected: IdTokenClaimsExpectation,
): Promise<VerifiedIdTokenClaims> {
  const jwks = await fetchOpenAiJwks(false);
  try {
    return verifyIdTokenWithJwks(idToken, jwks, expected);
  } catch (err) {
    const code = (err as Error & { code?: string }).code;
    if (code === 'jwks_kid_not_found') {
      const refreshedJwks = await fetchOpenAiJwks(true);
      return verifyIdTokenWithJwks(idToken, refreshedJwks, expected);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Encrypted Atomic Storage
// ---------------------------------------------------------------------------

function getAuthStorePath(): string {
  const { app } = getElectron();
  return path.join(app.getPath('userData'), 'chatgpt-auth.json');
}

interface SessionTokens {
  idToken: string | null;
  accessToken: string | null;
  refreshToken: string | null;
}

// Tokens kept only in RAM when the OS keyring cannot encrypt them.
const sessionTokensByClientId: Record<string, SessionTokens> = {};

function getSafeStorage(): SafeStorageLike {
  return getElectron().safeStorage;
}

function persistSecret(value: string | null): string | null {
  if (!value) return null;
  return encryptSecret(value, getSafeStorage());
}

function readPersistedSecret(value: unknown): { value: string | null; shouldRewrite: boolean } {
  const result = decryptSecret(value, getSafeStorage());
  return { value: result.value, shouldRewrite: result.shouldRewrite };
}

function rememberSessionTokens(state: StoredChatGptAuthState): void {
  for (const [clientId, acct] of Object.entries(state.accounts)) {
    if (acct.idToken || acct.accessToken || acct.refreshToken) {
      sessionTokensByClientId[clientId] = {
        idToken: acct.idToken,
        accessToken: acct.accessToken,
        refreshToken: acct.refreshToken,
      };
    }
  }
}

function applySessionTokens(accounts: Record<string, StoredChatGptAccount>): void {
  for (const [clientId, tokens] of Object.entries(sessionTokensByClientId)) {
    const account = accounts[clientId];
    if (!account) continue;
    accounts[clientId] = {
      ...account,
      idToken: tokens.idToken,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }
}

function clearSessionTokens(clientId: string): void {
  delete sessionTokensByClientId[clientId];
}

function readExistingDiskAccounts(): Record<string, StoredChatGptAccount> {
  try {
    const raw = fs.readFileSync(getAuthStorePath(), 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoredChatGptAuthState>;
    if (!parsed.accounts || typeof parsed.accounts !== 'object' || Array.isArray(parsed.accounts)) {
      return {};
    }
    const accounts: Record<string, StoredChatGptAccount> = {};
    for (const [clientId, acct] of Object.entries(parsed.accounts)) {
      if (!acct || typeof acct !== 'object') continue;
      accounts[clientId] = acct as StoredChatGptAccount;
    }
    return accounts;
  } catch {
    return {};
  }
}

function createEmptyState(): StoredChatGptAuthState {
  return {
    version: 1,
    extAgentHostId: `urn:uuid:${crypto.randomUUID()}`,
    activeClientId: null,
    accounts: {},
  };
}

function loadState(persistHostIdIfMissing = false): StoredChatGptAuthState {
  const storePath = getAuthStorePath();
  try {
    const raw = fs.readFileSync(storePath, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoredChatGptAuthState>;
    const extAgentHostId =
      typeof parsed.extAgentHostId === 'string' && parsed.extAgentHostId.trim()
        ? parsed.extAgentHostId.trim()
        : `urn:uuid:${crypto.randomUUID()}`;

    const accounts: Record<string, StoredChatGptAccount> = {};
    let shouldRewrite = false;
    if (parsed.accounts && typeof parsed.accounts === 'object' && !Array.isArray(parsed.accounts)) {
      for (const [key, rawAcct] of Object.entries(parsed.accounts)) {
        if (!rawAcct || typeof rawAcct !== 'object') continue;
        const a = rawAcct as unknown as Record<string, unknown>;
        const clientId =
          typeof a.clientId === 'string' && a.clientId.trim() ? a.clientId.trim() : key;
        if (!clientId) continue;
        const idToken = readPersistedSecret(a.idToken);
        const accessToken = readPersistedSecret(a.accessToken);
        const refreshToken = readPersistedSecret(a.refreshToken);
        if (idToken.shouldRewrite || accessToken.shouldRewrite || refreshToken.shouldRewrite) {
          shouldRewrite = true;
        }
        accounts[clientId] = {
          clientId,
          email: typeof a.email === 'string' && a.email.trim() ? a.email.trim() : null,
          name: typeof a.name === 'string' && a.name.trim() ? a.name.trim() : null,
          subject: typeof a.subject === 'string' ? a.subject : '',
          idToken: idToken.value,
          accessToken: accessToken.value,
          refreshToken: refreshToken.value,
          tokenType: typeof a.tokenType === 'string' ? a.tokenType : null,
          expiresAt: typeof a.expiresAt === 'number' && Number.isFinite(a.expiresAt) ? a.expiresAt : null,
          scopes: parseScopes(a.scopes as string[] | string | undefined),
          savedAt: typeof a.savedAt === 'string' ? a.savedAt : null,
        };
      }
    }

    const activeClientId =
      typeof parsed.activeClientId === 'string' && accounts[parsed.activeClientId]
        ? parsed.activeClientId
        : null;

    applySessionTokens(accounts);

    const state: StoredChatGptAuthState = {
      version: 1,
      extAgentHostId,
      activeClientId,
      accounts,
    };

    if (shouldRewrite || (persistHostIdIfMissing && !parsed.extAgentHostId)) {
      saveStateAtomic(state);
    }
    return state;
  } catch {
    const fresh = createEmptyState();
    if (persistHostIdIfMissing) {
      saveStateAtomic(fresh);
    }
    return fresh;
  }
}

function saveStateAtomic(state: StoredChatGptAuthState): void {
  const storePath = getAuthStorePath();
  fs.mkdirSync(path.dirname(storePath), { recursive: true });

  const storage = getSafeStorage();
  const encryptedAccounts: Record<string, StoredChatGptAccount> = {};
  if (!storage.isEncryptionAvailable()) {
    rememberSessionTokens(state);
    const existingDiskAccounts = readExistingDiskAccounts();
    for (const [clientId, acct] of Object.entries(state.accounts)) {
      const prev = existingDiskAccounts[clientId];
      const forceClear = forceClearSecretClientIds.has(clientId);
      encryptedAccounts[clientId] = {
        ...acct,
        idToken: diskSecretWhileEncryptionUnavailable(acct.idToken, prev?.idToken, forceClear),
        accessToken: diskSecretWhileEncryptionUnavailable(
          acct.accessToken,
          prev?.accessToken,
          forceClear,
        ),
        refreshToken: diskSecretWhileEncryptionUnavailable(
          acct.refreshToken,
          prev?.refreshToken,
          forceClear,
        ),
      };
    }
  } else {
    for (const clientId of Object.keys(sessionTokensByClientId)) {
      delete sessionTokensByClientId[clientId];
    }
    for (const [clientId, acct] of Object.entries(state.accounts)) {
      encryptedAccounts[clientId] = {
        ...acct,
        idToken: persistSecret(acct.idToken),
        accessToken: persistSecret(acct.accessToken),
        refreshToken: persistSecret(acct.refreshToken),
      };
    }
  }

  const payload: StoredChatGptAuthState = {
    version: 1,
    extAgentHostId: state.extAgentHostId,
    activeClientId: state.activeClientId,
    accounts: encryptedAccounts,
  };

  const tmpPath = `${storePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  fs.renameSync(tmpPath, storePath);
  forceClearSecretClientIds.clear();
}

// ---------------------------------------------------------------------------
// Status Mapping
// ---------------------------------------------------------------------------

function toAccountSummary(acct: StoredChatGptAccount): ChatGptAccountSummary {
  const signedIn = Boolean(acct.accessToken || acct.refreshToken);
  const planUsageEnabled = signedIn && hasPlanUsageScope(acct.scopes);
  return {
    clientId: acct.clientId,
    email: acct.email,
    name: acct.name,
    subject: acct.subject,
    signedIn,
    planUsageEnabled,
    savedAt: acct.savedAt,
  };
}

function buildAuthStatus(state: StoredChatGptAuthState, detail?: string): ChatGptAuthStatus {
  const accounts = Object.values(state.accounts).map(toAccountSummary);
  const activeAccount =
    state.activeClientId && state.accounts[state.activeClientId]
      ? toAccountSummary(state.accounts[state.activeClientId])
      : null;

  const secretStatus = getSecretStorageStatus(getSafeStorage());
  return {
    signedIn: Boolean(activeAccount?.signedIn),
    planUsageEnabled: Boolean(activeAccount?.planUsageEnabled),
    activeClientId: activeAccount ? activeAccount.clientId : null,
    activeAccount,
    accounts,
    ...(detail ? { detail } : {}),
    ...(secretStatus.warning ? { warning: secretStatus.warning } : {}),
  };
}

export function getChatGptAuthStatus(): ChatGptAuthStatus {
  return buildAuthStatus(loadState(false));
}

export function switchChatGptAccount(clientId: string): ChatGptAuthStatus {
  const state = loadState(false);
  if (clientId && state.accounts[clientId]) {
    state.activeClientId = clientId;
    saveStateAtomic(state);
  }
  return buildAuthStatus(state);
}

// ---------------------------------------------------------------------------
// Loopback OAuth Sign-In Flow
// ---------------------------------------------------------------------------

let activePendingSignIn: { cancel: () => void } | null = null;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCallbackHtml(ok: boolean, heading: string, body: string): string {
  const accent = ok ? '#22c55e' : '#ef4444';
  const badge = ok ? 'Connected' : 'Sign-in failed';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Traces — Sign in with ChatGPT</title>
  <style>
    :root { color-scheme: dark; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: #0b0b0d;
      color: #f4f4f5;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    }
    main {
      width: min(420px, calc(100vw - 32px));
      padding: 28px;
      border-radius: 14px;
      background: #141418;
      border: 1px solid #27272a;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: #d4d4d8;
      margin-bottom: 14px;
    }
    .dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: ${accent};
    }
    h1 {
      margin: 0 0 8px;
      font-size: 18px;
      font-weight: 600;
    }
    p {
      margin: 0;
      font-size: 14px;
      line-height: 1.5;
      color: #a1a1aa;
    }
  </style>
</head>
<body>
  <main>
    <div class="badge"><span class="dot"></span>${escapeHtml(badge)}</div>
    <h1>${escapeHtml(heading)}</h1>
    <p>${escapeHtml(body)}</p>
  </main>
</body>
</html>`;
}

interface TokenEndpointResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  token_type?: string;
  expires_in?: number;
  scope?: string;
}

async function exchangeAuthorizationCode(params: {
  issuedClientId: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<TokenEndpointResponse> {
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: params.issuedClientId,
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
    resource: CHATGPT_API_RESOURCE,
  });

  const res = await fetch(CHATGPT_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
  });

  const text = await res.text();
  if (!res.ok) {
    const err = extractChatGptErrorBody(text);
    const wrapped = new Error(formatChatGptError(err.code, err.message, res.status)) as Error & {
      code?: string;
    };
    wrapped.code = err.code || `http_${res.status}`;
    throw wrapped;
  }

  return JSON.parse(text) as TokenEndpointResponse;
}

export async function signInWithChatGpt(
  opts?: ChatGptSignInOptions,
): Promise<ChatGptSignInResult> {
  // Close any previous pending attempt so repeated clicks never leak ports or hang.
  if (activePendingSignIn) {
    activePendingSignIn.cancel();
    activePendingSignIn = null;
  }

  const initialState = loadState(true);
  const requestedClientId = opts?.clientId?.trim() || null;
  const existingAccount = requestedClientId ? initialState.accounts[requestedClientId] : undefined;

  const stateParam = crypto.randomBytes(32).toString('base64url');
  const nonce = crypto.randomBytes(32).toString('base64url');
  const { codeVerifier, codeChallenge } = generatePkcePair();

  return new Promise<ChatGptSignInResult>((resolve) => {
    let settled = false;
    let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
    let server: http.Server | null = null;

    const cleanup = () => {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
      if (activePendingSignIn === attemptHandle) {
        activePendingSignIn = null;
      }
      if (server) {
        const s = server;
        server = null;
        s.close();
        s.closeAllConnections?.();
      }
    };

    const finish = (result: ChatGptSignInResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const attemptHandle = {
      cancel: () => {
        finish({
          ok: false,
          status: getChatGptAuthStatus(),
          error: 'Sign-in was superseded by a new attempt.',
          errorCode: 'cancelled',
        });
      },
    };
    activePendingSignIn = attemptHandle;

    server = http.createServer(async (req, res) => {
      const host = req.headers.host || '127.0.0.1';
      const reqUrl = new URL(req.url || '/', `http://${host}`);

      if (reqUrl.pathname !== CHATGPT_CALLBACK_PATH) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
        res.end('Not found');
        return;
      }

      if (settled) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(renderCallbackHtml(true, 'Sign-in already completed', 'You can close this tab.'));
        return;
      }

      const parsed = parseCallbackParams(reqUrl, {
        state: stateParam,
        clientId: existingAccount?.clientId ?? null,
      });

      if (!parsed.ok) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(renderCallbackHtml(false, 'Could not complete sign-in', parsed.error));
        finish({
          ok: false,
          status: getChatGptAuthStatus(),
          error: parsed.error,
          errorCode: parsed.errorCode,
        });
        return;
      }

      try {
        const tokenData = await exchangeAuthorizationCode({
          issuedClientId: parsed.issuedClientId,
          code: parsed.code,
          codeVerifier,
          redirectUri,
        });

        if (!tokenData.access_token || !tokenData.id_token) {
          throw new Error('Token endpoint response did not include access_token and id_token.');
        }

        const verified = await verifyIdTokenRemote(tokenData.id_token, {
          issuedClientId: parsed.issuedClientId,
          expectedNonce: nonce,
          expectedSubject: existingAccount?.subject || null,
        });

        const tokenScopes = parseScopes(tokenData.scope);
        const grantedScopes = tokenScopes.length > 0 ? tokenScopes : parsed.scopes;
        const expiresAt =
          typeof tokenData.expires_in === 'number' && Number.isFinite(tokenData.expires_in)
            ? Date.now() + tokenData.expires_in * 1000
            : null;

        // Re-read latest state right before persisting so concurrent account entries are never lost.
        const latestState = loadState(true);
        const priorForClient = latestState.accounts[parsed.issuedClientId];

        latestState.accounts[parsed.issuedClientId] = {
          clientId: parsed.issuedClientId,
          email: verified.email ?? priorForClient?.email ?? null,
          name: verified.name ?? priorForClient?.name ?? null,
          subject: verified.sub,
          idToken: tokenData.id_token,
          accessToken: tokenData.access_token,
          refreshToken: tokenData.refresh_token ?? priorForClient?.refreshToken ?? null,
          tokenType: tokenData.token_type || 'Bearer',
          expiresAt,
          scopes: grantedScopes,
          savedAt: new Date().toISOString(),
        };
        latestState.activeClientId = parsed.issuedClientId;
        saveStateAtomic(latestState);

        const status = buildAuthStatus(latestState);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(
          renderCallbackHtml(
            true,
            'Signed in to Traces',
            'Signed in to Traces — you can close this tab.',
          ),
        );

        let models: ChatGptModelInfo[] | undefined;
        if (status.planUsageEnabled) {
          try {
            models = await listChatGptModels(parsed.issuedClientId);
          } catch {
            // Sign-in succeeded even if initial model catalog fetch transiently failed.
          }
        }

        finish({
          ok: true,
          status,
          ...(models ? { models } : {}),
          ...(status.warning ? { warning: status.warning } : {}),
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Sign-in with ChatGPT failed.';
        const errorCode = (err as Error & { code?: string }).code;
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
        res.end(renderCallbackHtml(false, 'Sign-in could not be completed', message));
        finish({
          ok: false,
          status: getChatGptAuthStatus(),
          error: message,
          ...(errorCode ? { errorCode } : {}),
        });
      }
    });

    let redirectUri = '';

    server.on('error', (err) => {
      finish({
        ok: false,
        status: getChatGptAuthStatus(),
        error: `Could not start local sign-in callback server: ${err.message}`,
        errorCode: 'loopback_server_error',
      });
    });

    server.listen(0, '127.0.0.1', () => {
      if (!server) return;
      const address = server.address() as AddressInfo | null;
      if (!address || typeof address.port !== 'number') {
        finish({
          ok: false,
          status: getChatGptAuthStatus(),
          error: 'Could not determine local sign-in callback port.',
          errorCode: 'loopback_port_error',
        });
        return;
      }

      redirectUri = `http://127.0.0.1:${address.port}${CHATGPT_CALLBACK_PATH}`;
      const authorizeUrl = buildAuthorizeUrl({
        redirectUri,
        state: stateParam,
        nonce,
        codeChallenge,
        extAgentHostId: initialState.extAgentHostId,
        existingClientId: existingAccount?.clientId ?? null,
        idTokenHint: existingAccount?.idToken ?? null,
        loginHint: existingAccount?.email ?? null,
      });

      timeoutHandle = setTimeout(() => {
        finish({
          ok: false,
          status: getChatGptAuthStatus(),
          error: 'Sign-in timed out after 3 minutes. Please try again.',
          errorCode: 'timeout',
        });
      }, SIGN_IN_TIMEOUT_MS);

      const { shell } = getElectron();
      shell.openExternal(authorizeUrl).catch((err) => {
        finish({
          ok: false,
          status: getChatGptAuthStatus(),
          error: `Could not open browser for ChatGPT sign-in: ${err instanceof Error ? err.message : String(err)}`,
          errorCode: 'open_external_failed',
        });
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Serialized Token Refresh
// ---------------------------------------------------------------------------

const inFlightRefreshes = new Map<string, Promise<string>>();

async function performTokenRefresh(
  targetClientId: string,
  forceRefresh: boolean,
): Promise<string> {
  const state = loadState(false);
  const account = state.accounts[targetClientId];
  if (!account) {
    throw new Error('ChatGPT account not found. Sign in with ChatGPT in Settings > AI & Models.');
  }

  if (
    !forceRefresh &&
    account.accessToken &&
    (!account.expiresAt || account.expiresAt - Date.now() > REFRESH_LEEWAY_MS)
  ) {
    return account.accessToken;
  }

  if (!account.refreshToken) {
    account.accessToken = null;
    account.expiresAt = null;
    saveStateAtomic(state);
    throw new Error('Your ChatGPT session expired. Sign in with ChatGPT again in Settings > AI & Models.');
  }

  // Per SIWC spec: omit `scope` on refresh requests so granted scopes are preserved.
  const form = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: targetClientId,
    refresh_token: account.refreshToken,
    resource: CHATGPT_API_RESOURCE,
  });

  const res = await fetch(CHATGPT_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
  });

  const bodyText = await res.text();
  if (!res.ok) {
    const errDetail = extractChatGptErrorBody(bodyText);
    const code = errDetail.code || '';
    const isTerminal =
      TERMINAL_REFRESH_ERROR_CODES.has(code) ||
      res.status === 401 ||
      (res.status === 400 && /refresh|grant|token/i.test(`${code} ${errDetail.message ?? ''}`));

    if (isTerminal) {
      const latest = loadState(false);
      const stored = latest.accounts[targetClientId];
      if (stored) {
        // Clear unusable tokens while retaining clientId/email/subject/extAgentHostId for seamless re-auth.
        stored.accessToken = null;
        stored.refreshToken = null;
        stored.expiresAt = null;
        saveStateAtomic(latest);
      }
      throw new Error(formatChatGptError(code || 'invalid_grant', errDetail.message, res.status));
    }

    throw new Error(formatChatGptError(code, errDetail.message, res.status));
  }

  const tokenData = JSON.parse(bodyText) as TokenEndpointResponse;
  if (!tokenData.access_token) {
    throw new Error('ChatGPT token refresh response did not include an access_token.');
  }

  const latest = loadState(false);
  const stored = latest.accounts[targetClientId];
  if (!stored) {
    throw new Error('ChatGPT account was removed during token refresh.');
  }

  const newScopes = parseScopes(tokenData.scope);
  stored.accessToken = tokenData.access_token;
  if (tokenData.refresh_token) {
    stored.refreshToken = tokenData.refresh_token;
  }
  if (tokenData.id_token) {
    stored.idToken = tokenData.id_token;
  }
  if (tokenData.token_type) {
    stored.tokenType = tokenData.token_type;
  }
  if (typeof tokenData.expires_in === 'number' && Number.isFinite(tokenData.expires_in)) {
    stored.expiresAt = Date.now() + tokenData.expires_in * 1000;
  }
  if (newScopes.length > 0) {
    stored.scopes = newScopes;
  }
  stored.savedAt = new Date().toISOString();

  // Persist replacement access_token + refresh_token atomically together.
  saveStateAtomic(latest);
  return stored.accessToken;
}

export async function getValidAccessToken(
  clientId?: string,
  opts?: { forceRefresh?: boolean },
): Promise<string> {
  const state = loadState(false);
  const targetClientId = clientId?.trim() || state.activeClientId;
  if (!targetClientId) {
    throw new Error('Not signed in with ChatGPT. Sign in in Settings > AI & Models.');
  }

  const account = state.accounts[targetClientId];
  if (!account || (!account.accessToken && !account.refreshToken)) {
    throw new Error('Not signed in with ChatGPT. Sign in in Settings > AI & Models.');
  }

  const forceRefresh = Boolean(opts?.forceRefresh);
  if (
    !forceRefresh &&
    account.accessToken &&
    (!account.expiresAt || account.expiresAt - Date.now() > REFRESH_LEEWAY_MS)
  ) {
    return account.accessToken;
  }

  const existingRefresh = inFlightRefreshes.get(targetClientId);
  if (existingRefresh) {
    return existingRefresh;
  }

  const refreshPromise = performTokenRefresh(targetClientId, forceRefresh).finally(() => {
    inFlightRefreshes.delete(targetClientId);
  });
  inFlightRefreshes.set(targetClientId, refreshPromise);
  return refreshPromise;
}

// ---------------------------------------------------------------------------
// Revocation & Sign-Out
// ---------------------------------------------------------------------------

async function revokeRefreshTokenWithRetry(
  refreshToken: string,
  clientId: string,
): Promise<{ revoked: boolean; detail?: string }> {
  const form = new URLSearchParams({
    token: refreshToken,
    token_type_hint: 'refresh_token',
    client_id: clientId,
  });

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(CHATGPT_REVOCATION_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: form.toString(),
      });
      if (res.ok) {
        return { revoked: true };
      }
      if (res.status >= 500 && attempt === 0) {
        continue;
      }
      const errBody = extractChatGptErrorBody(await res.text());
      return {
        revoked: false,
        detail: errBody.message || `Remote revocation returned HTTP ${res.status}.`,
      };
    } catch (err) {
      if (attempt === 0) continue;
      return {
        revoked: false,
        detail: err instanceof Error ? err.message : 'Network error during remote token revocation.',
      };
    }
  }

  return { revoked: false, detail: 'Remote token revocation failed.' };
}

export async function signOutChatGpt(clientId?: string): Promise<ChatGptSignOutResult> {
  const state = loadState(false);
  const targetClientId = clientId?.trim() || state.activeClientId;

  if (!targetClientId || !state.accounts[targetClientId]) {
    return {
      ok: true,
      revokedRemotely: false,
      status: buildAuthStatus(state),
    };
  }

  const account = state.accounts[targetClientId];
  let revokedRemotely = false;
  let detail: string | undefined;

  if (account.refreshToken) {
    const revResult = await revokeRefreshTokenWithRetry(account.refreshToken, targetClientId);
    revokedRemotely = revResult.revoked;
    detail = revResult.detail;
  }

  // Re-load right before mutating to preserve any concurrent state updates.
  const latest = loadState(false);
  const target = latest.accounts[targetClientId];
  if (target) {
    // Clear tokens locally while retaining clientId/email/subject/extAgentHostId for seamless re-auth.
    target.accessToken = null;
    target.refreshToken = null;
    target.idToken = null;
    target.expiresAt = null;
    clearSessionTokens(targetClientId);
    // Sign-out must drop ciphertext too, even when the keyring is unavailable.
    forceClearSecretClientIds.add(targetClientId);
  }

  if (latest.activeClientId === targetClientId) {
    const fallbackSignedIn = Object.values(latest.accounts).find(
      (acct) => acct.clientId !== targetClientId && Boolean(acct.accessToken || acct.refreshToken),
    );
    latest.activeClientId = fallbackSignedIn ? fallbackSignedIn.clientId : null;
  }

  saveStateAtomic(latest);
  const status = buildAuthStatus(latest);

  return {
    ok: true,
    revokedRemotely,
    status,
    ...(detail ? { detail } : {}),
  };
}

// ---------------------------------------------------------------------------
// Dynamic Model Catalog (`GET https://api.openai.com/v1/models`)
// ---------------------------------------------------------------------------

export async function listChatGptModels(clientId?: string): Promise<ChatGptModelInfo[]> {
  const state = loadState(false);
  const targetClientId = clientId?.trim() || state.activeClientId;
  if (!targetClientId) return [];

  const account = state.accounts[targetClientId];
  if (!account || (!account.accessToken && !account.refreshToken)) return [];
  if (!hasPlanUsageScope(account.scopes)) return [];

  let accessToken = await getValidAccessToken(targetClientId);

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch(`${CHATGPT_API_RESOURCE}/models`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (res.status === 401 && attempt === 0) {
      accessToken = await getValidAccessToken(targetClientId, { forceRefresh: true });
      continue;
    }

    if (!res.ok) {
      const errDetail = extractChatGptErrorBody(await res.text());
      throw new Error(formatChatGptError(errDetail.code, errDetail.message, res.status));
    }

    const json: unknown = await res.json();
    return parseChatGptModelsResponse(json);
  }

  return [];
}
