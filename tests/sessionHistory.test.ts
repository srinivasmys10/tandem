import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

class MemoryStorage {
  private map = new Map<string, string>();
  failWrites = false;
  failWritesFor = new Set<string>();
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
    if (this.failWrites || this.failWritesFor.has(key)) throw new Error('QuotaExceededError');
    this.map.set(key, String(value));
  }
}

const storage = new MemoryStorage();
const listeners = new Map<string, Set<(event: CustomEvent) => void>>();
const fakeWindow = {
  localStorage: storage,
  addEventListener(type: string, listener: (event: CustomEvent) => void) {
    const set = listeners.get(type) ?? new Set();
    set.add(listener);
    listeners.set(type, set);
  },
  removeEventListener(type: string, listener: (event: CustomEvent) => void) {
    listeners.get(type)?.delete(listener);
  },
  dispatchEvent(event: CustomEvent) {
    for (const listener of Array.from(listeners.get(event.type) ?? [])) listener(event);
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

const {
  getSessionsPage,
  getAllSessions,
  putSessions,
  replaceAllSessions,
  detachExerciseFromSessions,
  resetSessionHistoryForTests,
  sessionHistoryAvailable,
  sessionHistorySchemaUnsupported,
} = await import('../src/state/sessionHistory');
const {
  PROGRESS_KEY,
  emptyProgress,
  flushSessionHistory,
  normalizeProgress,
  normalizeProgressLive,
  progressStore,
  recordSession,
  sessionCount,
  sessionSummaryOf,
  totalPracticeMs,
  cleanPassesInSessions,
} = await import('../src/state/progress');
const {
  PRE_RESTORE_KEY,
  RESTORE_IN_PROGRESS_KEY,
  buildBackup,
  buildBackupReport,
  buildRecoveryFile,
  importBackup,
  previewBackup,
  preRestoreSummary,
  recoverInterruptedRestore,
  undoLastRestore,
} = await import('../src/state/backup');
const {
  beginRestoreInProgress,
  clearRestoreInProgress,
  currentLocalState,
  readPreRestoreSnapshot,
  snapshotSafetyCopy,
} = await import('../src/state/backup/safety');
const { withRestoreLock } = await import('../src/state/store');
const {
  deleteImportedExercise,
  saveImportedExercise,
} = await import('../src/state/imports');
const { whenSessionHistoryIdle } = await import('../src/state/progress');

function session(
  id: string,
  startedAt: number,
  opts: {
    actualMs?: number;
    cleanPasses?: number;
    exerciseId?: string | null;
  } = {},
) {
  const actualMs = opts.actualMs ?? 60_000;
  const cleanPasses = opts.cleanPasses ?? 0;
  return {
    id,
    startedAt,
    endedAt: startedAt + actualMs,
    plannedMinutes: 10,
    plannedMs: 600_000,
    actualMs,
    completed: true,
    blocks: [
      {
        kind: opts.exerciseId ? ('main' as const) : ('free' as const),
        exerciseId: opts.exerciseId ?? null,
        plannedMs: 600_000,
        actualMs,
        runs: cleanPasses > 0 ? 1 : 0,
        cleanPasses,
        bestScore: cleanPasses > 0 ? 95 : null,
        avgLeft: null,
        avgRight: null,
      },
    ],
  };
}

async function clearDatabase() {
  await resetSessionHistoryForTests();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('tandem-sessions');
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}

beforeEach(async () => {
  await whenSessionHistoryIdle().catch(() => undefined);
  await clearDatabase();
  storage.clear();
  storage.failWrites = false;
  storage.failWritesFor.clear();
  progressStore.reload();
});

afterEach(async () => {
  await whenSessionHistoryIdle().catch(() => undefined);
});

describe('session summary normalisation', () => {
  it('derives lifetime totals from old progress and persists them without sessions', () => {
    const old = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [session('a', 1000, { actualMs: 1000, cleanPasses: 2 }), session('b', 2000)],
    });
    expect(old?.sessionSummary).toEqual({
      count: 2,
      totalMs: 61_000,
      cleanPasses: 2,
      firstStartedAt: 1000,
      lastStartedAt: 2000,
      lastActualMs: 60_000,
    });

    const stripped = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [],
      sessionSummary: old?.sessionSummary,
    });
    expect(stripped?.sessionSummary).toEqual(old?.sessionSummary);
    expect(stripped?.sessions).toEqual([]);
    expect(normalizeProgress({ version: 1, exercises: {}, sessions: [], sessionSummary: { count: -1 } })).toBeNull();
    expect(
      normalizeProgress({
        version: 1,
        exercises: {},
        sessions: [],
        sessionSummary: {
          count: 1,
          totalMs: 1000,
          cleanPasses: 0,
          firstStartedAt: null,
          lastStartedAt: 1000,
          lastActualMs: 1000,
        },
      }),
    ).toBeNull();
    expect(
      normalizeProgress({
        version: 1,
        exercises: {},
        sessions: [],
        sessionSummary: {
          count: 0,
          totalMs: 0,
          cleanPasses: 0,
          firstStartedAt: 1000,
          lastStartedAt: null,
          lastActualMs: null,
        },
      }),
    ).toBeNull();
  });

  it('drops a damaged live summary and falls back to deriving it', () => {
    const live = normalizeProgressLive({
      version: 1,
      exercises: {},
      sessions: [session('a', 1000, { cleanPasses: 1 })],
      sessionSummary: { count: 'bad' },
    });
    expect(live?.dropped).toBe(1);
    expect(live?.state.sessionSummary?.count).toBe(1);
    expect(live?.state.sessionSummary?.cleanPasses).toBe(1);
  });
});

