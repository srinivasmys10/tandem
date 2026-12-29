import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StorageWriteError, createPersistentStore } from '../src/state/store';

class MemoryStorage {
  private map = new Map<string, string>();
  failWrites = false;
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    if (this.failWrites) throw new Error('QuotaExceededError');
    this.map.set(key, String(value));
  }
}

interface Counter {
  count: number;
  a: number;
  b: number;
  fromOtherTab?: boolean;
}

const INITIAL: Counter = { count: 0, a: 0, b: 0 };
const KEY = 'tandem.test.v1';

function parseCounter(raw: unknown): Counter | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.count !== 'number' || typeof record.a !== 'number' || typeof record.b !== 'number') {
    return null;
  }
  return record as unknown as Counter;
}

let storage: MemoryStorage;
let listeners: Map<string, Set<(event: unknown) => void>>;
let lockTails: Map<string, Promise<unknown>>;

const fakeWindow = {
  get localStorage() {
    return storage;
  },
  addEventListener(type: string, listener: (event: unknown) => void) {
    const set = listeners.get(type) ?? new Set();
    set.add(listener);
    listeners.set(type, set);
  },
  removeEventListener(type: string, listener: (event: unknown) => void) {
    listeners.get(type)?.delete(listener);
  },
  dispatchEvent(event: { type: string; key?: string }) {
    for (const listener of Array.from(listeners.get(event.type) ?? [])) listener(event);
    return true;
  },
};

let savedNavigator: PropertyDescriptor | undefined;

function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
}

function installLocks() {
  lockTails = new Map();
  setNavigator({
    locks: {
      request<T>(name: string, callback: () => T | Promise<T>): Promise<T> {
        const previous = lockTails.get(name) ?? Promise.resolve();
        const run = previous.then(() => callback());
        lockTails.set(
          name,
          run.then(
            () => undefined,
            () => undefined,
          ),
        );
        return run;
      },
    },
  });
}

async function waitFor(predicate: () => boolean, timeoutMs = 500): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('Timed out waiting for queued store write');
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function stored(): Counter {
  return JSON.parse(storage.getItem(KEY) as string) as Counter;
}

beforeEach(() => {
  storage = new MemoryStorage();
  listeners = new Map();
  savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
  installLocks();
});

