import { beforeEach, describe, expect, it } from 'vitest';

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
    for (const listener of [...(listeners.get(event.type) ?? [])]) listener(event);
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

const { CORE_LIBRARY, getExercise } = await import('../src/music/exercises');
const {
  IMPORTS_KEY,
  MAX_IMPORTS,
  deleteImportedExercise,
  importsStore,
  normalizeImports,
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
const { BACKUP_KEYS, buildBackup, buildBackupReport, importBackup } = await import('../src/state/backup');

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
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
  });

  it('saves compact imports, resolves getExercise and is always unlocked', () => {
    const entry = saveImportedExercise(rawImport(), 'midi');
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

  it('accepts imported IDs in settings and progress normalisation', () => {
    saveImportedExercise(rawImport(), 'midi');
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
    const saved = normalizeProgress(JSON.parse(storage.getItem(PROGRESS_KEY) as string));
    expect(saved).not.toBeNull();
    expect(saved?.exercises['import-test-1'].passes).toBe(2);
    expect(saved?.sessions[0].blocks[0].exerciseId).toBe('import-test-1');

    practiceSettingsStore.set({ ...practiceSettingsStore.get(), exerciseId: 'import-test-1' });
    expect(JSON.parse(storage.getItem('tandem.practice.v1')).exerciseId).toBe('import-test-1');
  });

  it('deleting an import clears its progress and detaches session blocks', () => {
    saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    deleteImportedExercise('import-test-1');
    expect(importsStore.get().imports).toHaveLength(0);
    expect(getExercise('import-test-1')).toBeUndefined();
    const state = progressStore.get();
    expect(state.exercises['import-test-1']).toBeUndefined();
    expect(state.sessions[0].blocks).toHaveLength(0);
    expect(state.sessions).toHaveLength(1);
    // Still valid when reloaded from storage.
    expect(normalizeProgress(JSON.parse(storage.getItem(PROGRESS_KEY) as string))).not.toBeNull();
  });

  it('replacing an import keeps its ID and clears old progress', () => {
    saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    saveImportedExercise(rawImport('import-test-1', 'Replaced title'), 'midi', 'import-test-1');
    expect(importsStore.get().imports).toHaveLength(1);
    expect(getExercise('import-test-1')?.title).toBe('Replaced title');
    expect(progressStore.get().exercises['import-test-1']).toBeUndefined();
  });

  it('reports a friendly error when storage is full or the cap is reached', () => {
    storage.failWrites = true;
    expect(() => saveImportedExercise(rawImport(), 'midi')).toThrow(/storage is full/i);
    expect(importsStore.get().imports).toHaveLength(0);
    storage.failWrites = false;

    for (let i = 0; i < MAX_IMPORTS; i += 1) {
      saveImportedExercise(rawImport(`import-cap-${i}`), 'midi');
    }
    expect(() => saveImportedExercise(rawImport('import-cap-over'), 'midi')).toThrow(/full/i);
    expect(normalizeImports({ version: 1, imports: [] })).toEqual({ version: 1, imports: [] });
    expect(normalizeImports({ version: 1, imports: [{ bad: true }] })).toBeNull();
  });

  it('includes imports in backups and restores them before validating progress/settings', () => {
    saveImportedExercise(rawImport(), 'midi');
    completedProgress();
    practiceSettingsStore.set({ ...practiceSettingsStore.get(), exerciseId: 'import-test-1' });
    const backup = buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    expect(BACKUP_KEYS).toContain(IMPORTS_KEY);
    expect(backup.data[IMPORTS_KEY]).toBeDefined();

    // Simulate a fresh device: clear everything.
    storage.clear();
    importsStore.reload();
    progressStore.reload();
    practiceSettingsStore.reload();
    expect(getExercise('import-test-1')).toBeUndefined();

    const result = importBackup(JSON.stringify(backup));
    expect(result.keys).toContain(IMPORTS_KEY);
    expect(result.keys).toContain(PROGRESS_KEY);
    expect(getExercise('import-test-1')).toBeDefined();
    expect(importsStore.get().imports).toHaveLength(1);
    expect(progressStore.get().exercises['import-test-1'].passes).toBe(2);
    expect(practiceSettingsStore.get().exerciseId).toBe('import-test-1');
  });

  it('rejects backups whose progress references an import that is not in the backup or on device', () => {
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
    expect(() => importBackup(JSON.stringify(orphan))).toThrow(/progress and sessions section is damaged/i);
  });

  it('keeps key signature, spelled pitches, ties and rests through save and backup', () => {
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
    saveImportedExercise(raw, 'musicxml');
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
    const backup = buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    storage.clear();
    importsStore.reload();
    importBackup(JSON.stringify(backup));
    const restored = getExercise('import-notation');
    expect(restored?.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(restored?.rests).toHaveLength(1);
    expect(restored?.notes.filter((note) => note.tie !== undefined)).toHaveLength(2);
    expect(restored?.notes.find((note) => note.midi === 46)?.accidental).toBe(-1);
  });

  it('keeps built-in progress and a re-importable backup when imports storage is damaged', () => {
    saveImportedExercise(rawImport(), 'midi');
    completedProgress();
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
    const stored = JSON.parse(storage.getItem(PROGRESS_KEY) as string);
    expect(stored.exercises['import-test-1'].passes).toBe(2);
    expect(stored.exercises[coreId].attempts).toBe(2);

    // Export keeps built-in progress, drops unresolved import records, and
    // reports the damaged imports section as skipped.
    const report = buildBackupReport(new Date('2026-12-29T10:00:00.000Z'));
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
    expect(() => importBackup(JSON.stringify(report.file))).not.toThrow();
    expect(progressStore.get().exercises[coreId].passes).toBe(1);
    expect(progressStore.get().exercises['import-test-1']).toBeUndefined();
  });

  it('keeps recordRun working for imported exercises', () => {
    saveImportedExercise(rawImport(), 'midi');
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
      } as Parameters<typeof recordRun>[0],
      'import-test-1',
    );
    expect(result.progress.attempts).toBe(1);
    expect(getExercise('import-test-1')).toBeDefined();
    clearExerciseProgress('import-test-1');
    expect(progressStore.get().exercises['import-test-1']).toBeUndefined();
  });
});
