/**
 * Shared fail-closed helpers for secrets that would otherwise sit in settings.json
 * or chatgpt-auth.json. Electron's OS keyring (safeStorage) does the actual
 * encrypt/decrypt; this file never writes a secret in plaintext.
 *
 * Linux without a keyring is the usual "encryption unavailable" case.
 */

export const SECRET_ENC_PREFIX = 'enc:v1:';

export const SECRET_STORAGE_META_KEY = 'secretStorage';

export const ENCRYPTION_UNAVAILABLE_MESSAGE =
  'OS encryption is unavailable, so credentials cannot be saved. They will work until you quit. On Linux, install and unlock a keyring (gnome-keyring, KWallet, or libsecret).';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface SecretStorageStatus {
  encryptionAvailable: boolean;
  warning: string | null;
}

export interface DecryptSecretResult {
  /** Plaintext secret, or null when missing, unreadable, or scrubbed. */
  value: string | null;
  /** True when the stored value was legacy plaintext rather than enc:v1:. */
  wasLegacyPlaintext: boolean;
  /** True when the caller should rewrite storage (migrate or delete). */
  shouldRewrite: boolean;
}

export interface EncodeApiKeysResult {
  apiKeys: Record<string, unknown>;
  secretsPersisted: boolean;
  warning: string | null;
}

export interface DecodeApiKeysResult {
  apiKeys: Record<string, unknown>;
  shouldRewrite: boolean;
}

export class EncryptionUnavailableError extends Error {
  readonly code = 'encryption_unavailable' as const;

  constructor(message = ENCRYPTION_UNAVAILABLE_MESSAGE) {
    super(message);
    this.name = 'EncryptionUnavailableError';
  }
}

export function getSecretStorageStatus(storage: SafeStorageLike): SecretStorageStatus {
  const encryptionAvailable = storage.isEncryptionAvailable();
  return {
    encryptionAvailable,
    warning: encryptionAvailable ? null : ENCRYPTION_UNAVAILABLE_MESSAGE,
  };
}

export function stripSecretStorageMeta(data: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...data };
  delete rest[SECRET_STORAGE_META_KEY];
  return rest;
}

/**
 * Choose what to write for one secret field when OS encryption is unavailable.
 * Never returns plaintext. Preserves existing enc:v1: blobs unless forceClear
 * or a fresh plaintext secret is being held only in memory for this session.
 */
export function diskSecretWhileEncryptionUnavailable(
  memoryValue: string | null,
  existingDiskValue: unknown,
  forceClear = false,
): string | null {
  if (forceClear) return null;
  if (typeof memoryValue === 'string' && memoryValue.startsWith(SECRET_ENC_PREFIX)) {
    return memoryValue;
  }
  if (typeof memoryValue === 'string' && memoryValue.length > 0) {
    return null;
  }
  if (typeof existingDiskValue === 'string' && existingDiskValue.startsWith(SECRET_ENC_PREFIX)) {
    return existingDiskValue;
  }
  return null;
}

export function encryptSecret(value: string, storage: SafeStorageLike): string {
  if (!value) return value;
  if (value.startsWith(SECRET_ENC_PREFIX)) return value;
  if (!storage.isEncryptionAvailable()) {
    throw new EncryptionUnavailableError();
  }
  return SECRET_ENC_PREFIX + storage.encryptString(value).toString('base64');
}

export function decryptSecret(value: unknown, storage: SafeStorageLike): DecryptSecretResult {
  if (typeof value !== 'string' || !value) {
    return { value: null, wasLegacyPlaintext: false, shouldRewrite: false };
  }

  if (value.startsWith(SECRET_ENC_PREFIX)) {
    if (!storage.isEncryptionAvailable()) {
      // Keep the ciphertext on disk for when the keyring is back; do not return it.
      return { value: null, wasLegacyPlaintext: false, shouldRewrite: false };
    }
    try {
      const buf = Buffer.from(value.slice(SECRET_ENC_PREFIX.length), 'base64');
      return {
        value: storage.decryptString(buf),
        wasLegacyPlaintext: false,
        shouldRewrite: false,
      };
    } catch {
      return { value: null, wasLegacyPlaintext: false, shouldRewrite: false };
    }
  }

  // Legacy plaintext left on disk by older builds.
  // Always return the value so callers can keep it in session memory, then rewrite
  // the file (encrypt when possible, otherwise scrub). Never leave plaintext on disk.
  return { value, wasLegacyPlaintext: true, shouldRewrite: true };
}

export function encodeApiKeysForDisk(
  incoming: Record<string, unknown>,
  existingOnDisk: Record<string, unknown> | undefined,
  storage: SafeStorageLike,
): EncodeApiKeysResult {
  const encryptionAvailable = storage.isEncryptionAvailable();
  const apiKeys: Record<string, unknown> = {};

  for (const [provider, value] of Object.entries(incoming)) {
    const incomingStr = typeof value === 'string' ? value : '';
    const existingStr =
      typeof existingOnDisk?.[provider] === 'string' ? (existingOnDisk[provider] as string) : '';

    if (!incomingStr) {
      // Empty means delete when the keyring works. Only keep ciphertext when we
      // could not decrypt it because encryption is unavailable.
      if (!encryptionAvailable && existingStr.startsWith(SECRET_ENC_PREFIX)) {
        apiKeys[provider] = existingStr;
      } else {
        apiKeys[provider] = '';
      }
      continue;
    }

    if (incomingStr.startsWith(SECRET_ENC_PREFIX)) {
      apiKeys[provider] = incomingStr;
      continue;
    }

    if (!encryptionAvailable) {
      // Refuse to persist the new plaintext secret.
      apiKeys[provider] = existingStr.startsWith(SECRET_ENC_PREFIX) ? existingStr : '';
      continue;
    }

    apiKeys[provider] = encryptSecret(incomingStr, storage);
  }

  // Providers omitted from the incoming map: keep their ciphertext only while the
  // keyring is down. When encryption works, omission means the key is gone.
  if (existingOnDisk && !encryptionAvailable) {
    for (const [provider, value] of Object.entries(existingOnDisk)) {
      if (provider in apiKeys) continue;
      if (typeof value === 'string' && value.startsWith(SECRET_ENC_PREFIX)) {
        apiKeys[provider] = value;
      }
    }
  }

  return {
    apiKeys,
    secretsPersisted: encryptionAvailable,
    warning: encryptionAvailable ? null : ENCRYPTION_UNAVAILABLE_MESSAGE,
  };
}

export function decodeApiKeysFromDisk(
  stored: Record<string, unknown> | undefined,
  storage: SafeStorageLike,
): DecodeApiKeysResult {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) {
    return { apiKeys: {}, shouldRewrite: false };
  }

  const apiKeys: Record<string, unknown> = {};
  let shouldRewrite = false;
  for (const [provider, value] of Object.entries(stored)) {
    const result = decryptSecret(value, storage);
    apiKeys[provider] = result.value ?? '';
    if (result.shouldRewrite) shouldRewrite = true;
  }
  return { apiKeys, shouldRewrite };
}
