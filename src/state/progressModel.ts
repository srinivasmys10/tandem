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

