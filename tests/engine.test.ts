import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseExercise, type Exercise } from '../src/music/exercises';
import { ExerciseEngine, type PracticeConfig, type TargetState } from '../src/practice/engine';
import { COUNT_IN_LEAD_MS } from '../src/practice/engineCore';
import { practiceInput } from '../src/practice/input';

function exerciseFrom(notes: Record<string, unknown>[], extra: Record<string, unknown> = {}): Exercise {
  return parseExercise({
    id: 'engine-test',
    track: 'core',
    unit: 1,
    order: 1,
    title: 'Engine Test',
    subtitle: 's',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 120,
    source: 'Original',
    tip: 't',
    notes,
    ...extra,
  });
}

// Two bars: bar 0 has a two-note chord on beat 0; bar 1 has two single notes.
const twoBar = exerciseFrom([
  { hand: 'right', pitch: 'C4', beat: 0, duration: 1 },
  { hand: 'right', pitch: 'E4', beat: 0, duration: 1 },
  { hand: 'right', pitch: 'D4', beat: 4, duration: 1 },
  { hand: 'right', pitch: 'F4', beat: 5, duration: 1 },
]);

function engineFor(config: Partial<PracticeConfig> = {}): ExerciseEngine {
  return new ExerciseEngine(twoBar, {
    mode: 'wait',
    hands: 'both',
    tempoScale: 1,
    loop: false,
    fromBar: 0,
    toBar: 1,
    click: false,
    accompany: false,
    ...config,
  });
}

