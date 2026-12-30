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

const { CORE_LIBRARY, getExercise } = await import('../src/music/exercises');
const {
  DAY_MS,
  MAX_RUN_HISTORY,
  REVIEW_INTERVALS_DAYS,
  applyRun,
  clearExerciseProgress,
  emptyProgress,
  getExerciseProgress,
  getExerciseRuns,
  normalizeProgress,
  progressStore,
  recordRun,
} = await import('../src/state/progress');
const { barHeatForExercise, heatLevel, recentRuns } = await import('../src/practice/history');
import type { RunSummary } from '../src/practice/engine';
import type { RunRecord } from '../src/state/progress';

const exercise = getExercise(CORE_LIBRARY[0].id)!;

function makeRun(
  id: string,
  options: {
    at?: number;
    mode?: RunSummary['mode'];
    overall?: number;
    clean?: boolean;
    tempoScale?: number;
    barPasses?: [number, number][][];
    hands?: RunSummary['hands'];
    fromBar?: number;
    toBar?: number;
  } = {},
): RunSummary {
  const barPasses = options.barPasses ?? [[[0, 100]]];
  const passes = barPasses.map((bars, index) => {
    const overall = options.overall ?? bars[0]?.[1] ?? 100;
    return {
      pass: index + 1,
      overall,
      left: overall,
      right: overall,
      expected: { left: 1, right: 0 },
      hits: { left: 1, right: 0 },
      strays: { left: 0, right: 0, none: 0 },
      perfect: 1,
      good: 0,
      missed: 0,
      clean: overall >= 90,
      bars: bars.map(([bar, score]) => ({ bar, overall: score })),
    } as unknown as RunSummary['passes'][number];
  });
  const best = passes[passes.length - 1] ?? passes[0];
  const overall = options.overall ?? best.overall;
  return {
    exerciseId: id,
    mode: options.mode ?? 'wait',
    hands: options.hands ?? 'left',
    tempoScale: options.tempoScale ?? 0.8,
    ...(options.fromBar !== undefined ? { fromBar: options.fromBar } : {}),
    ...(options.toBar !== undefined ? { toBar: options.toBar } : {}),
    startedAt: (options.at ?? 1_700_000_000_000) - 5_000,
    endedAt: options.at ?? 1_700_000_000_000,
    durationMs: 5_000,
    passes,
    best,
    cleanPasses: passes.filter((pass) => pass.clean).length,
    clean: options.clean ?? overall >= 90,
    reading: false,
  } as RunSummary;
}

function heatRecord(bar: number, score: number, at: number): RunRecord {
  return {
    at,
    mode: 'wait',
    hands: 'left',
    tempo: 0.8,
    overall: score,
    clean: score >= 90,
    passes: 1,
    cleanPasses: score >= 90 ? 1 : 0,
    reading: false,
    bars: [[bar, score]],
  };
}

beforeEach(() => {
  storage.clear();
  storage.failWrites = false;
  progressStore.reload();
});

