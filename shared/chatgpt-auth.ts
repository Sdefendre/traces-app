/**
 * OpenAI "Sign in with ChatGPT" (SIWC) open-source token-sharing contract.
 * Spec: https://developers.openai.com/siwc/token-sharing-open-source/sign-in
 */

export const CHATGPT_ISSUER = 'https://auth.openai.com';
export const CHATGPT_AUTHORIZE_ENDPOINT = 'https://auth.openai.com/api/accounts/authorize';
export const CHATGPT_TOKEN_ENDPOINT = 'https://auth.openai.com/api/accounts/oauth/token';
export const CHATGPT_REVOCATION_ENDPOINT = 'https://auth.openai.com/api/accounts/oauth/revoke';
export const CHATGPT_JWKS_URI = 'https://auth.openai.com/.well-known/jwks.json';
export const CHATGPT_API_RESOURCE = 'https://api.openai.com/v1';
export const CHATGPT_USAGE_URL = 'https://chatgpt.com/settings/usage';

export const CHATGPT_DYNAMIC_CLIENT_ID = 'dynamic_agent_client';
export const CHATGPT_AGENT_NAME_HINT = 'Traces';
export const CHATGPT_CALLBACK_PATH = '/auth/callback';

export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const CHATGPT_REQUESTED_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  CHATGPT_PLAN_SCOPE,
] as const;

export interface ChatGptAccountSummary {
  /** Issued client_id (e.g. `oaiapp_...`), unique per registered account/workspace. */
  clientId: string;
  email: string | null;
  name: string | null;
  subject: string;
  signedIn: boolean;
  planUsageEnabled: boolean;
  savedAt: string | null;
}

export interface ChatGptModelInfo {
  slug: string;
  displayName: string;
}

export interface ChatGptAuthStatus {
  signedIn: boolean;
  planUsageEnabled: boolean;
  activeClientId: string | null;
  activeAccount: ChatGptAccountSummary | null;
  accounts: ChatGptAccountSummary[];
  detail?: string;
  /** Set when secrets cannot be written to disk (no OS keyring). */
  warning?: string;
}

export interface ChatGptSignInOptions {
  /** Pass a saved account's issued clientId to reauthorize it; omit to register a new account. */
  clientId?: string;
}

export interface ChatGptSignInResult {
  ok: boolean;
  status: ChatGptAuthStatus;
  models?: ChatGptModelInfo[];
  error?: string;
  errorCode?: string;
  warning?: string;
}

export interface ChatGptSignOutResult {
  ok: boolean;
  revokedRemotely: boolean;
  status: ChatGptAuthStatus;
  detail?: string;
}

export const EMPTY_CHATGPT_STATUS: ChatGptAuthStatus = {
  signedIn: false,
  planUsageEnabled: false,
  activeClientId: null,
  activeAccount: null,
  accounts: [],
};

export function isChatGptUsageLimitMessage(message: string): boolean {
  return /subscription_sharing_usage_limit_exceeded|usage limit reached|chatgpt plan.*limit/i.test(
    message,
  );
}

// ---------------------------------------------------------------------------
// Pure SIWC OAuth, JWT claims, model catalog, SSE & error helpers
// ---------------------------------------------------------------------------

export const TERMINAL_REFRESH_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalid_grant',
  'invalid_refresh_token',
  'token_expired',
  'refresh_token_expired',
  'refresh_token_invalidated',
  'refresh_token_reused',
]);

export interface BuildAuthorizeUrlParams {
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  extAgentHostId: string;
  /** Omit for first-time registration (`dynamic_agent_client`); pass issued `client_id` for re-auth. */
  existingClientId?: string | null;
  idTokenHint?: string | null;
  loginHint?: string | null;
  agentNameHint?: string;
  scopes?: readonly string[];
}

