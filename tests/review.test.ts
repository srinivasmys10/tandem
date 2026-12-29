import { describe, expect, it } from 'vitest';
import {
  CLEAN_SCORE,
  type BarResult,
  type PassSummary,
  type RunSummary,
} from '../src/practice/engine';
import { groupBarRuns, reviewBars } from '../src/practice/review';

function bar(number: number, patch: Partial<BarResult> = {}): BarResult {
  return {
    bar: number,
    overall: 100,
    expected: 4,
    hits: 4,
    missed: 0,
    strays: 0,
    missedNotes: [],
    ...patch,
  };
}

function pass(number: number, bars: BarResult[]): PassSummary {
  return {
    pass: number,
    overall: 95,
    left: 95,
    right: 95,
    expected: { left: 4, right: 4 },
    hits: { left: 4, right: 4 },
    strays: { left: 0, right: 0, none: 0 },
    perfect: 8,
    good: 0,
    missed: 0,
    bars,
    clean: true,
  };
}

function runOf(passes: PassSummary[]): RunSummary {
  return {
    exerciseId: 't',
    mode: 'wait',
    hands: 'both',
    tempoScale: 1,
    startedAt: 0,
    endedAt: 1,
    durationMs: 1,
    passes,
    best: passes[0],
    cleanPasses: 0,
    clean: false,
    reading: false,
  };
}

describe('reviewBars', () => {
  it('flags bars that missed notes, took strays, or scored under the clean line', () => {
    const review = reviewBars(
      runOf([
        pass(1, [
          bar(0),
          bar(1, { overall: 75, hits: 3, missed: 1, missedNotes: [{ hand: 'left', midi: 48, name: 'C3' }] }),
          bar(2, { strays: 1 }),
          bar(3, { overall: CLEAN_SCORE - 1, expected: 4, hits: 4 }),
          bar(4, { overall: 0, expected: 0, hits: 0 }),
        ]),
      ]),
    );
    expect(review.map((entry) => entry.bar)).toEqual([1, 2, 3]);
    expect(review[0]).toMatchObject({
      worstOverall: 75,
      totalMissed: 1,
      totalStrays: 0,
      missedNotes: [{ hand: 'left', midi: 48, name: 'C3' }],
    });
    expect(review[1]).toMatchObject({ worstOverall: 100, totalStrays: 1, totalMissed: 0 });
    expect(review[2]).toMatchObject({ worstOverall: CLEAN_SCORE - 1, totalMissed: 0, totalStrays: 0 });
  });

  it('merges the same bar across passes', () => {
    const review = reviewBars(
      runOf([
        pass(1, [
          bar(2, { overall: 60, missed: 2, missedNotes: [{ hand: 'right', midi: 60, name: 'C4' }] }),
          bar(3, { strays: 1, overall: 75, hits: 3 }),
        ]),
        pass(2, [
          bar(2, { overall: 100 }),
          bar(3, { overall: 50, missed: 2, strays: 1, missedNotes: [{ hand: 'left', midi: 48, name: 'C3' }] }),
        ]),
        pass(3, [bar(2), bar(3)]),
      ]),
    );
    expect(review).toHaveLength(2);
    expect(review[1]).toMatchObject({
      bar: 3,
      weakPasses: 2,
      worstOverall: 50,
      totalMissed: 2,
      totalStrays: 2,
      missedNotes: [{ hand: 'left', midi: 48, name: 'C3' }],
    });
    expect(review[0]).toMatchObject({ bar: 2, weakPasses: 1, totalMissed: 2 });
    // The later clean pass does not erase the earlier miss note.
    expect(review[0].missedNotes).toEqual([{ hand: 'right', midi: 60, name: 'C4' }]);
  });

  it('returns nothing for a clean run', () => {
    expect(reviewBars(runOf([pass(1, [bar(0), bar(1), bar(2)])]))).toEqual([]);
  });
});

describe('groupBarRuns', () => {
  it('merges contiguous weak bars and keeps gaps apart', () => {
    const review = reviewBars(
      runOf([
        pass(1, [
          bar(0, { missed: 1, overall: 70 }),
          bar(1, { missed: 1, overall: 80 }),
          bar(2),
          bar(3, { strays: 1 }),
          bar(4, { missed: 1, overall: 60 }),
        ]),
      ]),
    );
    const runs = groupBarRuns([...review].reverse());
    expect(
      runs.map((entry) => ({
        from: entry.fromBar,
        to: entry.toBar,
        bars: entry.bars.map((item) => item.bar),
      })),
    ).toEqual([
      { from: 0, to: 1, bars: [0, 1] },
      { from: 3, to: 4, bars: [3, 4] },
    ]);
  });
});
