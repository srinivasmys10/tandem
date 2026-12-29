import {
  CLEAN_PASSES,
  CLEAN_SCORE,
  MASTERY_MIN_TEMPO,
  type RunSummary,
} from '../practice/engine';
import { CORE_LIBRARY, SONGBOOK_LIBRARY, getExercise } from '../music/exercises';
import { createPersistentStore, saveRecoveryCopy } from './store';

/** Days between reviews once an exercise is mastered (stage 0, 1, 2, 3, 4). */
export const REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30] as const;
export const DAY_MS = 86_400_000;
export const PROGRESS_KEY = 'tandem.progress.v1';

export interface ExerciseProgress {
  /** Clean passes collected so far (each ≥ 90 overall and per played hand). */
  passes: number;
  bestScore: number;
  bestLeft: number | null;
  bestRight: number | null;
  attempts: number;
  lastPlayedAt: number | null;
  /** Spaced-repetition stage; only meaningful once mastered. */
  reviewStage: number;
  /** When the next review is due (epoch ms), or null before mastery. */
  reviewDueAt: number | null;
  lastCleanAt: number | null;
  /** Last time a clean pass advanced the review stage (at most once a day). */
  lastReviewAdvanceAt?: number | null;
}

export type BlockKind = 'warm-up' | 'main' | 'review' | 'free';

export interface SessionBlockRecord {
  kind: BlockKind;
  exerciseId: string | null;
  plannedMs: number;
  actualMs: number;
  runs: number;
  cleanPasses: number;
  bestScore: number | null;
  avgLeft: number | null;
  avgRight: number | null;
}

export interface SessionRecord {
  id: string;
  startedAt: number;
  endedAt: number;
  plannedMinutes: number;
  plannedMs: number;
  actualMs: number;
  completed: boolean;
  blocks: SessionBlockRecord[];
}

/** How many recent runs are kept per exercise for the bar heatmap and history. */
export const MAX_RUN_HISTORY = 10;

/** One finished run, stored compactly: bars are `[0-based bar, score %]` tuples. */
export interface RunRecord {
  at: number;
  mode: 'wait' | 'timed' | 'step';
  hands: 'both' | 'left' | 'right';
  /** Tempo scale 0.4–1.0 used for the run. */
  tempo: number;
  overall: number;
  clean: boolean;
  passes: number;
  cleanPasses: number;
  reading: boolean;
  bars: [number, number][];
}

export interface ProgressState {
  version: 1;
  exercises: Record<string, ExerciseProgress>;
  sessions: SessionRecord[];
  /** Recent run history keyed by exercise ID; absent on old progress data. */
  runs?: Record<string, RunRecord[]>;
}

export const EMPTY_EXERCISE_PROGRESS: ExerciseProgress = {
  passes: 0,
  bestScore: 0,
  bestLeft: null,
  bestRight: null,
  attempts: 0,
  lastPlayedAt: null,
  reviewStage: 0,
  reviewDueAt: null,
  lastCleanAt: null,
  lastReviewAdvanceAt: null,
};

