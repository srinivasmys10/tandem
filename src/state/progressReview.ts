import type { RunSummary } from '../practice/types';
import { CORE_LIBRARY } from '../music/exercises';
import {
  DAY_MS,
  type BlockKind,
  type ExerciseProgress,
  type ProgressState,
  type SessionBlockRecord,
  sessionSummaryOf,
} from './progressModel';
import { getExerciseProgress, isMastered, isUnlocked } from './progressQueries';

// ── Spaced repetition helpers ────────────────────────────────────────────

export interface ReviewCandidate {
  exerciseId: string;
  progress: ExerciseProgress;
  kind: 'review' | 'early';
}

export function overdueReviews(state: ProgressState, now: number): ReviewCandidate[] {
  const due: ReviewCandidate[] = [];
  for (const exercise of CORE_LIBRARY) {
    const progress = getExerciseProgress(state, exercise.id);
    if (isMastered(progress) && progress.reviewDueAt !== null && progress.reviewDueAt <= now) {
      due.push({ exerciseId: exercise.id, progress, kind: 'review' });
    }
  }
  return due.sort(
    (a, b) => (a.progress.reviewDueAt ?? 0) - (b.progress.reviewDueAt ?? 0),
  );
}

/**
 * Picks what to review: the most overdue mastered piece, or null when nothing
 * is due. Focus sessions only add a review block when something is due.
 */
export function pickReviewTarget(state: ProgressState, now: number): ReviewCandidate | null {
  return overdueReviews(state, now)[0] ?? null;
}

export function formatReviewDue(dueAt: number | null, now: number): string {
  if (dueAt === null) return 'Not scheduled';
  const diff = dueAt - now;
  const days = Math.floor(diff / DAY_MS);
  if (diff <= 0) {
    const overdueDays = Math.floor(-diff / DAY_MS);
    if (overdueDays === 0) return 'Due today';
    if (overdueDays === 1) return 'Overdue by 1 day';
    return `Overdue by ${overdueDays} days`;
  }
  if (days <= 0) return 'Due today';
  if (days === 1) return 'Due tomorrow';
  return `Due in ${days} days`;
}

// ── Block summaries for focus sessions ───────────────────────────────────

export function summarizeRuns(runs: RunSummary[]): Pick<
  SessionBlockRecord,
  'runs' | 'cleanPasses' | 'bestScore' | 'avgLeft' | 'avgRight'
> {
  let cleanPasses = 0;
  let bestScore: number | null = null;
  const lefts: number[] = [];
  const rights: number[] = [];
  for (const run of runs) {
    cleanPasses += run.cleanPasses;
    for (const pass of run.passes) {
      bestScore = bestScore === null ? pass.overall : Math.max(bestScore, pass.overall);
      if (pass.left !== null) lefts.push(pass.left);
      if (pass.right !== null) rights.push(pass.right);
    }
  }
  const average = (values: number[]) =>
    values.length === 0 ? null : Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
  return {
    runs: runs.length,
    cleanPasses,
    bestScore,
    avgLeft: average(lefts),
    avgRight: average(rights),
  };
}

/** The next piece worth practising in a focus session: first unmastered unlocked piece. */
export function nextUnmasteredExercise(state: ProgressState): string {
  for (const exercise of CORE_LIBRARY) {
    if (!isUnlocked(state, exercise.id)) break;
    if (!isMastered(getExerciseProgress(state, exercise.id))) return exercise.id;
  }
  // Everything is mastered: choose the piece whose review is due soonest.
  let pick = CORE_LIBRARY[0].id;
  let earliest = Infinity;
  for (const exercise of CORE_LIBRARY) {
    const due = getExerciseProgress(state, exercise.id).reviewDueAt ?? Number.MAX_SAFE_INTEGER;
    if (due < earliest) {
      earliest = due;
      pick = exercise.id;
    }
  }
  return pick;
}

/**
 * Warm-up piece: an unlocked piece other than the main drill, preferring one
 * already played (mastered first, then most recently practised). When only the
 * main drill is unlocked, the warm-up falls back to it.
 */
export function pickWarmUp(state: ProgressState, mainId: string): string {
  let best: { id: string; mastered: boolean; at: number } | null = null;
  let fallback: string | null = null;
  for (const exercise of CORE_LIBRARY) {
    if (exercise.id === mainId) continue;
    if (!isUnlocked(state, exercise.id)) continue;
    if (fallback === null) fallback = exercise.id;
    const progress = getExerciseProgress(state, exercise.id);
    if (progress.attempts === 0) continue;
    const mastered = isMastered(progress);
    const at = progress.lastPlayedAt ?? 0;
    const better =
      !best ||
      (mastered && !best.mastered) ||
      (mastered === best.mastered && at > best.at);
    if (better) best = { id: exercise.id, mastered, at };
  }
  if (best) return best.id;
  if (fallback) return fallback;
  return mainId;
}

export function masteryLabel(kind: BlockKind): string {
  switch (kind) {
    case 'warm-up':
      return 'Warm-up';
    case 'main':
      return 'Main drill';
    case 'review':
      return 'Review';
    case 'free':
      return 'Free play';
  }
}

export function totalPracticeMs(state: ProgressState): number {
  return sessionSummaryOf(state).totalMs;
}

export function sessionCount(state: ProgressState): number {
  return sessionSummaryOf(state).count;
}

export function cleanPassesInSessions(state: ProgressState): number {
  return sessionSummaryOf(state).cleanPasses;
}

/** Duration of the most recently started session, for the Focus setup hint. */
export function lastSessionDurationMs(state: ProgressState): number | null {
  return sessionSummaryOf(state).lastActualMs;
}

export function firstSessionStartedAt(state: ProgressState): number | null {
  return sessionSummaryOf(state).firstStartedAt;
}

export function formatMinutes(ms: number): string {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
