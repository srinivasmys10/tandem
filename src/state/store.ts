import { useSyncExternalStore } from 'react';
import { recordErrorCategory } from '../lib/errorLog';
import { requestPersistenceAfterSave } from './persistence';

/**
 * Tiny localStorage-backed external store. All Tandem progress, settings and
 * shortcuts live in `tandem.*` keys and stay on this device.
 */

export const RESTORE_EVENT = 'tandem:restore';

/** Fired when a write to localStorage fails (private mode, quota, blocked). */
export const STORAGE_ERROR_EVENT = 'tandem:storage-error';

/** Fired when stored data was written by a newer app version (read-only). */
export const NEWER_STORE_VERSION_EVENT = 'tandem:store-newer-version';

/**
 * Suffix for the raw copy kept whenever stored JSON cannot be fully parsed, so
 * a later write to the live key never destroys the user's original data.
 */
export const RECOVERY_SUFFIX = '.recovery';

/** True for the legacy `.recovery` slot and timestamped `.recovery-*` copies. */
export function isRecoveryKey(key: string): boolean {
  return key.endsWith(RECOVERY_SUFFIX) || key.includes(`${RECOVERY_SUFFIX}-`);
}

/** Maximum timestamped recovery copies kept per key. */
const MAX_TIMESTAMPED_RECOVERIES = 5;
/** Character budget across all recovery copies so damaged data cannot fill quota. */
export const MAX_RECOVERY_CHARS = 1_500_000;

function timestampSlug(now: Date = new Date()): string {
  return now.toISOString().replace(/[:.]/g, '-');
}

function allRecoveryKeys(): { key: string; value: string }[] {
  const result: { key: string; value: string }[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const candidate = window.localStorage.key(index);
      if (candidate === null || !isRecoveryKey(candidate)) continue;
      const value = window.localStorage.getItem(candidate);
      if (value !== null) result.push({ key: candidate, value });
    }
  } catch {
    // Storage unavailable.
  }
  return result;
}

/**
 * Copy unreadable stored JSON aside before the live key can be overwritten.
 * Besides the legacy single `.recovery` slot, a timestamped copy is kept so a
 * later corruption cannot overwrite an earlier recoverable version. Identical
 * copies are skipped and the total recovery footprint is capped.
 */
export function saveRecoveryCopy(key: string, rawText: string): void {
  try {
    const storage = window.localStorage;
    const recoveryKey = `${key}${RECOVERY_SUFFIX}`;
    if (storage.getItem(recoveryKey) !== rawText) {
      storage.setItem(recoveryKey, rawText);
    }

    const prefix = `${key}${RECOVERY_SUFFIX}-`;
    const existing = allRecoveryKeys();
    const timestampedForPrefix = existing.filter((entry) => entry.key.startsWith(prefix));
    // Repeated launches with the same damaged value must not create more copies.
    if (timestampedForPrefix.some((entry) => entry.value === rawText)) return;

    const stamp = timestampSlug();
    let timestampedKey = `${key}${RECOVERY_SUFFIX}-${stamp}`;
    let suffix = 1;
    while (
      storage.getItem(timestampedKey) !== null &&
      storage.getItem(timestampedKey) !== rawText
    ) {
      timestampedKey = `${key}${RECOVERY_SUFFIX}-${stamp}-${suffix}`;
      suffix += 1;
    }

    // Make room under the global recovery budget by evicting the oldest
    // timestamped copies first (never the live-key legacy slots).
    const others = existing.filter((entry) => entry.key !== timestampedKey);
    let total = others.reduce((sum, entry) => sum + entry.value.length, 0) + rawText.length;
    if (total > MAX_RECOVERY_CHARS) {
      const evictable = others
        .filter((entry) => !entry.key.endsWith(RECOVERY_SUFFIX))
        .sort((a, b) => a.key.localeCompare(b.key));
      for (const victim of evictable) {
        if (total <= MAX_RECOVERY_CHARS) break;
        storage.removeItem(victim.key);
        total -= victim.value.length;
      }
    }
    if (total > MAX_RECOVERY_CHARS) return;

    storage.setItem(timestampedKey, rawText);
    // Keep the newest few timestamped copies per key so storage stays bounded.
    const keys = allRecoveryKeys()
      .filter((entry) => entry.key.startsWith(prefix))
      .map((entry) => entry.key)
      .sort();
    for (const oldKey of keys.slice(0, Math.max(0, keys.length - MAX_TIMESTAMPED_RECOVERIES))) {
      storage.removeItem(oldKey);
    }
  } catch {
    // Storage may be full or unavailable; recovery is best effort.
  }
}

