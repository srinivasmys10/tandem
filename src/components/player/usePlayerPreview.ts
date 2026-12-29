import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import type { Exercise, Region } from '../../music/exercises';
import { otherHand } from '../../practice/accompaniment';
import type { ExerciseEngine, PracticeConfig } from '../../practice/engine';
import { PreviewGuard, schedulePreview, type PreviewScope } from '../../practice/preview';

interface PlayerPreviewOptions {
  exercise: Exercise;
  config: PracticeConfig;
  phase: string;
  running: boolean;
  region: Region;
  engineRef: RefObject<ExerciseEngine | null>;
}

/** Demo playback for all/left/right/other-hand previews, cancelled on run or unmount. */
export function usePlayerPreview({
  exercise,
  config,
  phase,
  running,
  region,
  engineRef,
}: PlayerPreviewOptions) {
  const [previewing, setPreviewing] = useState<PreviewScope | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const previewGuardRef = useRef(new PreviewGuard());
  const aliveRef = useRef(true);
  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  const stopPreview = useCallback(() => {
    previewGuardRef.current.cancel();
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    audioEngine.cancelScheduledAccompaniment();
    setPreviewing(null);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  useEffect(() => {
    if (running && (previewing !== null || previewTimerRef.current !== null)) stopPreview();
  }, [previewing, running, stopPreview]);

  const handlePreview = async (scope: PreviewScope) => {
    const active = engineRef.current;
    const currentPhase = active?.getSnapshot().phase ?? phase;
    if (currentPhase !== 'idle' && currentPhase !== 'complete') return;
    if (scope === 'other' && otherHand(config.hands) === null) return;
    stopPreview();
    const previewToken = previewGuardRef.current.begin();
    const context = await audioEngine.unlock();
    if (!context || !aliveRef.current || !previewGuardRef.current.isCurrent(previewToken)) {
      return;
    }
    const phaseNow = active?.getSnapshot().phase ?? 'idle';
    if (phaseNow !== 'idle' && phaseNow !== 'complete') return;
    const regionNow = active?.getSnapshot().region ?? region;
    const { notes, totalMs } = schedulePreview(exercise, regionNow, scope, config.tempoScale);
    if (notes.length === 0) return;
    const base = context.currentTime + 0.06;
    for (const note of notes) {
      audioEngine.playScheduled(
        note.midi,
        note.velocity,
        base + note.atMs / 1000,
        note.durationMs / 1000,
      );
    }
    setPreviewing(scope);
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
    }
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      if (previewGuardRef.current.isCurrent(previewToken)) setPreviewing(null);
    }, totalMs + 120);
  };

  return { previewing, stopPreview, handlePreview };
}