beforeEach(() => {
  // Node has no frames; the engine's wait/timed loop can be driven by tick().
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('step-through mode', () => {
  it('walks groups with step(±1), clamps at both ends, and never records a run', async () => {
    const engine = engineFor({ mode: 'step' });
    expect(engine.getSnapshot().config.loop).toBe(false);

    await engine.start();
    let snap = engine.getSnapshot();
    expect(snap.phase).toBe('playing');
    expect(snap.config.mode).toBe('step');
    expect(snap.activeGroup).toBe(0);
    expect(snap.run).toBeNull();
    expect(snap.targets.every((target) => target.status === 'pending')).toBe(true);

    engine.step(1);
    snap = engine.getSnapshot();
    expect(snap.activeGroup).toBe(1);
    // Earlier groups count as visited; the current group and later stay open.
    expect(snap.targets.filter((target) => target.group === 0).every((target) => target.status === 'hit')).toBe(true);
    expect(snap.targets.filter((target) => target.group >= 1).every((target) => target.status === 'pending')).toBe(true);

    engine.step(1);
    engine.step(1); // already at the last group (index 2)
    expect(engine.getSnapshot().activeGroup).toBe(2);

    engine.step(-1);
    snap = engine.getSnapshot();
    expect(snap.activeGroup).toBe(1);
    expect(snap.targets.filter((target) => target.group === 0).every((target) => target.status === 'hit')).toBe(true);
    expect(snap.targets.filter((target) => target.group >= 1).every((target) => target.status === 'pending')).toBe(true);

    engine.step(-1);
    engine.step(-1); // clamped at the first group
    expect(engine.getSnapshot().activeGroup).toBe(0);
    expect(engine.getSnapshot().targets.every((target) => target.status === 'pending')).toBe(true);

    // Played keys are ignored: no hits, misses, strays or feedback.
    engine.noteOn(60);
    engine.noteOn(61);
    snap = engine.getSnapshot();
    expect(snap.targets.every((target) => target.status === 'pending')).toBe(true);
    expect(snap.live.strays).toEqual({ left: 0, right: 0, none: 0 });
    expect(snap.feedback).toBeNull();

    // No clock: ticking far into the future neither misses nor finishes.
    engine.tick(performance.now() + 60_000);
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('playing');
    expect(snap.run).toBeNull();

    // Stop is silent: back to idle with no run, no pass and no complete phase.
    engine.stop();
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('idle');
    expect(snap.run).toBeNull();
    expect(snap.lastPass).toBeNull();
    expect(snap.activeGroup).toBe(-1);
  });

  it('ignores step() in wait/timed modes and when idle', async () => {
    const idle = engineFor({ mode: 'step' });
    idle.step(1);
    expect(idle.getSnapshot().activeGroup).toBe(-1);

    const wait = engineFor({ mode: 'wait' });
    await wait.start();
    wait.step(1);
    expect(wait.getSnapshot().activeGroup).toBe(0);
    wait.stop();
  });

  it('forces loop off and reading to timed mode', () => {
    const looping = engineFor({ mode: 'step', loop: true });
    expect(looping.getSnapshot().config).toMatchObject({ mode: 'step', loop: false });

    const reading = engineFor({ mode: 'step', loop: true, reading: true });
    expect(reading.getSnapshot().config).toMatchObject({ mode: 'timed', loop: false, reading: true });
  });
});

describe('accompaniment guards', () => {
  it('is forced off with both hands and in reading runs', () => {
    expect(engineFor({ hands: 'both', accompany: true }).getSnapshot().config.accompany).toBe(false);
    expect(engineFor({ hands: 'left', accompany: true }).getSnapshot().config.accompany).toBe(true);
    expect(engineFor({ hands: 'left', accompany: true, reading: true }).getSnapshot().config.accompany).toBe(false);
  });

  it('can be toggled live without changing the phase', async () => {
    const engine = engineFor({ hands: 'right', accompany: false });
    await engine.start();
    engine.setAccompany(true);
    expect(engine.getSnapshot().config.accompany).toBe(true);
    expect(engine.getSnapshot().phase).toBe('playing');
    engine.setAccompany(false);
    expect(engine.getSnapshot().config.accompany).toBe(false);
    engine.stop();
  });
});

describe('bar-by-bar results', () => {
  it('records per-bar hits for a clean wait-mode run', async () => {
    const engine = engineFor({ mode: 'wait' });
    await engine.start();
    engine.noteOn(60);
    engine.noteOn(64);
    engine.tick(performance.now() + 1000);
    engine.noteOn(62);
    engine.tick(performance.now() + 1000);
    engine.noteOn(65);

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('complete');
    const run = snap.run;
    expect(run).not.toBeNull();
    expect(run?.clean).toBe(true);
    const bars = run?.passes[0].bars ?? [];
    expect(bars.map((entry) => entry.bar)).toEqual([0, 1]);
    expect(bars[0]).toMatchObject({ expected: 2, hits: 2, missed: 0, strays: 0, overall: 100 });
    expect(bars[1]).toMatchObject({ expected: 2, hits: 2, missed: 0, strays: 0, overall: 100 });
  });

  it('attributes unplayed notes to their bar when a run is stopped early', async () => {
    const engine = engineFor({ mode: 'wait' });
    await engine.start();
    engine.noteOn(60);
    engine.noteOn(64);
    engine.tick(performance.now() + 1000); // settle → bar 1 is current, nothing played
    engine.stop();

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('complete');
    const run = snap.run;
    expect(run).not.toBeNull();
    expect(run?.clean).toBe(false);
    const bars = run?.passes[0].bars ?? [];
    expect(bars).toHaveLength(2);
    expect(bars[0]).toMatchObject({ bar: 0, expected: 2, hits: 2, missed: 0, overall: 100 });
    expect(bars[1]).toMatchObject({ bar: 1, expected: 2, hits: 0, missed: 2, strays: 0, overall: 0 });
    expect(bars[1].missedNotes.map((note) => note.name)).toEqual(['D4', 'F4']);
  });
});

describe('odd-metre count-in timing', () => {
  it('uses one bar of denominator beats for 5/8 count-in', async () => {
    const fiveEight = exerciseFrom(
      [
        { hand: 'right', pitch: 'C4', beat: 0, duration: 0.5 },
        { hand: 'right', pitch: 'D4', beat: 0.5, duration: 0.5 },
        { hand: 'right', pitch: 'E4', beat: 1, duration: 0.5 },
        { hand: 'right', pitch: 'F4', beat: 1.5, duration: 0.5 },
        { hand: 'right', pitch: 'G4', beat: 2, duration: 0.5 },
      ],
      { timeSignature: [5, 8] },
    );
    const engine = new ExerciseEngine(fiveEight, {
      mode: 'timed',
      hands: 'both',
      tempoScale: 1,
      loop: false,
      fromBar: 0,
      toBar: 0,
      click: true,
      accompany: false,
    });
    // Freeze the clock so the count-in plan is asserted exactly rather than
    // through wall-clock tolerances.
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    try {
      await engine.start();
      const snap = engine.getSnapshot();
      expect(snap.countInBeats).toBe(5);
      const { anchorTime, beatMs } = engine.getAnchor();
      // 2.5 quarter-note beats (plus the short lead), not a rounded 3.
      expect(anchorTime).toBe(1000 + COUNT_IN_LEAD_MS + 2.5 * beatMs);
      expect(anchorTime).toBeGreaterThan(1000 + 2.5 * beatMs);
      engine.stop();
    } finally {
      now.mockRestore();
    }
  });
});

describe('code review regressions: timing, wait pauses and tempo', () => {
  it('accepts a slightly early first note during the timed count-in', async () => {
    const engine = engineFor({ mode: 'timed', loop: false });
    await engine.start();
    expect(engine.getSnapshot().phase).toBe('countin');
    const { anchorTime } = engine.getAnchor();
    expect(anchorTime).toBeGreaterThan(performance.now());

    engine.noteOn(60, anchorTime - 50);

    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('countin');
    expect(snap.targets.find((target) => target.midi === 60)?.status).toBe('hit');
    expect(snap.targets.find((target) => target.midi === 60)?.credit).toBeGreaterThan(0);
    expect(snap.live.strays).toEqual({ left: 0, right: 0, none: 0 });
    engine.stop();
  });

  it('accepts an early first note in the gap between timed loop passes', async () => {
    const engine = engineFor({ mode: 'timed', loop: true });
    await engine.start();
    const { anchorTime, beatMs } = engine.getAnchor();
    engine.tick(anchorTime + 5);
    engine.noteOn(60, anchorTime);
    engine.noteOn(64, anchorTime);
    engine.noteOn(62, anchorTime + 4 * beatMs);
    engine.noteOn(65, anchorTime + 5 * beatMs);

    const finishTick = anchorTime + 8 * beatMs + 141;
    engine.tick(finishTick);
    let snap = engine.getSnapshot();
    expect(snap.phase).toBe('settle');
    expect(snap.pass).toBe(2);

    const nextAnchor = finishTick + 1000;
    engine.noteOn(60, nextAnchor - 50);
    engine.tick(nextAnchor + 10);
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('playing');
    expect(snap.pass).toBe(2);
    expect(snap.targets.find((target) => target.midi === 60)?.status).toBe('hit');
    expect(snap.targets.find((target) => target.midi === 64)?.status).toBe('pending');
    expect(snap.live.strays).toEqual({ left: 0, right: 0, none: 0 });
    engine.stop();
  });

  it('moves the next timed loop pass forward when paused during the gap', async () => {
    const engine = engineFor({ mode: 'timed', loop: true });
    await engine.start();
    const { anchorTime, beatMs } = engine.getAnchor();
    engine.tick(anchorTime + 5);
    engine.noteOn(60, anchorTime);
    engine.noteOn(64, anchorTime);
    engine.noteOn(62, anchorTime + 4 * beatMs);
    engine.noteOn(65, anchorTime + 5 * beatMs);

    const finishTick = anchorTime + 8 * beatMs + 141;
    engine.tick(finishTick);
    expect(engine.getSnapshot().phase).toBe('settle');
    const settledNextAnchor = finishTick + 1000;

    const nowSpy = vi.spyOn(performance, 'now');
    try {
      nowSpy.mockReturnValue(finishTick + 100);
      engine.pause();
      nowSpy.mockReturnValue(finishTick + 5100);
      engine.resume();
    } finally {
      nowSpy.mockRestore();
    }

    // The pause was 5 seconds, so the next pass must start 5 seconds later.
    const nextAnchor = settledNextAnchor + 5000;
    engine.noteOn(60, nextAnchor);
    engine.tick(nextAnchor + 10);
    const snap = engine.getSnapshot();
    expect(snap.phase).toBe('playing');
    expect(snap.pass).toBe(2);
    expect(snap.targets.find((target) => target.midi === 60)?.status).toBe('hit');
    expect(snap.targets.find((target) => target.midi === 64)?.status).toBe('pending');
    expect(snap.live.strays).toEqual({ left: 0, right: 0, none: 0 });
    engine.stop();
  });

  it('keeps the wait-mode pause after a group but scores quick next-group notes', async () => {
    const engine = engineFor({ mode: 'wait' });
    await engine.start();
    engine.noteOn(60);
    engine.noteOn(64);
    let snap = engine.getSnapshot();
    expect(snap.phase).toBe('settle');

    // The next group is played immediately, before the visual pause ends.
    engine.noteOn(62);
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('settle');
    expect(snap.targets.find((target) => target.midi === 62)?.status).toBe('hit');

    const settleTick = performance.now() + 300;
    engine.tick(settleTick);
    snap = engine.getSnapshot();
    // Group 1 is already complete, so its own pause starts without skipping it.
    expect(snap.activeGroup).toBe(1);
    expect(snap.phase).toBe('settle');
    engine.tick(settleTick + 300);
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('playing');
    expect(snap.activeGroup).toBe(2);
    expect(snap.targets.find((target) => target.midi === 65)?.status).toBe('pending');

    engine.noteOn(65);
    snap = engine.getSnapshot();
    expect(snap.phase).toBe('complete');
    expect(snap.run?.clean).toBe(true);
    expect(snap.run?.passes[0].missed).toBe(0);
  });

  it('scores notes with the supplied timestamp instead of processing time', async () => {
    const engine = engineFor({ mode: 'timed' });
    await engine.start();
    const { anchorTime } = engine.getAnchor();
    engine.tick(anchorTime + 10);
    expect(performance.now()).toBeLessThan(anchorTime - 100);

    engine.noteOn(60, anchorTime);

    const snap = engine.getSnapshot();
    expect(snap.targets.find((target) => target.midi === 60)?.status).toBe('hit');
    expect(snap.targets.find((target) => target.midi === 64)?.status).toBe('pending');
  });

  it('records the slowest tempo used during a run', async () => {
    const engine = engineFor({ mode: 'wait', tempoScale: 0.8 });
    await engine.start();
    engine.setTempoScale(0.5);
    engine.setTempoScale(1);
    engine.noteOn(60);
    engine.noteOn(64);
    engine.tick(performance.now() + 1000);
    engine.noteOn(62);
    engine.tick(performance.now() + 1000);
    engine.noteOn(65);

    const run = engine.getSnapshot().run;
    expect(run).not.toBeNull();
    expect(run?.tempoScale).toBe(0.5);
    expect(run?.fromBar).toBe(0);
    expect(run?.toBar).toBe(1);
  });
});

describe('practise input timestamp forwarding', () => {
  it('passes the MIDI timestamp through to listeners and defaults when omitted', () => {
    const seen: Array<[number, number | undefined]> = [];
    const unsubscribe = practiceInput.subscribe((midi, at) => seen.push([midi, at]));
    try {
      practiceInput.emit(60, 1234.5);
      practiceInput.emit(64);
    } finally {
      unsubscribe();
    }
    expect(seen).toEqual([
      [60, 1234.5],
      [64, undefined],
    ]);
  });
});


describe('batched target updates', () => {
  it('marks many missed targets in one array pass instead of one pass per note', async () => {
    class CountingEngine extends ExerciseEngine {
      patchSizes: number[] = [];
      protected applyTargetPatches(patches: ReadonlyMap<string, Partial<TargetState>>): void {
        this.patchSizes.push(patches.size);
        super.applyTargetPatches(patches);
      }
    }
    const exercise = exerciseFrom(
      Array.from({ length: 8 }, (_, index) => ({
        hand: 'right',
        pitch: 'C4',
        beat: index,
        duration: 0.5,
      })),
    );
    const engine = new CountingEngine(exercise, {
      mode: 'timed',
      hands: 'right',
      tempoScale: 1,
      loop: false,
      fromBar: 0,
      toBar: 1,
      click: false,
      accompany: false,
    });
    await engine.start();
    const { anchorTime, beatMs } = engine.getAnchor();
    // All eight targets are past their good window in one frame, before the
    // pass end settles the run.
    engine.tick(anchorTime + 7.5 * beatMs + 1);

    const snap = engine.getSnapshot();
    expect(snap.targets.filter((target) => target.status === 'missed')).toHaveLength(8);
    expect(engine.patchSizes.some((size) => size >= 8)).toBe(true);
    expect(engine.patchSizes).toHaveLength(1);
    engine.stop();
  });
});
