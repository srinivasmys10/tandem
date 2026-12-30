import type { Exercise } from '../../music/exercises';
import type {
  EnginePhase,
  EngineSnapshot,
  PracticeConfig,
  RunSummary,
} from '../../practice/engine';
import type { BarHeat } from '../../practice/history';
import type { ExerciseProgress } from '../../state/progress';
import type { RunOutcome } from '../RunResult';

export type PlayerConfigPatch = Partial<PracticeConfig> & {
  keyboard?: boolean;
  falling?: boolean;
  fingerHints?: boolean;
  tempoLadder?: boolean;
  accompanyVolume?: number;
  noteNames?: boolean;
  readingTap?: boolean;
};

export interface PlayerController {
  start(): void;
  stop(): void;
  pause(): void;
  resume(): void;
  reset(): void;
  setTempo(scale: number): void;
  /** Step-through mode: move one group forward (+1) or back (-1). */
  step(delta: -1 | 1): void;
  phase(): EnginePhase;
  snapshot(): EngineSnapshot | null;
}

export interface ExercisePlayerProps {
  exercise: Exercise;
  config: PracticeConfig;
  onConfigChange(patch: PlayerConfigPatch): void;
  showKeyboard: boolean;
  showFalling: boolean;
  /** Render suggested fingers for notes without an authored finger. */
  showFingerHints?: boolean;
  onRunComplete(run: RunSummary): void;
  outcome: RunOutcome | null;
  progress: ExerciseProgress;
  pressed: Record<number, number>;
  onVirtualNoteOn(note: number): void;
  onVirtualNoteOff(note: number): void;
  onEngine?: (controller: PlayerController | null) => void;
  onGoToNext?: (nextId: string) => void;
  nextExercise?: { id: string; title: string } | null;
  startKeyLabel?: string | null;
  autoStart?: boolean;
  /** True while the surrounding focus session is paused. */
  paused?: boolean;
  /** Hide the "next exercise" actions (used inside focus blocks). */
  focusMode?: boolean;
  /** Single-line staff for rhythm-only reading drills. */
  readingStaff?: 'grand' | 'single-line';
  /** Recent per-bar scores for the practise-score heatmap. */
  barHeat?: ReadonlyMap<number, BarHeat> | null;
  /** Volume of Tandem's playback bus, 0–1. */
  accompanyVolume?: number;
  /** Bump the tempo 5% and restart after a clean run. */
  tempoLadder?: boolean;
  /** Print note names beside noteheads on the guided score. */
  noteNames?: boolean;
  /** Persisted preference for rhythm-tap reading drills. */
  readingTap?: boolean;
}
