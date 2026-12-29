import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseExercise, type Exercise } from '../src/music/exercises';
import { ExerciseEngine, type PracticeConfig } from '../src/practice/engine';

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
