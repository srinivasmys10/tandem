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
  CORE_LIBRARY,
  LIBRARY,
  SONGBOOK_LIBRARY,
  READING_EXERCISES,
  getExercise,
} = await import('../src/music/exercises');
const {
  READING_LIBRARY,
  getReadingDrill,
  isReadingExerciseId,
  nextReadingDrillId,
  readingDrillsByLevel,
} = await import('../src/music/reading');
const { PRACTICE_GOALS, STRANDS, goalInfo } = await import('../src/music/strands');
const {
  DEFAULT_PRACTICE_SETTINGS,
  normalizePracticeSettings,
  practiceSettingsStore,
  updatePracticeSettings,
} = await import('../src/state/practiceSettings');
const {
  PROGRESS_KEY,
  applyRun,
  emptyProgress,
  getExerciseProgress,
  isUnlocked,
  normalizeProgress,
  progressStore,
  recordRun,
} = await import('../src/state/progress');
const { BACKUP_KEYS, buildBackup, importBackup } = await import('../src/state/backup');
const { buildFocusPlan, warmUpTempoScale } = await import('../src/focus/plan');
import type { RunSummary } from '../src/practice/engine';

function cleanPass(pass = 1): RunSummary['passes'][number] {
  return {
    pass,
    overall: 96,
    left: 96,
    right: 96,
    expected: { left: 4, right: 4 },
    hits: { left: 4, right: 4 },
    strays: { left: 0, right: 0, none: 0 },
    perfect: 7,
    good: 1,
    missed: 0,
    bars: [],
    clean: true,
  };
}

function readingRun(id: string, overall = 96, tempoScale = 0.6): RunSummary {
  const pass = cleanPass();
  pass.overall = overall;
  pass.clean = overall >= 90;
  return {
    exerciseId: id,
    mode: 'timed',
    hands: 'both',
    tempoScale,
    startedAt: 1_700_000_000_000,
    endedAt: 1_700_000_060_000,
    durationMs: 60_000,
    passes: [pass],
    best: pass,
    cleanPasses: pass.clean ? 1 : 0,
    clean: pass.clean,
    reading: true,
  };
}

