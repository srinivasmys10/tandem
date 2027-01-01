import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

class MemoryStorage {
  private map = new Map<string, string>();
  failWrites = false;
  failReads = false;
  failWritesFor = new Set<string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    if (this.failReads) throw new Error('StorageException');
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

// Shared Web Locks queue: requests run in order, starting on a microtask like
// the real LockManager, so concurrent callers actually interleave. Installed
// only for the transaction tests so the synchronous-fallback tests stay sync.
let lockTails = new Map<string, Promise<unknown>>();
const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function restoreNavigator() {
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else delete (globalThis as unknown as { navigator?: unknown }).navigator;
}
function installLocks() {
  restoreNavigator();
  lockTails = new Map();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value: {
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
    },
  });
}

const { CORE_LIBRARY, getExercise } = await import('../src/music/exercises');
const {
  IMPORTS_KEY,
  MAX_IMPORTS,
  deleteImportedExercise,
  getImportedExercise,
  importedEntries,
  importsStore,
  normalizeImports,
  normalizeImportsLive,
  saveImportedExercise,
} = await import('../src/state/imports');
const {
  PROGRESS_KEY,
  clearExerciseProgress,
  isUnlocked,
  normalizeProgress,
  progressStore,
  recordRun,
} = await import('../src/state/progress');
const { normalizePracticeSettings, practiceSettingsStore } = await import(
  '../src/state/practiceSettings'
);
const {
  BACKUP_KEYS,
  PRE_RESTORE_KEY,
  buildBackup,
  buildBackupReport,
  buildRecoveryFile,
  importBackup,
  preRestoreSummary,
  previewBackup,
  recoveryInfo,
  undoLastRestore,
} = await import('../src/state/backup');
const { RECOVERY_SUFFIX, STORAGE_ERROR_EVENT } = await import('../src/state/store');
const { readPersistentValue, writePersistentValue } = await import('../src/hooks/usePersistentState');

function rawImport(id = 'import-test-1', title = 'Test import') {
  return {
    id,
    track: 'import' as const,
    unit: 0 as const,
    order: 0 as const,
    title,
    subtitle: 'MIDI import · 1 bar',
    key: 'C major',
    timeSignature: [4, 4] as [number, number],
    baseBpm: 90,
    source: 'Imported MIDI · test.mid',
    tip: 'Take it slowly.',
    notes: [
      { hand: 'left' as const, pitch: 'C3', beat: 0, duration: 2 },
      { hand: 'right' as const, pitch: 'C4', beat: 0, duration: 1 },
      { hand: 'right' as const, pitch: 'E4', beat: 1, duration: 1 },
    ],
  };
}

function completedProgress() {
  const before = progressStore.get();
  progressStore.set({
    version: 1,
    exercises: {
      'import-test-1': {
        passes: 2,
        bestScore: 95,
        bestLeft: 92,
        bestRight: 97,
        attempts: 4,
        lastPlayedAt: 1_700_000_000_000,
        reviewStage: 0,
        reviewDueAt: 1_700_086_400_000,
        lastCleanAt: 1_700_000_000_000,
      },
    },
    sessions: [
      {
        id: 'session-test',
        startedAt: 1_700_000_000_000,
        endedAt: 1_700_060_000_000,
        plannedMinutes: 10,
        plannedMs: 600_000,
        actualMs: 300_000,
        completed: true,
        blocks: [
          {
            kind: 'free',
            exerciseId: 'import-test-1',
            plannedMs: 600_000,
            actualMs: 300_000,
            runs: 2,
            cleanPasses: 2,
            bestScore: 95,
            avgLeft: 92,
            avgRight: 97,
          },
        ],
      },
    ],
  });
  return before;
}