describe('heat levels and bar heatmap', () => {
  it('uses clean ≥ 90, shaky 70–89 and weak < 70', () => {
    expect(heatLevel(100)).toBe('clean');
    expect(heatLevel(90)).toBe('clean');
    expect(heatLevel(89.9)).toBe('shaky');
    expect(heatLevel(70)).toBe('shaky');
    expect(heatLevel(69.9)).toBe('weak');
    expect(heatLevel(0)).toBe('weak');
  });

  it('averages each bar over the last ten runs and skips untouched or invalid bars', () => {
    // Twelve runs on bar 0: the oldest two score 0 and must fall outside the
    // ten-run window, leaving an average of 10.
    const runs: RunRecord[] = [];
    for (let index = 0; index < 12; index += 1) {
      runs.push(heatRecord(0, index < 2 ? 0 : 10, index));
    }
    const heat = barHeatForExercise(runs, exercise, 10);
    expect(heat.get(0)).toEqual({ bar: 0, score: 10, level: 'weak', runs: 10 });
    expect(heat.has(1)).toBe(false);

    // Only valid bars and finite scores inside the piece count; duplicates in
    // one record are averaged together.
    const odd = barHeatForExercise(
      [
        {
          ...heatRecord(1, 40, 100),
          bars: [
            [1, 40],
            [1, 60],
          ],
        },
        {
          ...heatRecord(1, 0, 101),
          bars: [
            [1, Number.NaN],
            [-1, 100],
            [exercise.barCount, 100],
          ],
        },
      ],
      exercise,
      10,
    );
    expect(odd.get(1)).toEqual({ bar: 1, score: 50, level: 'weak', runs: 2 });
    expect(odd.size).toBe(1);
  });

  it('classifies averaged bars using the same thresholds', () => {
    const runs = [
      { ...heatRecord(0, 92, 1), bars: [[0, 95]] as [number, number][] },
      { ...heatRecord(0, 80, 2), bars: [[0, 85]] as [number, number][] },
      { ...heatRecord(1, 60, 3), bars: [[1, 60]] as [number, number][] },
      { ...heatRecord(2, 95, 4), bars: [[2, 95]] as [number, number][] },
    ];
    const heat = barHeatForExercise(runs, exercise);
    expect(heat.get(0)).toMatchObject({ level: 'clean', score: 90, runs: 2 });
    expect(heat.get(1)).toMatchObject({ level: 'weak', score: 60, runs: 1 });
    expect(heat.get(2)).toMatchObject({ level: 'clean', score: 95, runs: 1 });
  });
});