describe('Reading strand library', () => {
  it('provides a deterministic, fully valid drill library outside the piece tracks', () => {
    expect(READING_LIBRARY.length).toBeGreaterThanOrEqual(12);
    expect(READING_EXERCISES).toHaveLength(READING_LIBRARY.length);
    expect(new Set(READING_LIBRARY.map((drill) => drill.exercise.id)).size).toBe(READING_LIBRARY.length);
    expect(LIBRARY).toHaveLength(37);
    expect(CORE_LIBRARY).toHaveLength(12);
    expect(SONGBOOK_LIBRARY).toHaveLength(25);

    for (const drill of READING_LIBRARY) {
      const exercise = drill.exercise;
      expect(exercise.track).toBe('reading');
      expect(LIBRARY.some((entry) => entry.id === exercise.id)).toBe(false);
      expect(getExercise(exercise.id)).toBe(exercise);
      expect(isReadingExerciseId(exercise.id)).toBe(true);
      expect(exercise.groups.length).toBeGreaterThan(0);
      expect(exercise.barCount).toBeGreaterThanOrEqual(4);
      if (drill.staff === 'single-line') {
        expect(new Set(exercise.notes.map((note) => note.midi)).size).toBe(1);
      }
    }
    expect(readingDrillsByLevel(1).length).toBeGreaterThan(0);
    expect(readingDrillsByLevel(2).length).toBeGreaterThan(0);
    expect(readingDrillsByLevel(3).length).toBeGreaterThan(0);
    const first = READING_LIBRARY[0].exercise.id;
    expect(nextReadingDrillId(first)).toBe(READING_LIBRARY[1].exercise.id);
    expect(nextReadingDrillId(READING_LIBRARY[READING_LIBRARY.length - 1].exercise.id)).toBeNull();
    expect(getReadingDrill(first)?.exercise.id).toBe(first);
  });

  it('covers notes, intervals, keys and rhythm with key signatures, accidentals, rests and ties', () => {
    const categories = new Set(READING_LIBRARY.map((drill) => drill.category));
    expect(categories).toEqual(new Set(['notes', 'intervals', 'keys', 'rhythm']));

    const flat = getReadingDrill('reading-f-major')!.exercise;
    expect(flat.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(flat.notes.some((note) => note.accidental === -1)).toBe(true);
    expect(flat.notes.some((note) => note.accidental === 0 && note.writtenAccidental === 0)).toBe(true);
    expect(flat.rests.length).toBeGreaterThan(0);

    const sharp = getReadingDrill('reading-g-major')!.exercise;
    expect(sharp.keySignature).toEqual({ fifths: 1, mode: 'major' });
    expect(sharp.notes.some((note) => note.accidental === 1)).toBe(true);
    expect(sharp.notes.some((note) => note.accidental === 0 && note.writtenAccidental === 0)).toBe(true);

    const tied = getReadingDrill('reading-tied-notes')!.exercise;
    expect(tied.notes.some((note) => note.attack === false)).toBe(true);
    expect(tied.notes.some((note) => note.tie === 'start')).toBe(true);

    const rhythm = getReadingDrill('reading-dotted-rhythm')!.exercise;
    expect(rhythm.notes.some((note) => note.duration === 1.5)).toBe(true);
    expect(rhythm.notes.some((note) => note.duration === 0.75)).toBe(true);
    expect(rhythm.notes.some((note) => note.duration === 0.25)).toBe(true);
    expect(rhythm.rests.length).toBeGreaterThan(0);
  });
});

describe('Reading is a parallel track', () => {
  beforeEach(() => {
    storage.clear();
    progressStore.reload();
    practiceSettingsStore.reload();
  });

  it('keeps every drill open regardless of piece progress and never unlocks or gates pieces', () => {
    const empty = emptyProgress();
    for (const drill of READING_LIBRARY) {
      expect(isUnlocked(empty, drill.exercise.id)).toBe(true);
    }
    // Core piece 2 starts locked; completing reading drills does not change that.
    const lockedPiece = CORE_LIBRARY[1].id;
    expect(isUnlocked(empty, lockedPiece)).toBe(false);

    let state = empty;
    for (const drill of READING_LIBRARY) {
      const result = applyRun(state, drill.exercise.id, readingRun(drill.exercise.id, 98));
      expect(result.unlockedId).toBeNull();
      state = result.state;
    }
    expect(isUnlocked(state, lockedPiece)).toBe(false);
    expect(Object.keys(state.exercises).every((id) => isReadingExerciseId(id))).toBe(true);
    expect(getExerciseProgress(state, lockedPiece).attempts).toBe(0);
  });

  it('keeps Focus warm-ups at the user tempo but never below the mastery tempo', () => {
    expect(warmUpTempoScale(0.4)).toBe(0.6);
    expect(warmUpTempoScale(0.6)).toBe(0.6);
    expect(warmUpTempoScale(0.85)).toBe(0.85);
  });

  it('keeps Focus auto-planning on the core curriculum even with reading progress', () => {
    let state = emptyProgress();
    for (const drill of READING_LIBRARY) {
      state = applyRun(state, drill.exercise.id, readingRun(drill.exercise.id, 100)).state;
    }
    const plan = buildFocusPlan(state, 10, 1_700_000_000_000);
    expect(CORE_LIBRARY.some((exercise) => exercise.id === plan.mainId)).toBe(true);
    expect(CORE_LIBRARY.some((exercise) => exercise.id === plan.blocks[0].exerciseId)).toBe(true);
    for (const block of plan.blocks) {
      if (block.exerciseId) {
        expect(CORE_LIBRARY.some((exercise) => exercise.id === block.exerciseId)).toBe(true);
      }
    }
  });

  it('records reading runs in progress without touching core unlock rules', () => {
    const id = READING_LIBRARY[0].exercise.id;
    const result = recordRun(readingRun(id));
    expect(result.progress.attempts).toBe(1);
    expect(result.progress.passes).toBe(1);
    expect(result.progress.bestScore).toBe(96);
    expect(result.unlockedId).toBeNull();
    expect(progressStore.get().exercises[id]?.passes).toBe(1);
    expect(isUnlocked(progressStore.get(), CORE_LIBRARY[1].id)).toBe(false);
  });

  it('counts clean reading runs at the default and slower tempos', () => {
    const id = READING_LIBRARY[0].exercise.id;
    expect(DEFAULT_PRACTICE_SETTINGS.tempoScale).toBe(0.6);
    let state = applyRun(emptyProgress(), id, readingRun(id, 96, 0.6)).state;
    expect(getExerciseProgress(state, id).passes).toBe(1);
    state = applyRun(state, id, readingRun(id, 96, 0.4)).state;
    expect(getExerciseProgress(state, id).passes).toBe(2);
  });
});

describe('Strands, goals and persistence', () => {
  beforeEach(() => {
    storage.clear();
    progressStore.reload();
    practiceSettingsStore.reload();
  });

  it('exposes Pieces and Reading strands plus broader goals', () => {
    expect(STRANDS.map((strand) => strand.id)).toEqual(['pieces', 'reading']);
    const ids = PRACTICE_GOALS.map((goal) => goal.id);
    expect(ids).toEqual(
      expect.arrayContaining(['pieces', 'rhythm', 'technique', 'ear', 'theory', 'sight-reading', 'habit']),
    );
    for (const goal of PRACTICE_GOALS) {
      expect(goalInfo(goal.id)).toBe(goal);
      expect(STRANDS.some((strand) => strand.id === goal.strand)).toBe(true);
    }
  });

  it('keeps legacy practise settings loading with sensible strand defaults', () => {
    const legacy = normalizePracticeSettings({
      exerciseId: 'step-by-step',
      mode: 'wait',
      hands: 'both',
      tempoScale: 0.6,
      loop: false,
      fromBar: 0,
      toBar: 0,
      click: true,
      keyboard: true,
      falling: true,
    });
    expect(legacy).not.toBeNull();
    expect(legacy?.strand).toBe('pieces');
    expect(legacy?.goal).toBeNull();
    expect(DEFAULT_PRACTICE_SETTINGS.strand).toBe('pieces');

    const readingId = READING_LIBRARY[0].exercise.id;
    const reading = normalizePracticeSettings({
      ...legacy,
      exerciseId: readingId,
      strand: 'reading',
      goal: 'sight-reading',
    });
    expect(reading?.strand).toBe('reading');
    expect(reading?.goal).toBe('sight-reading');
    expect(reading?.toBar).toBe(0);

    // Unknown values fall back instead of rejecting the settings.
    const bad = normalizePracticeSettings({ ...legacy, strand: 'nonsense', goal: 'nonsense' });
    expect(bad?.strand).toBe('pieces');
    expect(bad?.goal).toBeNull();
  });

  it('persists strand, goal and reading progress through backup round-trip', async () => {
    const drill = READING_LIBRARY[0].exercise;
    recordRun(readingRun(drill.id, 94));
    updatePracticeSettings({
      exerciseId: drill.id,
      strand: 'reading',
      goal: 'sight-reading',
      tempoScale: 0.75,
    });
    expect(practiceSettingsStore.get().strand).toBe('reading');
    expect(practiceSettingsStore.get().goal).toBe('sight-reading');

    const backup = await buildBackup(new Date('2026-12-29T10:00:00.000Z'));
    expect(BACKUP_KEYS).toContain(PROGRESS_KEY);
    expect(backup.data['tandem.practice.v1']).toMatchObject({
      exerciseId: drill.id,
      strand: 'reading',
      goal: 'sight-reading',
    });

    storage.clear();
    progressStore.reload();
    practiceSettingsStore.reload();
    await importBackup(JSON.stringify(backup));
    expect(practiceSettingsStore.get().exerciseId).toBe(drill.id);
    expect(practiceSettingsStore.get().strand).toBe('reading');
    expect(practiceSettingsStore.get().goal).toBe('sight-reading');
    expect(progressStore.get().exercises[drill.id]?.bestScore).toBe(94);
    expect(normalizeProgress(JSON.parse(storage.getItem(PROGRESS_KEY) as string))).not.toBeNull();
  });

  it('still restores old v1 backups without strand, goal or reading progress', async () => {
    const legacyBackup = {
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-28T21:00:00.000Z',
      data: {
        'tandem.progress.v1': { version: 1, exercises: {}, sessions: [] },
        'tandem.practice.v1': {
          exerciseId: 'step-by-step',
          mode: 'wait',
          hands: 'both',
          tempoScale: 0.6,
          loop: false,
          fromBar: 0,
          toBar: 0,
          click: true,
          keyboard: true,
          falling: true,
        },
      },
    };
    const result = await importBackup(JSON.stringify(legacyBackup));
    expect(result.keys).toHaveLength(2);
    expect(practiceSettingsStore.get().strand).toBe('pieces');
    expect(practiceSettingsStore.get().goal).toBeNull();
    expect(progressStore.get().exercises).toEqual({});
  });
});
