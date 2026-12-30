import type { Exercise, HandFilter } from '../../music/exercises';
import type { EnginePhase, ExerciseEngine, PracticeConfig, PracticeMode } from '../../practice/engine';
import { nextLadderTempo } from '../../practice/ladder';
import { nextFingerValue, setFingerOverride } from '../../state/fingering';
import { snapScale } from '../playerDisplay';
import type { PlayerConfigPatch } from './playerTypes';

interface PlayerActionOptions {
  exercise: Exercise;
  config: PracticeConfig;
  mode: PracticeMode;
  reading: boolean;
  focusMode: boolean;
  running: boolean;
  hands: HandFilter;
  phase: EnginePhase;
  fingerOverrides: Record<string, number>;
  engineRef: { readonly current: ExerciseEngine | null };
  stopPreview: () => void;
  clearLadderTimer: () => void;
  setLadderNotice: (notice: number | null) => void;
  startFromTop: (active: ExerciseEngine) => void;
  onConfigChange: (patch: PlayerConfigPatch) => void;
}

/** User actions shared by the player toolbar, score and deck controls. */
export function usePlayerActions({
  exercise,
  config,
  mode,
  reading,
  focusMode,
  running,
  hands,
  phase,
  fingerOverrides,
  engineRef,
  stopPreview,
  clearLadderTimer,
  setLadderNotice,
  startFromTop,
  onConfigChange,
}: PlayerActionOptions) {
  const handleStartStop = () => {
    const active = engineRef.current;
    if (!active) return;
    const current = active.getSnapshot().phase;
    stopPreview();
    clearLadderTimer();
    setLadderNotice(null);
    if (current === 'idle' || current === 'complete') {
      startFromTop(active);
    } else {
      active.stop();
    }
  };

  const handleTempo = (scale: number) => {
    const next = snapScale(scale);
    clearLadderTimer();
    setLadderNotice(null);
    engineRef.current?.setTempoScale(next);
    onConfigChange({ tempoScale: next });
  };

  /** Result-slip "Try 5% faster": bump the tempo and start another run. */
  const handleTryFaster = () => {
    const active = engineRef.current;
    if (!active) return;
    const next = nextLadderTempo(config.tempoScale);
    if (next === null) return;
    clearLadderTimer();
    setLadderNotice(next);
    active.setTempoScale(next);
    onConfigChange({ tempoScale: next });
    startFromTop(active);
  };

  const handleFingerClick = (key: string) => {
    if (reading || focusMode) return;
    const currentPhase = engineRef.current?.getSnapshot().phase ?? phase;
    if (currentPhase !== 'idle' && currentPhase !== 'complete') return;
    setFingerOverride(exercise.id, key, nextFingerValue(fingerOverrides[key]));
  };

  const handleMode = (next: PracticeMode) => {
    if (next !== mode && !running) onConfigChange({ mode: next });
  };

  const handleHands = (next: HandFilter) => {
    if (next !== hands && !running) onConfigChange({ hands: next });
  };

  const handleLoop = (next: boolean) => {
    if (!running) onConfigChange({ loop: next });
  };

  const handleAccompany = (next: boolean) => {
    const active = engineRef.current;
    if (active) active.setAccompany(next);
    onConfigChange({ accompany: next });
  };

  /** Click a bar on the score: loop it (wait/timed) or walk just that bar (step). */
  const handleBarClick = (bar: number) => {
    const active = engineRef.current;
    if (!active || reading || running) return;
    if (mode === 'step') {
      const patch = { fromBar: bar, toBar: bar };
      active.setConfig(patch);
      onConfigChange(patch);
      return;
    }
    const patch = { loop: true, fromBar: bar, toBar: bar };
    active.setConfig(patch);
    onConfigChange(patch);
    startFromTop(active);
  };

  /** Turn Repeat on for a weak bar range and start playing it straight away. */
  const handleLoopBars = (fromBar: number, toBar: number) => {
    const active = engineRef.current;
    if (!active) return;
    const patch = { loop: true, fromBar, toBar };
    active.setConfig(patch);
    onConfigChange(patch);
    startFromTop(active);
  };

  const handleFromBar = (value: number) => {
    onConfigChange({ fromBar: value, toBar: Math.max(value, config.toBar) });
  };

  const handleToBar = (value: number) => {
    onConfigChange({ toBar: value, fromBar: Math.min(value, config.fromBar) });
  };

  const handleClicks = (next: boolean) => {
    const active = engineRef.current;
    if (active) {
      const current = active.getSnapshot().phase;
      if (current === 'idle' || current === 'complete') active.setClick(next);
    }
    onConfigChange({ click: next });
  };

  return {
    handleStartStop,
    handleTempo,
    handleTryFaster,
    handleFingerClick,
    handleMode,
    handleHands,
    handleLoop,
    handleAccompany,
    handleBarClick,
    handleLoopBars,
    handleFromBar,
    handleToBar,
    handleClicks,
  };
}
