import { useSyncExternalStore } from 'react';

/**
 * Tiny localStorage-backed external store. All Tandem progress, settings and
 * shortcuts live in `tandem.*` keys and stay on this device.
 */

export const RESTORE_EVENT = 'tandem:restore';

export interface Store<T> {
  get(): T;
  set(next: T | ((previous: T) => T)): void;
  subscribe(listener: () => void): () => void;
  /** Re-read from localStorage (after a backup import or another tab's write). */
  reload(): void;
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
    // Private mode or full storage: the app keeps working for this visit.
  }
}

/**
 * @param parse Validates stored JSON and returns a clean value, or null to
 *   fall back to `initial`.
 */
export function createPersistentStore<T>(
  key: string,
  initial: T,
  parse: (raw: unknown) => T | null,
): Store<T> {
  let cached: T | undefined;
  let writing = false;
  const listeners = new Set<() => void>();

  const read = (): T => {
    if (cached !== undefined) return cached;
    const stored = readRaw(key);
    let value: T = initial;
    if (stored !== null) {
      try {
        const parsed = parse(JSON.parse(stored) as unknown);
        if (parsed !== null) value = parsed;
      } catch {
        value = initial;
      }
    }
    cached = value;
    return value;
  };

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };

  const store: Store<T> = {
    get() {
      return read();
    },
    set(next) {
      const previous = read();
      const value = typeof next === 'function' ? (next as (value: T) => T)(previous) : next;
      if (Object.is(value, previous)) return;
      // Drop the cache first so a failed storage write still shows this visit's value.
      const serialized = JSON.stringify(value);
      const json = readRaw(key);
      if (json === serialized) {
        cached = value;
        return;
      }
      cached = value;
      writing = true;
      writeRaw(key, serialized);
      writing = false;
      notify();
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
  };

  if (typeof window !== 'undefined') {
    window.addEventListener(RESTORE_EVENT, (event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key === key && !writing) {
        cached = undefined;
        notify();
      }
    });
    window.addEventListener('storage', (event) => {
      if (event.key === key && !writing) {
        cached = undefined;
        notify();
      }
    });
  }

  return store;
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