export function buildAuthorizeUrl(params: BuildAuthorizeUrlParams): string {
  const url = new URL(CHATGPT_AUTHORIZE_ENDPOINT);
  const q = url.searchParams;

  const existingClientId = params.existingClientId?.trim() || null;
  if (existingClientId) {
    q.set('client_id', existingClientId);
  } else {
    q.set('client_id', CHATGPT_DYNAMIC_CLIENT_ID);
    q.set('agent_name_hint', params.agentNameHint?.trim() || CHATGPT_AGENT_NAME_HINT);
  }

  q.set('ext_agent_host_id', params.extAgentHostId);
  q.set('response_type', 'code');
  q.set('redirect_uri', params.redirectUri);
  q.set('scope', (params.scopes ?? CHATGPT_REQUESTED_SCOPES).join(' '));
  q.set('resource', CHATGPT_API_RESOURCE);
  q.set('state', params.state);
  q.set('nonce', params.nonce);
  q.set('code_challenge_method', 'S256');
  q.set('code_challenge', params.codeChallenge);

  if (existingClientId) {
    if (params.idTokenHint?.trim()) {
      q.set('id_token_hint', params.idTokenHint.trim());
    }
    if (params.loginHint?.trim()) {
      q.set('login_hint', params.loginHint.trim());
    }
  }

  return url.toString();
}

