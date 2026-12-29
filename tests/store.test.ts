import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPersistentStore } from '../src/state/store';

class MemoryStorage {
  private map = new Map<string, string>();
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
  dispatchEvent(event: { type: string }) {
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
