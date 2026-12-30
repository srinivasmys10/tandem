import type { SessionRecord } from './progressModel';

/**
 * Permanent focus-session history in IndexedDB. The small localStorage
 * progress document holds exercises, runs and lifetime aggregates; detailed
 * session records live here so history can grow without filling localStorage.
 *
 * Every helper resolves only after its IndexedDB transaction commits. When
 * IndexedDB is unavailable (private mode, blocked storage, tests without a
 * fake) callers fall back to keeping sessions in localStorage.
 */

const DB_NAME = 'tandem-sessions';
const DB_VERSION = 1;
const SESSIONS_STORE = 'sessions';
const SNAPSHOTS_STORE = 'snapshots';
const BY_STARTED_AT = 'byStartedAt';

export const SESSION_PAGE_SIZE = 50;

export type SessionCursor = [startedAt: number, id: string];

export interface SessionSnapshot {
  id: string;
  savedAt: number;
  sessions: SessionRecord[];
}

let dbPromise: Promise<IDBDatabase> | null = null;
let newerSchemaDetected = false;

function isVersionError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    (error as { name?: unknown }).name === 'VersionError'
  );
}

/** True when IndexedDB already holds history from a newer Tandem schema. */
export function sessionHistorySchemaUnsupported(): boolean {
  return newerSchemaDetected;
}

function getIndexedDb(): IDBFactory | null {
  const factory = (globalThis as { indexedDB?: IDBFactory }).indexedDB;
  return factory && typeof factory.open === 'function' ? factory : null;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB transaction failed'));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const factory = getIndexedDb();
  if (!factory) return Promise.reject(new Error('IndexedDB is unavailable'));
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    let request: IDBOpenDBRequest;
    try {
      request = factory.open(DB_NAME, DB_VERSION);
    } catch (error) {
      if (isVersionError(error)) newerSchemaDetected = true;
      reject(error);
      return;
    }
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const store = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        store.createIndex(BY_STARTED_AT, ['startedAt', 'id'], { unique: true });
      }
      if (!db.objectStoreNames.contains(SNAPSHOTS_STORE)) {
        db.createObjectStore(SNAPSHOTS_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      newerSchemaDetected = false;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    request.onerror = () => {
      const error = request.error ?? new Error('IndexedDB could not be opened');
      if (isVersionError(error)) newerSchemaDetected = true;
      reject(error);
    };
    request.onblocked = () => reject(new Error('IndexedDB is blocked'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });
  return dbPromise;
}

/** Synchronous capability check used to choose the legacy localStorage path. */
export function hasIndexedDb(): boolean {
  return getIndexedDb() !== null;
}

/** True when session history can use IndexedDB on this device right now. */
export async function sessionHistoryAvailable(): Promise<boolean> {
  try {
    await openDatabase();
    return true;
  } catch {
    return false;
  }
}

function sortSessions(sessions: SessionRecord[]): SessionRecord[] {
  return sessions.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
}

/** Inserts or replaces sessions (idempotent by ID) in one transaction. */
export async function putSessions(sessions: readonly SessionRecord[]): Promise<void> {
  if (sessions.length === 0) return;
  const db = await openDatabase();
  const transaction = db.transaction(SESSIONS_STORE, 'readwrite');
  const store = transaction.objectStore(SESSIONS_STORE);
  for (const session of sessions) store.put(session);
  await transactionDone(transaction);
}

/** Every stored session, oldest first. Used by exports and reconciliation. */
export async function getAllSessions(): Promise<SessionRecord[]> {
  const db = await openDatabase();
  const transaction = db.transaction(SESSIONS_STORE, 'readonly');
  const request = transaction.objectStore(SESSIONS_STORE).getAll();
  const [sessions] = await Promise.all([requestResult(request), transactionDone(transaction)]);
  return sortSessions(sessions as SessionRecord[]);
}

export interface SessionPage {
  sessions: SessionRecord[];
  hasMore: boolean;
  /** Pass as `before` to load the next older page. */
  nextCursor: SessionCursor | null;
}

/** Loads sessions newest first, using the compound [startedAt, id] index. */
export async function getSessionsPage(
  before: SessionCursor | null = null,
  limit: number = SESSION_PAGE_SIZE,
): Promise<SessionPage> {
  const db = await openDatabase();
  const transaction = db.transaction(SESSIONS_STORE, 'readonly');
  const index = transaction.objectStore(SESSIONS_STORE).index(BY_STARTED_AT);
  const range = before ? IDBKeyRange.upperBound(before, true) : undefined;
  const request = index.openCursor(range, 'prev');
  const rows: SessionRecord[] = [];
  await new Promise<void>((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error('IndexedDB cursor failed'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      rows.push(cursor.value as SessionRecord);
      if (rows.length >= limit + 1) {
        resolve();
        return;
      }
      cursor.continue();
    };
  });
  await transactionDone(transaction);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    sessions: page,
    hasMore,
    nextCursor: hasMore && last ? [last.startedAt, last.id] : null,
  };
}

