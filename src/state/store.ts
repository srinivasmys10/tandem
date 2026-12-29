import { useSyncExternalStore } from 'react';
import { recordErrorCategory } from '../lib/errorLog';

/**
 * Tiny localStorage-backed external store. All Tandem progress, settings and
 * shortcuts live in `tandem.*` keys and stay on this device.
 */

export const RESTORE_EVENT = 'tandem:restore';

/** Fired when a write to localStorage fails (private mode, quota, blocked). */
export const STORAGE_ERROR_EVENT = 'tandem:storage-error';

/**
 * Suffix for the raw copy kept whenever stored JSON cannot be fully parsed, so
 * a later write to the live key never destroys the user's original data.
 */
export const RECOVERY_SUFFIX = '.recovery';

/** Copy unreadable stored JSON aside before the live key can be overwritten. */
export function saveRecoveryCopy(key: string, rawText: string): void {
  try {
    const recoveryKey = `${key}${RECOVERY_SUFFIX}`;
    if (window.localStorage.getItem(recoveryKey) === rawText) return;
    window.localStorage.setItem(recoveryKey, rawText);
  } catch {
    // Storage may be full or unavailable; recovery is best effort.
  }
}

export interface Store<T> {
  get(): T;
  set(next: T | ((previous: T) => T)): void;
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

function writeRaw(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key } }));
  } catch {
    // Private mode or full storage: the app keeps working for this visit, but
    // the user is told that the change will not survive a reload.
    recordErrorCategory('storage');
    window.dispatchEvent(new CustomEvent(STORAGE_ERROR_EVENT, { detail: { key } }));
  }
}

function getLocks(): LockManager | null {
  if (typeof navigator === 'undefined') return null;
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  return locks && typeof locks.request === 'function' ? locks : null;
}

const LOCK_PREFIX = 'tandem-store:';

/**
 * @param parse Validates stored JSON and returns a clean value, or null to
 *   fall back to `initial`.
 */
export function createPersistentStore<T>(
  key: string,
  initial: T,
  parse: (raw: unknown, rawText: string) => T | null,
): Store<T> {
  let cached: T | undefined;
  let writing = false;
  let flushing = false;
  const listeners = new Set<() => void>();
  // Functional updates waiting to be re-applied to the latest persisted value.
  const pending: ((value: T) => T)[] = [];
  const idleWaiters: (() => void)[] = [];

  const settleIdleWaiters = () => {
    if (flushing || pending.length > 0) return;
    for (const resolve of idleWaiters.splice(0)) resolve();
  };

  /** Read and validate straight from storage, bypassing the in-memory cache. */
  const readFromStorage = (): T => {
    const stored = readRaw(key);
    if (stored === null) return initial;
    try {
      const parsed = parse(JSON.parse(stored) as unknown, stored);
      if (parsed !== null) return parsed;
      saveRecoveryCopy(key, stored);
      return initial;
    } catch {
      saveRecoveryCopy(key, stored);
      return initial;
    }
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

  const flush = async (locks: LockManager): Promise<void> => {
    if (flushing) return;
    flushing = true;
    try {
      while (pending.length > 0) {
        const batch = pending.splice(0);
        let committed: T;
        try {
          // Serialize read-modify-write across tabs: another tab may have
          // written since this tab last read, so re-read inside the lock.
          committed = await locks.request(`${LOCK_PREFIX}${key}`, async () => {
            return commit(readFromStorage(), batch);
          });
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
      if (!flushing && pending.length === 0) return Promise.resolve();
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
