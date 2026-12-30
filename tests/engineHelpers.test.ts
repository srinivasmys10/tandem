import { describe, expect, it } from 'vitest';
import type { RegionGroup } from '../src/music/exercises';
import {
  buildRunSummary,
  countInPlan,
  findTimedTarget,
  findWaitTarget,
  loopGapMs,
  nearestRhythmGroup,
} from '../src/practice/engineMatching';
import type { PassSummary, TargetState } from '../src/practice/types';

function target(patch: Partial<TargetState> = {}): TargetState {
  return {
    id: '0:right:60',
    hand: 'right',
    midi: 60,
    name: 'C4',
    beat: 0,
    duration: 1,
    group: 0,
    status: 'pending',
    grade: null,
    credit: 0,
    ...patch,
  };
}

function pass(overall: number, clean: boolean, passNumber: number): PassSummary {
  return {
    pass: passNumber,
    overall,
    left: null,
    right: overall,
    expected: { left: 0, right: 1 },
    hits: { left: 0, right: 1 },
    strays: { left: 0, right: 0, none: 0 },
    perfect: 0,
    good: 0,
    missed: 0,
    bars: [],
    clean,
  };
}

function group(beat: number, midi = 60): RegionGroup {
  return {
    beat,
    notes: [
      {
        hand: 'right',
        midi,
        name: 'C4',
        letter: 0,
        accidental: 0,
        octave: 4,
        diatonic: 30,
        beat,
        duration: 1,
      },
    ],
  };
}

describe('extracted engine helpers', () => {
  it('picks the closest pending pitch inside its window', () => {
    const targets = [
      target({ id: 'early', beat: 0 }),
      target({ id: 'close', beat: 1 }),
      target({ id: 'done', beat: 1, status: 'hit' }),
    ];
    const match = findTimedTarget(
      targets,
      60,
      1020,
      (beat) => beat * 1000,
      () => ({ good: 200, perfect: 60 }),
    );
    expect(match?.target.id).toBe('close');
    expect(match?.absDelta).toBe(20);
    expect(match?.window.perfect).toBe(60);
  });

  it('returns null when every matching target is outside its good window', () => {
    const match = findTimedTarget(
      [target()],
      60,
      1500,
      (beat) => beat * 1000,
      () => ({ good: 200, perfect: 60 }),
    );
    expect(match).toBeNull();
  });

  it('finds the nearest rhythm group regardless of pitch', () => {
    const groups = [group(0, 60), group(1, 64), group(2, 67)];
    const nearest = nearestRhythmGroup(groups, 1880, (beat) => beat * 1000);
    expect(nearest.groupIndex).toBe(2);
    expect(nearest.distance).toBe(120);
  });

  it('finds only pending wait-mode targets matching the pitch', () => {
    const groups = [group(0, 60)];
    expect(findWaitTarget(groups, 0, 62, [target()])).toBeUndefined();
    expect(findWaitTarget(groups, 0, 60, [target({ status: 'hit' })])).toBeUndefined();
    const pending = target();
    expect(findWaitTarget(groups, 0, 60, [pending])).toBe(pending);
  });

  it('plans odd-metre count-in clicks on denominator beats', () => {
    const plan = countInPlan({ barBeats: 2.5, clickStep: 0.5, beatMs: 500, now: 1000, leadMs: 140 });
    expect(plan.countInBeats).toBe(5);
    expect(plan.nextClickBeat).toBe(-5);
    expect(plan.anchorTime).toBe(1000 + 140 + 5 * 0.5 * 500);
  });

  it('builds a run summary with best pass and clean flags', () => {
    const passes = [pass(80, false, 1), pass(95, true, 2), pass(92, true, 3)];
    const run = buildRunSummary({
      exerciseId: 'ex',
      mode: 'wait',
      hands: 'both',
      tempoScale: 0.8,
      fromBar: 0,
      toBar: 1,
      startedAt: 10,
      endedAt: 20,
      durationMs: 9000,
      passes,
      reading: false,
    });
    expect(run.best.pass).toBe(2);
    expect(run.cleanPasses).toBe(2);
    expect(run.clean).toBe(false);
    expect(run.passes).toHaveLength(3);
  });

  it('uses a fixed wait-mode loop gap and clamps timed gaps', () => {
    expect(loopGapMs('wait', 500)).toBe(900);
    expect(loopGapMs('timed', 100)).toBe(700);
    expect(loopGapMs('timed', 500)).toBe(1000);
    expect(loopGapMs('timed', 5000)).toBe(1600);
  });
});