describe('My music imports store and progress/backup integration', () => {
  beforeEach(() => {
    storage.clear();
    storage.failWrites = false;
    storage.failReads = false;
    storage.failWritesFor.clear();
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
  });

  it('saves compact imports, resolves getExercise and is always unlocked', async () => {
    const entry = await saveImportedExercise(rawImport(), 'midi');
    expect(entry.exercise.track).toBe('import');
    expect(entry.exercise.notes).toHaveLength(3);
    expect(importsStore.get().imports).toHaveLength(1);
    expect(getExercise('import-test-1')?.title).toBe('Test import');
    expect(isUnlocked(progressStore.get(), 'import-test-1')).toBe(true);

    const stored = JSON.parse(storage.getItem(IMPORTS_KEY) as string);
    expect(stored.version).toBe(1);
    // Compact: only pitch strings and durations, never derived display fields.
    expect(Object.keys(stored.imports[0].exercise.notes[0]).sort()).toEqual([
      'beat',
      'duration',
      'hand',
      'pitch',
    ]);
    expect(stored.imports[0].exercise.groups).toBeUndefined();
    expect(stored.imports[0].exercise.barCount).toBeUndefined();
  });

  it('keeps parsed exercise identity across unrelated import changes and invalidates modified ones', async () => {
    await saveImportedExercise(rawImport('import-keep', 'Keep me'), 'midi');
    await saveImportedExercise(rawImport('import-other', 'Other'), 'midi');
    expect(importedEntries()).toHaveLength(2);
    const keepBefore = importedEntries().find((entry) => entry.id === 'import-keep')?.exercise;
    expect(keepBefore).toBeDefined();

    await saveImportedExercise(rawImport('import-third', 'Third'), 'midi');
    expect(importedEntries().find((entry) => entry.id === 'import-keep')?.exercise).toBe(keepBefore);

    await deleteImportedExercise('import-third');
    expect(importedEntries().find((entry) => entry.id === 'import-keep')?.exercise).toBe(keepBefore);

    // A same-millisecond replacement with an identical timestamp still parses
    // new content under the same ID instead of reusing the cached exercise.
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_700_000_123_456);
    try {
      await saveImportedExercise(rawImport('import-replace', 'Before'), 'midi');
      const before = importedEntries().find((entry) => entry.id === 'import-replace')?.exercise;
      await saveImportedExercise({ ...rawImport('import-replace', 'After'), notes: rawImport().notes.slice(0, 1) }, 'midi', 'import-replace');
      const after = importedEntries().find((entry) => entry.id === 'import-replace')?.exercise;
      expect(after).not.toBe(before);
      expect(after?.title).toBe('After');
      expect(after?.notes).toHaveLength(1);
    } finally {
      now.mockRestore();
    }
  });

  it('accepts imported IDs in settings and progress normalisation', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    const settings = normalizePracticeSettings({
      exerciseId: 'import-test-1',
      mode: 'timed',
      hands: 'right',
      tempoScale: 0.8,
      loop: true,
      fromBar: 0,
      toBar: 5,
      click: true,
      keyboard: true,
      falling: true,
    });
    expect(settings).not.toBeNull();
    expect(settings?.exerciseId).toBe('import-test-1');
    expect(settings?.toBar).toBe(0); // clamped to the one-bar import

    completedProgress();
    await progressStore.whenIdle();
    const saved = normalizeProgress(JSON.parse(storage.getItem(PROGRESS_KEY) as string));
    expect(saved).not.toBeNull();
    expect(saved?.exercises['import-test-1'].passes).toBe(2);
    expect(saved?.sessions[0].blocks[0].exerciseId).toBe('import-test-1');

    practiceSettingsStore.set({ ...practiceSettingsStore.get(), exerciseId: 'import-test-1' });
    expect(JSON.parse(storage.getItem('tandem.practice.v1') as string).exerciseId).toBe('import-test-1');
  });

  it('deleting an import clears its progress and detaches session blocks', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    await deleteImportedExercise('import-test-1');
    await progressStore.whenIdle();
    expect(importsStore.get().imports).toHaveLength(0);
    expect(getExercise('import-test-1')).toBeUndefined();
    const state = progressStore.get();
    expect(state.exercises['import-test-1']).toBeUndefined();
    expect(state.sessions[0].blocks).toHaveLength(0);
    expect(state.sessions).toHaveLength(1);
    // Still valid when reloaded from storage.
    expect(normalizeProgress(JSON.parse(storage.getItem(PROGRESS_KEY) as string))).not.toBeNull();
  });

  it('replacing an import keeps its ID and clears old progress', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    await saveImportedExercise(rawImport('import-test-1', 'Replaced title'), 'midi', 'import-test-1');
    expect(importsStore.get().imports).toHaveLength(1);
    expect(getExercise('import-test-1')?.title).toBe('Replaced title');
    expect(progressStore.get().exercises['import-test-1']).toBeUndefined();
  });

  it('reports a friendly error when storage is full or the cap is reached', async () => {
    storage.failWrites = true;
    await expect(saveImportedExercise(rawImport(), 'midi')).rejects.toThrow(/storage is full/i);
    expect(importsStore.get().imports).toHaveLength(0);
    storage.failWrites = false;

    for (let i = 0; i < MAX_IMPORTS; i += 1) {
      await saveImportedExercise(rawImport(`import-cap-${i}`), 'midi');
    }
    await expect(saveImportedExercise(rawImport('import-cap-over'), 'midi')).rejects.toThrow(/full/i);
    expect(normalizeImports({ version: 1, imports: [] })).toEqual({ version: 1, imports: [] });
    expect(normalizeImports({ version: 1, imports: [{ bad: true }] })).toBeNull();
  });

  it('includes imports in backups and restores them before validating progress/settings', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    practiceSettingsStore.set({ ...practiceSettingsStore.get(), exerciseId: 'import-test-1' });
    const backup = await buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    expect(BACKUP_KEYS).toContain(IMPORTS_KEY);
    expect(backup.data[IMPORTS_KEY]).toBeDefined();

    // Simulate a fresh device: clear everything.
    storage.clear();
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
    expect(getExercise('import-test-1')).toBeUndefined();

    const result = await importBackup(JSON.stringify(backup));
    expect(result.keys).toContain(IMPORTS_KEY);
    expect(result.keys).toContain(PROGRESS_KEY);
    expect(getExercise('import-test-1')).toBeDefined();
    expect(importsStore.get().imports).toHaveLength(1);
    expect(progressStore.get().exercises['import-test-1'].passes).toBe(2);
    expect(practiceSettingsStore.get().exerciseId).toBe('import-test-1');
  });

  it('rejects backups whose progress references an import that is not in the backup or on device', async () => {
    const orphan = {
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      data: {
        [PROGRESS_KEY]: {
          version: 1,
          exercises: {
            'import-missing': {
              passes: 1,
              bestScore: 90,
              bestLeft: null,
              bestRight: null,
              attempts: 1,
              lastPlayedAt: null,
              reviewStage: 0,
              reviewDueAt: null,
              lastCleanAt: null,
            },
          },
          sessions: [],
        },
      },
    };
    await expect(importBackup(JSON.stringify(orphan))).rejects.toThrow(/progress and sessions section is damaged/i);
  });

  it('keeps key signature, spelled pitches, ties and rests through save and backup', async () => {
    const raw = {
      ...rawImport('import-notation', 'Notation import'),
      key: 'F major',
      keySignature: { fifths: -1, mode: 'major' as const },
      notes: [
        { hand: 'left' as const, pitch: 'Bb2', beat: 0, duration: 2, tie: 'start' as const },
        { hand: 'left' as const, pitch: 'Bb2', beat: 2, duration: 2, tie: 'stop' as const },
        { hand: 'right' as const, pitch: 'B4', beat: 0, duration: 1 },
      ],
      rests: [{ hand: 'both' as const, beat: 3, duration: 1 }],
    };
    await saveImportedExercise(raw, 'musicxml');
    const stored = JSON.parse(storage.getItem(IMPORTS_KEY) as string);
    expect(stored.imports[0].exercise.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(stored.imports[0].exercise.rests).toEqual([{ hand: 'both', beat: 3, duration: 1 }]);
    expect(stored.imports[0].exercise.notes.map((note: { pitch: string }) => note.pitch)).toEqual([
      'Bb2',
      'B4',
      'Bb2',
    ]);
    expect(stored.imports[0].exercise.notes[0].tie).toBe('start');

    const exercise = getExercise('import-notation');
    expect(exercise?.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(exercise?.rests).toEqual([{ hand: 'both', beat: 3, duration: 1 }]);
    expect(exercise?.notes.find((note) => note.midi === 71)?.writtenAccidental).toBe(0);
    expect(exercise?.groups.map((group) => group.beat)).toEqual([0]);

    // Old-style stored imports without the new fields still load.
    const legacy = {
      version: 1,
      imports: [
        {
          id: 'import-legacy',
          importedAt: 1,
          format: 'midi',
          exercise: rawImport('import-legacy', 'Legacy import'),
        },
      ],
    };
    const normalized = normalizeImports(legacy);
    expect(normalized?.imports[0].exercise.key).toBe('C major');
    expect(normalized?.imports[0].exercise.keySignature).toEqual({ fifths: 0, mode: 'major' });

    // Backup round-trip keeps the notation data.
    const backup = await buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    storage.clear();
    importsStore.reload();
    await importBackup(JSON.stringify(backup));
    const restored = getExercise('import-notation');
    expect(restored?.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(restored?.rests).toHaveLength(1);
    expect(restored?.notes.filter((note) => note.tie !== undefined)).toHaveLength(2);
    expect(restored?.notes.find((note) => note.midi === 46)?.accidental).toBe(-1);
  });

  it('keeps built-in progress and a re-importable backup when imports storage is damaged', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    await progressStore.whenIdle();
    const coreId = CORE_LIBRARY[0].id;
    const withImport = progressStore.get();
    progressStore.set({
      ...withImport,
      exercises: {
        ...withImport.exercises,
        [coreId]: {
          passes: 1,
          bestScore: 91,
          bestLeft: 91,
          bestRight: 91,
          attempts: 1,
          lastPlayedAt: 1_700_000_000_000,
          reviewStage: 0,
          reviewDueAt: null,
          lastCleanAt: null,
        },
      },
    });
    await progressStore.whenIdle();

    storage.setItem(IMPORTS_KEY, '{"version":1,"imports":[{"bad":true}]}');
    importsStore.reload();
    progressStore.reload();
    const loaded = progressStore.get();
    expect(loaded.exercises['import-test-1'].passes).toBe(2);
    expect(loaded.exercises[coreId].passes).toBe(1);

    // A later progress write must not overwrite the retained records.
    progressStore.set((previous) => ({
      ...previous,
      exercises: {
        ...previous.exercises,
        [coreId]: { ...previous.exercises[coreId], attempts: 2 },
      },
    }));
    await progressStore.whenIdle();
    const stored = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(stored.exercises['import-test-1'].passes).toBe(2);
    expect(stored.exercises[coreId].attempts).toBe(2);

    // Export keeps built-in progress, drops unresolved import records, and
    // reports the damaged imports section as skipped.
    const report = await buildBackupReport(new Date('2026-12-29T10:00:00.000Z'));
    expect(report.skipped).toContain(IMPORTS_KEY);
    expect(report.file.data[IMPORTS_KEY]).toBeUndefined();
    const backedUp = report.file.data[PROGRESS_KEY] as {
      exercises: Record<string, unknown>;
      sessions: unknown[];
    };
    expect(backedUp.exercises[coreId]).toBeDefined();
    expect(backedUp.exercises['import-test-1']).toBeUndefined();
    expect(backedUp.sessions).toHaveLength(1);

    storage.clear();
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
    await expect(importBackup(JSON.stringify(report.file))).resolves.toBeDefined();
    expect(progressStore.get().exercises[coreId].passes).toBe(1);
    expect(progressStore.get().exercises['import-test-1']).toBeUndefined();
  });

  it('keeps recordRun working for imported exercises', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    const result = recordRun(
      {
        exerciseId: 'import-test-1',
        runs: 1,
        cleanPasses: 0,
        passes: [
          {
            index: 0,
            clean: false,
            overall: 88,
            left: 90,
            right: 86,
            accuracy: 88,
            timing: null,
            missed: 2,
            wrong: 1,
            extra: 0,
          },
        ],
        endedAt: 1_700_000_000_000,
      } as unknown as Parameters<typeof recordRun>[0],
      'import-test-1',
    );
    expect(result.progress.attempts).toBe(1);
    expect(getExercise('import-test-1')).toBeDefined();
    await clearExerciseProgress('import-test-1');
    expect(progressStore.get().exercises['import-test-1']).toBeUndefined();
  });
});