export function parseScopes(scope: string | readonly string[] | null | undefined): string[] {
  if (!scope) return [];
  if (Array.isArray(scope)) {
    return scope
      .filter((s): s is string => typeof s === 'string')
      .map((s) => s.trim())
      .filter(Boolean);
  }
  if (typeof scope === 'string') {
    return scope
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

export function hasPlanUsageScope(scopes: readonly string[] | string | null | undefined): boolean {
  return parseScopes(scopes).includes(CHATGPT_PLAN_SCOPE);
}

export interface PendingAuthCallbackExpectation {
  state: string;
  /** Set for returning re-auth; omit or pass null for first-time registration. */
  clientId?: string | null;
}

export interface ParsedCallbackSuccess {
  ok: true;
  code: string;
  issuedClientId: string;
  scopes: string[];
}

export interface ParsedCallbackFailure {
  ok: false;
  errorCode: string;
  error: string;
}

export type ParsedCallbackResult = ParsedCallbackSuccess | ParsedCallbackFailure;

export function parseCallbackParams(
  urlInput: string | URL,
  pending: PendingAuthCallbackExpectation,
): ParsedCallbackResult {
  let parsedUrl: URL;
  try {
    parsedUrl = typeof urlInput === 'string' ? new URL(urlInput) : urlInput;
  } catch {
    return {
      ok: false,
      errorCode: 'invalid_callback_url',
      error: 'Received an invalid sign-in callback URL.',
    };
  }

  const q = parsedUrl.searchParams;
  const returnedState = q.get('state');
  if (!returnedState || returnedState !== pending.state) {
    return {
      ok: false,
      errorCode: 'state_mismatch',
      error: 'Sign-in state did not match. Please try signing in again.',
    };
  }

  const oauthError = q.get('error')?.trim();
  if (oauthError) {
    const desc = q.get('error_description')?.trim() || null;
    return {
      ok: false,
      errorCode: oauthError,
      error: formatChatGptError(oauthError, desc),
    };
  }

  const code = q.get('code')?.trim();
  if (!code) {
    return {
      ok: false,
      errorCode: 'missing_code',
      error: 'ChatGPT sign-in response did not include an authorization code.',
    };
  }

  const expectedClientId = pending.clientId?.trim() || null;
  const returnedClientId = q.get('client_id')?.trim() || null;

  let issuedClientId: string;
  if (!expectedClientId) {
    if (!returnedClientId || returnedClientId === CHATGPT_DYNAMIC_CLIENT_ID) {
      return {
        ok: false,
        errorCode: 'invalid_client_id',
        error: 'ChatGPT sign-in did not return a valid issued client_id.',
      };
    }
    issuedClientId = returnedClientId;
  } else {
    if (returnedClientId && returnedClientId !== expectedClientId) {
      return {
        ok: false,
        errorCode: 'client_id_mismatch',
        error: 'ChatGPT returned a different client_id than expected for this account.',
      };
    }
    issuedClientId = returnedClientId || expectedClientId;
  }

  const scopes = parseScopes(q.get('scope'));
  return {
    ok: true,
    code,
    issuedClientId,
    scopes,
  };
}

export interface ParsedJwtParts {
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
  signingInput: string;
  signatureB64Url: string;
}

function decodeBase64UrlToUtf8(segment: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(segment, 'base64url').toString('utf8');
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4;
  const padded = pad === 0 ? normalized : normalized + '='.repeat(4 - pad);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function parseJwtParts(jwt: string): ParsedJwtParts {
  if (typeof jwt !== 'string' || !jwt.trim()) {
    throw new Error('ID token is missing.');
  }
  const parts = jwt.trim().split('.');
  if (parts.length !== 3 || parts.some((p) => !p)) {
    throw new Error('ID token is not a valid JWT.');
  }
  const [headerB64, payloadB64, signatureB64Url] = parts;

  let header: unknown;
  let payload: unknown;
  try {
    header = JSON.parse(decodeBase64UrlToUtf8(headerB64));
    payload = JSON.parse(decodeBase64UrlToUtf8(payloadB64));
  } catch {
    throw new Error('ID token header or payload is not valid JSON.');
  }

  if (!header || typeof header !== 'object' || Array.isArray(header)) {
    throw new Error('ID token header must be a JSON object.');
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('ID token payload must be a JSON object.');
  }

  return {
    header: header as Record<string, unknown>,
    payload: payload as Record<string, unknown>,
    signingInput: `${headerB64}.${payloadB64}`,
    signatureB64Url,
  };
}

export interface IdTokenClaimsExpectation {
  issuedClientId: string;
  expectedNonce: string;
  expectedSubject?: string | null;
  nowSec?: number;
  clockSkewSec?: number;
}

export interface VerifiedIdTokenClaims {
  sub: string;
  email: string | null;
  name: string | null;
  iss: string;
  aud: string | string[];
  exp: number;
  nonce: string;
}

export function verifyIdTokenClaims(
  payload: Record<string, unknown>,
  expected: IdTokenClaimsExpectation,
): VerifiedIdTokenClaims {
  if (payload.iss !== CHATGPT_ISSUER) {
    throw new Error(`Invalid ID token issuer: expected ${CHATGPT_ISSUER}.`);
  }

  const aud = payload.aud;
  let audMatches = false;
  if (typeof aud === 'string') {
    audMatches = aud === expected.issuedClientId;
  } else if (Array.isArray(aud)) {
    audMatches = aud.includes(expected.issuedClientId);
    if (audMatches && aud.length > 1 && payload.azp !== undefined && payload.azp !== expected.issuedClientId) {
      throw new Error('Invalid ID token authorized party (azp).');
    }
  }
  if (!audMatches) {
    throw new Error('Invalid ID token audience (aud).');
  }

  const nowSec = expected.nowSec ?? Math.floor(Date.now() / 1000);
  const skew = expected.clockSkewSec ?? 60;

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new Error('ID token is missing a valid expiration (exp).');
  }
  if (payload.exp <= nowSec - skew) {
    throw new Error('ID token has expired.');
  }

  if (payload.nbf !== undefined) {
    if (typeof payload.nbf !== 'number' || !Number.isFinite(payload.nbf) || payload.nbf > nowSec + skew) {
      throw new Error('ID token is not yet valid (nbf).');
    }
  }

  if (typeof payload.nonce !== 'string' || !payload.nonce || payload.nonce !== expected.expectedNonce) {
    throw new Error('ID token nonce mismatch.');
  }

  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!sub) {
    throw new Error('ID token is missing a valid subject (sub).');
  }

  if (expected.expectedSubject && sub !== expected.expectedSubject) {
    throw new Error('ID token subject does not match the existing ChatGPT account.');
  }

  const email = typeof payload.email === 'string' && payload.email.trim() ? payload.email.trim() : null;
  const name = typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null;

  return {
    sub,
    email,
    name,
    iss: payload.iss,
    aud: aud as string | string[],
    exp: payload.exp,
    nonce: payload.nonce,
  };
}

export function parseChatGptModelsResponse(json: unknown): ChatGptModelInfo[] {
  if (!json || typeof json !== 'object') return [];
  const record = json as Record<string, unknown>;
  const rawList = Array.isArray(record.models)
    ? record.models
    : Array.isArray(record.data)
      ? record.data
      : [];

  const seen = new Set<string>();
  const models: ChatGptModelInfo[] = [];

  for (const entry of rawList) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;

    if ('visibility' in item && item.visibility !== undefined && item.visibility !== 'list') {
      continue;
    }

    const slug =
      (typeof item.slug === 'string' && item.slug.trim()) ||
      (typeof item.id === 'string' && item.id.trim()) ||
      '';
    if (!slug || seen.has(slug)) continue;

    const displayName =
      (typeof item.display_name === 'string' && item.display_name.trim()) ||
      (typeof item.displayName === 'string' && item.displayName.trim()) ||
      slug;

    seen.add(slug);
    models.push({ slug, displayName });
  }

  return models;
}

