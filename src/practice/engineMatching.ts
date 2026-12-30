import { noteKey, type RegionGroup } from '../music/exercises';
import type { PassSummary, RunSummary, TargetState } from './types';

export interface TimingWindow {
  good: number;
  perfect: number;
}

export interface TimedMatch {
  target: TargetState;
  absDelta: number;
  window: TimingWindow;
}

/** Closest pending target matching the played pitch inside its timing window. */
export function findTimedTarget(
  targets: readonly TargetState[],
  midi: number,
  now: number,
  timeForBeat: (beat: number) => number,
  windowForGroup: (group: number) => TimingWindow,
): TimedMatch | null {
  let best: TimedMatch | null = null;
  for (const target of targets) {
    if (target.status !== 'pending' || target.midi !== midi) continue;
    const delta = now - timeForBeat(target.beat);
    const window = windowForGroup(target.group);
    if (Math.abs(delta) > window.good) continue;
    const absDelta = Math.abs(delta);
    if (best === null || absDelta < best.absDelta) {
      best = { target, absDelta, window };
    }
  }
  return best;
}

/** Nearest rhythm group to a tap timestamp, regardless of pitch. */
export function nearestRhythmGroup(
  groups: readonly RegionGroup[],
  now: number,
  timeForBeat: (beat: number) => number,
): { groupIndex: number; distance: number } {
  let groupIndex = -1;
  let distance = Infinity;
  for (let index = 0; index < groups.length; index += 1) {
    const candidate = Math.abs(timeForBeat(groups[index].beat) - now);
    if (candidate < distance) {
      distance = candidate;
      groupIndex = index;
    }
  }
  return { groupIndex, distance };
}

/** Pending target in a wait-mode group matching the played pitch, if any. */
export function findWaitTarget(
  groups: readonly RegionGroup[],
  groupIndex: number,
  midi: number,
  targets: readonly TargetState[],
): TargetState | undefined {
  const groupNotes = groups[groupIndex]?.notes ?? [];
  for (const note of groupNotes) {
    if (note.midi !== midi) continue;
    const target = targets.find(
      (candidate) => candidate.id === noteKey(note) && candidate.status === 'pending',
    );
    if (target) return target;
  }
  return undefined;
}

export interface CountInPlan {
  countInBeats: number;
  anchorTime: number;
  nextClickBeat: number;
}

/** Count-in beats and anchor for timed mode (one click per denominator beat). */
export function countInPlan(args: {
  barBeats: number;
  clickStep: number;
  beatMs: number;
  now: number;
  leadMs: number;
}): CountInPlan {
  const countInBeats = Math.max(1, Math.round(args.barBeats / args.clickStep));
  return {
    countInBeats,
    anchorTime: args.now + args.leadMs + countInBeats * args.clickStep * args.beatMs,
    nextClickBeat: -countInBeats,
  };
}

export interface RunSummaryInput {
  exerciseId: string;
  mode: RunSummary['mode'];
  hands: RunSummary['hands'];
  tempoScale: number;
  fromBar: number;
  toBar: number;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  passes: readonly PassSummary[];
  reading: boolean;
}

/** Aggregate a finished set of passes into the stored run summary. */
export function buildRunSummary(input: RunSummaryInput): RunSummary {
  const best = input.passes.reduce((winner, candidate) =>
    candidate.overall >= winner.overall ? candidate : winner,
  );
  const cleanPasses = input.passes.filter((entry) => entry.clean).length;
  return {
    exerciseId: input.exerciseId,
    mode: input.mode,
    hands: input.hands,
    tempoScale: input.tempoScale,
    fromBar: input.fromBar,
    toBar: input.toBar,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    durationMs: input.durationMs,
    passes: [...input.passes],
    best,
    cleanPasses,
    clean: input.passes.length > 0 && cleanPasses === input.passes.length,
    reading: input.reading,
  };
}

/** Pause between loop passes: shorter timed gap, fixed wait-mode breath. */
export function loopGapMs(mode: 'wait' | 'timed' | 'step', beatMs: number, waitGapMs = 900): number {
  if (mode !== 'timed') return waitGapMs;
  return Math.min(1600, Math.max(700, 2 * beatMs));
}
