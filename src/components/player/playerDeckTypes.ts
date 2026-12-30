import type { Exercise, HandFilter } from '../../music/exercises';
import type { PracticeConfig, PracticeMode } from '../../practice/engine';
import type { PreviewScope } from '../../practice/preview';
import type { ExerciseProgress } from '../../state/progress';
import type { PlayerConfigPatch } from './playerTypes';

export interface PlayerDeckProps {
  exercise: Exercise;
  config: PracticeConfig;
  mode: PracticeMode;
  reading: boolean;
  singleLine: boolean;
  running: boolean;
  focusMode: boolean;
  hands: HandFilter;
  progress: ExerciseProgress;
  bpm: string;
  scalePercent: number;
  accompanyVolume: number;
  previewing: PreviewScope | null;
  showFalling: boolean;
  showKeyboard: boolean;
  showFingerHints: boolean;
  needsHints: boolean;
  hasFingerOverrides: boolean;
  tempoLadder: boolean;
  noteNames: boolean;
  readingTap: boolean;
  onConfigChange: (patch: PlayerConfigPatch) => void;
  handleMode: (next: PracticeMode) => void;
  handleHands: (next: HandFilter) => void;
  handleAccompany: (next: boolean) => void;
  handlePreview: (scope: PreviewScope) => void | Promise<void>;
  handleTempo: (scale: number) => void;
  handleClicks: (next: boolean) => void;
  handleLoop: (next: boolean) => void;
  handleFromBar: (value: number) => void;
  handleToBar: (value: number) => void;
}

export interface DeckHandsModel {
  reading: boolean;
  mode: PracticeMode;
  config: PracticeConfig;
  hands: HandFilter;
  running: boolean;
  accompanyVolume: number;
  previewing: PreviewScope | null;
  scalePercent: number;
  onConfigChange: (patch: PlayerConfigPatch) => void;
  handleMode: (next: PracticeMode) => void;
  handleHands: (next: HandFilter) => void;
  handleAccompany: (next: boolean) => void;
  handlePreview: (scope: PreviewScope) => void | Promise<void>;
}

export interface DeckTransportModel {
  exercise: Exercise;
  config: PracticeConfig;
  reading: boolean;
  running: boolean;
  focusMode: boolean;
  mode: PracticeMode;
  bpm: string;
  scalePercent: number;
  tempoLadder: boolean;
  onConfigChange: (patch: PlayerConfigPatch) => void;
  handleTempo: (scale: number) => void;
  handleLoop: (next: boolean) => void;
  handleFromBar: (value: number) => void;
  handleToBar: (value: number) => void;
}

export interface DeckGuideModel {
  exercise: Exercise;
  config: PracticeConfig;
  reading: boolean;
  singleLine: boolean;
  focusMode: boolean;
  showFalling: boolean;
  showKeyboard: boolean;
  showFingerHints: boolean;
  needsHints: boolean;
  hasFingerOverrides: boolean;
  noteNames: boolean;
  readingTap: boolean;
  progress: ExerciseProgress;
  onConfigChange: (patch: PlayerConfigPatch) => void;
  handleClicks: (next: boolean) => void;
}