export function emptyProgress(): ProgressState {
  return { version: 1, exercises: {}, sessions: [], runs: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function percentage(value: unknown): number | null {
  const number = nullableNumber(value);
  return number === null ? null : Math.min(100, Math.max(0, Math.round(number)));
}

export function normalizeExerciseProgress(raw: unknown): ExerciseProgress | null {
  if (!isRecord(raw)) return null;
  const reviewStage = Math.min(
    REVIEW_INTERVALS_DAYS.length - 1,
    Math.max(0, Math.round(finiteNumber(raw.reviewStage, 0))),
  );
  return {
    passes: Math.max(0, Math.round(finiteNumber(raw.passes, 0))),
    bestScore: Math.min(100, Math.max(0, Math.round(finiteNumber(raw.bestScore, 0)))),
    bestLeft: percentage(raw.bestLeft),
    bestRight: percentage(raw.bestRight),
    attempts: Math.max(0, Math.round(finiteNumber(raw.attempts, 0))),
    lastPlayedAt: nullableNumber(raw.lastPlayedAt),
    reviewStage,
    reviewDueAt: nullableNumber(raw.reviewDueAt),
    lastCleanAt: nullableNumber(raw.lastCleanAt),
    lastReviewAdvanceAt: nullableNumber(raw.lastReviewAdvanceAt),
  };
}

function normalizeRunRecord(raw: unknown): RunRecord | null {
  if (!isRecord(raw)) return null;
  const at = finiteNumber(raw.at, NaN);
  if (!Number.isFinite(at)) return null;
  if (raw.mode !== 'wait' && raw.mode !== 'timed' && raw.mode !== 'step') return null;
  if (raw.hands !== 'both' && raw.hands !== 'left' && raw.hands !== 'right') return null;
  const tempo = finiteNumber(raw.tempo, NaN);
  if (!Number.isFinite(tempo)) return null;
  const passes = finiteNumber(raw.passes, NaN);
  if (!Number.isFinite(passes) || passes < 1) return null;
  const cleanPasses = finiteNumber(raw.cleanPasses, NaN);
  if (!Number.isFinite(cleanPasses) || cleanPasses < 0) return null;
  if (typeof raw.clean !== 'boolean' || typeof raw.reading !== 'boolean') return null;
  if (!Array.isArray(raw.bars)) return null;
  const bars: [number, number][] = [];
  for (const entry of raw.bars) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [bar, score] = entry as [unknown, unknown];
    if (typeof bar !== 'number' || !Number.isFinite(bar) || bar < 0) return null;
    const roundedBar = Math.round(bar);
    if (Math.abs(roundedBar - bar) > 1e-6) return null;
    const pct = percentage(score);
    if (pct === null) return null;
    bars.push([roundedBar, pct]);
  }
  const overall = percentage(raw.overall);
  if (overall === null) return null;
  return {
    at,
    mode: raw.mode,
    hands: raw.hands,
    tempo: Math.min(1, Math.max(0.4, Math.round(tempo * 100) / 100)),
    overall,
    clean: raw.clean,
    passes: Math.max(1, Math.round(passes)),
    cleanPasses: Math.max(0, Math.round(cleanPasses)),
    reading: raw.reading,
    bars,
  };
}

export interface NormalizeProgressOptions {
  /**
   * Accept locally imported exercise IDs (`import-*`) even when the imports
   * store can't currently resolve them. The live store uses this so one damaged
   * imports payload never discards unrelated progress; backups keep strict
   * all-or-nothing validation for orphan references.
   */
  allowUnresolvedImports?: boolean;
}

function isImportExerciseId(value: string): boolean {
  return value.startsWith('import-');
}

function normaliseExerciseId(
  value: unknown,
  options: NormalizeProgressOptions,
): { ok: true; id: string } | { ok: false } {
  if (typeof value !== 'string' || value.trim() === '') return { ok: false };
  if (getExercise(value)) return { ok: true, id: value };
  if (options.allowUnresolvedImports && isImportExerciseId(value)) {
    return { ok: true, id: value };
  }
  return { ok: false };
}

function normalizeBlock(raw: unknown, options: NormalizeProgressOptions): SessionBlockRecord | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind;
  if (kind !== 'warm-up' && kind !== 'main' && kind !== 'review' && kind !== 'free') return null;
  let exerciseId: string | null = null;
  if (raw.exerciseId !== null && raw.exerciseId !== undefined) {
    const resolved = normaliseExerciseId(raw.exerciseId, options);
    if (!resolved.ok) return null;
    exerciseId = resolved.id;
  } else if (kind !== 'free') {
    return null;
  }
  const plannedMs = finiteNumber(raw.plannedMs, NaN);
  const actualMs = finiteNumber(raw.actualMs, NaN);
  if (!Number.isFinite(plannedMs) || plannedMs < 0) return null;
  if (!Number.isFinite(actualMs) || actualMs < 0 || actualMs > plannedMs) return null;
  return {
    kind,
    exerciseId,
    plannedMs,
    actualMs,
    runs: Math.max(0, Math.round(finiteNumber(raw.runs, 0))),
    cleanPasses: Math.max(0, Math.round(finiteNumber(raw.cleanPasses, 0))),
    bestScore: percentage(raw.bestScore),
    avgLeft: percentage(raw.avgLeft),
    avgRight: percentage(raw.avgRight),
  };
}

function normalizeSession(raw: unknown, options: NormalizeProgressOptions): SessionRecord | null {
  if (!isRecord(raw)) return null;
  const startedAt = finiteNumber(raw.startedAt, NaN);
  const endedAt = finiteNumber(raw.endedAt, NaN);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || endedAt < startedAt) return null;
  const plannedMinutes = finiteNumber(raw.plannedMinutes, NaN);
  if (!Number.isFinite(plannedMinutes) || !Number.isInteger(plannedMinutes) || plannedMinutes < 1) {
    return null;
  }
  const plannedMs = finiteNumber(raw.plannedMs, NaN);
  const actualMs = finiteNumber(raw.actualMs, NaN);
  if (!Number.isFinite(plannedMs) || plannedMs < 0) return null;
  if (!Number.isFinite(actualMs) || actualMs < 0 || actualMs > plannedMs) return null;
  if (!Array.isArray(raw.blocks)) return null;
  const blocks: SessionBlockRecord[] = [];
  for (const entry of raw.blocks) {
    const block = normalizeBlock(entry, options);
    if (!block) return null;
    blocks.push(block);
  }
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : `session-${startedAt}`,
    startedAt,
    endedAt,
    plannedMinutes,
    plannedMs,
    actualMs,
    completed: raw.completed === true,
    blocks,
  };
}