describe('REV-02 imported-score transactions', () => {
  beforeEach(() => {
    installLocks();
    storage.clear();
    storage.failWrites = false;
    storage.failReads = false;
    storage.failWritesFor.clear();
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
  });

  afterEach(() => {
    restoreNavigator();
  });

  function storedIds(): string[] {
    const stored = JSON.parse(storage.getItem(IMPORTS_KEY) as string) as {
      imports: { id: string }[];
    };
    return stored.imports.map((item) => item.id).sort();
  }

  it('keeps both scores when two imports save at the same time', async () => {
    const notifications: number[] = [];
    const unsubscribe = importsStore.subscribe(() => {
      notifications.push(importsStore.get().imports.length);
    });
    try {
      await Promise.all([
        saveImportedExercise(rawImport('import-tab-a', 'Tab A'), 'midi'),
        saveImportedExercise(rawImport('import-tab-b', 'Tab B'), 'midi'),
      ]);
    } finally {
      unsubscribe();
    }
    expect(storedIds()).toEqual(['import-tab-a', 'import-tab-b']);
    expect(importsStore.get().imports.map((item) => item.id).sort()).toEqual([
      'import-tab-a',
      'import-tab-b',
    ]);
    expect(notifications).toEqual([1, 2]);
  });

  it('keeps a concurrent import and delete from losing each other', async () => {
    await saveImportedExercise(rawImport('import-keep', 'Keep'), 'midi');
    await saveImportedExercise(rawImport('import-drop', 'Drop'), 'midi');
    await Promise.all([
      deleteImportedExercise('import-drop'),
      saveImportedExercise(rawImport('import-new', 'New'), 'midi'),
    ]);
    expect(storedIds()).toEqual(['import-keep', 'import-new']);
    expect(getImportedExercise('import-drop')).toBeUndefined();
    expect(getImportedExercise('import-new')?.title).toBe('New');
  });

  it('keeps both a replacement and a concurrent new import', async () => {
    await saveImportedExercise(rawImport('import-target', 'Old title'), 'midi');
    await Promise.all([
      saveImportedExercise(rawImport('import-target', 'New title'), 'midi', 'import-target'),
      saveImportedExercise(rawImport('import-other', 'Other'), 'midi'),
    ]);
    expect(storedIds()).toEqual(['import-other', 'import-target']);
    expect(getImportedExercise('import-target')?.title).toBe('New title');
    expect(getImportedExercise('import-other')?.title).toBe('Other');
  });

  it('does not overwrite another tab’s write or restore that lands while this tab is stale', async () => {
    // Capture a valid stored score, then reset this tab's cache to empty.
    await saveImportedExercise(rawImport('import-other-tab', 'Other tab'), 'midi');
    const otherTabRaw = storage.getItem(IMPORTS_KEY) as string;
    storage.clear();
    importsStore.reload();
    expect(importsStore.get().imports).toHaveLength(0);

    // Another tab restores/writes while this tab still has the empty cache.
    storage.setItem(IMPORTS_KEY, otherTabRaw);
    await saveImportedExercise(rawImport('import-this-tab', 'This tab'), 'midi');
    expect(storedIds()).toEqual(['import-other-tab', 'import-this-tab']);
    expect(getImportedExercise('import-other-tab')?.title).toBe('Other tab');
  });

  it('enforces the cap, duplicate IDs and validation against fresh state when saves race', async () => {
    await expect(
      Promise.allSettled([
        saveImportedExercise(rawImport('import-dup', 'First'), 'midi'),
        saveImportedExercise(rawImport('import-dup', 'Second'), 'midi'),
      ]),
    ).resolves.toEqual([
      expect.objectContaining({ status: 'fulfilled' }),
      expect.objectContaining({ status: 'rejected' }),
    ]);
    expect(importsStore.get().imports).toHaveLength(1);

    storage.clear();
    importsStore.reload();
    for (let i = 0; i < MAX_IMPORTS - 1; i += 1) {
      await saveImportedExercise(rawImport(`import-cap-${i}`), 'midi');
    }
    const results = await Promise.allSettled([
      saveImportedExercise(rawImport('import-race-a'), 'midi'),
      saveImportedExercise(rawImport('import-race-b'), 'midi'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    expect(rejected?.status).toBe('rejected');
    if (rejected?.status === 'rejected') {
      expect(String(rejected.reason)).toMatch(/My music is full/i);
    }
    expect(storedIds()).toHaveLength(MAX_IMPORTS);
    expect(importsStore.get().imports).toHaveLength(MAX_IMPORTS);
  });

  it('keeps a restored score and a concurrently saved import', async () => {
    await saveImportedExercise(rawImport('import-restored', 'Restored'), 'midi');
    const backup = JSON.stringify(await buildBackup(new Date('2026-12-29T10:00:00.000Z')));
    storage.clear();
    importsStore.reload();
    progressStore.reload();

    const saving = saveImportedExercise(rawImport('import-live', 'Live'), 'midi');
    // The restore lands while the save is queued behind the cross-tab lock.
    await importBackup(backup);
    await saving;

    expect(storedIds()).toEqual(['import-live', 'import-restored']);
    expect(getImportedExercise('import-restored')?.title).toBe('Restored');
    expect(getImportedExercise('import-live')?.title).toBe('Live');
  });

  it('saves as a new entry when the replacement target was removed in another tab', async () => {
    await saveImportedExercise(rawImport('import-test-1', 'Old title'), 'midi');
    completedProgress();
    await deleteImportedExercise('import-test-1');
    const entry = await saveImportedExercise(
      rawImport('import-test-1', 'New title'),
      'midi',
      'import-test-1',
    );
    expect(entry.id).toBe('import-test-1');
    expect(entry.exercise.title).toBe('New title');
    expect(storedIds()).toEqual(['import-test-1']);
    expect(getImportedExercise('import-test-1')?.title).toBe('New title');
  });

  it('notifies subscribers once per committed change and not at all on failure', async () => {
    let calls = 0;
    const unsubscribe = importsStore.subscribe(() => {
      calls += 1;
    });
    try {
      await saveImportedExercise(rawImport(), 'midi');
      expect(calls).toBe(1);
      await expect(saveImportedExercise(rawImport(), 'midi')).rejects.toThrow(/already exists/i);
      expect(calls).toBe(1);

      storage.failWrites = true;
      await expect(
        saveImportedExercise(rawImport('import-full', 'Full'), 'midi'),
      ).rejects.toThrow(/storage is full/i);
      storage.failWrites = false;
      expect(calls).toBe(1);
      expect(storedIds()).toEqual(['import-test-1']);

      await deleteImportedExercise('import-test-1');
      expect(calls).toBe(2);
      await deleteImportedExercise('import-test-1');
      expect(calls).toBe(2);
    } finally {
      unsubscribe();
    }
  });
});

describe('code review regressions: resilient stores and backup confirmation', () => {
  beforeEach(() => {
    storage.clear();
    storage.failWrites = false;
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
  });

  it('skips an unrecognised progress entry, keeps valid progress and saves a recovery copy', () => {
    const goodId = CORE_LIBRARY[0].id;
    const raw = JSON.stringify({
      version: 1,
      exercises: {
        [goodId]: {
          passes: 2,
          bestScore: 96,
          bestLeft: 95,
          bestRight: 97,
          attempts: 4,
          lastPlayedAt: 1_700_000_000_000,
          reviewStage: 1,
          reviewDueAt: 1_700_259_200_000,
          lastCleanAt: 1_700_000_000_000,
        },
        'piece-renamed-or-removed': {
          passes: 2,
          bestScore: 100,
          attempts: 2,
        },
      },
      sessions: [],
      runs: {},
    });
    storage.setItem(PROGRESS_KEY, raw);
    progressStore.reload();

    const loaded = progressStore.get();
    expect(loaded.exercises[goodId]?.passes).toBe(2);
    expect(loaded.exercises['piece-renamed-or-removed']).toBeUndefined();
    expect(storage.getItem(`${PROGRESS_KEY}${RECOVERY_SUFFIX}`)).toBe(raw);

    // Saving a later change replaces the live key but never the recovery copy.
    progressStore.set({
      ...loaded,
      exercises: {
        ...loaded.exercises,
        [goodId]: { ...loaded.exercises[goodId], attempts: 5 },
      },
    });
    const saved = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(saved.exercises[goodId]).toMatchObject({ passes: 2, attempts: 5 });
    expect(saved.exercises['piece-renamed-or-removed']).toBeUndefined();
    expect(storage.getItem(`${PROGRESS_KEY}${RECOVERY_SUFFIX}`)).toBe(raw);
  });

  it('exports valid progress from a backup even when another saved entry is damaged', async () => {
    const goodId = CORE_LIBRARY[0].id;
    storage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        exercises: {
          [goodId]: {
            passes: 2,
            bestScore: 96,
            bestLeft: 95,
            bestRight: 97,
            attempts: 4,
            lastPlayedAt: 1_700_000_000_000,
            reviewStage: 0,
            reviewDueAt: null,
            lastCleanAt: 1_700_000_000_000,
          },
          'piece-renamed-or-removed': {
            passes: 2,
            bestScore: 100,
            attempts: 2,
          },
        },
        sessions: [],
        runs: {
          [goodId]: [
            { at: 'not-a-number', mode: 'wait', hands: 'both' },
            {
              at: 1_700_000_000_000,
              mode: 'wait',
              hands: 'both',
              tempo: 0.8,
              overall: 96,
              clean: true,
              passes: 2,
              cleanPasses: 2,
              reading: false,
              bars: [[0, 96]],
            },
          ],
        },
      }),
    );
    progressStore.reload();

    const report = await buildBackupReport(new Date('2026-12-29T10:00:00.000Z'));
    expect(report.skipped).not.toContain(PROGRESS_KEY);
    // The unknown piece and the damaged run record are both reported as left out.
    expect(report.droppedProgress).toBe(2);
    const exported = report.file.data[PROGRESS_KEY] as {
      exercises: Record<string, { passes: number }>;
      runs: Record<string, unknown[]>;
    };
    expect(exported.exercises[goodId]?.passes).toBe(2);
    expect(exported.exercises['piece-renamed-or-removed']).toBeUndefined();
    expect(exported.runs[goodId]).toHaveLength(1);
    // The exported file still passes strict backup validation.
    await expect(importBackup(JSON.stringify(report.file))).resolves.toBeDefined();
  });

  it('reports failed preference writes through the storage error event', () => {
    const events: CustomEvent[] = [];
    const listener = (event: Event) => events.push(event as CustomEvent);
    fakeWindow.addEventListener(STORAGE_ERROR_EVENT, listener);
    try {
      expect(writePersistentValue('tandem.sound.enabled', true)).toBe(true);
      storage.failWrites = true;
      expect(writePersistentValue('tandem.sound.enabled', false)).toBe(false);
    } finally {
      storage.failWrites = false;
      fakeWindow.removeEventListener(STORAGE_ERROR_EVENT, listener);
    }
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ key: 'tandem.sound.enabled' });
  });

  it('keeps a recovery copy of malformed or invalid stored preferences', () => {
    const key = 'tandem.metronome';
    const fallback = { bpm: 96, beats: 4 };
    const isMeter = (value: unknown): value is typeof fallback => {
      if (typeof value !== 'object' || value === null) return false;
      const record = value as Record<string, unknown>;
      return typeof record.bpm === 'number' && typeof record.beats === 'number';
    };

    storage.setItem(key, '{not-json');
    expect(readPersistentValue(key, fallback, isMeter)).toEqual(fallback);
    expect(storage.getItem(`${key}${RECOVERY_SUFFIX}`)).toBe('{not-json');

    const invalidShape = JSON.stringify({ bpm: 'fast', beats: 3 });
    storage.setItem(key, invalidShape);
    storage.removeItem(`${key}${RECOVERY_SUFFIX}`);
    expect(readPersistentValue(key, fallback, isMeter)).toEqual(fallback);
    expect(storage.getItem(`${key}${RECOVERY_SUFFIX}`)).toBe(invalidShape);

    const valid = JSON.stringify({ bpm: 120, beats: 3 });
    storage.setItem(key, valid);
    storage.removeItem(`${key}${RECOVERY_SUFFIX}`);
    expect(readPersistentValue(key, fallback, isMeter)).toEqual({ bpm: 120, beats: 3 });
    expect(storage.getItem(`${key}${RECOVERY_SUFFIX}`)).toBeNull();
  });

  it('copies unreadable JSON aside before replacing it with a clean store', () => {
    const badJson = '{not-json';
    storage.setItem(PROGRESS_KEY, badJson);
    progressStore.reload();
    expect(progressStore.get().exercises).toEqual({});
    expect(storage.getItem(`${PROGRESS_KEY}${RECOVERY_SUFFIX}`)).toBe(badJson);

    progressStore.set({ version: 1, exercises: {}, sessions: [], runs: {} });
    expect(storage.getItem(PROGRESS_KEY)).not.toBe(badJson);
    expect(storage.getItem(`${PROGRESS_KEY}${RECOVERY_SUFFIX}`)).toBe(badJson);
  });

  it('keeps valid imports when one entry is damaged or duplicated', async () => {
    await saveImportedExercise(rawImport('import-good'), 'midi');
    const saved = JSON.parse(storage.getItem(IMPORTS_KEY) as string);
    const raw = JSON.stringify({
      version: 1,
      imports: [
        ...saved.imports,
        { id: 'import-bad', importedAt: 1, format: 'midi', exercise: { nope: true } },
        saved.imports[0],
      ],
    });
    storage.setItem(IMPORTS_KEY, raw);
    importsStore.reload();

    expect(normalizeImports(JSON.parse(raw))).toBeNull();
    expect(importsStore.get().imports.map((item) => item.id)).toEqual(['import-good']);
    expect(getImportedExercise('import-good')?.title).toBe('Test import');
    expect(storage.getItem(`${IMPORTS_KEY}${RECOVERY_SUFFIX}`)).toBe(raw);
    expect(normalizeImportsLive({ version: 2, imports: [] })).toBeNull();

    await saveImportedExercise(rawImport('import-second'), 'midi');
    const after = JSON.parse(storage.getItem(IMPORTS_KEY) as string);
    expect(after.imports.map((item: { id: string }) => item.id).sort()).toEqual([
      'import-good',
      'import-second',
    ]);
  });

  it('keeps imported printed fingerings through save, reload and backup', async () => {
    const base = rawImport('import-finger');
    const withFinger = {
      ...base,
      notes: base.notes.map((note, index) => (index === 1 ? { ...note, finger: 3 } : note)),
    };
    await saveImportedExercise(withFinger, 'midi');

    const stored = JSON.parse(storage.getItem(IMPORTS_KEY) as string);
    expect(stored.imports[0].exercise.notes).toContainEqual(
      expect.objectContaining({ pitch: 'C4', finger: 3 }),
    );

    importsStore.reload();
    const exercise = getImportedExercise('import-finger');
    expect(exercise?.notes.find((note) => note.midi === 60)?.finger).toBe(3);

    const backup = await buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    expect(JSON.stringify(backup)).toContain('"finger":3');
  });

  it('notifies the app when a write to storage fails', () => {
    const events: CustomEvent[] = [];
    const listener = (event: CustomEvent) => events.push(event);
    fakeWindow.addEventListener(STORAGE_ERROR_EVENT, listener);
    storage.failWrites = true;
    try {
      progressStore.set({
        ...progressStore.get(),
        exercises: {
          ...progressStore.get().exercises,
          [CORE_LIBRARY[0].id]: {
            passes: 1,
            bestScore: 90,
            bestLeft: null,
            bestRight: 90,
            attempts: 1,
            lastPlayedAt: 1_700_000_000_000,
            reviewStage: 0,
            reviewDueAt: null,
            lastCleanAt: 1_700_000_000_000,
          },
        },
      });
    } finally {
      storage.failWrites = false;
      fakeWindow.removeEventListener(STORAGE_ERROR_EVENT, listener);
    }
    expect(events).toHaveLength(1);
    expect(events[0].detail).toEqual({ key: PROGRESS_KEY });
    // The visit still sees the change even though storage refused it.
    expect(progressStore.get().exercises[CORE_LIBRARY[0].id]?.passes).toBe(1);
  });

  it('previews a backup without writing and keeps a safety copy before restoring', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    const backupText = JSON.stringify(await buildBackup(new Date('2026-12-20T10:00:00.000Z')));

    // Mutate live data after the backup was made.
    const current = progressStore.get();
    const currentExercise = current.exercises['import-test-1'];
    progressStore.set({
      ...current,
      exercises: {
        ...current.exercises,
        'import-test-1': { ...currentExercise, passes: 5, attempts: 9 },
      },
    });
    await progressStore.whenIdle();
    const newerRaw = storage.getItem(PROGRESS_KEY) as string;

    const preview = previewBackup(backupText);
    expect(preview.exportedAt).toBe('2026-12-20T10:00:00.000Z');
    expect(preview.keys).toContain(PROGRESS_KEY);
    expect(preview.details.join(' ')).toMatch(/progress and sessions \(1 piece/);
    // Previewing is read-only.
    expect(progressStore.get().exercises['import-test-1']?.passes).toBe(5);
    expect(storage.getItem(PROGRESS_KEY)).toBe(newerRaw);
    expect(storage.getItem(PRE_RESTORE_KEY)).toBeNull();
    expect(() => previewBackup('{broken')).toThrow(/valid JSON/i);
    expect(storage.getItem(PRE_RESTORE_KEY)).toBeNull();

    await importBackup(backupText);
    expect(progressStore.get().exercises['import-test-1']?.passes).toBe(2);
    const safety = JSON.parse(storage.getItem(PRE_RESTORE_KEY) as string);
    expect(safety.version).toBe(1);
    expect(typeof safety.savedAt).toBe('number');
    expect(safety.data[PROGRESS_KEY]).toBe(newerRaw);
    expect(preRestoreSummary()?.keys).toContain(PROGRESS_KEY);

    // Undo puts the pre-restore data back and rotates the safety copy so the
    // data being replaced (the restored backup) stays recoverable.
    const undoSummary = await undoLastRestore();
    expect(undoSummary.keys).toContain(PROGRESS_KEY);
    expect(storage.getItem(PROGRESS_KEY)).toBe(newerRaw);
    expect(progressStore.get().exercises['import-test-1']).toMatchObject({ passes: 5, attempts: 9 });
    const rotated = JSON.parse(storage.getItem(PRE_RESTORE_KEY) as string);
    expect(rotated.data[PROGRESS_KEY]).toBeTruthy();
    const rotatedProgress = JSON.parse(rotated.data[PROGRESS_KEY]);
    expect(rotatedProgress.exercises['import-test-1']).toMatchObject({ passes: 2, attempts: 4 });
    expect(preRestoreSummary()?.keys).toContain(PROGRESS_KEY);

    // Undoing again swaps back to the restored backup and rotates the copy again.
    await undoLastRestore();
    expect(progressStore.get().exercises['import-test-1']).toMatchObject({ passes: 2, attempts: 4 });
    const rotatedAgain = JSON.parse(storage.getItem(PRE_RESTORE_KEY) as string);
    const progressedAgain = JSON.parse(rotatedAgain.data[PROGRESS_KEY]);
    expect(progressedAgain.exercises['import-test-1']).toMatchObject({ passes: 5, attempts: 9 });
  });

  it('keeps the previous safety copy when a backup import fails', async () => {
    await saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    const backupText = JSON.stringify(await buildBackup(new Date('2026-12-20T10:00:00.000Z')));
    const previousSafety = JSON.stringify({
      version: 1,
      savedAt: 1234,
      data: { [PROGRESS_KEY]: '{"older":"snapshot"}' },
    });
    storage.setItem(PRE_RESTORE_KEY, previousSafety);

    // Read failure while snapshotting the device leaves the old safety copy alone.
    storage.failReads = true;
    try {
      await expect(importBackup(backupText)).rejects.toThrow(/couldn.t read/i);
    } finally {
      storage.failReads = false;
    }
    expect(storage.getItem(PRE_RESTORE_KEY)).toBe(previousSafety);

    // A write failure partway through rolls back data and the safety copy.
    const importsBefore = storage.getItem(IMPORTS_KEY);
    storage.failWritesFor.add(PROGRESS_KEY);
    try {
      await expect(importBackup(backupText)).rejects.toThrow(/nothing was imported/i);
    } finally {
      storage.failWritesFor.clear();
    }
    expect(storage.getItem(PRE_RESTORE_KEY)).toBe(previousSafety);
    expect(storage.getItem(IMPORTS_KEY)).toBe(importsBefore);
  });

  it('describes and bundles recovery copies alongside the safety snapshot', async () => {
    const recoveryKey = `${PROGRESS_KEY}${RECOVERY_SUFFIX}`;
    storage.setItem(recoveryKey, '{broken');
    storage.setItem(PRE_RESTORE_KEY, JSON.stringify({ version: 1, savedAt: 1234, data: { [PROGRESS_KEY]: '{}' } }));

    expect(recoveryInfo()).toEqual({
      recoveryKeys: [recoveryKey],
      safetyCopySavedAt: 1234,
    });
    const bundle = await buildRecoveryFile(new Date('2026-12-29T10:00:00.000Z'));
    expect(bundle).toMatchObject({
      app: 'tandem',
      kind: 'recovery',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      recovery: { [recoveryKey]: '{broken' },
    });
    expect(JSON.parse(bundle?.preRestore ?? 'null')).toMatchObject({ savedAt: 1234 });

    storage.removeItem(recoveryKey);
    storage.removeItem(PRE_RESTORE_KEY);
    expect(recoveryInfo()).toEqual({ recoveryKeys: [], safetyCopySavedAt: null });
    await expect(buildRecoveryFile()).resolves.toBeNull();
  });
});