export interface ParsedSseEvent {
  event?: string;
  data: unknown;
  rawData: string;
}

export interface ParsedSseChunk {
  events: ParsedSseEvent[];
  remainder: string;
}

export function parseResponsesSseChunk(buffer: string): ParsedSseChunk {
  const normalized = buffer.replace(/\r\n/g, '\n');
  const frames = normalized.split('\n\n');
  const remainder = frames.pop() ?? '';
  const events: ParsedSseEvent[] = [];

  for (const frame of frames) {
    if (!frame.trim()) continue;
    let eventName: string | undefined;
    const dataLines: string[] = [];

    for (const rawLine of frame.split('\n')) {
      const line = rawLine.trimEnd();
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        eventName = line.slice('event:'.length).trim();
      } else if (line.startsWith('data:')) {
        const value = line.slice('data:'.length);
        dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
      }
    }

    if (dataLines.length === 0) continue;
    const rawData = dataLines.join('\n').trim();
    if (!rawData || rawData === '[DONE]') continue;

    try {
      const data: unknown = JSON.parse(rawData);
      events.push({ event: eventName, data, rawData });
    } catch {
      // Ignore malformed non-JSON frames
    }
  }

  return { events, remainder };
}

export interface ResponsesFunctionCall {
  callId: string;
  name: string;
  arguments: string;
}

export interface ResponsesErrorDetail {
  code?: string;
  message?: string;
  param?: string;
}

export interface ResponsesStreamResult {
  text: string;
  functionCalls: ResponsesFunctionCall[];
  completed: boolean;
  incomplete: boolean;
  incompleteReason: string | null;
  failedError: ResponsesErrorDetail | null;
  responseId: string | null;
}

export class ResponsesStreamAccumulator {
  private buffer = '';
  private text = '';
  private functionCalls: ResponsesFunctionCall[] = [];
  private seenCallIds = new Set<string>();
  private completed = false;
  private incomplete = false;
  private incompleteReason: string | null = null;
  private failedError: ResponsesErrorDetail | null = null;
  private responseId: string | null = null;

  push(chunk: string): void {
    this.buffer += chunk;
    const { events, remainder } = parseResponsesSseChunk(this.buffer);
    this.buffer = remainder;
    for (const ev of events) {
      this.handleEvent(ev.data, ev.event);
    }
  }

  flush(): void {
    if (!this.buffer.trim()) {
      this.buffer = '';
      return;
    }
    const { events } = parseResponsesSseChunk(`${this.buffer}\n\n`);
    this.buffer = '';
    for (const ev of events) {
      this.handleEvent(ev.data, ev.event);
    }
  }

