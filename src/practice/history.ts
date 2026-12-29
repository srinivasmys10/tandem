import type { Exercise } from '../music/exercises';
import type { RunRecord } from '../state/progress';

/**
 * Turns recent run history into a per-bar heatmap. Pure so the score sheet,
 * the Progress view and the tests agree on the thresholds:
 * clean ≥ 90, shaky 70–89, weak < 70.
 */

export const HEAT_CLEAN = 90;
export const HEAT_SHAKY = 70;
export const HEAT_WINDOW = 10;

export type BarHeatLevel = 'clean' | 'shaky' | 'weak';

export interface BarHeat {
  bar: number;
  /** Mean score across the recent runs that played this bar. */
  score: number;
  level: BarHeatLevel;
  /** How many recent runs contributed to this bar. */
  runs: number;
}

export function heatLevel(score: number): BarHeatLevel {
  if (score >= HEAT_CLEAN) return 'clean';
  if (score >= HEAT_SHAKY) return 'shaky';
  return 'weak';
}

/**
 * Average each bar's score across the most recent runs that included it.
 * Bars the player never played in the window are left out, so a looped range
 * never paints the untouched bars as failures.
 */
export function barHeatForExercise(
  runs: readonly RunRecord[],
  exercise: Exercise,
  window: number = HEAT_WINDOW,
): Map<number, BarHeat> {
  const recent = runs.slice(-Math.max(1, window));
  const sums = new Map<number, { total: number; count: number }>();
  for (const run of recent) {
    for (const [bar, score] of run.bars ?? []) {
      if (!Number.isFinite(bar) || bar < 0 || bar >= exercise.barCount) continue;
      if (!Number.isFinite(score)) continue;
      const entry = sums.get(bar) ?? { total: 0, count: 0 };
      entry.total += score;
      entry.count += 1;
      sums.set(bar, entry);
    }
  }
  const heat = new Map<number, BarHeat>();
  for (const [bar, entry] of sums) {
    const score = Math.round(entry.total / entry.count);
    heat.set(bar, { bar, score, level: heatLevel(score), runs: entry.count });
  }
  return heat;
}

/** All runs in progress, newest first, with their exercise ID attached. */
export function recentRuns(
  runsByExercise: Readonly<Record<string, readonly RunRecord[]>> | undefined,
  limit = 10,
): { exerciseId: string; run: RunRecord }[] {
  const all: { exerciseId: string; run: RunRecord }[] = [];
  for (const [exerciseId, records] of Object.entries(runsByExercise ?? {})) {
    for (const run of records ?? []) all.push({ exerciseId, run });
  }
  return all.sort((a, b) => b.run.at - a.run.at).slice(0, Math.max(0, limit));
}
