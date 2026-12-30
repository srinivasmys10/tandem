import { MASTERY_MIN_TEMPO } from '../practice/scoring';
import type { BlockKind, ProgressState } from '../state/progress';
import {
  nextUnmasteredExercise,
  pickReviewTarget,
  pickWarmUp,
} from '../state/progress';

export const FOCUS_LENGTHS = [10, 20, 30] as const;
export type FocusLength = (typeof FOCUS_LENGTHS)[number];

export interface PlannedBlock {
  id: string;
  kind: BlockKind;
  exerciseId: string | null;
  plannedMs: number;
}

export interface FocusPlan {
  mainId: string;
  reviewId: string | null;
  reviewKind: 'review' | null;
  blocks: PlannedBlock[];
}

/**
 * Splits a session into warm-up, main drill, review and free play.
 * With a review candidate: 15% / 50% / 15% / 20%. Without one: 15% / 60% / 25%.
 */
export function buildFocusPlan(
  state: ProgressState,
  minutes: FocusLength,
  now: number,
  mainOverride?: string | null,
): FocusPlan {
  const totalMs = minutes * 60_000;
  const mainId = mainOverride || nextUnmasteredExercise(state);
  const candidate = pickReviewTarget(state, now);
  const warmUpId = pickWarmUp(state, mainId);
  const reviewId = candidate?.exerciseId ?? null;
  const blocks: PlannedBlock[] = [];

  const push = (id: string, kind: BlockKind, exerciseId: string | null, fraction: number) => {
    blocks.push({
      id,
      kind,
      exerciseId,
      plannedMs: Math.round(totalMs * fraction),
    });
  };

  if (reviewId) {
    push('warm-up', 'warm-up', warmUpId, 0.15);
    push('main', 'main', mainId, 0.5);
    push('review', 'review', reviewId, 0.15);
    push('free', 'free', null, 0.2);
  } else {
    push('warm-up', 'warm-up', warmUpId, 0.15);
    push('main', 'main', mainId, 0.6);
    push('free', 'free', null, 0.25);
  }

  return {
    mainId,
    reviewId,
    reviewKind: candidate ? 'review' : null,
    blocks,
  };
}

/**
 * Warm-ups play at the user's tempo, but never below the tempo needed for a
 * clean pass to count toward mastery and review.
 */
export function warmUpTempoScale(tempoScale: number): number {
  return Math.max(tempoScale, MASTERY_MIN_TEMPO);
}

export const BREAK_MS = 60_000;

/** m:ss for short countdowns. */
export function formatCountdown(ms: number): string {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

/** "2 min 15 s" style for plan previews. */
export function formatSpan(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs} s`;
  if (secs === 0) return `${mins} min`;
  return `${mins} min ${secs} s`;
}
