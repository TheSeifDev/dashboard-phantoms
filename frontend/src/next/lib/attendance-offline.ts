/**
 * Durable offline attendance queue (IndexedDB).
 *
 * Offline records are written locally as `pending` (unverified). Each record has a
 * `clientRef` (crypto.randomUUID) generated once when it is queued; every retry
 * re-sends the SAME key, and `admin_record_attendance` returns the stored receipt
 * for a repeated key without writing again — so reconnect sync never duplicates.
 */
import type { AttendanceMember, AttendanceMethod, AttendanceStatus, RosterResult } from '../server/attendance';

export type QueuedAttendance = {
  clientRef: string;
  meetingId: number;
  memberId: number;
  memberName: string;
  academicId: string;
  status: AttendanceStatus;
  method: Extract<AttendanceMethod, 'offline_scan' | 'offline_manual'>;
  markedAt: string;
  code: string;
  attempts: number;
  lastError: string | null;
};

export type CachedRoster = RosterResult & { cachedAt: string };

const DB_NAME = 'phantoms-attendance';
const DB_VERSION = 1;
const QUEUE = 'queue';
const ROSTERS = 'rosters';

function available(): boolean {
  return typeof indexedDB !== 'undefined';
}

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  if (!available()) return Promise.reject(new Error('IndexedDB unavailable'));
  if (!dbPromise) {
    const opening: Promise<IDBDatabase> = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(QUEUE)) {
          const store = database.createObjectStore(QUEUE, { keyPath: 'clientRef' });
          store.createIndex('meetingId', 'meetingId');
        }
        if (!database.objectStoreNames.contains(ROSTERS)) {
          database.createObjectStore(ROSTERS, { keyPath: 'meetingId' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB open failed'));
    });
    dbPromise = opening.catch((error: unknown) => {
      dbPromise = null;
      throw error;
    });
  }
  return dbPromise as Promise<IDBDatabase>;
}

function run<T>(storeName: string, mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (database) =>
      new Promise<T>((resolve, reject) => {
        const tx = database.transaction(storeName, mode);
        const request = fn(tx.objectStore(storeName));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
      }),
  );
}

export async function listQueued(): Promise<QueuedAttendance[]> {
  if (!available()) return [];
  try {
    const rows = await run<QueuedAttendance[]>(QUEUE, 'readonly', (store) => store.getAll());
    return rows.sort((a, b) => a.markedAt.localeCompare(b.markedAt));
  } catch {
    return [];
  }
}

export async function putQueued(item: QueuedAttendance): Promise<void> {
  await run(QUEUE, 'readwrite', (store) => store.put(item));
}

export async function removeQueued(clientRef: string): Promise<void> {
  await run(QUEUE, 'readwrite', (store) => store.delete(clientRef));
}

export async function getQueued(clientRef: string): Promise<QueuedAttendance | undefined> {
  return run<QueuedAttendance | undefined>(QUEUE, 'readonly', (store) => store.get(clientRef));
}

export async function cacheRoster(meetingId: number, roster: RosterResult): Promise<void> {
  try {
    await run(ROSTERS, 'readwrite', (store) =>
      store.put({ ...roster, meetingId, cachedAt: new Date().toISOString() }),
    );
  } catch {
    // A missing cache only degrades offline lookups; online resolution still works.
  }
}

export async function getCachedRoster(meetingId: number): Promise<CachedRoster | null> {
  if (!available()) return null;
  try {
    const row = await run<CachedRoster | undefined>(ROSTERS, 'readonly', (store) => store.get(meetingId));
    return row ?? null;
  } catch {
    return null;
  }
}

export function findCachedMember(roster: CachedRoster | null, code: string): AttendanceMember | null {
  if (!roster) return null;
  return roster.members.find((m) => m.normalizedAcademicId === code) ?? null;
}

export function newClientRef(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // Non-secure contexts (plain http on a LAN IP) lack randomUUID; build a v4 UUID.
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