/**
 * Strict normaliser for stored progress and backups: anything damaged is
 * rejected whole. Backups keep strict exercise resolution; the live store
 * uses allowUnresolvedImports so a missing/corrupt imports payload cannot
 * discard unrelated core/Songbook/reading progress.
 */
export function normalizeProgress(
  raw: unknown,
  options: NormalizeProgressOptions = {},
): ProgressState | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (!isRecord(raw.exercises)) return null;
  if (raw.sessions !== undefined && !Array.isArray(raw.sessions)) return null;
  if (raw.runs !== undefined && !isRecord(raw.runs)) return null;
  const exercises: Record<string, ExerciseProgress> = {};
  for (const [id, value] of Object.entries(raw.exercises)) {
    if (id.trim() === '') return null;
    if (!getExercise(id) && !(options.allowUnresolvedImports && isImportExerciseId(id))) {
      return null;
    }
    const parsed = normalizeExerciseProgress(value);
    if (!parsed) return null;
    exercises[id] = parsed;
  }
  const sessions: SessionRecord[] = [];
  if (Array.isArray(raw.sessions)) {
    for (const entry of raw.sessions) {
      const session = normalizeSession(entry, options);
      if (!session) return null;
      sessions.push(session);
    }
  }
  sessions.sort((a, b) => a.startedAt - b.startedAt);
  const runs: Record<string, RunRecord[]> = {};
  if (isRecord(raw.runs)) {
    for (const [id, value] of Object.entries(raw.runs)) {
      const resolved = normaliseExerciseId(id, options);
      if (!resolved.ok) return null;
      if (!Array.isArray(value)) return null;
      const records: RunRecord[] = [];
      for (const entry of value) {
        const record = normalizeRunRecord(entry);
        if (!record) return null;
        records.push(record);
      }
      if (records.length > 0) runs[id] = records.slice(-MAX_RUN_HISTORY);
    }
  }
  return { version: 1, exercises, sessions, runs };
}

export interface LiveProgressResult {
  state: ProgressState;
  /** Number of entries skipped because they were damaged or unrecognised. */
  dropped: number;
}

/**
 * Lenient normaliser for the live store: keeps every valid exercise, session
 * and run record while skipping bad entries, so one unrecognised piece or
 * damaged record never discards the rest of the user's progress.
 */
export function normalizeProgressLive(
  raw: unknown,
  options: NormalizeProgressOptions = { allowUnresolvedImports: true },
): LiveProgressResult | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (!isRecord(raw.exercises)) return null;
  let dropped = 0;
  const exercises: Record<string, ExerciseProgress> = {};
  for (const [id, value] of Object.entries(raw.exercises)) {
    if (id.trim() === '' || !normaliseExerciseId(id, options).ok) {
      dropped += 1;
      continue;
    }
    const parsed = normalizeExerciseProgress(value);
    if (!parsed) {
      dropped += 1;
      continue;
    }
    exercises[id] = parsed;
  }

  let sessionEntries: unknown[] = [];
  if (raw.sessions !== undefined) {
    if (Array.isArray(raw.sessions)) sessionEntries = raw.sessions;
    else dropped += 1;
  }
  const sessions: SessionRecord[] = [];
  for (const entry of sessionEntries) {
    const session = normalizeSession(entry, options);
    if (!session) {
      dropped += 1;
      continue;
    }
    sessions.push(session);
  }
  sessions.sort((a, b) => a.startedAt - b.startedAt);

  const runs: Record<string, RunRecord[]> = {};
  if (raw.runs !== undefined) {
    if (!isRecord(raw.runs)) {
      dropped += 1;
    } else {
      for (const [id, value] of Object.entries(raw.runs)) {
        const resolved = normaliseExerciseId(id, options);
        if (!resolved.ok) {
          dropped += 1;
          continue;
        }
        if (!Array.isArray(value)) {
          dropped += 1;
          continue;
        }
        const records: RunRecord[] = [];
        for (const entry of value) {
          const record = normalizeRunRecord(entry);
          if (!record) {
            dropped += 1;
            continue;
          }
          records.push(record);
        }
        if (records.length > 0) runs[id] = records.slice(-MAX_RUN_HISTORY);
      }
    }
  }
  return { state: { version: 1, exercises, sessions, runs }, dropped };
}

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

  const runs: Record<string, RunRecord[]> = { ...(state.runs ?? {}) };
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
