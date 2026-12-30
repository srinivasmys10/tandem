import { CLEAN_PASSES, CLEAN_SCORE, MASTERY_MIN_TEMPO } from '../practice/mastery';
import type { RunSummary } from '../practice/types';
import { getExercise } from '../music/exercises';
import {
  MAX_RUN_HISTORY,
  REVIEW_INTERVALS_DAYS,
  DAY_MS,
  type ExerciseProgress,
  type ProgressState,
  type RunRecord,
} from './progressModel';
import { getExerciseProgress, isUnlocked, nextExerciseId } from './progressQueries';
import { progressStore } from './progressStore';

export interface ApplyRunResult {
  state: ProgressState;
  becameMastered: boolean;
  /** Exercise newly unlocked by this run, if any. */
  unlockedId: string | null;
}

function runRecordFrom(run: RunSummary, at: number): RunRecord {
  const barScores = new Map<number, number>();
  for (const pass of run.passes ?? []) {
    for (const bar of pass.bars ?? []) {
      const barNo = Math.max(0, Math.round(bar.bar));
      const score = Math.min(100, Math.max(0, Math.round(bar.overall)));
      const previous = barScores.get(barNo);
      barScores.set(barNo, previous === undefined ? score : Math.min(previous, score));
    }
  }
  const bars = [...barScores.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([bar, score]) => [bar, score] as [number, number]);
  const passes = Math.max(1, run.passes?.length ?? 1);
  const cleanPasses = Math.max(0, Math.round(run.cleanPasses ?? 0));
  const overall = Math.min(100, Math.max(0, Math.round(run.best?.overall ?? 0)));
  const mode = run.mode === 'timed' || run.mode === 'step' ? run.mode : 'wait';
  const hands = run.hands === 'left' || run.hands === 'right' ? run.hands : 'both';
  const tempo =
    typeof run.tempoScale === 'number' && Number.isFinite(run.tempoScale)
      ? Math.min(1, Math.max(0.4, Math.round(run.tempoScale * 100) / 100))
      : 1;
  const clean = typeof run.clean === 'boolean' ? run.clean : cleanPasses === passes && overall >= CLEAN_SCORE;
  return {
    at: Number.isFinite(at) ? at : Date.now(),
    mode,
    hands,
    tempo,
    overall,
    clean,
    passes,
    cleanPasses,
    reading: run.reading === true,
    bars,
  };
}

