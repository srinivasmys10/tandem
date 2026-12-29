import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseExercise, type Exercise } from '../src/music/exercises';
import { ExerciseEngine, type PracticeConfig } from '../src/practice/engine';
import { READING_LIBRARY, nextReadingDrillInCategory } from '../src/music/reading';
import { applyRun, emptyProgress, getExerciseProgress } from '../src/state/progress';
import type { RunSummary } from '../src/practice/engine';

// Single-line rhythm drill: one repeated pitch, groups at beats 0 and 4.
// At 120 BPM one beat is 500 ms and the good window clamps to 320 ms.
function rhythmExercise(): Exercise {
  return parseExercise({
    id: 'rhythm-tap-test',
    track: 'reading',
    unit: 0,
    order: 0,
    title: 'Rhythm Tap Test',
    subtitle: 's',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 120,
    source: 'Original',
    tip: 't',
    notes: [
      { hand: 'right', pitch: 'C5', beat: 0, duration: 1 },
      { hand: 'right', pitch: 'C5', beat: 4, duration: 1 },
    ],
  });
}

function engineFor(
  config: Partial<PracticeConfig>,
  exercise: Exercise = rhythmExercise(),
): ExerciseEngine {
  return new ExerciseEngine(exercise, {
    mode: 'timed',
    hands: 'right',
    tempoScale: 1,
    loop: false,
    fromBar: 0,
    toBar: 1,
    click: false,
    accompany: false,
    reading: true,
    ...config,
  });
}

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('rhythm-tap reading engine', () => {
  it('is only enabled for reading drills and is forced off elsewhere', () => {
    expect(engineFor({ rhythmTap: true }).getSnapshot().config.rhythmTap).toBe(true);
    expect(engineFor({ reading: false, mode: 'wait', rhythmTap: true }).getSnapshot().config.rhythmTap).toBe(
      false,
    );
    // Reading always runs as a single timed pass.
    expect(engineFor({ mode: 'wait', loop: true, rhythmTap: true }).getSnapshot().config).toMatchObject({
      mode: 'timed',
      loop: false,
      reading: true,
      rhythmTap: true,
    });
  });

  it('hits the current rhythm group from any key and scores a clean run', async () => {
    const engine = engineFor({ rhythmTap: true });
    await engine.start();
    expect(engine.getSnapshot().phase).toBe('countin');
    const anchor = engine.getAnchor();
    engine.tick(anchor.anchorTime + 5);
    expect(engine.getSnapshot().phase).toBe('playing');

    // Any pitch works: a key far from the written C5 still counts.
    engine.noteOn(60, anchor.anchorTime);
    let snap = engine.getSnapshot();
    expect(snap.targets.find((target) => target.group === 0)?.status).toBe('hit');
    expect(snap.targets.find((target) => target.group === 1)?.status).toBe('pending');

    // Space / tap() without a pitch input lands on the next group on time.
    engine.tap(anchor.anchorTime + 4 * anchor.beatMs);
    snap = engine.getSnapshot();
    expect(snap.targets.every((target) => target.status === 'hit')).toBe(true);

    // Finish the pass after the bar ends and the tail window.
    engine.tick(anchor.anchorTime + 8 * anchor.beatMs + 1_000);
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('complete');
    expect(snap.run?.reading).toBe(true);
    expect(snap.run?.clean).toBe(true);
    expect(snap.run?.best.overall).toBe(100);
  });

  it('counts taps outside the timing window (or on an already-hit group) as strays', async () => {
    const engine = engineFor({ rhythmTap: true });
    await engine.start();
    const anchor = engine.getAnchor();
    engine.tick(anchor.anchorTime + 5);

    // Halfway between groups: 500 ms from the nearest group (window is 320 ms).
    engine.tap(anchor.anchorTime + anchor.beatMs);
    let snap = engine.getSnapshot();
    expect(snap.targets.every((target) => target.status === 'pending')).toBe(true);
    expect(snap.live.strays.left + snap.live.strays.right + snap.live.strays.none).toBe(1);

    // Hit group 0 on time, then tap again with no pending targets in reach.
    engine.tap(anchor.anchorTime);
    engine.tap(anchor.anchorTime + 20);
    snap = engine.getSnapshot();
    expect(snap.targets.find((target) => target.group === 0)?.status).toBe('hit');
    expect(snap.targets.find((target) => target.group === 1)?.status).toBe('pending');
    expect(snap.live.strays.left + snap.live.strays.right + snap.live.strays.none).toBe(2);
    engine.stop();
  });

  it('ignores tap() when rhythm tap is off and keeps normal pitch scoring', async () => {
    const engine = engineFor({ rhythmTap: false });
    await engine.start();
    const anchor = engine.getAnchor();
    engine.tick(anchor.anchorTime + 5);

    // tap() is a no-op outside rhythm-tap drills.
    engine.tap(anchor.anchorTime);
    expect(engine.getSnapshot().targets.every((target) => target.status === 'pending')).toBe(true);
    expect(engine.getSnapshot().live.strays).toEqual({ left: 0, right: 0, none: 0 });

    // Wrong pitch does nothing; the written C5 (MIDI 72) hits.
    engine.noteOn(60, anchor.anchorTime);
    expect(engine.getSnapshot().targets.find((target) => target.group === 0)?.status).toBe('pending');
    engine.noteOn(72, anchor.anchorTime);
    expect(engine.getSnapshot().targets.find((target) => target.group === 0)?.status).toBe('hit');
    engine.stop();
  });
});

