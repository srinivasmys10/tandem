import {
  CLEAN_PASSES,
  CLEAN_SCORE,
  MASTERY_MIN_TEMPO,
  type RunSummary,
} from '../practice/engine';
import { CORE_LIBRARY, SONGBOOK_LIBRARY, getExercise } from '../music/exercises';
import { createPersistentStore, saveRecoveryCopy } from './store';
import {
  DAY_MS,
  EMPTY_EXERCISE_PROGRESS,
  MAX_RUN_HISTORY,
  PROGRESS_KEY,
  REVIEW_INTERVALS_DAYS,
  emptyProgress,
  type BlockKind,
  type ExerciseProgress,
  type ProgressState,
  type RunRecord,
  type SessionBlockRecord,
  type SessionRecord,
} from './progressModel';
import { normalizeProgressLive } from './progressNormalize';

export * from './progressModel';
export {
  normalizeExerciseProgress,
  normalizeProgress,
  normalizeProgressLive,
  type LiveProgressResult,
  type NormalizeProgressOptions,
} from './progressNormalize';

function parseStoredProgress(raw: unknown, rawText: string): ProgressState | null {
  const normalized = normalizeProgressLive(raw);
  if (!normalized) return null;
  if (normalized.dropped > 0) saveRecoveryCopy(PROGRESS_KEY, rawText);
  return normalized.state;
}

export const progressStore = createPersistentStore<ProgressState>(
  PROGRESS_KEY,
  emptyProgress(),
  parseStoredProgress,
);

export function getExerciseProgress(state: ProgressState, id: string): ExerciseProgress {
  return state.exercises[id] ?? EMPTY_EXERCISE_PROGRESS;
}

/** Most recent runs for an exercise, oldest first. */
export function getExerciseRuns(state: ProgressState, id: string): readonly RunRecord[] {
  return state.runs?.[id] ?? [];
}

export function isMastered(progress: ExerciseProgress): boolean {
  return progress.passes >= CLEAN_PASSES;
}

export function nextExerciseId(exerciseId: string): string | null {
  const exercise = getExercise(exerciseId);
  if (!exercise) return null;
  if (exercise.track === 'import' || exercise.track === 'reading') return null;
  const list = exercise.track === 'songbook' ? SONGBOOK_LIBRARY : CORE_LIBRARY;
  const index = list.findIndex((entry) => entry.id === exerciseId);
  return index >= 0 && index < list.length - 1 ? list[index + 1].id : null;
}

/** Removes progress for an exercise and detaches it from recorded focus sessions. */
export function clearExerciseProgress(exerciseId: string): void {
  progressStore.set((previous) => {
    const hasExercise = exerciseId in previous.exercises;
    const hasBlocks = previous.sessions.some((session) =>
      session.blocks.some((block) => block.exerciseId === exerciseId),
    );
    const hasRuns = exerciseId in (previous.runs ?? {});
    if (!hasExercise && !hasBlocks && !hasRuns) return previous;
    const exercises = { ...previous.exercises };
    delete exercises[exerciseId];
    const sessions = hasBlocks
      ? previous.sessions.map((session) =>
          session.blocks.some((block) => block.exerciseId === exerciseId)
            ? {
                ...session,
                blocks: session.blocks.filter((block) => block.exerciseId !== exerciseId),
              }
            : session,
        )
      : previous.sessions;
    let runs = previous.runs;
    if (hasRuns && runs) {
      runs = { ...runs };
      delete runs[exerciseId];
    }
    return { ...previous, exercises, sessions, ...(runs ? { runs } : {}) };
  });
}

/**
 * The core curriculum is strictly linear: every earlier core piece needs two
 * clean passes. Songbook pieces are always open and never gate the core.
 */
export function isUnlocked(state: ProgressState, exerciseId: string): boolean {
  const exercise = getExercise(exerciseId);
  if (!exercise) return false;
  // Songbook tunes, reading drills and locally imported scores are always open;
  // only the core curriculum is gated. Reading never unlocks or locks a piece,
  // and pieces never unlock or lock a reading drill.
  if (exercise.track === 'songbook' || exercise.track === 'import' || exercise.track === 'reading') {
    return true;
  }
  for (const entry of CORE_LIBRARY) {
    if (entry.id === exerciseId) return true;
    if (!isMastered(getExerciseProgress(state, entry.id))) return false;
  }
  return false;
}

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

export function recordSession(session: SessionRecord): void {
  progressStore.set((previous) => ({
    ...previous,
    sessions: [...previous.sessions, session],
  }));
}

export function newSessionId(now: number = Date.now()): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `session-${now.toString(36)}-${random}`;
}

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
  return state.sessions.reduce((sum, session) => sum + session.actualMs, 0);
}

export function formatMinutes(ms: number): string {
  const minutes = Math.round(ms / 60000);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}