describe('run history recording', () => {
  it('stores a compact run record with the minimum per-bar score across passes', () => {
    const run = makeRun(exercise.id, {
      at: 1_700_000_000_000,
      overall: 95,
      clean: true,
      tempoScale: 0.85,
      barPasses: [
        [
          [0, 100],
          [1, 80],
        ],
        [
          [0, 85],
          [1, 90],
        ],
      ],
    });
    const { state } = applyRun(emptyProgress(), exercise.id, run);
    const records = getExerciseRuns(state, exercise.id);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      at: 1_700_000_000_000,
      mode: 'wait',
      hands: 'left',
      tempo: 0.85,
      overall: 95,
      clean: true,
      passes: 2,
      cleanPasses: 2,
      reading: false,
      bars: [
        [0, 85],
        [1, 80],
      ],
    });
    // Bar 0 is shaky (85), bar 1 weak (80).
    const heat = barHeatForExercise(records, exercise);
    expect(heat.get(0)?.level).toBe('shaky');
    expect(heat.get(1)?.level).toBe('shaky');
  });

  it('caps history at ten runs per exercise, keeping the newest', () => {
    let state = emptyProgress();
    for (let index = 0; index < 12; index += 1) {
      const run = makeRun(exercise.id, { at: 1_000 + index, barPasses: [[[0, index * 5]]] });
      state = applyRun(state, exercise.id, run).state;
    }
    const records = getExerciseRuns(state, exercise.id);
    expect(records).toHaveLength(MAX_RUN_HISTORY);
    expect(records.map((record) => record.at)).toEqual([1002, 1003, 1004, 1005, 1006, 1007, 1008, 1009, 1010, 1011]);
    expect(recordRun(makeRun(exercise.id, { at: 2_000 })).progress.attempts).toBe(1);
  });

  it('never records a run or changes progress in step mode', () => {
    const before = emptyProgress();
    const stepRun = makeRun(exercise.id, { mode: 'step', overall: 100, clean: true });
    const result = applyRun(before, exercise.id, stepRun, 5_000);
    expect(result.state).toBe(before);
    expect(result.becameMastered).toBe(false);
    expect(result.unlockedId).toBeNull();
    expect(Object.keys(result.state.exercises)).toHaveLength(0);
    expect(result.state.runs).toEqual({});
  });

  it('drops run history when exercise progress is cleared', async () => {
    const state = applyRun(emptyProgress(), exercise.id, makeRun(exercise.id)).state;
    expect(getExerciseRuns(state, exercise.id)).toHaveLength(1);
    progressStore.set(state);
    await clearExerciseProgress(exercise.id);
    expect(getExerciseRuns(progressStore.get(), exercise.id)).toHaveLength(0);
    expect(getExerciseProgress(progressStore.get(), exercise.id).attempts).toBe(0);
  });

  it('keeps the run in memory when storage is full', () => {
    storage.failWrites = true;
    expect(() => recordRun(makeRun(exercise.id, { at: 7_000 }))).not.toThrow();
    expect(getExerciseRuns(progressStore.get(), exercise.id)).toHaveLength(1);
    expect(progressStore.get().exercises[exercise.id]?.attempts).toBe(1);
  });

  it('loads old progress without runs and rejects damaged run entries', () => {
    const legacy = normalizeProgress({ version: 1, exercises: {}, sessions: [] });
    expect(legacy).not.toBeNull();
    expect(legacy?.runs).toEqual({});

    expect(normalizeProgress({ version: 1, exercises: {}, sessions: [], runs: 'bad' })).toBeNull();

    const validRecord = {
      at: 1_000,
      mode: 'wait',
      hands: 'both',
      tempo: 0.75,
      overall: 92,
      clean: true,
      passes: 1,
      cleanPasses: 1,
      reading: false,
      bars: [[0, 92]],
    };
    const parsed = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [],
      runs: { [exercise.id]: [validRecord] },
    });
    expect(parsed?.runs?.[exercise.id]).toHaveLength(1);
    expect(parsed?.runs?.[exercise.id]?.[0].tempo).toBe(0.75);

    const badMode = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [],
      runs: { [exercise.id]: [{ ...validRecord, mode: 'nonsense' }] },
    });
    expect(badMode).toBeNull();
    const clamped = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [],
      runs: { [exercise.id]: [{ ...validRecord, bars: [[0, 150]] }] },
    });
    expect(clamped?.runs?.[exercise.id]?.[0].bars).toEqual([[0, 100]]);
    const badBar = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [],
      runs: { [exercise.id]: [{ ...validRecord, bars: [[0, 'bad']] }] },
    });
    expect(badBar).toBeNull();
    const badRunsValue = normalizeProgress({
      version: 1,
      exercises: {},
      sessions: [],
      runs: { [exercise.id]: 'nope' },
    });
    expect(badRunsValue).toBeNull();
  });
});

describe('recentRuns', () => {
  it('merges exercises, sorts newest first and honours the limit', () => {
    const runs = {
      a: [
        { ...heatRecord(0, 80, 100) },
        { ...heatRecord(0, 80, 300) },
      ],
      b: [{ ...heatRecord(0, 90, 200) }],
    };
    const recent = recentRuns(runs, 2);
    expect(recent.map((entry) => [entry.exerciseId, entry.run.at])).toEqual([
      ['a', 300],
      ['b', 200],
    ]);
    expect(recentRuns(undefined)).toEqual([]);
  });
});

