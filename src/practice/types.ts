import type { Hand, HandFilter, Region } from '../music/exercises';

/**
 * Shared engine types. Kept out of engine.ts so scoring, run history and the
 * UI can import them without pulling in the whole practice engine.
 */

/**
 * `wait`: waits for every note. `timed`: count-in then runs on the clock.
 * `step`: no clock and no scoring — walk the slice one group at a time with
 * `step(1)` / `step(-1)`, hearing each group as it becomes current.
 */
export type PracticeMode = 'wait' | 'timed' | 'step';

export interface PracticeConfig {
  mode: PracticeMode;
  hands: HandFilter;
  /** Tempo as a fraction of the exercise's base tempo, 0.4 – 1. */
  tempoScale: number;
  loop: boolean;
  /** Loop range in 0-based bars, inclusive. */
  fromBar: number;
  toBar: number;
  /** Click during the count-in and timed play. The count-in itself always clicks. */
  click: boolean;
  /**
   * Tandem plays the unplayed hand when the player practises one hand:
   * on the score clock in timed mode, and step by step in wait mode.
   * Always off when both hands are selected or during a reading run.
   */
  accompany: boolean;
  /**
   * One-pass reading run: wraps timed mode with no loop, the full piece and
   * count-in, and hides player guidance in the UI.
   */
  reading?: boolean;
  /**
   * Rhythm-tap reading drills: a tap (or any key press) hits the current
   * rhythm group regardless of pitch. Only meaningful in timed reading runs.
   */
  rhythmTap?: boolean;
}

export type EnginePhase = 'idle' | 'countin' | 'playing' | 'settle' | 'complete';
export type TargetStatus = 'pending' | 'hit' | 'missed';
export type Grade = 'perfect' | 'good' | null;
export type Strays = { left: number; right: number; none: number };

export interface TargetState {
  id: string;
  hand: Hand;
  midi: number;
  name: string;
  beat: number;
  duration: number;
  finger?: number;
  /** Index into region.groups. */
  group: number;
  status: TargetStatus;
  grade: Grade;
  /** 1 for a clean hit, 0.75 for a slightly early/late hit, 0 otherwise. */
  credit: number;
}

export interface BarResult {
  /** 0-based bar number in the exercise. */
  bar: number;
  overall: number;
  expected: number;
  hits: number;
  missed: number;
  strays: number;
  /** Notes left unplayed in this bar, in written order. */
  missedNotes: { hand: Hand; midi: number; name: string }[];
}

export interface PassSummary {
  /** 1-based pass number within the run. */
  pass: number;
  overall: number;
  /** Null when that hand was left out of this pass. */
  left: number | null;
  right: number | null;
  expected: { left: number; right: number };
  hits: { left: number; right: number };
  strays: Strays;
  perfect: number;
  good: number;
  missed: number;
  /** Bar-by-bar breakdown for the post-run review, sorted by bar. */
  bars: BarResult[];
  /** Overall ≥ 90 and every hand played scored ≥ 90. */
  clean: boolean;
}

export interface RunSummary {
  exerciseId: string;
  mode: PracticeMode;
  hands: HandFilter;
  /** Slowest tempo scale used during the run (not only the final tempo). */
  tempoScale: number;
  /** 0-based bar range played. Absent on older/synthetic runs, treated as full length. */
  fromBar?: number;
  toBar?: number;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  passes: PassSummary[];
  best: PassSummary;
  cleanPasses: number;
  /** True when every pass in the run was clean. */
  clean: boolean;
  /** True for a one-pass reading run (timed, full piece, no loop). */
  reading: boolean;
}

export interface FeedbackEvent {
  seq: number;
  kind: 'perfect' | 'good' | 'missed' | 'stray';
  hand: Hand | null;
  midi: number;
  name: string;
}

export interface EngineSnapshot {
  phase: EnginePhase;
  config: PracticeConfig;
  region: Region;
  /** 1-based pass number of the current (or last) pass. */
  pass: number;
  /** Group the player should be playing now, or -1. */
  activeGroup: number;
  targets: readonly TargetState[];
  /** Score for the pass in progress (or the just-finished pass). */
  live: PassSummary;
  lastPass: PassSummary | null;
  run: RunSummary | null;
  feedback: FeedbackEvent | null;
  /** Count-in beats shown so far (-1 before it starts). */
  countInBeat: number;
  countInBeats: number;
  /** Friendly explanation when the chosen slice has nothing to play. */
  notice: string | null;
}