export interface NewerStoreVersion {
  key: string;
  storedVersion: number;
  supportedVersion: number;
}

const newerVersionStores = new Map<string, NewerStoreVersion>();
const storeSchemaVersions = new Map<string, number>();

function markNewerVersion(key: string, storedVersion: number, supportedVersion: number): void {
  const previous = newerVersionStores.get(key);
  newerVersionStores.set(key, { key, storedVersion, supportedVersion });
  if (
    !previous ||
    previous.storedVersion !== storedVersion ||
    previous.supportedVersion !== supportedVersion
  ) {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent(NEWER_STORE_VERSION_EVENT, {
          detail: { key, storedVersion, supportedVersion },
        }),
      );
    }
  }
}

function markSupportedVersion(key: string): void {
  newerVersionStores.delete(key);
}

/** Stores currently read-only because stored data has a newer schema version. */
export function getNewerVersionStores(): NewerStoreVersion[] {
  return [...newerVersionStores.values()];
}

/** Scans registered versioned stores without loading or rewriting them. */
export function findNewerVersionStores(): NewerStoreVersion[] {
  const found: NewerStoreVersion[] = [];
  for (const [key, supportedVersion] of storeSchemaVersions) {
    const stored = readRaw(key);
    if (stored === null) continue;
    try {
      const parsed = JSON.parse(stored) as unknown;
      if (
        typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed) &&
        typeof (parsed as Record<string, unknown>).version === 'number' &&
        ((parsed as Record<string, unknown>).version as number) > supportedVersion
      ) {
        const version = (parsed as Record<string, unknown>).version as number;
        markNewerVersion(key, version, supportedVersion);
        found.push({ key, storedVersion: version, supportedVersion });
      }
    } catch {
      // Corrupt JSON is handled by the store's recovery path.
    }
  }
  return found;
}

export function resetNewerVersionStoresForTests(): void {
  newerVersionStores.clear();
}

/** Thrown when a store is read-only because stored data is from a newer app. */
export class StoreReadOnlyError extends Error {
  constructor(key: string, storedVersion: number | null, supportedVersion: number | null) {
    super(
      `Saved ${key} data was written by a newer version of Tandem (version ${storedVersion ?? '?'}; this build supports ${supportedVersion ?? '?'}). Update Tandem before changing it.`,
    );
    this.name = 'StoreReadOnlyError';
  }
}

export interface PersistentStoreOptions {
  /** Current schema version handled by `parse`. */
  version: number;
  /**
   * Per-step upgrades keyed by the version being migrated from. Each function
   * returns the payload for version + 1; the version field is bumped for it.
   */
  migrate?: Partial<
    Record<number, (raw: Record<string, unknown>) => Record<string, unknown> | null>
  >;
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface StoreTransaction<T, R> {
  /** Replacement state to persist. Return `current` unchanged to skip writing. */
  next: T;
  /** Value returned to the caller once the transaction commits. */
  result: R;
}

/** Thrown by `Store.transact` when localStorage rejects a write. */
export class StorageWriteError extends Error {
  constructor(cause: unknown) {
    super('Storage write failed', { cause });
    this.name = 'StorageWriteError';
  }
}

export interface Store<T> {
  get(): T;
  set(next: T | ((previous: T) => T)): void;
  /**
   * Serialised read-modify-write against the freshest stored value, using the
   * same cross-tab lock as `set()`. Rejects, without touching stored data, if
   * `update` throws or storage refuses the write.
   */
  transact<R>(update: (current: T) => StoreTransaction<T, R>): Promise<R>;
  /**
   * Like `transact`, but the updater may await asynchronous work (such as an
   * IndexedDB write) while the cross-tab lock is held. The localStorage write
   * happens after the updater resolves.
   */
  transactAsync<R>(
    update: (current: T) => Promise<StoreTransaction<T, R>>,
  ): Promise<R>;
  subscribe(listener: () => void): () => void;
  /** Re-read from localStorage (after a backup import or another tab's write). */
  reload(): void;
  /** Resolves once every queued cross-tab write has settled. */
  whenIdle(): Promise<void>;
}

function readRaw(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function reportStorageError(key: string): void {
  // Private mode or full storage: the app keeps working for this visit, but
  // the user is told that the change will not survive a reload.
  recordErrorCategory('storage');
  window.dispatchEvent(new CustomEvent(STORAGE_ERROR_EVENT, { detail: { key } }));
}

function writeRaw(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
    requestPersistenceAfterSave();
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key } }));
  } catch {
    reportStorageError(key);
  }
}