  handleEvent(payload: unknown, eventName?: string): void {
    if (!payload || typeof payload !== 'object') return;
    const obj = payload as Record<string, unknown>;
    const type = (typeof obj.type === 'string' && obj.type) || eventName || '';

    if (type === 'response.output_text.delta') {
      if (typeof obj.delta === 'string') {
        this.text += obj.delta;
      }
      return;
    }

    if (type === 'response.output_item.done') {
      const item = obj.item as Record<string, unknown> | undefined;
      if (item && item.type === 'function_call') {
        this.recordFunctionCall(item);
      }
      return;
    }

    if (type === 'response.failed') {
      const resp = obj.response as Record<string, unknown> | undefined;
      const errObj = (resp?.error ?? obj.error ?? {}) as Record<string, unknown>;
      this.failedError = {
        code: typeof errObj.code === 'string' ? errObj.code : undefined,
        message: typeof errObj.message === 'string' ? errObj.message : undefined,
        param: typeof errObj.param === 'string' ? errObj.param : undefined,
      };
      return;
    }

    if (type === 'error') {
      const errObj = (
        obj.error && typeof obj.error === 'object' ? obj.error : obj
      ) as Record<string, unknown>;
      this.failedError = {
        code: typeof errObj.code === 'string' ? errObj.code : undefined,
        message: typeof errObj.message === 'string' ? errObj.message : undefined,
        param: typeof errObj.param === 'string' ? errObj.param : undefined,
      };
      return;
    }

    if (type === 'response.incomplete') {
      this.incomplete = true;
      const resp = obj.response as Record<string, unknown> | undefined;
      const details = resp?.incomplete_details as Record<string, unknown> | undefined;
      const reason =
        (typeof details?.reason === 'string' && details.reason) ||
        (typeof obj.reason === 'string' && obj.reason) ||
        'incomplete';
      this.incompleteReason = reason;
      return;
    }

    if (type === 'response.completed') {
      this.completed = true;
      const resp = obj.response as Record<string, unknown> | undefined;
      if (resp && typeof resp.id === 'string') {
        this.responseId = resp.id;
      }
      const output = resp?.output;
      if (Array.isArray(output)) {
        const hadText = this.text.length > 0;
        const hadCalls = this.functionCalls.length > 0;
        const fallbackTextParts: string[] = [];

        for (const rawItem of output) {
          if (!rawItem || typeof rawItem !== 'object') continue;
          const item = rawItem as Record<string, unknown>;

          if (!hadCalls && item.type === 'function_call') {
            this.recordFunctionCall(item);
          }

          if (!hadText && item.type === 'message' && Array.isArray(item.content)) {
            for (const part of item.content) {
              if (!part || typeof part !== 'object') continue;
              const p = part as Record<string, unknown>;
              if ((p.type === 'output_text' || p.type === 'text') && typeof p.text === 'string') {
                fallbackTextParts.push(p.text);
              }
            }
          }
        }

        if (!hadText && fallbackTextParts.length > 0) {
          this.text = fallbackTextParts.join('');
        }
      }
    }
  }

  getResult(): ResponsesStreamResult {
    return {
      text: this.text,
      functionCalls: [...this.functionCalls],
      completed: this.completed,
      incomplete: this.incomplete,
      incompleteReason: this.incompleteReason,
      failedError: this.failedError ? { ...this.failedError } : null,
      responseId: this.responseId,
    };
  }

  private recordFunctionCall(item: Record<string, unknown>): void {
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) return;
    const callId =
      (typeof item.call_id === 'string' && item.call_id.trim()) ||
      (typeof item.id === 'string' && item.id.trim()) ||
      `call_${this.functionCalls.length + 1}`;
    if (this.seenCallIds.has(callId)) return;
    this.seenCallIds.add(callId);

    const args =
      typeof item.arguments === 'string'
        ? item.arguments
        : JSON.stringify(item.arguments ?? {});
    this.functionCalls.push({ callId, name, arguments: args });
  }
}