describe('IndexedDB session history', () => {
  it('writes a session durably to localStorage and flushes detail into IndexedDB', async () => {
    recordSession(session('one', 1_700_000_000_000, { actualMs: 120_000, cleanPasses: 2 }));
    // Immediately after recording (before the flush), the summary and record
    // are already in localStorage, so closing the tab cannot lose the session.
    const immediate = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(immediate.sessions).toHaveLength(1);
    expect(immediate.sessionSummary).toMatchObject({ count: 1, totalMs: 120_000, cleanPasses: 2 });

    await flushSessionHistory();
    await progressStore.whenIdle();
    const stored = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(stored.sessions).toEqual([]);
    expect(stored.sessionSummary).toMatchObject({ count: 1, totalMs: 120_000, cleanPasses: 2 });
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['one']);

    // Reloading reads the aggregate from localStorage; the detail is in IDB.
    progressStore.reload();
    expect(sessionCount(progressStore.get())).toBe(1);
    expect(totalPracticeMs(progressStore.get())).toBe(120_000);
    expect(cleanPassesInSessions(progressStore.get())).toBe(2);
    expect((await getSessionsPage()).sessions.map((entry) => entry.id)).toEqual(['one']);
  });

  it('migrates legacy sessions once and is safe to repeat', async () => {
    storage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        exercises: {},
        sessions: [session('legacy-1', 1000, { actualMs: 30_000, cleanPasses: 1 }), session('legacy-2', 2000)],
        runs: {},
      }),
    );
    progressStore.reload();

    await flushSessionHistory();
    await progressStore.whenIdle();
    const migrated = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(migrated.sessions).toEqual([]);
    expect(migrated.sessionSummary).toMatchObject({ count: 2, totalMs: 90_000, cleanPasses: 1 });
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['legacy-1', 'legacy-2']);

    await flushSessionHistory();
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['legacy-1', 'legacy-2']);
  });

  it('keeps sessions in localStorage when IndexedDB is unavailable, then migrates later', async () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    await resetSessionHistoryForTests();
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
    try {
      recordSession(session('offline', 1000, { actualMs: 5000 }));
      await flushSessionHistory();
      const local = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
      expect(local.sessions).toHaveLength(1);
      expect(local.sessionSummary).toMatchObject({ count: 1, totalMs: 5000 });
    } finally {
      if (saved) Object.defineProperty(globalThis, 'indexedDB', saved);
    }

    await flushSessionHistory();
    await progressStore.whenIdle();
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['offline']);
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) as string).sessions).toEqual([]);
  });

  it('keeps a session queued when IndexedDB fails and flushes it on the next attempt', async () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    await resetSessionHistoryForTests();
    Object.defineProperty(globalThis, 'indexedDB', {
      configurable: true,
      value: {
        open() {
          throw new Error('IndexedDB blocked');
        },
      },
    });
    try {
      recordSession(session('retry-me', 1000, { actualMs: 5000 }));
      await whenSessionHistoryIdle();
      await progressStore.whenIdle();
      const local = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
      expect(local.sessions.map((entry: { id: string }) => entry.id)).toEqual(['retry-me']);
      expect(local.sessionSummary).toMatchObject({ count: 1, totalMs: 5000 });
    } finally {
      if (saved) Object.defineProperty(globalThis, 'indexedDB', saved);
    }

    await flushSessionHistory();
    await progressStore.whenIdle();
    const flushed = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(flushed.sessions).toEqual([]);
    expect(flushed.sessionSummary).toMatchObject({ count: 1, totalMs: 5000 });
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['retry-me']);
  });

  it('pages through a large history without loading it all at once', async () => {
    const total = 1200;
    const sessions = Array.from({ length: total }, (_, index) =>
      session(`large-${String(index).padStart(4, '0')}`, 10_000 + index, { actualMs: 1000 }),
    );
    await putSessions(sessions);

    const first = await getSessionsPage();
    expect(first.sessions).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(first.sessions[0].id).toBe('large-1199');

    const seen = new Set(first.sessions.map((entry) => entry.id));
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await getSessionsPage(cursor);
      for (const entry of page.sessions) seen.add(entry.id);
      cursor = page.nextCursor;
    }
    expect(seen.size).toBe(total);
    expect(seen.has('large-0000')).toBe(true);
  });

  it('pages newest first with a deterministic cursor even when timestamps tie', async () => {
    const sessions = Array.from({ length: 55 }, (_, index) =>
      session(`s-${String(index).padStart(2, '0')}`, 1000 + Math.floor(index / 2)),
    );
    await putSessions(sessions);
    const first = await getSessionsPage(null, 50);
    expect(first.sessions).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(first.sessions[0].id).toBe('s-54');
    // Timestamp ties sort newest-first by ID.
    expect(first.sessions.slice(1, 3).map((entry) => entry.id)).toEqual(['s-53', 's-52']);

    const second = await getSessionsPage(first.nextCursor, 50);
    expect(second.sessions.map((entry) => entry.id)).toEqual(['s-04', 's-03', 's-02', 's-01', 's-00']);
    expect(second.hasMore).toBe(false);
  });

  it('detaches an imported exercise’s blocks in IDB and reports removed clean passes', async () => {
    await putSessions([
      session('with-import', 1000, { exerciseId: 'import-x', cleanPasses: 3 }),
      session('other', 2000, { exerciseId: null, cleanPasses: 1 }),
    ]);
    const removed = await detachExerciseFromSessions('import-x');
    expect(removed).toBe(3);
    const all = await getAllSessions();
    expect(all[0].blocks).toEqual([]);
    expect(all[1].blocks).toHaveLength(1);
  });

  it('clears imported progress and archived session blocks through the public API', async () => {
    const raw = {
      id: 'import-x',
      track: 'import' as const,
      unit: 0 as const,
      order: 0 as const,
      title: 'Test import',
      subtitle: 'MIDI import · 1 bar',
      key: 'C major',
      timeSignature: [4, 4] as [number, number],
      baseBpm: 90,
      source: 'Imported MIDI · test.mid',
      tip: 'Take it slowly.',
      notes: [{ hand: 'right' as const, pitch: 'C4', beat: 0, duration: 1 }],
    };
    await saveImportedExercise(raw, 'midi');
    recordSession(session('import-session', 1000, { exerciseId: 'import-x', cleanPasses: 2 }));
    await flushSessionHistory();
    await progressStore.whenIdle();
    expect(cleanPassesInSessions(progressStore.get())).toBe(2);

    await deleteImportedExercise('import-x');
    await whenSessionHistoryIdle();
    expect(progressStore.get().exercises['import-x']).toBeUndefined();
    expect(cleanPassesInSessions(progressStore.get())).toBe(0);
    const all = await getAllSessions();
    expect(all).toHaveLength(1);
    expect(all[0].blocks).toEqual([]);
    expect(all[0].actualMs).toBe(60_000);
  });
});

