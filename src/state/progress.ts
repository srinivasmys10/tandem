import { CLEAN_PASSES, CLEAN_SCORE, MASTERY_MIN_TEMPO } from '../practice/mastery';
import type { RunSummary } from '../practice/types';
import { CORE_LIBRARY, SONGBOOK_LIBRARY, getExercise } from '../music/exercises';
import { recordErrorCategory } from '../lib/errorLog';
import { createPersistentStore, saveRecoveryCopy } from './store';
import {
  countExerciseBlocksInSessions,
  detachExerciseFromSessions,
  putSessions,
  sessionHistoryAvailable,
} from './sessionHistory';
import {
  DAY_MS,
  EMPTY_EXERCISE_PROGRESS,
  MAX_RUN_HISTORY,
  PROGRESS_KEY,
  REVIEW_INTERVALS_DAYS,
  addSessionToSummary,
  emptyProgress,
  sessionSummaryFromSessions,
  sessionSummaryOf,
  type BlockKind,
  type ExerciseProgress,
  type ProgressState,
  type RunRecord,
  type SessionBlockRecord,
  type SessionRecord,
  type SessionSummary,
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
  { version: 1 },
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

/**
 * Removes progress for an exercise and detaches it from recorded focus
 * sessions. Legacy sessions in localStorage are updated immediately; archived
 * sessions in IndexedDB are updated best-effort in the same call. Cleanup
 * failures never fail the import operation that triggered it.
 */
export async function clearExerciseProgress(exerciseId: string): Promise<void> {
  try {
    await clearExerciseProgressStrict(exerciseId);
  } catch {
    // The import operation already committed; a failed cleanup (for example a
    // full localStorage quota) was reported by the store and must not surface
    // as an import failure.
  }
}

async function clearExerciseProgressStrict(exerciseId: string): Promise<void> {
  // Let earlier queued progress writes land before reading storage for the
  // transaction, so the cached view cannot be overwritten by a stale write.
  await progressStore.whenIdle();
  let archivedBlocks = 0;
  let archivedCleanPasses = 0;
  if (await sessionHistoryAvailable()) {
    try {
      const archived = await countExerciseBlocksInSessions(exerciseId);
      archivedBlocks = archived.blocks;
      archivedCleanPasses = archived.cleanPasses;
    } catch {
      // Cleanup after an import commit is best effort; stale blocks are
      // ignored once the imported exercise itself no longer exists.
      recordErrorCategory('storage');
    }
  }

  await progressStore.transact((previous) => {
    const legacyBlocks = previous.sessions.flatMap((session) =>
      session.blocks.filter((block) => block.exerciseId === exerciseId),
    );
    const legacyCleanPasses = legacyBlocks.reduce((sum, block) => sum + block.cleanPasses, 0);
    const hasExercise = exerciseId in previous.exercises;
    const hasLegacyBlocks = legacyBlocks.length > 0;
    const hasRuns = exerciseId in (previous.runs ?? {});

    const removedCleanPasses = legacyCleanPasses + archivedCleanPasses;
    if (!hasExercise && !hasLegacyBlocks && !hasRuns && removedCleanPasses === 0) {
      return { next: previous, result: undefined };
    }

    const exercises = { ...previous.exercises };
    delete exercises[exerciseId];
    const sessions = hasLegacyBlocks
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
    const currentSummary = sessionSummaryOf(previous);
    const sessionSummary: SessionSummary = {
      ...currentSummary,
      cleanPasses: Math.max(0, currentSummary.cleanPasses - removedCleanPasses),
    };
    return {
      next: { ...previous, exercises, sessions, sessionSummary, ...(runs ? { runs } : {}) },
      result: undefined,
    };
  });

  // Only detach archived blocks after the progress transaction committed, so
  // a failed localStorage write leaves IndexedDB untouched for a retry.
  if (archivedBlocks > 0) {
    try {
      await detachExerciseFromSessions(exerciseId);
    } catch {
      recordErrorCategory('storage');
    }
  }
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

/**
 * Records a focus session. The lifetime summary and a pending copy of the
 * record are applied immediately to the localStorage-backed progress state,
 * then the detail is flushed to IndexedDB and removed from the localStorage
 * array. Cross-tab writes stay serialised through the progress store's lock.
 * If IndexedDB is unavailable or fails, the pending record stays in
 * localStorage and is retried on the next launch.
 */
export function recordSession(session: SessionRecord): void {
  progressStore.set((previous) => {
    if (previous.sessions.some((entry) => entry.id === session.id)) return previous;
    const baseUniform = previous.sessionSummary
      ? previous
      : { ...previous, sessionSummary: sessionSummaryFromSessions(previous.sessions) };
    return {
      ...baseUniform,
      sessions: [...previous.sessions, session],
      sessionSummary: addSessionToSummary(sessionSummaryOf(baseUniform), session),
    };
  });
  void flushSessionHistory().catch(() => {
    // The session remains in localStorage for the next retry/flush.
  });
}

let flushingHistory: Promise<void> | null = null;
let flushHistoryAgain = false;

/**
 * Moves pending localStorage sessions into IndexedDB. Safe to call at startup
 * (migrates legacy history) and after every recorded session. Resolves once
 * the pending session array is empty or IndexedDB is unavailable/failed.
 */
export function flushSessionHistory(): Promise<void> {
  if (flushingHistory) {
    flushHistoryAgain = true;
    return flushingHistory;
  }
  flushingHistory = (async () => {
    try {
      do {
        flushHistoryAgain = false;
        if (!(await sessionHistoryAvailable())) return;
        await progressStore.transactAsync(async (base) => {
          if (base.sessions.length === 0) return { next: base, result: undefined };
          const pendingSessions = base.sessions;
          await putSessions(pendingSessions);
          const flushedIds = new Set(pendingSessions.map((session) => session.id));
          return {
            next: {
              ...base,
              sessions: base.sessions.filter((session) => !flushedIds.has(session.id)),
              sessionSummary: sessionSummaryOf(base),
            },
            result: undefined,
          };
        });
      } while (flushHistoryAgain);
    } catch (error) {
      recordErrorCategory('storage');
      throw error;
    } finally {
      flushingHistory = null;
    }
  })();
  return flushingHistory;
}

/** Resolves once any queued session-history flush has settled. */
export async function whenSessionHistoryIdle(): Promise<void> {
  if (flushingHistory) {
    try {
      await flushingHistory;
    } catch {
      // Callers check state; idle only waits for the attempt to settle.
    }
  }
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