export function extractChatGptErrorBody(body: string): ResponsesErrorDetail {
  const trimmed = body.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed.error && typeof parsed.error === 'object' && !Array.isArray(parsed.error)) {
      const err = parsed.error as Record<string, unknown>;
      return {
        code: typeof err.code === 'string' ? err.code : typeof err.type === 'string' ? err.type : undefined,
        message: typeof err.message === 'string' ? err.message : undefined,
        param: typeof err.param === 'string' ? err.param : undefined,
      };
    }
    return {
      code:
        typeof parsed.error === 'string'
          ? parsed.error
          : typeof parsed.code === 'string'
            ? parsed.code
            : undefined,
      message:
        typeof parsed.error_description === 'string'
          ? parsed.error_description
          : typeof parsed.message === 'string'
            ? parsed.message
            : typeof parsed.detail === 'string'
              ? parsed.detail
              : undefined,
      param: typeof parsed.param === 'string' ? parsed.param : undefined,
    };
  } catch {
    return {
      message: trimmed.length > 240 ? `${trimmed.slice(0, 239)}…` : trimmed,
    };
  }
}

export function formatChatGptError(
  code?: string | null,
  message?: string | null,
  status?: number,
): string {
  const normalizedCode = code?.trim() || '';
  const detail = message?.trim() || '';
  const detailSentence = detail ? ` ${detail.endsWith('.') ? detail : `${detail}.`}` : '';

  switch (normalizedCode) {
    case 'subscription_sharing_usage_limit_exceeded':
      return `ChatGPT plan usage limit reached (subscription_sharing_usage_limit_exceeded). Check or manage your plan usage at ${CHATGPT_USAGE_URL}.`;
    case 'subscription_sharing_user_not_eligible':
      return 'Your ChatGPT account is not eligible for plan usage in Traces (subscription_sharing_user_not_eligible). Check your subscription or workspace settings.';
    case 'subscription_sharing_usage_unavailable':
      return 'ChatGPT plan usage is temporarily unavailable (subscription_sharing_usage_unavailable). Please try again in a moment.';
    case 'subscription_sharing_invalid_user':
      return 'Your ChatGPT session is no longer valid (subscription_sharing_invalid_user). Sign in with ChatGPT again in Settings > AI & Models.';
    case 'subscription_sharing_unsupported_capability':
      return `This request uses a capability not supported by Sign in with ChatGPT (subscription_sharing_unsupported_capability).${detailSentence}`;
    case 'chatpass_v2_scope_not_authorized':
      return 'ChatGPT plan usage scope was not authorized (chatpass_v2_scope_not_authorized). Sign in with ChatGPT again and approve plan usage.';
    case 'access_denied':
      return 'Sign-in with ChatGPT was cancelled or denied.';
    default:
      break;
  }

  if (normalizedCode && TERMINAL_REFRESH_ERROR_CODES.has(normalizedCode)) {
    return `Your ChatGPT session expired (${normalizedCode}). Sign in with ChatGPT again in Settings > AI & Models.`;
  }

  if (status === 401) {
    return 'Your ChatGPT session expired or was revoked (401). Sign in with ChatGPT again in Settings > AI & Models.';
  }

  if (status === 429) {
    return `ChatGPT rate limit reached (429).${detailSentence} Wait a moment and try again.`;
  }

  if (status !== undefined && status >= 500) {
    return `ChatGPT service is temporarily unavailable (${status}).${detailSentence} Please try again shortly.`;
  }

  if (normalizedCode && detail) {
    return `ChatGPT request failed (${normalizedCode}): ${detail}`;
  }
  if (detail) {
    return status ? `ChatGPT request failed (${status}): ${detail}` : detail;
  }
  if (normalizedCode) {
    return `ChatGPT request failed (${normalizedCode}).`;
  }
  return status ? `ChatGPT request failed (${status}).` : 'ChatGPT request failed.';
}
