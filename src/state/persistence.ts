/**
 * Browser storage persistence request and status.
 *
 * Local-first data lives in localStorage and IndexedDB, which browsers may
 * evict under storage pressure. Requesting persistent storage after the first
 * meaningful save makes the browser keep this origin's data where supported.
 */

export const PERSISTENCE_KEY = 'tandem.storage-persistence.v1';

export type PersistenceStatus =
  | 'unknown'
  | 'persisted'
  | 'not-persisted'
  | 'unsupported'
  | 'error';

export interface PersistenceState {
  status: PersistenceStatus;
  checkedAt: number | null;
}

const INITIAL_STATE: PersistenceState = { status: 'unknown', checkedAt: null };

let state: PersistenceState = loadState();
let requestedThisVisit = false;
const listeners = new Set<() => void>();

function isStatus(value: unknown): value is PersistenceStatus {
  return (
    value === 'unknown' ||
    value === 'persisted' ||
    value === 'not-persisted' ||
    value === 'unsupported' ||
    value === 'error'
  );
}

function loadState(): PersistenceState {
  if (typeof window === 'undefined') return INITIAL_STATE;
  try {
    const raw = window.localStorage.getItem(PERSISTENCE_KEY);
    if (raw === null) return INITIAL_STATE;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return INITIAL_STATE;
    const record = parsed as Record<string, unknown>;
    if (!isStatus(record.status)) return INITIAL_STATE;
    return {
      status: record.status,
      checkedAt:
        typeof record.checkedAt === 'number' && Number.isFinite(record.checkedAt)
          ? record.checkedAt
          : null,
    };
  } catch {
    return INITIAL_STATE;
  }
}

function persistState(next: PersistenceState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PERSISTENCE_KEY,
      JSON.stringify({ version: 1, status: next.status, checkedAt: next.checkedAt }),
    );
  } catch {
    // Reporting storage persistence status must never block practice.
  }
}

function setState(next: PersistenceState): PersistenceState {
  state = next;
  persistState(next);
  for (const listener of Array.from(listeners)) listener();
  return state;
}

function getStorageManager(): StorageManager | null {
  if (typeof navigator === 'undefined') return null;
  const storage = (navigator as Navigator & { storage?: StorageManager }).storage;
  return storage ?? null;
}

export function getPersistenceState(): PersistenceState {
  return state;
}

export function subscribePersistence(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-checks `navigator.storage.persisted()` without prompting the user. */
export async function refreshPersistenceStatus(): Promise<PersistenceState> {
  const storage = getStorageManager();
  if (!storage || typeof storage.persist !== 'function') {
    return state.status === 'persisted' ? state : setState({ status: 'unsupported', checkedAt: null });
  }
  if (typeof storage.persisted !== 'function') {
    return state;
  }
  try {
    const persisted = await storage.persisted();
    if (persisted) {
      return setState({ status: 'persisted', checkedAt: Date.now() });
    }
    if (state.status === 'unknown' || state.status === 'persisted') {
      return setState({
        status: state.checkedAt === null ? 'unknown' : 'not-persisted',
        checkedAt: state.checkedAt,
      });
    }
    return state;
  } catch {
    return state;
  }
}

/** Requests persistent storage when supported and records the result. */
export async function requestPersistentStorage(): Promise<PersistenceState> {
  const storage = getStorageManager();
  if (!storage || typeof storage.persist !== 'function') {
    return setState({ status: 'unsupported', checkedAt: Date.now() });
  }
  try {
    if (typeof storage.persisted === 'function' && (await storage.persisted())) {
      return setState({ status: 'persisted', checkedAt: Date.now() });
    }
    const granted = await storage.persist();
    return setState({
      status: granted ? 'persisted' : 'not-persisted',
      checkedAt: Date.now(),
    });
  } catch {
    return setState({ status: 'error', checkedAt: Date.now() });
  }
}

/**
 * Called after a successful save. The request runs once per page visit so a
 * routine practice save can ask the browser to protect all stored data.
 */
export function requestPersistenceAfterSave(): void {
  if (requestedThisVisit) return;
  requestedThisVisit = true;
  void requestPersistentStorage().catch(() => undefined);
}

/** Test hook: resets the once-per-visit request flag and in-memory state. */
export function resetPersistenceForTests(): void {
  requestedThisVisit = false;
  state = INITIAL_STATE;
  for (const listener of Array.from(listeners)) listener();
}