afterEach(() => {
  if (savedNavigator) Object.defineProperty(globalThis, 'navigator', savedNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
  delete (globalThis as { window?: unknown }).window;
});

describe('persistent store cross-tab consistency', () => {
  it('merges concurrent functional updates from two tabs through Web Locks', async () => {
    const tabA = createPersistentStore(KEY, INITIAL, parseCounter);
    const tabB = createPersistentStore(KEY, INITIAL, parseCounter);
    // Both tabs read the same starting snapshot.
    expect(tabA.get()).toEqual(INITIAL);
    expect(tabB.get()).toEqual(INITIAL);

    tabA.set((previous) => ({ ...previous, a: previous.a + 1 }));
    tabB.set((previous) => ({ ...previous, b: previous.b + 1 }));

    await waitFor(() => stored()?.a === 1 && stored()?.b === 1);
    expect(stored()).toEqual({ ...INITIAL, a: 1, b: 1 });
    expect(tabB.get()).toEqual({ ...INITIAL, a: 1, b: 1 });

    // A third write from tab A (whose cache predates tab B's write) still sees B's change.
    tabA.set((previous) => ({ ...previous, count: previous.count + 1 }));
    await waitFor(() => stored()?.count === 1);
    expect(stored()).toEqual({ count: 1, a: 1, b: 1 });
  });

  it('shows functional updates optimistically before the lock commits', async () => {
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    expect(store.get()).toEqual(INITIAL);
    store.set((previous) => ({ ...previous, a: 7 }));
    expect(store.get().a).toBe(7);
    await waitFor(() => stored()?.a === 7);
    expect(store.get()).toEqual({ ...INITIAL, a: 7 });
  });

  it('falls back to a fresh read-modify-write when Web Locks are unavailable', () => {
    setNavigator({});
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    // Populate the cache with the original snapshot.
    expect(store.get()).toEqual(INITIAL);

    // Another tab writes without this tab having seen a storage event yet.
    storage.setItem(KEY, JSON.stringify({ count: 5, a: 0, b: 0, fromOtherTab: true }));

    store.set((previous) => ({ ...previous, count: previous.count + 1 }));
    expect(stored()).toEqual({ count: 6, a: 0, b: 0, fromOtherTab: true });
    expect(store.get()).toEqual({ count: 6, a: 0, b: 0, fromOtherTab: true });
  });

  it('does not overwrite a change made while a queued update waits for the lock', async () => {
    const tabA = createPersistentStore(KEY, INITIAL, parseCounter);
    const tabB = createPersistentStore(KEY, INITIAL, parseCounter);
    expect(tabA.get()).toEqual(INITIAL);
    expect(tabB.get()).toEqual(INITIAL);

    tabA.set((previous) => ({ ...previous, a: previous.a + 1 }));
    // Simulate tab B's view still being the original snapshot when it updates.
    tabB.set((previous) => ({ ...previous, b: previous.b + 1 }));

    await waitFor(() => stored()?.a === 1 && stored()?.b === 1);
    expect(stored()).toEqual({ ...INITIAL, a: 1, b: 1 });
  });

  it('drops back to initial when stored JSON is malformed and keeps a recovery copy', () => {
    storage.setItem(KEY, '{broken');
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    expect(store.get()).toEqual(INITIAL);
    expect(storage.getItem(`${KEY}.recovery`)).toBe('{broken');
  });
});

describe('persistent store transactions', () => {
  it('runs a transaction against fresh storage and resolves its result', async () => {
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    expect(store.get()).toEqual(INITIAL);
    // Another tab writes after this tab cached the initial snapshot.
    storage.setItem(KEY, JSON.stringify({ count: 4, a: 0, b: 0 }));

    const result = await store.transact((current) => ({
      next: { ...current, count: current.count + 1 },
      result: 'committed',
    }));
    expect(result).toBe('committed');
    expect(stored()).toEqual({ count: 5, a: 0, b: 0 });
    expect(store.get()).toEqual({ count: 5, a: 0, b: 0 });
  });

  it('serialises transactions across tabs and notifies subscribers', async () => {
    const tabA = createPersistentStore(KEY, INITIAL, parseCounter);
    const tabB = createPersistentStore(KEY, INITIAL, parseCounter);
    let aCalls = 0;
    let bCalls = 0;
    tabA.subscribe(() => {
      aCalls += 1;
    });
    tabB.subscribe(() => {
      bCalls += 1;
    });

    await Promise.all([
      tabA.transact((current) => ({ next: { ...current, a: current.a + 1 }, result: undefined })),
      tabB.transact((current) => ({ next: { ...current, b: current.b + 1 }, result: undefined })),
    ]);
    expect(stored()).toEqual({ ...INITIAL, a: 1, b: 1 });

    // The other tab hears about the final write through the storage event.
    fakeWindow.dispatchEvent({ type: 'storage', key: KEY });
    expect(tabA.get()).toEqual({ ...INITIAL, a: 1, b: 1 });
    expect(tabB.get()).toEqual({ ...INITIAL, a: 1, b: 1 });
    expect(aCalls).toBeGreaterThanOrEqual(2);
    expect(bCalls).toBeGreaterThanOrEqual(2);
  });

  it('does not write when the transaction returns the current state unchanged', async () => {
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    const result = await store.transact((current) => ({ next: current, result: 7 }));
    expect(result).toBe(7);
    expect(storage.getItem(KEY)).toBeNull();
    expect(notified).toBe(0);
    expect(store.get()).toEqual(INITIAL);
  });

  it('rejects without writing or notifying when a transaction updater throws', async () => {
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    storage.setItem(KEY, JSON.stringify({ count: 2, a: 0, b: 0 }));
    store.reload();
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });

    await expect(
      store.transact(() => {
        throw new Error('nope');
      }),
    ).rejects.toThrow('nope');
    expect(stored()).toEqual({ count: 2, a: 0, b: 0 });
    expect(store.get().count).toBe(2);
    expect(notified).toBe(0);
  });

  it('rejects with StorageWriteError when storage refuses a transaction write', async () => {
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    let notified = 0;
    store.subscribe(() => {
      notified += 1;
    });
    storage.failWrites = true;
    let caught: unknown;
    try {
      await store.transact((current) => ({ next: { ...current, a: 1 }, result: undefined }));
    } catch (error) {
      caught = error;
    } finally {
      storage.failWrites = false;
    }
    expect(caught).toBeInstanceOf(StorageWriteError);
    expect(storage.getItem(KEY)).toBeNull();
    expect(store.get()).toEqual(INITIAL);
    expect(notified).toBe(0);
  });

  it('falls back to a synchronous fresh read-modify-write without Web Locks', async () => {
    setNavigator({});
    const store = createPersistentStore(KEY, INITIAL, parseCounter);
    expect(store.get()).toEqual(INITIAL);
    storage.setItem(KEY, JSON.stringify({ count: 5, a: 0, b: 0 }));

    const pending = store.transact((current) => ({
      next: { ...current, count: current.count + 1 },
      result: 'ok',
    }));
    expect(stored().count).toBe(6);
    await expect(pending).resolves.toBe('ok');
    expect(store.get().count).toBe(6);
  });
});