export function applyRun(
  state: ProgressState,
  exerciseId: string,
  run: RunSummary,
  at: number = run.endedAt,
): ApplyRunResult {
  const previous = getExerciseProgress(state, exerciseId);
  if (run.mode === 'step') {
    // Step-through is a listening walk: it never records a run or changes progress.
    return { state, becameMastered: false, unlockedId: null };
  }
  const exercise = getExercise(exerciseId);
  // Older/synthetic runs without a bar range are treated as full length.
  const fullLength =
    run.fromBar === undefined || run.toBar === undefined
      ? true
      : Boolean(exercise && run.fromBar <= 0 && run.toBar >= exercise.barCount - 1);
  const runTempo =
    typeof run.tempoScale === 'number' && Number.isFinite(run.tempoScale) ? run.tempoScale : 1;
  // A slow run still records history and attempts, but only a full-length run
  // at a working tempo can earn mastery or move the review schedule.
  // Reading runs always count: reading drills are about reading the staff, not
  // playing at speed, and the default reading tempo is the starting point.
  const countsTowardMastery =
    fullLength && (run.reading === true || runTempo >= MASTERY_MIN_TEMPO - 1e-9);
  const passesBefore = previous.passes;
  const wasMastered = passesBefore >= CLEAN_PASSES;

  const lefts: number[] = [];
  const rights: number[] = [];
  let bestScore = previous.bestScore;
  for (const pass of run.passes) {
    bestScore = Math.max(bestScore, pass.overall);
    if (pass.left !== null) lefts.push(pass.left);
    if (pass.right !== null) rights.push(pass.right);
  }
  const bestLeft = lefts.length > 0 ? Math.max(previous.bestLeft ?? 0, ...lefts) : previous.bestLeft;
  const bestRight = rights.length > 0 ? Math.max(previous.bestRight ?? 0, ...rights) : previous.bestRight;

  let passes = passesBefore;
  let reviewStage = previous.reviewStage;
  let reviewDueAt = previous.reviewDueAt;
  let lastCleanAt = previous.lastCleanAt;
  let lastReviewAdvanceAt = previous.lastReviewAdvanceAt ?? previous.lastCleanAt;

  // Only a full-length pass at the mastery tempo can earn mastery or move the
  // review schedule; a short loop, a single bar or a very slow run never does.
  // Walk the passes in order.
  for (const pass of run.passes) {
    if (!countsTowardMastery) continue;
    const masteredBefore = passes >= CLEAN_PASSES;
    if (pass.clean) passes += 1;
    if (!masteredBefore) {
      if (pass.clean && passes >= CLEAN_PASSES) {
        // Fresh mastery: first review tomorrow.
        reviewStage = 0;
        reviewDueAt = at + REVIEW_INTERVALS_DAYS[0] * DAY_MS;
        lastCleanAt = at;
        lastReviewAdvanceAt = at;
      }
      continue;
    }
    if (pass.clean) {
      // Advance the spaced-repetition schedule at most once per day, even
      // across loop passes or repeat runs in one sitting.
      if (lastReviewAdvanceAt === null || at - lastReviewAdvanceAt >= DAY_MS) {
        reviewStage = Math.min(REVIEW_INTERVALS_DAYS.length - 1, reviewStage + 1);
        reviewDueAt = at + REVIEW_INTERVALS_DAYS[reviewStage] * DAY_MS;
        lastReviewAdvanceAt = at;
      }
      lastCleanAt = at;
    } else {
      reviewStage = Math.max(0, reviewStage - 1);
      reviewDueAt = at + DAY_MS;
    }
  }
  const passesAfter = passes;
  const nowMastered = passesAfter >= CLEAN_PASSES;

  const updated: ExerciseProgress = {
    passes: passesAfter,
    bestScore,
    bestLeft,
    bestRight,
    attempts: previous.attempts + 1,
    lastPlayedAt: at,
    reviewStage,
    reviewDueAt,
    lastCleanAt,
    lastReviewAdvanceAt,
  };

  const runs: Record<string, RunRecord[]> = { ...state.runs };
  const history = runs[exerciseId] ?? [];
  runs[exerciseId] = [...history, runRecordFrom(run, at)].slice(-MAX_RUN_HISTORY);
  const nextState: ProgressState = {
    ...state,
    exercises: { ...state.exercises, [exerciseId]: updated },
    runs,
  };

  let unlockedId: string | null = null;
  if (!wasMastered && nowMastered) {
    const next = nextExerciseId(exerciseId);
    if (next && isUnlocked(nextState, next) && !isUnlocked(state, next)) unlockedId = next;
  }

  return { state: nextState, becameMastered: !wasMastered && nowMastered, unlockedId };
}

export interface RecordRunResult extends Omit<ApplyRunResult, 'state'> {
  progress: ExerciseProgress;
}

/** Records a finished run into the persistent store and reports what changed. */
export function recordRun(
  run: RunSummary,
  exerciseId: string = run.exerciseId,
  at: number = run.endedAt,
): RecordRunResult {
  let outcome: ApplyRunResult | null = null;
  progressStore.set((previous) => {
    outcome = applyRun(previous, exerciseId, run, at);
    return outcome.state;
  });
  if (!outcome) {
    // Nothing changed (identical state) — still compute the outcome for the caller.
    outcome = applyRun(progressStore.get(), exerciseId, run, at);
  }
  const applied = outcome as ApplyRunResult;
  return {
    becameMastered: applied.becameMastered,
    unlockedId: applied.unlockedId,
    progress: getExerciseProgress(applied.state, exerciseId),
  };
}
