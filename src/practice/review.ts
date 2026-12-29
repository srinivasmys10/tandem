import { CLEAN_SCORE, type BarResult, type RunSummary } from './engine';

/**
 * Post-run review: which bars are worth another go, merged across every pass
 * in the run. Pure so the result card and the tests read the same numbers.
 */

export interface BarReview {
  /** 0-based bar number. */
  bar: number;
  /** How many passes in this run fell short on this bar. */
  weakPasses: number;
  worstOverall: number;
  totalMissed: number;
  totalStrays: number;
  /** Missed notes from the latest pass that missed anything in this bar. */
  missedNotes: BarResult['missedNotes'];
}

export interface BarRun {
  /** 0-based inclusive bars. */
  fromBar: number;
  toBar: number;
  bars: BarReview[];
}

export function reviewBars(run: RunSummary): BarReview[] {
  interface Tracked extends BarReview {
    lastPassWithMisses: number;
  }
  const byBar = new Map<number, Tracked>();
  for (const pass of run.passes) {
    for (const bar of pass.bars) {
      const weak =
        bar.missed > 0 ||
        bar.strays > 0 ||
        (bar.expected > 0 && bar.overall < CLEAN_SCORE);
      if (!weak) continue;
      let entry = byBar.get(bar.bar);
      if (!entry) {
        entry = {
          bar: bar.bar,
          weakPasses: 0,
          worstOverall: 100,
          totalMissed: 0,
          totalStrays: 0,
          missedNotes: [],
          lastPassWithMisses: -1,
        };
        byBar.set(bar.bar, entry);
      }
      entry.weakPasses += 1;
      entry.worstOverall = Math.min(entry.worstOverall, bar.overall);
      entry.totalMissed += bar.missed;
      entry.totalStrays += bar.strays;
      if (bar.missedNotes.length > 0 && pass.pass > entry.lastPassWithMisses) {
        entry.lastPassWithMisses = pass.pass;
        entry.missedNotes = bar.missedNotes;
      }
    }
  }
  return [...byBar.values()]
    .map(({ lastPassWithMisses: _lastPass, ...review }) => review)
    .sort((a, b) => a.bar - b.bar);
}

/** Merge contiguous weak bars into ranges so one button loops the whole slip. */
export function groupBarRuns(bars: readonly BarReview[]): BarRun[] {
  const runs: BarRun[] = [];
  for (const bar of [...bars].sort((a, b) => a.bar - b.bar)) {
    const last = runs[runs.length - 1];
    if (last && bar.bar === last.toBar + 1) {
      last.toBar = bar.bar;
      last.bars.push(bar);
    } else {
      runs.push({ fromBar: bar.bar, toBar: bar.bar, bars: [bar] });
    }
  }
  return runs;
}