describe('backup, restore and undo with IndexedDB sessions', () => {
  it('exports full session history, lists it in preview, restores it and can undo', async () => {
    recordSession(session('a', 1000, { actualMs: 10_000, cleanPasses: 1 }));
    recordSession(session('b', 2000, { actualMs: 20_000, cleanPasses: 2 }));
    await flushSessionHistory();
    await progressStore.whenIdle();

    const backup = await buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    const backedUpProgress = backup.data[PROGRESS_KEY] as {
      sessions: unknown[];
      sessionSummary: { count: number };
    };
    expect(backedUpProgress.sessions).toHaveLength(2);
    expect(backedUpProgress.sessionSummary.count).toBe(2);
    const backupText = JSON.stringify(backup);
    expect(previewBackup(backupText).details.join(' ')).toMatch(/progress and sessions \(0 pieces, 2 sessions\)/);

    // Change current data after the backup: one extra session and no old ones.
    await replaceAllSessions([]);
    progressStore.set({
      ...emptyProgress(),
      sessionSummary: { count: 0, totalMs: 0, cleanPasses: 0, firstStartedAt: null, lastStartedAt: null, lastActualMs: null },
    });
    await progressStore.whenIdle();
    recordSession(session('c', 3000, { actualMs: 30_000, cleanPasses: 1 }));
    await flushSessionHistory();
    await progressStore.whenIdle();

    const result = await importBackup(backupText);
    expect(result.keys).toContain(PROGRESS_KEY);
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['a', 'b']);
    const restoredLocal = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(restoredLocal.sessions).toEqual([]);
    expect(restoredLocal.sessionSummary).toMatchObject({ count: 2, totalMs: 30_000, cleanPasses: 3 });
    expect(sessionSummaryOf(progressStore.get()).count).toBe(2);
    expect(preRestoreSummary()?.keys).toContain(PROGRESS_KEY);

    // The recovery bundle reconstructs the pre-restore progress including IDB sessions.
    const recoveryFile = await buildRecoveryFile(new Date('2026-12-29T10:00:00.000Z'));
    const preRestore = JSON.parse(recoveryFile?.preRestore ?? 'null') as {
      data: Record<string, string>;
    };
    const safetyProgress = JSON.parse(preRestore.data[PROGRESS_KEY]);
    expect(safetyProgress.sessions.map((entry: { id: string }) => entry.id)).toEqual(['c']);
    expect(safetyProgress.sessionSummary.count).toBe(1);

    // Undo restores the pre-restore session and rotates the safety copy.
    await undoLastRestore();
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['c']);
    const undone = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(undone.sessions).toEqual([]);
    expect(undone.sessionSummary).toMatchObject({ count: 1, totalMs: 30_000, cleanPasses: 1 });

    // Undoing again switches back to the restored backup (a+b), not a lossy copy.
    await undoLastRestore();
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['a', 'b']);
    expect(sessionSummaryOf(progressStore.get()).count).toBe(2);
  });

  it('rolls IDB sessions back when a restore fails partway through localStorage', async () => {
    await putSessions([session('current', 1000)]);
    progressStore.set({
      ...emptyProgress(),
      sessions: [],
      sessionSummary: {
        count: 1,
        totalMs: 60_000,
        cleanPasses: 0,
        firstStartedAt: 1000,
        lastStartedAt: 1000,
        lastActualMs: 60_000,
      },
    });
    await progressStore.whenIdle();
    storage.setItem(PROGRESS_KEY, JSON.stringify(progressStore.get()));

    const backup = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: {
        [PROGRESS_KEY]: {
          version: 1,
          exercises: {},
          sessions: [session('incoming', 5000)],
          runs: {},
        },
      },
    });

    storage.failWritesFor.add(PROGRESS_KEY);
    try {
      await expect(importBackup(backup)).rejects.toThrow(/nothing was imported/i);
    } finally {
      storage.failWritesFor.clear();
    }
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['current']);
    expect(JSON.parse(storage.getItem(PROGRESS_KEY) as string).sessionSummary.count).toBe(1);
    expect(preRestoreSummary()).toBeNull();
  });

  it('rolls back a restore interrupted between IndexedDB and localStorage on reload', async () => {
    await putSessions([session('current', 1000)]);
    progressStore.set({
      ...emptyProgress(),
      sessions: [],
      sessionSummary: {
        count: 1,
        totalMs: 60_000,
        cleanPasses: 0,
        firstStartedAt: 1000,
        lastStartedAt: 1000,
        lastActualMs: 60_000,
      },
    });
    await progressStore.whenIdle();
    const currentProgress = progressStore.get();

    const previousSafety = JSON.stringify({
      version: 1,
      savedAt: 1234,
      data: { [PROGRESS_KEY]: JSON.stringify({ older: true }) },
    });
    storage.setItem(PRE_RESTORE_KEY, previousSafety);

    // Begin an actual restore: capture the safety snapshot and marker, then
    // stop after the IndexedDB replace and a partial localStorage write.
    const { current, previousSafetyRaw } = currentLocalState();
    const safety = await snapshotSafetyCopy(current, true);
    beginRestoreInProgress('import', previousSafetyRaw);
    await replaceAllSessions([session('incoming', 5000)]);
    storage.setItem(
      PROGRESS_KEY,
      JSON.stringify({ ...currentProgress, sessionSummary: { ...currentProgress.sessionSummary, count: 9 } }),
    );

    // Simulate a fresh page load after the crash.
    progressStore.reload();
    await expect(recoverInterruptedRestore()).resolves.toBe(true);

    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['current']);
    const recovered = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(recovered.sessionSummary.count).toBe(1);
    expect(recovered.sessions).toEqual([]);
    expect(storage.getItem(PRE_RESTORE_KEY)).toBe(previousSafety);
    expect(storage.getItem(RESTORE_IN_PROGRESS_KEY)).toBeNull();
    if (safety.snapshotId) {
      expect(await readPreRestoreSnapshot()).not.toMatchObject({
        sessionsSnapshotId: safety.snapshotId,
      });
    }
  });

  it('waits for an in-flight restore lock before reading the recovery marker', async () => {
    await putSessions([session('before', 1000)]);
    storage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({ version: 1, savedAt: 1, data: { [PROGRESS_KEY]: '{"old":true}' } }),
    );
    storage.setItem(
      RESTORE_IN_PROGRESS_KEY,
      JSON.stringify({ version: 1, kind: 'import', startedAt: 1, previousSafetyRaw: null }),
    );
    storage.setItem(PROGRESS_KEY, '{"half":true}');

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Another tab is part-way through a restore: it has written the marker
    // but will finish writing and clear it shortly.
    const restore = withRestoreLock(async () => {
      await gate;
      await replaceAllSessions([session('restored', 5000)]);
      storage.setItem(PROGRESS_KEY, '{"restored":true}');
      clearRestoreInProgress();
    });

    const recovery = recoverInterruptedRestore();
    await new Promise((resolve) => setTimeout(resolve, 40));
    release();
    await restore;
    await expect(recovery).resolves.toBe(false);

    // Recovery saw the marker gone and left the finished restore alone.
    expect(storage.getItem(PROGRESS_KEY)).toBe('{"restored":true}');
    expect(storage.getItem(RESTORE_IN_PROGRESS_KEY)).toBeNull();
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['restored']);
  });

  it('holds the restore lock for an import so another task waits for it to finish', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = withRestoreLock(() => gate);
    const backup = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: { 'tandem.sound.enabled': true },
    });
    const pending = importBackup(backup);
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(storage.getItem('tandem.sound.enabled')).toBeNull();

    release();
    await holder;
    await expect(pending).resolves.toMatchObject({ keys: ['tandem.sound.enabled'] });
    expect(storage.getItem('tandem.sound.enabled')).toBe('true');
  });

  it('holds the restore lock for an undo so another task waits for it to finish', async () => {
    await putSessions([session('restored', 5000)]);
    storage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({
        version: 1,
        savedAt: 1,
        data: {
          [PROGRESS_KEY]: JSON.stringify({
            version: 1,
            exercises: {},
            sessions: [],
            runs: {},
            sessionSummary: { count: 0, totalMs: 0, cleanPasses: 0 },
          }),
        },
      }),
    );
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holder = withRestoreLock(() => gate);
    const pending = undoLastRestore();
    await new Promise((resolve) => setTimeout(resolve, 40));
    // Undo has not touched the restored sessions while the lock is held.
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['restored']);

    release();
    await holder;
    await expect(pending).resolves.toMatchObject({ keys: [PROGRESS_KEY] });
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual([]);
  });

  it('leaves archived sessions and progress untouched when restoring a backup without progress', async () => {
    recordSession(session('keep', 1000, { cleanPasses: 1 }));
    await flushSessionHistory();
    await progressStore.whenIdle();
    const progressBefore = storage.getItem(PROGRESS_KEY);

    const backup = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: { 'tandem.sound.enabled': true },
    });
    const result = await importBackup(backup);
    expect(result.keys).toEqual(['tandem.sound.enabled']);
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['keep']);
    expect(storage.getItem(PROGRESS_KEY)).toBe(progressBefore);
    expect(sessionSummaryOf(progressStore.get()).cleanPasses).toBe(1);
  });

  it('reports corrupt progress as skipped during export without also embedding archived sessions', async () => {
    recordSession(session('archived', 1000));
    await flushSessionHistory();
    await progressStore.whenIdle();
    storage.setItem(PROGRESS_KEY, '{not json');
    storage.setItem('tandem.sound.enabled', 'true');

    const report = await buildBackupReport(new Date('2026-12-29T10:00:00.000Z'));
    expect(report.skipped).toContain(PROGRESS_KEY);
    expect(report.file.data[PROGRESS_KEY]).toBeUndefined();
    expect(previewBackup(JSON.stringify(report.file)).keys).not.toContain(PROGRESS_KEY);
  });

  it('leaves archived session blocks intact when clearing progress fails to persist', async () => {
    const raw = {
      id: 'import-clear-fail',
      track: 'import' as const,
      unit: 0 as const,
      order: 0 as const,
      title: 'Test import',
      subtitle: 'MIDI import · 1 bar',
      key: 'C major',
      timeSignature: [4, 4] as [number, number],
      baseBpm: 90,
      source: 'Imported MIDI · test.mid',
      tip: 'Take it slowly.',
      notes: [{ hand: 'right' as const, pitch: 'C4', beat: 0, duration: 1 }],
    };
    await saveImportedExercise(raw, 'midi');
    recordSession(session('import-clear', 1000, { exerciseId: raw.id, cleanPasses: 2 }));
    await flushSessionHistory();
    await progressStore.whenIdle();

    storage.failWritesFor.add(PROGRESS_KEY);
    try {
      await deleteImportedExercise(raw.id);
    } finally {
      storage.failWritesFor.clear();
    }
    await whenSessionHistoryIdle();

    expect(cleanPassesInSessions(progressStore.get())).toBe(2);
    const all = await getAllSessions();
    expect(all).toHaveLength(1);
    expect(all[0].blocks).toHaveLength(1);
    expect(all[0].blocks[0].exerciseId).toBe(raw.id);
    expect(all[0].blocks[0].cleanPasses).toBe(2);
  });

  it('keeps archived sessions when a restored progress section omits the sessions field', async () => {
    await putSessions([session('keep-history', 1000, { cleanPasses: 2 })]);
    progressStore.set({
      ...emptyProgress(),
      sessionSummary: {
        count: 1,
        totalMs: 60_000,
        cleanPasses: 2,
        firstStartedAt: 1000,
        lastStartedAt: 1000,
        lastActualMs: 60_000,
      },
    });
    await progressStore.whenIdle();

    const backup = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: {
        [PROGRESS_KEY]: {
          version: 1,
          exercises: {},
          runs: {},
        },
      },
    });
    await importBackup(backup);
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['keep-history']);
  });

  it('refuses a backup marked partial instead of replacing session history', async () => {
    await putSessions([session('safe', 1000)]);
    const partial = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      partial: true,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: {
        [PROGRESS_KEY]: {
          version: 1,
          exercises: {},
          sessions: [],
          runs: {},
        },
      },
    });
    expect(() => previewBackup(partial)).toThrow(/partial/i);
    await expect(importBackup(partial)).rejects.toThrow(/partial/i);
    expect((await getAllSessions()).map((entry) => entry.id)).toEqual(['safe']);
  });

  it('treats a newer IndexedDB session schema as read-only for export and restore', async () => {
    await resetSessionHistoryForTests();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('tandem-sessions', 2);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('sessions')) {
          request.result.createObjectStore('sessions', { keyPath: 'id' });
        }
      };
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
      request.onerror = () => reject(request.error);
    });
    await resetSessionHistoryForTests();
    expect(await sessionHistoryAvailable()).toBe(false);
    expect(sessionHistorySchemaUnsupported()).toBe(true);

    await expect(buildBackupReport(new Date('2026-12-29T10:00:00.000Z'))).rejects.toThrow(
      /newer version/i,
    );
    const backup = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: { 'tandem.sound.enabled': true },
    });
    await expect(importBackup(backup)).rejects.toThrow(/newer version/i);
  });

  it('reports legacy data without an IndexedDB database as unavailable', async () => {
    await clearDatabase();
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
    Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: undefined });
    try {
      expect(await sessionHistoryAvailable()).toBe(false);
      // Backup export still includes sessions waiting in localStorage.
      recordSession(session('pending', 1000));
      const report = await buildBackupReport(new Date('2026-12-29T10:00:00.000Z'));
      const progress = report.file.data[PROGRESS_KEY] as { sessions: unknown[] };
      expect(progress.sessions).toHaveLength(1);
    } finally {
      if (saved) Object.defineProperty(globalThis, 'indexedDB', saved);
    }
  });
});