describe('code review regressions: mastery range and review schedule', () => {
  const BASE = 1_700_000_000_000;
  const fullRange = () => ({ fromBar: 0, toBar: exercise.barCount - 1 });
  const barPasses = (passes: number): [number, number][][] =>
    Array.from({ length: passes }, () => [
      [0, 100],
      [1, 100],
    ]);

  it('never masters or advances review from a short bar range', () => {
    let state = emptyProgress();
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = applyRun(
        state,
        exercise.id,
        makeRun(exercise.id, {
          at: BASE + attempt * 60_000,
          overall: 100,
          clean: true,
          fromBar: 0,
          toBar: 0,
          barPasses: barPasses(2),
        }),
      );
      state = result.state;
      expect(result.becameMastered).toBe(false);
      expect(result.unlockedId).toBeNull();
    }
    const progress = getExerciseProgress(state, exercise.id);
    expect(progress.passes).toBe(0);
    expect(progress.attempts).toBe(3);
    expect(progress.reviewDueAt).toBeNull();
    // History still records the short-range practise.
    expect(getExerciseRuns(state, exercise.id)).toHaveLength(3);
  });

  it('does not master from a full-length run below the mastery tempo', () => {
    const slow = applyRun(
      emptyProgress(),
      exercise.id,
      makeRun(exercise.id, {
        at: BASE,
        hands: 'both',
        overall: 100,
        clean: true,
        tempoScale: 0.59,
        barPasses: barPasses(2),
        ...fullRange(),
      }),
    );
    expect(slow.becameMastered).toBe(false);
    expect(getExerciseProgress(slow.state, exercise.id).passes).toBe(0);
    expect(getExerciseProgress(slow.state, exercise.id).attempts).toBe(1);
    expect(getExerciseRuns(slow.state, exercise.id)).toHaveLength(1);

    // Playing the same piece at the mastery tempo earns the passes.
    const faster = applyRun(
      slow.state,
      exercise.id,
      makeRun(exercise.id, {
        at: BASE + 60_000,
        hands: 'both',
        overall: 100,
        clean: true,
        tempoScale: 0.6,
        barPasses: barPasses(2),
        ...fullRange(),
      }),
    );
    expect(faster.becameMastered).toBe(true);
    expect(getExerciseProgress(faster.state, exercise.id).passes).toBe(2);
  });

  it('still counts a full-length one-hand run toward mastery', () => {
    const first = applyRun(
      emptyProgress(),
      exercise.id,
      makeRun(exercise.id, {
        at: BASE,
        hands: 'right',
        overall: 96,
        clean: true,
        barPasses: barPasses(2),
        ...fullRange(),
      }),
    );
    expect(first.becameMastered).toBe(true);
    expect(getExerciseProgress(first.state, exercise.id).passes).toBe(2);
    expect(getExerciseProgress(first.state, exercise.id).reviewDueAt).toBe(BASE + DAY_MS);
  });

  it('advances the review schedule at most once per day across loop passes', () => {
    const mastery = applyRun(
      emptyProgress(),
      exercise.id,
      makeRun(exercise.id, {
        at: BASE,
        overall: 100,
        clean: true,
        barPasses: barPasses(2),
        ...fullRange(),
      }),
    );
    expect(mastery.becameMastered).toBe(true);

    // Several clean loop passes in the same sitting do not stack stages.
    const sameDay = applyRun(
      mastery.state,
      exercise.id,
      makeRun(exercise.id, {
        at: BASE + 2 * 60 * 60 * 1000,
        overall: 96,
        clean: true,
        barPasses: barPasses(3),
        ...fullRange(),
      }),
    );
    const sameDayProgress = getExerciseProgress(sameDay.state, exercise.id);
    expect(sameDayProgress.reviewStage).toBe(0);
    expect(sameDayProgress.reviewDueAt).toBe(BASE + DAY_MS);
    expect(sameDayProgress.lastReviewAdvanceAt).toBe(BASE);
    expect(sameDayProgress.passes).toBe(5);

    // A clean pass on a later day advances exactly one stage.
    const nextDayAt = BASE + DAY_MS;
    const nextDay = applyRun(
      sameDay.state,
      exercise.id,
      makeRun(exercise.id, {
        at: nextDayAt,
        overall: 96,
        clean: true,
        barPasses: barPasses(2),
        ...fullRange(),
      }),
    );
    const nextProgress = getExerciseProgress(nextDay.state, exercise.id);
    expect(nextProgress.reviewStage).toBe(1);
    expect(nextProgress.reviewDueAt).toBe(nextDayAt + REVIEW_INTERVALS_DAYS[1] * DAY_MS);
    expect(nextProgress.lastReviewAdvanceAt).toBe(nextDayAt);
  });
});
