import { beforeEach, describe, expect, it } from 'vitest';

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

const { progressStore } = await import('../src/state/progress');
const {
  FOCUS_DRAFT_KEY,
  clearFocusDraft,
  finalizeFocusDraft,
  readFocusDraft,
  saveFocusDraft,
} = await import('../src/state/focusDraft');
const {
  activeSessionRecord,
  blockElapsed,
  breakElapsed,
  newActiveSession,
  pauseActiveSession,
} = await import('../src/views/focus/sessionModel');
const { DEFAULT_PRACTICE_SETTINGS } = await import('../src/state/practiceSettings');

function sessionRecord(id = 'session-draft-1', actualMs = 5000) {
  return {
    id,
    startedAt: 1000,
    endedAt: 1000 + actualMs,
    plannedMinutes: 10 as const,
    plannedMs: 600_000,
    actualMs,
    completed: false,
    blocks: [
      {
        kind: 'main' as const,
        exerciseId: 'step-by-step',
        plannedMs: 600_000,
        actualMs,
        runs: 0,
        cleanPasses: 0,
        bestScore: null,
        avgLeft: null,
        avgRight: null,
      },
    ],
  };
}

beforeEach(() => {
  storage.clear();
  progressStore.reload();
});

describe('focus session draft recovery', () => {
  it('saves a draft durably and finalises it exactly once on the next launch', async () => {
    const record = sessionRecord();
    saveFocusDraft(record, 2000);
    expect(readFocusDraft()).toEqual({ version: 1, savedAt: 2000, record });
    expect(storage.getItem(FOCUS_DRAFT_KEY)).not.toBeNull();

    const recovered = await finalizeFocusDraft();
    expect(recovered).toEqual(record);
    expect(storage.getItem(FOCUS_DRAFT_KEY)).toBeNull();
    expect(progressStore.get().sessions.map((entry) => entry.id)).toEqual([record.id]);

    // A stale draft for an already-recorded ID is removed, never counted twice.
    saveFocusDraft(record, 3000);
    expect(await finalizeFocusDraft()).toBeNull();
    expect(storage.getItem(FOCUS_DRAFT_KEY)).toBeNull();
    expect(progressStore.get().sessions.filter((entry) => entry.id === record.id)).toHaveLength(1);
  });

  it('keeps the draft visible until the session record promise settles', async () => {
    const record = sessionRecord('session-pending-commit', 4000);
    saveFocusDraft(record, 2000);
    const pending = finalizeFocusDraft();
    // The draft is the durable fallback, so it stays until the async record
    // path has finished writing and flushing.
    expect(readFocusDraft()?.record.id).toBe(record.id);
    await expect(pending).resolves.toEqual(record);
    expect(readFocusDraft()).toBeNull();
    expect(progressStore.get().sessions.some((entry) => entry.id === record.id)).toBe(true);
  });

  it('discards malformed drafts without touching progress', async () => {
    storage.setItem(FOCUS_DRAFT_KEY, JSON.stringify({ version: 1, savedAt: 1, record: { id: 'x' } }));
    expect(readFocusDraft()).toBeNull();
    expect(await finalizeFocusDraft()).toBeNull();
    expect(progressStore.get().sessions).toEqual([]);
    clearFocusDraft();
  });
});

describe('focus timing pauses for hidden/background gaps', () => {
  const block = {
    id: 'block-1',
    kind: 'main' as const,
    exerciseId: 'step-by-step',
    plannedMs: 60_000,
  };

  it('excludes a hidden gap from block elapsed time and recorded actualMs', () => {
    const started = newActiveSession([block], 10, DEFAULT_PRACTICE_SETTINGS, 1_000);
    const hiddenAt = 4_000;
    const paused = pauseActiveSession(started, 'running', hiddenAt);
    expect(paused.segmentStartedAt).toBeNull();
    expect(blockElapsed(paused, 4_000)).toBe(3_000);
    // Ten minutes pass while the screen is locked; no practise time accrues.
    expect(blockElapsed(paused, 604_000)).toBe(3_000);
    const record = activeSessionRecord(paused, 'running', 604_000);
    expect(record.actualMs).toBe(3_000);

    // Resuming restarts only after explicit user action.
    const resumed = { ...paused, segmentStartedAt: 604_000 };
    expect(blockElapsed(resumed, 606_000)).toBe(5_000);
  });

  it('pauses break time too and caps recorded blocks at their planned time', () => {
    const started = newActiveSession([block], 10, DEFAULT_PRACTICE_SETTINGS, 1_000);
    const onBreak = {
      ...started,
      elapsedBefore: 2_000,
      segmentStartedAt: null,
      breakStartedAt: 10_000,
    };
    const paused = pauseActiveSession(onBreak, 'break', 13_000);
    expect(paused.breakStartedAt).toBeNull();
    expect(breakElapsed(paused, 999_000)).toBe(3_000);
    // Pausing again is a no-op.
    expect(pauseActiveSession(paused, 'break', 1_000_000)).toBe(paused);

    const record = activeSessionRecord(
      { ...started, elapsedBefore: 70_000, segmentStartedAt: null },
      'running',
      500_000,
    );
    expect(record.actualMs).toBe(60_000);
  });
});
