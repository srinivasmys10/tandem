import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NEWER_STORE_VERSION_EVENT,
  StorageWriteError,
  StoreReadOnlyError,
  createPersistentStore,
  getNewerVersionStores,
  resetNewerVersionStoresForTests,
  MAX_RECOVERY_CHARS,
  saveRecoveryCopy,
  withRestoreLock,
} from '../src/state/store';
import { deleteRecoveryData } from '../src/state/backup/recovery';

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
      request<T>(
        name: string,
        optionsOrCallback: { mode?: string } | (() => T | Promise<T>),
        maybeCallback?: () => T | Promise<T>,
      ): Promise<T> {
        const callback = typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback!;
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
  resetNewerVersionStoresForTests();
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

  it('keeps timestamped recovery copies without letting later damage overwrite them', () => {
    vi.useFakeTimers();
    try {
      const store = createPersistentStore(KEY, INITIAL, parseCounter);
      for (let day = 1; day <= 7; day += 1) {
        vi.setSystemTime(new Date(2026, 0, day));
        storage.setItem(KEY, `{broken-${day}`);
        store.reload();
        expect(store.get()).toEqual(INITIAL);
      }
      const timestamped = [...Array(storage.length).keys()]
        .map((index) => storage.key(index) ?? '')
        .filter((key) => key.startsWith(`${KEY}.recovery-`));
      expect(timestamped).toHaveLength(5);
      expect(storage.getItem(`${KEY}.recovery`)).toBe('{broken-7');
    } finally {
      vi.useRealTimers();
    }
  });
  it('dedupes identical recovery copies, caps the total budget and deletes them on request', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 0, 1, 12, 0, 0));
      // Eight launches that each find the same damaged value must leave a
      // single timestamped recovery copy.
      for (let launch = 0; launch < 8; launch += 1) {
        saveRecoveryCopy(KEY, '{same');
      }
      const afterDedupe = [...Array(storage.length).keys()]
        .map((index) => storage.key(index) ?? '')
        .filter((key) => key.startsWith(`${KEY}.recovery-`));
      expect(afterDedupe).toHaveLength(1);

      const big = 'a'.repeat(600_000);
      saveRecoveryCopy(KEY, big);
      saveRecoveryCopy(KEY, big);
      vi.setSystemTime(new Date(2026, 0, 2, 12, 0, 0));
      const nextBig = 'b'.repeat(600_000);
      saveRecoveryCopy(KEY, nextBig);

      const recoveryKeys = [...Array(storage.length).keys()]
        .map((index) => storage.key(index) ?? '')
        .filter((key) => key.includes('.recovery'));
      const totalChars = recoveryKeys.reduce(
        (sum, key) => sum + (storage.getItem(key)?.length ?? 0),
        0,
      );
      expect(totalChars).toBeLessThanOrEqual(MAX_RECOVERY_CHARS);
      expect(storage.getItem(`${KEY}.recovery`)).toBe(nextBig);
      expect(
        recoveryKeys.some((key) => key.startsWith(`${KEY}.recovery-`) && storage.getItem(key) === nextBig),
      ).toBe(true);

      storage.setItem('tandem.unrelated.v1', 'keep');
      storage.setItem('tandem.pre-restore.v1', '{"version":1,"savedAt":1,"data":{}}');
      const removed = deleteRecoveryData();
      expect(removed).toBeGreaterThanOrEqual(2);
      expect(storage.getItem(`${KEY}.recovery`)).toBeNull();
      expect(storage.getItem('tandem.pre-restore.v1')).toBeNull();
      expect(storage.getItem('tandem.unrelated.v1')).toBe('keep');
    } finally {
      vi.useRealTimers();
    }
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

  it('serialises restore locks with a leased localStorage fallback without Web Locks', async () => {
    setNavigator({});
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = withRestoreLock(async () => {
      order.push('first-start');
      await gate;
      order.push('first-end');
    });
    const second = withRestoreLock(async () => {
      order.push('second');
    });
    await waitFor(() => order.includes('first-start'));
    await new Promise((resolve) => setTimeout(resolve, 35));
    expect(order).toEqual(['first-start']);
    expect(storage.getItem('tandem.lock.restore')).not.toBeNull();
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(['first-start', 'first-end', 'second']);
    expect(storage.getItem('tandem.lock.restore')).toBeNull();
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


describe('persistent store schema versions and migrations', () => {
  interface VersionedCounter {
    version: number;
    count: number;
    a: number;
    b: number;
  }

  const INITIAL_V2: VersionedCounter = { version: 2, count: 0, a: 0, b: 0 };

  function parseV2(raw: unknown): VersionedCounter | null {
    if (typeof raw !== 'object' || raw === null) return null;
    const record = raw as Record<string, unknown>;
    if (record.version !== 2) return null;
    if (typeof record.count !== 'number' || typeof record.a !== 'number' || typeof record.b !== 'number') {
      return null;
    }
    return { version: 2, count: record.count, a: record.a, b: record.b };
  }

  it('migrates a version 1 payload step by step and persists the upgraded version', () => {
    storage.setItem(
      KEY,
      JSON.stringify({ version: 1, total: 4, legacy: true }),
    );
    const store = createPersistentStore<VersionedCounter>(KEY, INITIAL_V2, parseV2, {
      version: 2,
      migrate: {
        1: (raw) => ({
          version: 2,
          count: (raw.total as number) * 2,
          a: 1,
          b: 2,
        }),
      },
    });

    expect(store.get()).toEqual({ version: 2, count: 8, a: 1, b: 2 });
    expect(JSON.parse(storage.getItem(KEY) as string)).toEqual({
      version: 2,
      count: 8,
      a: 1,
      b: 2,
    });
    expect(storage.getItem(`${KEY}.recovery`)).toBeNull();
  });

  it('treats a future schema version as read-only without overwriting or recovery-copying it', async () => {
    const future = JSON.stringify({ version: 9, count: 7, a: 3, b: 4, futureField: true });
    storage.setItem(KEY, future);
    const events: Event[] = [];
    fakeWindow.addEventListener(NEWER_STORE_VERSION_EVENT, (event: unknown) => events.push(event as Event));
    const store = createPersistentStore<VersionedCounter>(KEY, INITIAL_V2, parseV2, { version: 2 });

    expect(store.get()).toEqual(INITIAL_V2);
    expect(storage.getItem(`${KEY}.recovery`)).toBeNull();
    expect(getNewerVersionStores()).toContainEqual({
      key: KEY,
      storedVersion: 9,
      supportedVersion: 2,
    });
    expect(events.length).toBeGreaterThan(0);

    store.set((current) => ({ ...current, count: 99 }));
    await store.whenIdle();
    expect(storage.getItem(KEY)).toBe(future);
    expect(store.get()).toEqual(INITIAL_V2);

    await expect(
      store.transact((current) => ({ next: { ...current, count: 5 }, result: 'nope' })),
    ).rejects.toBeInstanceOf(StoreReadOnlyError);
    expect(storage.getItem(KEY)).toBe(future);
  });
});
