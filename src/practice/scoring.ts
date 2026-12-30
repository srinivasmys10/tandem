import type { Region } from '../music/exercises';
import type { BarResult, PassSummary, Strays, TargetState } from './types';
import { CLEAN_SCORE } from './mastery';

export { CLEAN_PASSES, CLEAN_SCORE, MASTERY_MIN_TEMPO } from './mastery';

export function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function percent(ratio: number): number {
  return Math.round(100 * clampNumber(ratio, 0, 1));
}

export function emptyStrays(): Strays {
  return { left: 0, right: 0, none: 0 };
}

/** 0-based bar holding a beat, optionally clamped to the active slice. */
export function barForBeat(
  beat: number,
  barBeats: number,
  region?: Pick<Region, 'fromBeat' | 'toBeat'>,
): number {
  let position = beat;
  if (region) {
    const last = Math.max(region.fromBeat, region.toBeat - 1e-6);
    position = Math.min(last, Math.max(region.fromBeat, beat));
  }
  return Math.max(0, Math.floor(position / barBeats + 1e-6));
}

/** Per-bar credit, misses and strays for the current pass state. */
export function summarizeBars(
  targets: readonly TargetState[],
  strayBars: ReadonlyMap<number, number>,
  barBeats: number,
): BarResult[] {
  interface Accumulator {
    expected: number;
    hits: number;
    credit: number;
    missed: number;
    strays: number;
    missedNotes: BarResult['missedNotes'];
  }
  const bars = new Map<number, Accumulator>();
  const entryFor = (bar: number): Accumulator => {
    let entry = bars.get(bar);
    if (!entry) {
      entry = { expected: 0, hits: 0, credit: 0, missed: 0, strays: 0, missedNotes: [] };
      bars.set(bar, entry);
    }
    return entry;
  };
  for (const target of targets) {
    const entry = entryFor(barForBeat(target.beat, barBeats));
    entry.expected += 1;
    if (target.status === 'hit') {
      entry.hits += 1;
      entry.credit += target.credit;
    } else if (target.status === 'missed') {
      entry.missed += 1;
      entry.missedNotes.push({ hand: target.hand, midi: target.midi, name: target.name });
    }
  }
  for (const [bar, count] of strayBars) {
    entryFor(bar).strays += count;
  }
  return [...bars.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bar, entry]) => ({
      bar,
      overall: entry.expected === 0 ? 0 : percent((entry.credit - entry.strays) / entry.expected),
      expected: entry.expected,
      hits: entry.hits,
      missed: entry.missed,
      strays: entry.strays,
      missedNotes: entry.missedNotes,
    }));
}

/** Overall, per-hand and per-bar score for one pass. */
export function summarizePass(
  targets: readonly TargetState[],
  strays: Strays,
  strayBars: ReadonlyMap<number, number>,
  passNumber: number,
  barBeats: number,
): PassSummary {
  const expected = { left: 0, right: 0 };
  const hits = { left: 0, right: 0 };
  const credits = { left: 0, right: 0 };
  let perfect = 0;
  let good = 0;
  let missed = 0;

  for (const target of targets) {
    expected[target.hand] += 1;
    if (target.status === 'hit') {
      hits[target.hand] += 1;
      credits[target.hand] += target.credit;
      if (target.grade === 'perfect') perfect += 1;
      else good += 1;
    } else if (target.status === 'missed') {
      missed += 1;
    }
  }

  const scoreFor = (hand: 'left' | 'right'): number | null => {
    if (expected[hand] === 0) return null;
    return percent((credits[hand] - strays[hand]) / expected[hand]);
  };
  const left = scoreFor('left');
  const right = scoreFor('right');
  const totalExpected = expected.left + expected.right;
  const totalCredit = credits.left + credits.right - strays.left - strays.right - strays.none;
  const overall = totalExpected === 0 ? 0 : percent(totalCredit / totalExpected);
  const clean =
    totalExpected > 0 &&
    overall >= CLEAN_SCORE &&
    (left === null || left >= CLEAN_SCORE) &&
    (right === null || right >= CLEAN_SCORE);

  return {
    pass: passNumber,
    overall,
    left,
    right,
    expected,
    hits,
    strays: { ...strays },
    perfect,
    good,
    missed,
    bars: summarizeBars(targets, strayBars, barBeats),
    clean,
  };
}

/**
 * 1-based bar number of a written beat, clamped to a played bar range.
 * Used when a stray lands just outside the slice.
 */
export function clampedBarForBeat(
  beat: number,
  barBeats: number,
  fromBeat: number,
  toBeat: number,
): number {
  const last = Math.max(fromBeat, toBeat - 1e-6);
  const clamped = clampNumber(beat, fromBeat, last);
  return barForBeat(clamped, barBeats);
}
