import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

const storage = new MemoryStorage();
const fakeWindow = {
  localStorage: storage,
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent() {
    return true;
  },
};

if (typeof globalThis.CustomEvent === 'undefined') {
  (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class CustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}
(globalThis as unknown as { window: unknown }).window = fakeWindow;

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
}

let persisted = vi.fn(async () => false);
let persist = vi.fn(async () => true);

beforeEach(async () => {
  storage.clear();
  reset();
  persisted = vi.fn(async () => false);
  persist = vi.fn(async () => true);
  setNavigator({ storage: { persisted, persist } });
  const { resetNewerVersionStoresForTests } = await import('../src/state/store');
  resetNewerVersionStoresForTests();
  reset();
});

afterEach(() => {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});

const {
  getPersistenceState,
  refreshPersistenceStatus,
  requestPersistenceAfterSave,
  requestPersistentStorage,
  resetPersistenceForTests,
} = await import('../src/state/persistence');
const { CORE_LIBRARY } = await import('../src/music/exercises');
const { progressStore } = await import('../src/state/progress');

function reset() {
  resetPersistenceForTests();
}

describe('persistent storage request and status', () => {
  it('requests persistent storage and records a granted result', async () => {
    const result = await requestPersistentStorage();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('persisted');
    expect(result.checkedAt).toBeTypeOf('number');
    expect(getPersistenceState()).toEqual(result);
  });

  it('records a declined request and an unsupported browser distinctly', async () => {
    persist = vi.fn(async () => false);
    setNavigator({ storage: { persisted, persist } });
    expect((await requestPersistentStorage()).status).toBe('not-persisted');

    setNavigator({});
    expect((await requestPersistentStorage()).status).toBe('unsupported');
  });

  it('records rejected persist calls without breaking callers', async () => {
    persist = vi.fn(async () => {
      throw new Error('blocked');
    });
    setNavigator({ storage: { persisted, persist } });
    expect((await requestPersistentStorage()).status).toBe('error');
  });

  it('refreshes persisted status without prompting', async () => {
    persisted = vi.fn(async () => true);
    setNavigator({ storage: { persisted, persist } });
    const result = await refreshPersistenceStatus();
    expect(result.status).toBe('persisted');
    expect(persist).not.toHaveBeenCalled();
  });

  it('asks once per visit after a meaningful store save', async () => {
    requestPersistenceAfterSave();
    requestPersistenceAfterSave();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(persist).toHaveBeenCalledTimes(1);

    resetPersistenceForTests();
    persist = vi.fn(async () => true);
    setNavigator({ storage: { persisted, persist } });
    progressStore.reload();
    progressStore.set((previous) => ({
      ...previous,
      exercises: {
        ...previous.exercises,
        [CORE_LIBRARY[0].id]: {
          passes: 1,
          bestScore: 90,
          bestLeft: null,
          bestRight: null,
          attempts: 1,
          lastPlayedAt: 1,
          reviewStage: 0,
          reviewDueAt: null,
          lastCleanAt: 1,
        },
      },
    }));
    progressStore.set((previous) => ({
      ...previous,
      exercises: {
        ...previous.exercises,
        [CORE_LIBRARY[0].id]: { ...previous.exercises[CORE_LIBRARY[0].id], attempts: 2 },
      },
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(getPersistenceState().status).toBe('persisted');
  });
});
