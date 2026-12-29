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

/**
 * Lifetime focus-session totals kept in the small localStorage progress
 * document. Full session detail lives in IndexedDB; these aggregates let
 * statistics render synchronously even when the history is still loading.
 */
export interface SessionSummary {
  count: number;
  totalMs: number;
  /** Clean passes earned inside focus-session blocks. */
  cleanPasses: number;
  firstStartedAt: number | null;
  lastStartedAt: number | null;
  lastActualMs: number | null;
}

export interface ProgressState {
  version: 1;
  exercises: Record<string, ExerciseProgress>;
  /**
   * Pending/legacy session detail. New sessions are written here briefly for
   * durability, then flushed to IndexedDB and removed. Old data and backups
   * with this array are still understood.
   */
  sessions: SessionRecord[];
  /** Lifetime totals for every session, including those archived in IndexedDB. */
  sessionSummary?: SessionSummary;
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

export function emptySessionSummary(): SessionSummary {
  return {
    count: 0,
    totalMs: 0,
    cleanPasses: 0,
    firstStartedAt: null,
    lastStartedAt: null,
    lastActualMs: null,
  };
}

export function sessionCleanPasses(session: SessionRecord): number {
  return session.blocks.reduce((sum, block) => sum + block.cleanPasses, 0);
}

/** Computes lifetime session totals from a complete list of sessions. */
export function sessionSummaryFromSessions(sessions: readonly SessionRecord[]): SessionSummary {
  const summary = emptySessionSummary();
  for (const session of sessions) {
    summary.count += 1;
    summary.totalMs += session.actualMs;
    summary.cleanPasses += sessionCleanPasses(session);
    if (summary.firstStartedAt === null || session.startedAt < summary.firstStartedAt) {
      summary.firstStartedAt = session.startedAt;
    }
    if (summary.lastStartedAt === null || session.startedAt >= summary.lastStartedAt) {
      summary.lastStartedAt = session.startedAt;
      summary.lastActualMs = session.actualMs;
    }
  }
  return summary;
}

/** Adds one newly recorded session to the lifetime totals. */
export function addSessionToSummary(
  summary: SessionSummary,
  session: SessionRecord,
): SessionSummary {
  const lastIsNewer = summary.lastStartedAt === null || session.startedAt >= summary.lastStartedAt;
  return {
    count: summary.count + 1,
    totalMs: summary.totalMs + session.actualMs,
    cleanPasses: summary.cleanPasses + sessionCleanPasses(session),
    firstStartedAt:
      summary.firstStartedAt === null ? session.startedAt : Math.min(summary.firstStartedAt, session.startedAt),
    lastStartedAt: lastIsNewer ? session.startedAt : summary.lastStartedAt,
    lastActualMs: lastIsNewer ? session.actualMs : summary.lastActualMs,
  };
}

export function sessionSummaryOf(state: ProgressState): SessionSummary {
  return state.sessionSummary ?? sessionSummaryFromSessions(state.sessions);
}

export function emptyProgress(): ProgressState {
  return {
    version: 1,
    exercises: {},
    sessions: [],
    sessionSummary: emptySessionSummary(),
    runs: {},
  };
}