/** Replaces the whole history atomically (backup restore and undo). */
export async function replaceAllSessions(sessions: readonly SessionRecord[]): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(SESSIONS_STORE, 'readwrite');
  const store = transaction.objectStore(SESSIONS_STORE);
  store.clear();
  for (const session of sessions) store.put(session);
  await transactionDone(transaction);
}

export interface ExerciseSessionBlocks {
  blocks: number;
  cleanPasses: number;
}

/**
 * Counts archived blocks for an exercise without mutating them, so a progress
 * clear can commit its summary update before touching IndexedDB.
 */
export async function countExerciseBlocksInSessions(
  exerciseId: string,
): Promise<ExerciseSessionBlocks> {
  const db = await openDatabase();
  const transaction = db.transaction(SESSIONS_STORE, 'readonly');
  const request = transaction.objectStore(SESSIONS_STORE).openCursor();
  let blocks = 0;
  let cleanPasses = 0;
  await new Promise<void>((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error('IndexedDB cursor failed'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      const session = cursor.value as SessionRecord;
      for (const block of session.blocks) {
        if (block.exerciseId !== exerciseId) continue;
        blocks += 1;
        cleanPasses += block.cleanPasses;
      }
      cursor.continue();
    };
  });
  await transactionDone(transaction);
  return { blocks, cleanPasses };
}

/**
 * Removes blocks for an exercise from every stored session. Returns how many
 * clean passes were removed so the lifetime aggregate can be adjusted.
 */
export async function detachExerciseFromSessions(exerciseId: string): Promise<number> {
  const db = await openDatabase();
  const transaction = db.transaction(SESSIONS_STORE, 'readwrite');
  const store = transaction.objectStore(SESSIONS_STORE);
  const request = store.openCursor();
  let removedCleanPasses = 0;
  await new Promise<void>((resolve, reject) => {
    request.onerror = () => reject(request.error ?? new Error('IndexedDB cursor failed'));
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) {
        resolve();
        return;
      }
      const session = cursor.value as SessionRecord;
      const removed = session.blocks.filter((block) => block.exerciseId === exerciseId);
      if (removed.length > 0) {
        removedCleanPasses += removed.reduce((sum, block) => sum + block.cleanPasses, 0);
        cursor.update({
          ...session,
          blocks: session.blocks.filter((block) => block.exerciseId !== exerciseId),
        });
      }
      cursor.continue();
    };
  });
  await transactionDone(transaction);
  return removedCleanPasses;
}

export async function putSessionSnapshot(snapshot: SessionSnapshot): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(SNAPSHOTS_STORE, 'readwrite');
  transaction.objectStore(SNAPSHOTS_STORE).put(snapshot);
  await transactionDone(transaction);
}

export async function readSessionSnapshot(id: string): Promise<SessionSnapshot | null> {
  const db = await openDatabase();
  const transaction = db.transaction(SNAPSHOTS_STORE, 'readonly');
  const request = transaction.objectStore(SNAPSHOTS_STORE).get(id);
  const [snapshot] = await Promise.all([requestResult(request), transactionDone(transaction)]);
  if (!snapshot) return null;
  const value = snapshot as Partial<SessionSnapshot>;
  if (value.id !== id || typeof value.savedAt !== 'number' || !Array.isArray(value.sessions)) {
    return null;
  }
  return value as SessionSnapshot;
}

export async function deleteSessionSnapshot(id: string): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(SNAPSHOTS_STORE, 'readwrite');
  transaction.objectStore(SNAPSHOTS_STORE).delete(id);
  await transactionDone(transaction);
}

/** Test hook: closes the connection so a fresh fake IndexedDB can be opened. */
export async function resetSessionHistoryForTests(): Promise<void> {
  if (dbPromise) {
    try {
      const db = await dbPromise;
      db.close();
    } catch {
      // Ignore failed connections during reset.
    }
  }
  dbPromise = null;
  newerSchemaDetected = false;
}
