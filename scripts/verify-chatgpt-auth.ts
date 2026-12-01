/**
 * Verification suite for OpenAI "Sign in with ChatGPT" (SIWC) open-source token-sharing flow:
 * - Authorize URL construction (first-time registration vs returning re-auth)
 * - Callback query parameter validation
 * - Cryptographic RS256 ID token + claims verification against a real RSA JWK
 * - Model catalog filtering & order preservation
 * - Responses API SSE parsing & accumulation
 * - User-friendly error formatting & usage limit detection
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  CHATGPT_AGENT_NAME_HINT,
  CHATGPT_API_RESOURCE,
  CHATGPT_AUTHORIZE_ENDPOINT,
  CHATGPT_DYNAMIC_CLIENT_ID,
  CHATGPT_ISSUER,
  CHATGPT_PLAN_SCOPE,
  CHATGPT_REQUESTED_SCOPES,
  CHATGPT_USAGE_URL,
  ResponsesStreamAccumulator,
  buildAuthorizeUrl,
  formatChatGptError,
  hasPlanUsageScope,
  isChatGptUsageLimitMessage,
  parseCallbackParams,
  parseChatGptModelsResponse,
  parseJwtParts,
  parseResponsesSseChunk,
  verifyIdTokenClaims,
} from '../shared/chatgpt-auth';
import { generatePkcePair, verifyIdTokenWithJwks, type JwkKey } from '../main/ipc/chatgpt-auth';

// ---------------------------------------------------------------------------
// 1. PKCE S256 generation
// ---------------------------------------------------------------------------
{
  const { codeVerifier, codeChallenge } = generatePkcePair();
  assert.ok(codeVerifier.length >= 43, 'PKCE code_verifier has >= 256 bits of entropy');
  const expectedChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  assert.equal(codeChallenge, expectedChallenge, 'PKCE code_challenge matches S256(code_verifier)');
}

// ---------------------------------------------------------------------------
// 2. Authorize URL construction (first-time registration vs returning re-auth)
// ---------------------------------------------------------------------------
{
  const firstUrl = new URL(
    buildAuthorizeUrl({
      redirectUri: 'http://127.0.0.1:49152/auth/callback',
      state: 'state_abc',
      nonce: 'nonce_xyz',
      codeChallenge: 'challenge_123',
      extAgentHostId: 'urn:uuid:11111111-2222-4333-8444-555555555555',
    }),
  );

  assert.equal(`${firstUrl.origin}${firstUrl.pathname}`, CHATGPT_AUTHORIZE_ENDPOINT);
  assert.equal(firstUrl.searchParams.get('client_id'), CHATGPT_DYNAMIC_CLIENT_ID);
  assert.equal(firstUrl.searchParams.get('agent_name_hint'), CHATGPT_AGENT_NAME_HINT);
  assert.equal(
    firstUrl.searchParams.get('ext_agent_host_id'),
    'urn:uuid:11111111-2222-4333-8444-555555555555',
  );
  assert.equal(firstUrl.searchParams.get('response_type'), 'code');
  assert.equal(firstUrl.searchParams.get('redirect_uri'), 'http://127.0.0.1:49152/auth/callback');
  assert.equal(firstUrl.searchParams.get('scope'), CHATGPT_REQUESTED_SCOPES.join(' '));
  assert.equal(firstUrl.searchParams.get('resource'), CHATGPT_API_RESOURCE);
  assert.equal(firstUrl.searchParams.get('state'), 'state_abc');
  assert.equal(firstUrl.searchParams.get('nonce'), 'nonce_xyz');
  assert.equal(firstUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(firstUrl.searchParams.get('code_challenge'), 'challenge_123');
  assert.equal(firstUrl.searchParams.has('id_token_hint'), false);
  assert.equal(firstUrl.searchParams.has('login_hint'), false);

  const reauthUrl = new URL(
    buildAuthorizeUrl({
      redirectUri: 'http://127.0.0.1:50001/auth/callback',
      state: 'state_reauth',
      nonce: 'nonce_reauth',
      codeChallenge: 'challenge_reauth',
      extAgentHostId: 'urn:uuid:11111111-2222-4333-8444-555555555555',
      existingClientId: 'oaiapp_issued_123',
      idTokenHint: 'eyJ.hint.sig',
      loginHint: 'steve@example.com',
    }),
  );

  assert.equal(reauthUrl.searchParams.get('client_id'), 'oaiapp_issued_123');
  assert.equal(
    reauthUrl.searchParams.has('agent_name_hint'),
    false,
    'returning re-auth MUST omit agent_name_hint',
  );
  assert.equal(reauthUrl.searchParams.get('id_token_hint'), 'eyJ.hint.sig');
  assert.equal(reauthUrl.searchParams.get('login_hint'), 'steve@example.com');
  assert.equal(
    reauthUrl.searchParams.get('ext_agent_host_id'),
    'urn:uuid:11111111-2222-4333-8444-555555555555',
  );
  assert.equal(reauthUrl.searchParams.get('resource'), CHATGPT_API_RESOURCE);
  assert.equal(reauthUrl.searchParams.get('code_challenge_method'), 'S256');
}

// ---------------------------------------------------------------------------
// 3. Callback parser validation
// ---------------------------------------------------------------------------
{
  // Valid first-time registration
  const okNew = parseCallbackParams(
    'http://127.0.0.1:49152/auth/callback?code=auth_code_1&state=s1&client_id=oaiapp_new_99&scope=openid%20profile%20chatgpt.tokens.use.direct',
    { state: 's1' },
  );
  assert.equal(okNew.ok, true);
  if (okNew.ok) {
    assert.equal(okNew.code, 'auth_code_1');
    assert.equal(okNew.issuedClientId, 'oaiapp_new_99');
    assert.deepEqual(okNew.scopes, ['openid', 'profile', CHATGPT_PLAN_SCOPE]);
  }

  // Rejects missing issued client_id on new registration
  const missingClientId = parseCallbackParams(
    'http://127.0.0.1:49152/auth/callback?code=auth_code_1&state=s1',
    { state: 's1' },
  );
  assert.equal(missingClientId.ok, false);
  if (!missingClientId.ok) {
    assert.equal(missingClientId.errorCode, 'invalid_client_id');
  }

  // Rejects dynamic_agent_client echoed as issued client_id
  const echoedDynamic = parseCallbackParams(
    `http://127.0.0.1:49152/auth/callback?code=auth_code_1&state=s1&client_id=${CHATGPT_DYNAMIC_CLIENT_ID}`,
    { state: 's1' },
  );
  assert.equal(echoedDynamic.ok, false);
  if (!echoedDynamic.ok) {
    assert.equal(echoedDynamic.errorCode, 'invalid_client_id');
  }

  // Rejects mismatched state
  const badState = parseCallbackParams(
    'http://127.0.0.1:49152/auth/callback?code=auth_code_1&state=wrong&client_id=oaiapp_new_99',
    { state: 'expected' },
  );
  assert.equal(badState.ok, false);
  if (!badState.ok) {
    assert.equal(badState.errorCode, 'state_mismatch');
  }

  // Rejects mismatched client_id on returning re-auth
  const wrongClientReauth = parseCallbackParams(
    'http://127.0.0.1:49152/auth/callback?code=auth_code_2&state=s2&client_id=oaiapp_other',
    { state: 's2', clientId: 'oaiapp_existing' },
  );
  assert.equal(wrongClientReauth.ok, false);
  if (!wrongClientReauth.ok) {
    assert.equal(wrongClientReauth.errorCode, 'client_id_mismatch');
  }

  // Accepts returning re-auth with omitted or matching client_id
  const okReauthOmitted = parseCallbackParams(
    'http://127.0.0.1:49152/auth/callback?code=auth_code_3&state=s3',
    { state: 's3', clientId: 'oaiapp_existing' },
  );
  assert.equal(okReauthOmitted.ok, true);
  if (okReauthOmitted.ok) {
    assert.equal(okReauthOmitted.issuedClientId, 'oaiapp_existing');
  }

  // Handles OAuth error (access_denied)
  const denied = parseCallbackParams(
    'http://127.0.0.1:49152/auth/callback?error=access_denied&error_description=User+declined&state=s4',
    { state: 's4' },
  );
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.errorCode, 'access_denied');
    assert.match(denied.error, /cancelled|denied/i);
  }
}

// ---------------------------------------------------------------------------
// 4. Cryptographic RS256 ID Token + Claims Verification against real RSA JWK
// ---------------------------------------------------------------------------
{
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = publicKey.export({ format: 'jwk' }) as JwkKey;
  const kid = 'test-rsa-key-1';
  const jwks = { keys: [{ ...publicJwk, kid, use: 'sig', alg: 'RS256' }] };

  function signJwt(
    header: Record<string, unknown>,
    payload: Record<string, unknown>,
    key = privateKey,
  ): string {
    const h = Buffer.from(JSON.stringify(header)).toString('base64url');
    const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signingInput = `${h}.${p}`;
    const sig = crypto.sign('RSA-SHA256', Buffer.from(signingInput, 'utf8'), key).toString('base64url');
    return `${signingInput}.${sig}`;
  }

  const nowSec = 1_750_000_000;
  const basePayload = {
    iss: CHATGPT_ISSUER,
    aud: 'oaiapp_test_client',
    sub: 'user_abc123',
    email: 'steve@example.com',
    name: 'Steve',
    nonce: 'nonce_expected_123',
    exp: nowSec + 3600,
    iat: nowSec,
  };

  // Valid token passes
  const validToken = signJwt({ alg: 'RS256', typ: 'JWT', kid }, basePayload);
  const parsedParts = parseJwtParts(validToken);
  assert.equal(parsedParts.header.kid, kid);
  const verified = verifyIdTokenWithJwks(validToken, jwks, {
    issuedClientId: 'oaiapp_test_client',
    expectedNonce: 'nonce_expected_123',
    expectedSubject: 'user_abc123',
    nowSec,
  });
  assert.equal(verified.sub, 'user_abc123');
  assert.equal(verified.email, 'steve@example.com');
  assert.equal(verified.name, 'Steve');

  // Array audience containing issuedClientId also passes
  const arrayAudToken = signJwt(
    { alg: 'RS256', typ: 'JWT', kid },
    { ...basePayload, aud: ['oaiapp_test_client', 'https://api.openai.com/v1'], azp: 'oaiapp_test_client' },
  );
  const verifiedArr = verifyIdTokenWithJwks(arrayAudToken, jwks, {
    issuedClientId: 'oaiapp_test_client',
    expectedNonce: 'nonce_expected_123',
    nowSec,
  });
  assert.equal(verifiedArr.sub, 'user_abc123');

  // Wrong nonce fails
  const wrongNonceToken = signJwt(
    { alg: 'RS256', kid },
    { ...basePayload, nonce: 'wrong_nonce' },
  );
  assert.throws(
    () =>
      verifyIdTokenWithJwks(wrongNonceToken, jwks, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        nowSec,
      }),
    /nonce/i,
  );

  // Wrong aud fails
  const wrongAudToken = signJwt(
    { alg: 'RS256', kid },
    { ...basePayload, aud: 'oaiapp_someone_else' },
  );
  assert.throws(
    () =>
      verifyIdTokenWithJwks(wrongAudToken, jwks, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        nowSec,
      }),
    /audience/i,
  );

  // Wrong iss fails
  const wrongIssToken = signJwt(
    { alg: 'RS256', kid },
    { ...basePayload, iss: 'https://evil.example.com' },
  );
  assert.throws(
    () =>
      verifyIdTokenWithJwks(wrongIssToken, jwks, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        nowSec,
      }),
    /issuer/i,
  );

  // Expired token (> 60s skew) fails
  const expiredToken = signJwt(
    { alg: 'RS256', kid },
    { ...basePayload, exp: nowSec - 120 },
  );
  assert.throws(
    () =>
      verifyIdTokenWithJwks(expiredToken, jwks, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        nowSec,
      }),
    /expired/i,
  );

  // Returning account subject mismatch fails
  assert.throws(
    () =>
      verifyIdTokenClaims(basePayload, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        expectedSubject: 'user_different',
        nowSec,
      }),
    /subject/i,
  );

  // Tampered payload fails cryptographic signature verification
  const [hPart, , sigPart] = validToken.split('.');
  const tamperedPayload = Buffer.from(
    JSON.stringify({ ...basePayload, email: 'attacker@example.com' }),
  ).toString('base64url');
  const tamperedToken = `${hPart}.${tamperedPayload}.${sigPart}`;
  assert.throws(
    () =>
      verifyIdTokenWithJwks(tamperedToken, jwks, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        nowSec,
      }),
    /signature/i,
  );

  // Disallowed alg ("none") fails
  const algNoneToken = signJwt({ alg: 'none', kid }, basePayload);
  assert.throws(
    () =>
      verifyIdTokenWithJwks(algNoneToken, jwks, {
        issuedClientId: 'oaiapp_test_client',
        expectedNonce: 'nonce_expected_123',
        nowSec,
      }),
    /RS256/i,
  );
}

// ---------------------------------------------------------------------------
// 5. Plan scope & Model catalog parser
// ---------------------------------------------------------------------------
{
  assert.equal(hasPlanUsageScope(['openid', 'profile', CHATGPT_PLAN_SCOPE]), true);
  assert.equal(hasPlanUsageScope('openid profile chatgpt.tokens.use.direct'), true);
  assert.equal(hasPlanUsageScope(['openid', 'profile', 'email']), false);
  assert.equal(hasPlanUsageScope(null), false);

  const models = parseChatGptModelsResponse({
    models: [
      { slug: 'gpt-5.4', display_name: 'GPT-5.4', visibility: 'list' },
      { slug: 'internal-hidden', display_name: 'Hidden', visibility: 'hide' },
      { slug: 'gpt-5-mini', display_name: 'GPT-5 Mini', visibility: 'list' },
      { id: 'gpt-4.1', visibility: 'list' },
      { slug: 'gpt-5.4', display_name: 'Duplicate GPT-5.4', visibility: 'list' },
      { slug: 'unmarked-model', display_name: 'Unmarked' },
    ],
  });

  assert.deepEqual(models, [
    { slug: 'gpt-5.4', displayName: 'GPT-5.4' },
    { slug: 'gpt-5-mini', displayName: 'GPT-5 Mini' },
    { slug: 'gpt-4.1', displayName: 'gpt-4.1' },
    { slug: 'unmarked-model', displayName: 'Unmarked' },
  ]);

  // Fallback to `data` array when `models` is absent
  const fallbackModels = parseChatGptModelsResponse({
    data: [
      { id: 'o4-mini', display_name: 'o4-mini', visibility: 'list' },
      { id: 'secret-eval', visibility: 'none' },
    ],
  });
  assert.deepEqual(fallbackModels, [{ slug: 'o4-mini', displayName: 'o4-mini' }]);
}

// ---------------------------------------------------------------------------
// 6. Responses SSE parser & accumulator
// ---------------------------------------------------------------------------
{
  // Low-level chunk splitting preserves partial remainder
  const chunk1 = parseResponsesSseChunk(
    'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"Hel"}\n\ndata: {"type":"response.output_text.del',
  );
  assert.equal(chunk1.events.length, 1);
  assert.ok(chunk1.remainder.includes('response.output_text.del'));

  // Streaming deltas + completion across chunk boundaries
  const acc = new ResponsesStreamAccumulator();
  acc.push('data: {"type":"response.output_text.delta","delta":"Hello, "}\n\n');
  acc.push('data: {"type":"response.output_text.delta","delta":"world!"}\n');
  acc.push('\ndata: {"type":"response.completed","response":{"id":"resp_1","output":[]}}\n\n');
  acc.flush();
  const res = acc.getResult();
  assert.equal(res.completed, true);
  assert.equal(res.incomplete, false);
  assert.equal(res.failedError, null);
  assert.equal(res.text, 'Hello, world!');
  assert.equal(res.responseId, 'resp_1');

  // Fallback extraction from response.completed output when no deltas arrived
  const fallbackAcc = new ResponsesStreamAccumulator();
  fallbackAcc.push(
    'data: {"type":"response.completed","response":{"id":"resp_2","output":[{"type":"message","content":[{"type":"output_text","text":"Final fallback text"}]}]}}\n\n',
  );
  fallbackAcc.flush();
  assert.equal(fallbackAcc.getResult().text, 'Final fallback text');
  assert.equal(fallbackAcc.getResult().completed, true);

  // Function call accumulation from response.output_item.done
  const toolAcc = new ResponsesStreamAccumulator();
  toolAcc.push(
    'data: {"type":"response.output_item.done","item":{"type":"function_call","call_id":"call_42","name":"read_file","arguments":"{\\"path\\":\\"notes.md\\"}"}}\n\n',
  );
  toolAcc.push('data: {"type":"response.completed","response":{"id":"resp_3","output":[]}}\n\n');
  toolAcc.flush();
  const toolRes = toolAcc.getResult();
  assert.equal(toolRes.completed, true);
  assert.deepEqual(toolRes.functionCalls, [
    { callId: 'call_42', name: 'read_file', arguments: '{"path":"notes.md"}' },
  ]);

  // response.failed with subscription_sharing_usage_limit_exceeded
  const failAcc = new ResponsesStreamAccumulator();
  failAcc.push(
    'data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"Limit reached"}}}\n\n',
  );
  failAcc.flush();
  const failRes = failAcc.getResult();
  assert.equal(failRes.completed, false);
  assert.equal(failRes.failedError?.code, 'subscription_sharing_usage_limit_exceeded');
  const formattedLimitErr = formatChatGptError(
    failRes.failedError?.code,
    failRes.failedError?.message,
  );
  assert.ok(formattedLimitErr.includes(CHATGPT_USAGE_URL));
  assert.equal(isChatGptUsageLimitMessage(formattedLimitErr), true);

  // response.incomplete & interrupted stream without response.completed
  const incAcc = new ResponsesStreamAccumulator();
  incAcc.push(
    'data: {"type":"response.incomplete","response":{"incomplete_details":{"reason":"content_filter"}}}\n\n',
  );
  incAcc.flush();
  const incRes = incAcc.getResult();
  assert.equal(incRes.completed, false);
  assert.equal(incRes.incomplete, true);
  assert.equal(incRes.incompleteReason, 'content_filter');

  const truncatedAcc = new ResponsesStreamAccumulator();
  truncatedAcc.push('data: {"type":"response.output_text.delta","delta":"Partial only"}\n\n');
  truncatedAcc.flush();
  assert.equal(
    truncatedAcc.getResult().completed,
    false,
    'interrupted stream without response.completed is not treated as completed',
  );
}

// ---------------------------------------------------------------------------
// 7. Error formatting for SIWC error codes
// ---------------------------------------------------------------------------
{
  assert.match(
    formatChatGptError('subscription_sharing_user_not_eligible'),
    /not eligible/i,
  );
  assert.match(
    formatChatGptError('subscription_sharing_usage_unavailable'),
    /temporarily unavailable/i,
  );
  assert.match(
    formatChatGptError('subscription_sharing_invalid_user'),
    /sign in with chatgpt again/i,
  );
  assert.match(
    formatChatGptError('subscription_sharing_unsupported_capability', 'tools not supported'),
    /not supported.*tools not supported/i,
  );
  assert.match(
    formatChatGptError('chatpass_v2_scope_not_authorized'),
    /scope was not authorized/i,
  );
  assert.match(
    formatChatGptError('refresh_token_expired'),
    /session expired.*sign in with chatgpt again/i,
  );
  assert.match(
    formatChatGptError('invalid_grant'),
    /session expired.*sign in with chatgpt again/i,
  );
}

console.log('chatgpt-auth verification passed');
