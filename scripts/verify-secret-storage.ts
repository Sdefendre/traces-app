/**
 * Fail-closed Electron safeStorage behavior:
 * - Never write secrets in plaintext when encryption is unavailable.
 * - Reads of legacy plaintext migrate to encrypted when possible, otherwise ignore/delete.
 * - Encryption-unavailable writes refuse to persist (session-only).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  ENCRYPTION_UNAVAILABLE_MESSAGE,
  EncryptionUnavailableError,
  SECRET_ENC_PREFIX,
  decodeApiKeysFromDisk,
  decryptSecret,
  diskSecretWhileEncryptionUnavailable,
  encodeApiKeysForDisk,
  encryptSecret,
  getSecretStorageStatus,
  stripSecretStorageMeta,
  type SafeStorageLike,
} from '../main/ipc/secret-storage';

const SECRET = 'sk-live-super-secret-token';
const OTHER_SECRET = 'sk-anthropic-legacy-plain';

function createStorage(available: boolean): SafeStorageLike {
  return {
    isEncryptionAvailable: () => available,
    encryptString(plainText: string) {
      // Reversible stand-in for Electron safeStorage.encryptString.
      return Buffer.from(`enc(${plainText})`, 'utf8');
    },
    decryptString(encrypted: Buffer) {
      const text = encrypted.toString('utf8');
      const match = /^enc\((.*)\)$/s.exec(text);
      if (!match) throw new Error('corrupt payload');
      return match[1];
    },
  };
}

function asJson(value: unknown): string {
  return JSON.stringify(value);
}

// ---------------------------------------------------------------------------
// 1. Encryption-unavailable write: refuse to persist plaintext
// ---------------------------------------------------------------------------
{
  const storage = createStorage(false);

  assert.throws(
    () => encryptSecret(SECRET, storage),
    (err: unknown) => err instanceof EncryptionUnavailableError && err.code === 'encryption_unavailable',
    'encryptSecret must fail closed instead of returning plaintext',
  );

  const encoded = encodeApiKeysForDisk(
    { openai: SECRET, anthropic: 'claude-key' },
    { openai: `${SECRET_ENC_PREFIX}keepme` },
    storage,
  );

  assert.equal(encoded.secretsPersisted, false, 'write reports that secrets were not persisted');
  assert.equal(encoded.warning, ENCRYPTION_UNAVAILABLE_MESSAGE);
  assert.equal(
    encoded.apiKeys.openai,
    `${SECRET_ENC_PREFIX}keepme`,
    'existing encrypted keys stay on disk when a new secret cannot be saved',
  );
  assert.equal(encoded.apiKeys.anthropic, '', 'new secrets are omitted from disk');
  assert.equal(
    asJson(encoded.apiKeys).includes(SECRET),
    false,
    'disk payload must not contain the new plaintext secret',
  );
  assert.equal(asJson(encoded.apiKeys).includes('claude-key'), false);
}

{
  const storage = createStorage(true);
  const encrypted = encryptSecret(SECRET, storage);
  assert.ok(encrypted.startsWith(SECRET_ENC_PREFIX), 'encrypted values use the enc:v1: prefix');
  assert.equal(encrypted.includes(SECRET), false, 'ciphertext must not embed the plaintext secret');

  const encoded = encodeApiKeysForDisk({ openai: SECRET }, undefined, storage);
  assert.equal(encoded.secretsPersisted, true);
  assert.equal(encoded.warning, null);
  const stored = encoded.apiKeys.openai;
  assert.equal(typeof stored, 'string');
  assert.ok(String(stored).startsWith(SECRET_ENC_PREFIX));
  assert.equal(asJson(encoded.apiKeys).includes(SECRET), false);
}

// ---------------------------------------------------------------------------
// 2. Encryption-unavailable read: encrypted blobs stay unread, not leaked
// ---------------------------------------------------------------------------
{
  const unlocked = createStorage(true);
  const locked = createStorage(false);
  const encrypted = encryptSecret(SECRET, unlocked);

  const unread = decryptSecret(encrypted, locked);
  assert.equal(unread.value, null, 'cannot decrypt when encryption is unavailable');
  assert.equal(unread.wasLegacyPlaintext, false);
  assert.equal(unread.shouldRewrite, false, 'leave encrypted blobs on disk for when the keyring returns');

  const decoded = decodeApiKeysFromDisk({ openai: encrypted, anthropic: '' }, locked);
  assert.equal(decoded.apiKeys.openai, '', 'renderer sees an empty key, not ciphertext or plaintext');
  assert.equal(decoded.shouldRewrite, false);
  assert.equal(asJson(decoded.apiKeys).includes(SECRET), false);
}

{
  const storage = createStorage(true);
  const encrypted = encryptSecret(SECRET, storage);
  const roundTrip = decryptSecret(encrypted, storage);
  assert.equal(roundTrip.value, SECRET);
  assert.equal(roundTrip.wasLegacyPlaintext, false);
  assert.equal(roundTrip.shouldRewrite, false);
}

// ---------------------------------------------------------------------------
// 3. Legacy plaintext: migrate when encryption works, otherwise ignore/delete
// ---------------------------------------------------------------------------
{
  const storage = createStorage(true);
  const legacy = decryptSecret(SECRET, storage);
  assert.equal(legacy.value, SECRET, 'legacy plaintext is readable so it can be migrated');
  assert.equal(legacy.wasLegacyPlaintext, true);
  assert.equal(legacy.shouldRewrite, true);

  const decoded = decodeApiKeysFromDisk({ openai: SECRET, anthropic: OTHER_SECRET }, storage);
  assert.equal(decoded.apiKeys.openai, SECRET);
  assert.equal(decoded.apiKeys.anthropic, OTHER_SECRET);
  assert.equal(decoded.shouldRewrite, true);

  const migrated = encodeApiKeysForDisk(decoded.apiKeys, { openai: SECRET, anthropic: OTHER_SECRET }, storage);
  assert.equal(migrated.secretsPersisted, true);
  assert.equal(asJson(migrated.apiKeys).includes(SECRET), false);
  assert.equal(asJson(migrated.apiKeys).includes(OTHER_SECRET), false);
  assert.ok(String(migrated.apiKeys.openai).startsWith(SECRET_ENC_PREFIX));
  assert.equal(decryptSecret(migrated.apiKeys.openai, storage).value, SECRET);
}

{
  const storage = createStorage(false);
  const ignored = decryptSecret(SECRET, storage);
  assert.equal(ignored.value, null, 'legacy plaintext is not returned when it cannot be re-encrypted');
  assert.equal(ignored.wasLegacyPlaintext, true);
  assert.equal(ignored.shouldRewrite, true, 'caller must delete the plaintext from disk');

  const decoded = decodeApiKeysFromDisk(
    { openai: SECRET, anthropic: `${SECRET_ENC_PREFIX}keepme` },
    storage,
  );
  assert.equal(decoded.apiKeys.openai, '', 'plaintext secret is dropped from the read result');
  assert.equal(decoded.apiKeys.anthropic, '', 'encrypted values stay unread while the keyring is down');
  assert.equal(decoded.shouldRewrite, true);
  assert.equal(asJson(decoded.apiKeys).includes(SECRET), false);

  const scrubbed = encodeApiKeysForDisk(decoded.apiKeys, { openai: SECRET, anthropic: `${SECRET_ENC_PREFIX}keepme` }, storage);
  assert.equal(scrubbed.apiKeys.openai, '', 'legacy plaintext is deleted rather than kept');
  assert.equal(scrubbed.apiKeys.anthropic, `${SECRET_ENC_PREFIX}keepme`);
  assert.equal(asJson(scrubbed.apiKeys).includes(SECRET), false);
}

{
  assert.equal(decryptSecret('', createStorage(true)).value, null);
  assert.equal(decryptSecret(null, createStorage(true)).value, null);
  assert.equal(decryptSecret(undefined, createStorage(true)).value, null);
}

// ---------------------------------------------------------------------------
// 4. Auth-token disk merge while encryption is unavailable
// ---------------------------------------------------------------------------
{
  const cipher = `${SECRET_ENC_PREFIX}keep-me`;
  assert.equal(
    diskSecretWhileEncryptionUnavailable(null, cipher),
    cipher,
    'locked reads must not wipe existing ciphertext on a later save',
  );
  assert.equal(
    diskSecretWhileEncryptionUnavailable('', cipher),
    cipher,
    'empty memory still preserves ciphertext',
  );
  assert.equal(
    diskSecretWhileEncryptionUnavailable(SECRET, cipher),
    null,
    'session-only plaintext must not be written; stale ciphertext is cleared',
  );
  assert.equal(
    diskSecretWhileEncryptionUnavailable(null, cipher, true),
    null,
    'sign-out force-clear drops ciphertext',
  );
  assert.equal(
    diskSecretWhileEncryptionUnavailable(null, SECRET),
    null,
    'legacy plaintext on disk is never preserved',
  );
  assert.equal(
    diskSecretWhileEncryptionUnavailable(SECRET, null),
    null,
    'withheld plaintext yields no disk value',
  );
}

// Settings save with empty keys (renderer could not decrypt) must keep ciphertext.
{
  const storage = createStorage(false);
  const existing = { openai: `${SECRET_ENC_PREFIX}keepme`, anthropic: SECRET };
  const encoded = encodeApiKeysForDisk({ openai: '', anthropic: '' }, existing, storage);
  assert.equal(encoded.apiKeys.openai, `${SECRET_ENC_PREFIX}keepme`);
  assert.equal(encoded.apiKeys.anthropic, '');
  assert.equal(asJson(encoded.apiKeys).includes(SECRET), false);
}

// ---------------------------------------------------------------------------
// 5. Status + metadata stripping so the warning never lands in settings.json
// ---------------------------------------------------------------------------
{
  const unavailable = getSecretStorageStatus(createStorage(false));
  assert.equal(unavailable.encryptionAvailable, false);
  assert.equal(unavailable.warning, ENCRYPTION_UNAVAILABLE_MESSAGE);

  const available = getSecretStorageStatus(createStorage(true));
  assert.equal(available.encryptionAvailable, true);
  assert.equal(available.warning, null);

  const stripped = stripSecretStorageMeta({
    editorFontSize: 16,
    secretStorage: unavailable,
    apiKeys: { openai: '' },
  });
  assert.equal('secretStorage' in stripped, false);
  assert.equal(stripped.editorFontSize, 16);
}

// ---------------------------------------------------------------------------
// 6. Call-site regression: main process must not fall back to plaintext
// ---------------------------------------------------------------------------
{
  const root = path.resolve(__dirname, '../../..');
  const handlers = readFileSync(path.join(root, 'main/ipc/handlers.ts'), 'utf8');
  const chatgptAuth = readFileSync(path.join(root, 'main/ipc/chatgpt-auth.ts'), 'utf8');

  const plaintextFallback =
    /isEncryptionAvailable\(\)\) \{\s*return (data|value);/;

  assert.equal(
    plaintextFallback.test(handlers),
    false,
    'handlers.ts must not persist plaintext API keys when encryption is unavailable',
  );
  assert.equal(
    plaintextFallback.test(chatgptAuth),
    false,
    'chatgpt-auth.ts must not persist plaintext tokens when encryption is unavailable',
  );
  assert.ok(
    handlers.includes('encodeApiKeysForDisk') && handlers.includes('decodeApiKeysFromDisk'),
    'handlers.ts uses the shared fail-closed secret helpers',
  );
  assert.ok(
    chatgptAuth.includes('encryptSecret') &&
      chatgptAuth.includes('decryptSecret') &&
      chatgptAuth.includes('diskSecretWhileEncryptionUnavailable'),
    'chatgpt-auth.ts uses the shared fail-closed secret helpers',
  );
}

console.log('secret-storage verification passed');