describe('next reading drill suggestion', () => {
  const singleLine = READING_LIBRARY.filter((drill) => drill.staff === 'single-line');
  expect(singleLine.length).toBeGreaterThan(0);
  expect(singleLine.every((drill) => drill.category === 'rhythm')).toBe(true);

  function cleanRun(id: string): RunSummary {
    const pass = {
      pass: 1,
      overall: 96,
      left: null,
      right: 96,
      expected: { left: 0, right: 2 },
      hits: { left: 0, right: 2 },
      strays: { left: 0, right: 0, none: 0 },
      perfect: 2,
      good: 0,
      missed: 0,
      bars: [],
      clean: true,
    };
    return {
      exerciseId: id,
      mode: 'timed',
      hands: 'right',
      tempoScale: 0.8,
      startedAt: 1_700_000_000_000,
      endedAt: 1_700_000_060_000,
      durationMs: 60_000,
      passes: [pass],
      best: pass,
      cleanPasses: 1,
      clean: true,
      reading: true,
    };
  }

  it('suggests another drill in the same category only after two clean reads', () => {
    const category = READING_LIBRARY.filter((drill) => drill.category === 'rhythm');
    expect(category.length).toBeGreaterThanOrEqual(2);
    const current = category[0].exercise;
    const sameCategoryIds = category.map((drill) => drill.exercise.id);
    const others = sameCategoryIds.filter((id) => id !== current.id);

    let state = emptyProgress();
    expect(nextReadingDrillInCategory(state, current.id)).toBeNull();

    state = applyRun(state, current.id, cleanRun(current.id)).state;
    expect(getExerciseProgress(state, current.id).passes).toBe(1);
    expect(nextReadingDrillInCategory(state, current.id)).toBeNull();

    state = applyRun(state, current.id, cleanRun(current.id)).state;
    expect(getExerciseProgress(state, current.id).passes).toBe(2);
    const suggestion = nextReadingDrillInCategory(state, current.id);
    expect(suggestion).not.toBeNull();
    expect(others).toContain(suggestion);

    // Once every other drill in the category is mastered it wraps to the first other drill.
    for (const id of others) {
      state = applyRun(state, id, cleanRun(id)).state;
      state = applyRun(state, id, cleanRun(id)).state;
    }
    const wrapped = nextReadingDrillInCategory(state, current.id);
    expect(wrapped).toBe(others[0]);
    expect(nextReadingDrillInCategory(state, 'missing-drill')).toBeNull();
  });
});