/** Like `writeRaw`, but rejects the transaction when the write fails. */
function writeRawStrict(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
    requestPersistenceAfterSave();
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key } }));
  } catch (error) {
    reportStorageError(key);
    throw new StorageWriteError(error);
  }
}

function getLocks(): LockManager | null {
  if (typeof navigator === 'undefined') return null;
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

const LOCK_PREFIX = 'tandem-store:';

/**
 * Runs a task under the same cross-tab lock used by a persistent store's
 * writes. Needed when a store update and another database must be serialised
 * together across tabs.
 */
export async function withStoreLock<T>(
  key: string,
  task: () => T | Promise<T>,
): Promise<T> {
  const locks = getLocks();
  if (!locks) return task();
  return locks.request(`${LOCK_PREFIX}${key}`, task);
}

/** One named lock serialises restore/undo and startup recovery across tabs. */
export const RESTORE_LOCK_NAME = 'tandem:restore';
const FALLBACK_RESTORE_LOCK_KEY = 'tandem.lock.restore';
const FALLBACK_RESTORE_LEASE_MS = 5_000;

function lockStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/**
 * Exclusive restore lock. Uses Web Locks when available; otherwise a small
 * localStorage lease (owner + heartbeat) so a crashed tab's lock expires.
 */
export async function withRestoreLock<T>(task: () => T | Promise<T>): Promise<T> {
  const locks = getLocks();
  if (locks) return locks.request(RESTORE_LOCK_NAME, task);
  const storage = lockStorage();
  if (!storage) return task();

  const owner = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  const readLease = (): { owner?: string; at?: number } | null => {
    try {
      const raw = storage.getItem(FALLBACK_RESTORE_LOCK_KEY);
      return raw ? (JSON.parse(raw) as { owner?: string; at?: number }) : null;
    } catch {
      return null;
    }
  };
  const deadline = Date.now() + 15_000;
  for (;;) {
    const now = Date.now();
    const existing = readLease();
    const stale = !existing || typeof existing.at !== 'number' || now - existing.at > FALLBACK_RESTORE_LEASE_MS;
    if (stale) {
      try {
        storage.setItem(FALLBACK_RESTORE_LOCK_KEY, JSON.stringify({ owner, at: now }));
      } catch {
        return task();
      }
      if (readLease()?.owner === owner) break;
    }
    if (Date.now() > deadline) {
      throw new Error('Another tab is busy restoring data. Try again in a moment.');
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  const heartbeat = setInterval(() => {
    try {
      if (readLease()?.owner === owner) {
        storage.setItem(FALLBACK_RESTORE_LOCK_KEY, JSON.stringify({ owner, at: Date.now() }));
      }
    } catch {
      // Best effort: the lease expires and a later recovery retries.
    }
  }, 1_000);
  try {
    return await task();
  } finally {
    clearInterval(heartbeat);
    try {
      if (readLease()?.owner === owner) storage.removeItem(FALLBACK_RESTORE_LOCK_KEY);
    } catch {
      // Lease expiry covers a failed release.
    }
  }
}

/** Shared restore lock for ordinary store commits, so they wait out a restore. */
export async function withRestoreSharedLock<T>(task: () => T | Promise<T>): Promise<T> {
  const locks = getLocks();
  if (!locks) return task();
  return (locks.request as unknown as (
    name: string,
    options: { mode: 'shared' },
    callback: () => T | Promise<T>,
  ) => Promise<T>)(RESTORE_LOCK_NAME, { mode: 'shared' }, task);
}

/**
 * @param parse Validates stored JSON and returns a clean value, or null to
 *   fall back to `initial`.
 */
type ParsedStoreValue<T> =
  | { kind: 'ok'; value: T; migrated: boolean }
  | { kind: 'future'; storedVersion: number }
  | { kind: 'invalid' };

export function createPersistentStore<T>(
  key: string,
  initial: T,
  parse: (raw: unknown, rawText: string) => T | null,
  options: PersistentStoreOptions = { version: 1 },
): Store<T> {
  const supportedVersion = options.version;
  const migrations = options.migrate ?? {};
  storeSchemaVersions.set(key, supportedVersion);
  let cached: T | undefined;
  let writing = false;
  let flushing = false;
  let activeTransactions = 0;
  const listeners = new Set<() => void>();
  // Functional updates waiting to be re-applied to the latest persisted value.
  const pending: ((value: T) => T)[] = [];
  const idleWaiters: (() => void)[] = [];

  const settleIdleWaiters = () => {
    if (flushing || pending.length > 0 || activeTransactions > 0) return;
    for (const resolve of idleWaiters.splice(0)) resolve();
  };

  const storedRecordVersion = (value: unknown): number | null =>
    isObjectRecord(value) && typeof value.version === 'number' && Number.isInteger(value.version)
      ? value.version
      : null;

  /** Apply the per-store migration chain to a parsed payload. */
  const parseStored = (parsed: unknown, rawText: string): ParsedStoreValue<T> => {
    const version = storedRecordVersion(parsed);
    if (version !== null && version > supportedVersion) {
      return { kind: 'future', storedVersion: version };
    }
    if (version !== null && version < supportedVersion) {
      if (!isObjectRecord(parsed)) return { kind: 'invalid' };
      let working: Record<string, unknown> = { ...parsed };
      for (let current = version; current < supportedVersion; current += 1) {
        const migrate = migrations[current];
        if (!migrate) return { kind: 'invalid' };
        const next = migrate(working);
        if (!isObjectRecord(next)) return { kind: 'invalid' };
        working = { ...next, version: current + 1 };
      }
      try {
        const value = parse(working, rawText);
        return value === null ? { kind: 'invalid' } : { kind: 'ok', value, migrated: true };
      } catch {
        return { kind: 'invalid' };
      }
    }
    try {
      const value = parse(parsed, rawText);
      return value === null ? { kind: 'invalid' } : { kind: 'ok', value, migrated: false };
    } catch {
      return { kind: 'invalid' };
    }
  };

  /** Read and validate straight from storage, bypassing the in-memory cache. */
  const readFromStorage = (): T => {
    const stored = readRaw(key);
    if (stored === null) return initial;
    let parsed: unknown;
    try {
      parsed = JSON.parse(stored) as unknown;
    } catch {
      saveRecoveryCopy(key, stored);
      return initial;
    }
    const result = parseStored(parsed, stored);
    if (result.kind === 'future') {
      // A newer app wrote this data. Leave it untouched and never treat it as
      // corruption: the user needs to update Tandem, not overwrite their data.
      markNewerVersion(key, result.storedVersion, supportedVersion);
      return initial;
    }
    if (result.kind === 'invalid') {
      saveRecoveryCopy(key, stored);
      return initial;
    }
    markSupportedVersion(key);
    if (result.migrated) {
      // Persist the upgraded payload so later loads do not repeat the migration
      // and the stored schema matches what this build writes.
      try {
        writing = true;
        window.localStorage.setItem(key, JSON.stringify(result.value));
      } catch {
        // Storage full/unavailable: the in-memory migrated value still works.
      } finally {
        writing = false;
      }
    }
    return result.value;
  };

  /** True when storage may be written; a newer stored schema is read-only. */
  const ensureWritable = (strict: boolean): boolean => {
    const stored = readRaw(key);
    if (stored !== null) {
      try {
        const version = storedRecordVersion(JSON.parse(stored) as unknown);
        if (version !== null && version > supportedVersion) {
          markNewerVersion(key, version, supportedVersion);
          if (strict) throw new StoreReadOnlyError(key, version, supportedVersion);
          return false;
        }
      } catch (error) {
        if (error instanceof StoreReadOnlyError) throw error;
        // Corrupt JSON is handled by readFromStorage's recovery path.
      }
    }
    return true;
  };

  const read = (): T => {
    if (cached === undefined) cached = readFromStorage();
    return cached;
  };

  const notify = () => {
    for (const listener of Array.from(listeners)) listener();
  };

  /** Apply queued updates to `base` and persist the result if it changed. */
  const commit = (base: T, updates: ((value: T) => T)[]): T => {
    let value = base;
    for (const update of updates) value = update(value);
    if (Object.is(value, base)) return base;
    if (!ensureWritable(false)) return base;
    const serialized = JSON.stringify(value);
    if (readRaw(key) === serialized) return value;
    writing = true;
    try {
      writeRaw(key, serialized);
    } finally {
      writing = false;
    }
    return value;
  };

  /** Run a transaction against fresh storage and persist its next state. */
  const applyTransaction = <R>(update: (current: T) => StoreTransaction<T, R>): R => {
    ensureWritable(true);
    const base = readFromStorage();
    const { next, result } = update(base);
    if (Object.is(next, base)) return result;
    const serialized = JSON.stringify(next);
    if (readRaw(key) !== serialized) {
      writing = true;
      try {
        writeRawStrict(key, serialized);
      } finally {
        writing = false;
      }
    }
    // Keep updates queued by `set()` visible in this tab's view.
    let view = next;
    for (const queued of pending) view = queued(view);
    cached = view;
    notify();
    return result;
  };

  const applyAsyncTransaction = async <R>(
    update: (current: T) => Promise<StoreTransaction<T, R>>,
  ): Promise<R> => {
    ensureWritable(true);
    const base = readFromStorage();
    const { next, result } = await update(base);
    if (Object.is(next, base)) return result;
    const serialized = JSON.stringify(next);
    if (readRaw(key) !== serialized) {
      writing = true;
      try {
        writeRawStrict(key, serialized);
      } finally {
        writing = false;
      }
    }
    let view = next;
    for (const queued of pending) view = queued(view);
    cached = view;
    notify();
    return result;
  };

  const flush = async (locks: LockManager): Promise<void> => {
    if (flushing) return;
    flushing = true;
    try {
      while (pending.length > 0) {
        const batch = pending.splice(0);
        let committed: T;
        try {
          // Serialise read-modify-write across tabs: another tab may have
          // written since this tab last read, so re-read inside the lock.
          committed = await withRestoreSharedLock(() =>
            locks.request(`${LOCK_PREFIX}${key}`, async () => {
              return commit(readFromStorage(), batch);
            }),
          );
        } catch {
          // Locks unavailable or rejected: still apply to fresh storage.
          committed = commit(readFromStorage(), batch);
        }
        // Keep updates queued while we waited visible in this tab's view.
        let view = committed;
        for (const update of pending) view = update(view);
        cached = view;
        notify();
      }
    } finally {
      flushing = false;
      settleIdleWaiters();
    }
  };

  const store: Store<T> = {
    get() {
      return read();
    },
    set(next) {
      if (!ensureWritable(false)) return;
      const previous = read();
      const update: (value: T) => T =
        typeof next === 'function' ? (next as (value: T) => T) : () => next;
      const optimistic = update(previous);
      if (Object.is(optimistic, previous)) return;
      // Show the change immediately; a failed storage write still shows this
      // visit's value, and the async commit below reconciles with other tabs.
      cached = optimistic;
      const locks = getLocks();
      if (!locks) {
        // Fallback for browsers without Web Locks: synchronous fresh update.
        cached = commit(readFromStorage(), [update]);
        notify();
        return;
      }
      pending.push(update);
      notify();
      void flush(locks);
    },
    transact<R>(update: (current: T) => StoreTransaction<T, R>) {
      activeTransactions += 1;
      const locks = getLocks();
      const run = async (): Promise<R> => {
        // Fallback without Web Locks: synchronous fresh read-modify-write.
        if (!locks) return applyTransaction(update);
        // Catch updater/write errors inside the lock callback so the lock is
        // always released, then rethrow to the caller once it is free.
        const outcome = await withRestoreSharedLock(() =>
          locks.request(
            `${LOCK_PREFIX}${key}`,
            (): { ok: true; value: R } | { ok: false; error: unknown } => {
              try {
                return { ok: true, value: applyTransaction(update) };
              } catch (error) {
                return { ok: false, error };
              }
            },
          ),
        );
        if (!outcome.ok) throw outcome.error;
        return outcome.value;
      };
      return run().finally(() => {
        activeTransactions -= 1;
        settleIdleWaiters();
      });
    },
    transactAsync<R>(update: (current: T) => Promise<StoreTransaction<T, R>>) {
      activeTransactions += 1;
      const locks = getLocks();
      const run = async (): Promise<R> => {
        if (!locks) return applyAsyncTransaction(update);
        const outcome = await withRestoreSharedLock(() =>
          locks.request(
            `${LOCK_PREFIX}${key}`,
            async (): Promise<{ ok: true; value: R } | { ok: false; error: unknown }> => {
              try {
                return { ok: true, value: await applyAsyncTransaction(update) };
              } catch (error) {
                return { ok: false, error };
              }
            },
          ),
        );
        if (!outcome.ok) throw outcome.error;
        return outcome.value;
      };
      return run().finally(() => {
        activeTransactions -= 1;
        settleIdleWaiters();
      });
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    reload() {
      cached = undefined;
      notify();
    },
    whenIdle() {
      if (!flushing && pending.length === 0 && activeTransactions === 0) {
        return Promise.resolve();
      }
      return new Promise((resolve) => idleWaiters.push(resolve));
    },
  };

  const onExternalChange = () => {
    // Ignore our own writes and do not drop optimistic updates still queued.
    if (writing || pending.length > 0 || flushing) return;
    cached = undefined;
    notify();
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(RESTORE_EVENT, (event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key === key) onExternalChange();
    });
    window.addEventListener('storage', (event) => {
      if (event.key === key) onExternalChange();
    });
  }

  return store;
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
