export type IdempotencyStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

type StoredKey = { fingerprint: string; key: string };

const STORAGE_PREFIX = 'phantoms:task-idempotency:';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const memoryKeys = new Map<string, StoredKey>();

function stableValue(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableValue).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableValue(record[key])}`).join(',')}}`;
}

/** A compact non-cryptographic fingerprint; only the fingerprint and UUID are stored in sessionStorage. */
function fingerprint(value: unknown): string {
  const input = stableValue(value);
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193);
    second = Math.imul(second ^ (code + index), 0x85ebca6b);
  }
  return `${(first >>> 0).toString(16).padStart(8, '0')}${(second >>> 0).toString(16).padStart(8, '0')}`;
}

function browserStorage(): IdempotencyStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function memoryValue(storageKey: string): StoredKey | null {
  return memoryKeys.get(storageKey) ?? null;
}

function readStored(intent: string, storage: IdempotencyStorage | null): StoredKey | null {
  const storageKey = `${STORAGE_PREFIX}${intent}`;
  if (!storage) return memoryValue(storageKey);
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return memoryValue(storageKey);
    const value = JSON.parse(raw) as Partial<StoredKey>;
    return typeof value.fingerprint === 'string' && typeof value.key === 'string' && UUID_PATTERN.test(value.key)
      ? { fingerprint: value.fingerprint, key: value.key }
      : memoryValue(storageKey);
  } catch {
    return memoryValue(storageKey);
  }
}

function writeStored(intent: string, value: StoredKey, storage: IdempotencyStorage | null): void {
  const storageKey = `${STORAGE_PREFIX}${intent}`;
  if (storage) {
    try {
      storage.setItem(storageKey, JSON.stringify(value));
      memoryKeys.delete(storageKey);
      return;
    } catch {
      // Keep the key in memory when browser storage is disabled or full.
    }
  }
  memoryKeys.set(storageKey, value);
}

/**
 * Returns the same request UUID for retries of the same logical action and payload,
 * including after a reload in the same tab. A changed payload receives a new UUID.
 */
export function taskIdempotencyKey(
  intent: string,
  payload: unknown,
  storage: IdempotencyStorage | null = browserStorage(),
  createUuid: () => string = () => {
    if (typeof crypto === 'undefined' || typeof crypto.randomUUID !== 'function') {
      throw new Error('A secure UUID generator is required for task actions.');
    }
    return crypto.randomUUID();
  },
): string {
  const hasControlCharacter = Array.from(intent).some((character) => character.charCodeAt(0) < 32);
  if (!intent || intent.length > 180 || hasControlCharacter) {
    throw new Error('Invalid task action idempotency intent.');
  }
  const requestFingerprint = fingerprint(payload);
  const current = readStored(intent, storage);
  if (current?.fingerprint === requestFingerprint) return current.key;
  const key = createUuid();
  if (!UUID_PATTERN.test(key)) throw new Error('The task action key generator returned an invalid UUID.');
  writeStored(intent, { fingerprint: requestFingerprint, key }, storage);
  return key;
}

/** Clear only the completed intent/payload pair; failed or uncertain outcomes retain their key. */
export function clearTaskIdempotencyKey(
  intent: string,
  payload: unknown,
  storage: IdempotencyStorage | null = browserStorage(),
): boolean {
  const storageKey = `${STORAGE_PREFIX}${intent}`;
  const requestFingerprint = fingerprint(payload);
  const current = readStored(intent, storage);
  if (!current || current.fingerprint !== requestFingerprint) return false;
  if (storage) {
    try {
      storage.removeItem(storageKey);
      memoryKeys.delete(storageKey);
      return true;
    } catch {
      try {
        storage.setItem(storageKey, JSON.stringify({ fingerprint: '', key: '' }));
        memoryKeys.delete(storageKey);
        return true;
      } catch {
        memoryKeys.delete(storageKey);
        return false;
      }
    }
  }
  memoryKeys.delete(storageKey);
  return true;
}
