import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Exercise } from '../../music/exercises';
import { ExerciseEngine, type PracticeConfig, type RunSummary } from '../../practice/engine';
import { practiceInput } from '../../practice/input';
import { nextRunLadderTempo } from '../../practice/ladder';
import type { PlayerConfigPatch, PlayerController } from './playerTypes';

interface PlayerEngineOptions {
  exercise: Exercise;
  config: PracticeConfig;
  paused: boolean;
  autoStart: boolean;
  tempoLadder: boolean;
  focusMode: boolean;
  onRunComplete(run: RunSummary): void;
  onEngine?: (controller: PlayerController | null) => void;
  onConfigChange(patch: PlayerConfigPatch): void;
}

/**
 * Owns the ExerciseEngine for one mounted exercise: lifecycle, config mirroring,
 * tempo-ladder scheduling and the external-store subscription.
 */
export function usePlayerEngine({
  exercise,
  config,
  paused,
  autoStart,
  tempoLadder,
  focusMode,
  onRunComplete,
  onEngine,
  onConfigChange,
}: PlayerEngineOptions) {
  const configRef = useRef(config);
  configRef.current = config;
  const onRunCompleteRef = useRef(onRunComplete);
  onRunCompleteRef.current = onRunComplete;
  const onEngineRef = useRef(onEngine);
  onEngineRef.current = onEngine;
  const onConfigChangeRef = useRef(onConfigChange);
  onConfigChangeRef.current = onConfigChange;
  const autoLadderRef = useRef(tempoLadder && !focusMode);
  autoLadderRef.current = tempoLadder && !focusMode;
  const aliveRef = useRef(true);

  const ladderTimerRef = useRef<number | null>(null);
  const clearLadderTimer = useCallback(() => {
    if (ladderTimerRef.current !== null) {
      window.clearTimeout(ladderTimerRef.current);
      ladderTimerRef.current = null;
    }
  }, []);
  const [ladderNotice, setLadderNotice] = useState<number | null>(null);

  const adoptedRef = useRef(false);
  const [engine] = useState<ExerciseEngine>(() => new ExerciseEngine(exercise, configRef.current));
  const [liveEngine, setLiveEngine] = useState<ExerciseEngine>(engine);
  const engineRef = useRef<ExerciseEngine>(engine);
  const lastRunRef = useRef<RunSummary | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  const startEngine = useCallback((active: ExerciseEngine) => {
    void active
      .start()
      .then(() => {
        // The pause may have arrived while audio unlock was awaiting.
        if (pausedRef.current && active.getSnapshot().phase !== 'idle' && active.getSnapshot().phase !== 'complete') {
          active.pause();
        }
      })
      .catch(() => {
        // Starting needs a user gesture for audio; if it fails the run stays idle.
      });
  }, []);

  // One engine per mounted exercise (parents key this component by exercise).
  useEffect(() => {
    aliveRef.current = true;
    const active = adoptedRef.current ? new ExerciseEngine(exercise, configRef.current) : engine;
    adoptedRef.current = true;
    engineRef.current = active;
    setLiveEngine(active);
    lastRunRef.current = null;

    const unsubscribe = active.subscribe(() => {
      const snap = active.getSnapshot();
      if (snap.phase === 'complete' && snap.run && snap.run !== lastRunRef.current) {
        lastRunRef.current = snap.run;
        const finished = snap.run;
        onRunCompleteRef.current(finished);
        clearLadderTimer();
        if (!aliveRef.current) return;
        const currentTempo = active.getSnapshot().config.tempoScale;
        const next =
          autoLadderRef.current && finished.clean && !finished.reading && finished.mode !== 'step'
            ? nextRunLadderTempo(finished.tempoScale, currentTempo)
            : null;
        if (next === null) {
          setLadderNotice(null);
        } else {
          setLadderNotice(next);
          ladderTimerRef.current = window.setTimeout(() => {
            ladderTimerRef.current = null;
            if (!aliveRef.current) return;
            const current = active.getSnapshot();
            if (current.phase !== 'complete' || current.run !== finished) return;
            if (!autoLadderRef.current) return;
            active.setTempoScale(next);
            onConfigChangeRef.current({ tempoScale: next });
            startEngine(active);
          }, 1300);
        }
      }
    });

    onEngineRef.current?.({
      start: () => startEngine(active),
      stop: () => active.stop(),
      pause: () => active.pause(),
      resume: () => active.resume(),
      reset: () => active.reset(),
      setTempo: (scale: number) => active.setTempoScale(scale),
      step: (delta: -1 | 1) => active.step(delta),
      phase: () => active.getSnapshot().phase,
      snapshot: () => active.getSnapshot(),
    });

    return () => {
      // Unmounting mid-run (skip block, end session, switching exercise or
      // view) must still finish the run so its partial pass is recorded.
      aliveRef.current = false;
      clearLadderTimer();
      const phase = active.getSnapshot().phase;
      if (phase === 'countin' || phase === 'playing' || phase === 'settle') {
        active.stop();
      }
      // stop() can publish a clean completion and let the subscriber above
      // schedule a new ladder timer. Clear anything it created before the
      // subscription is removed.
      clearLadderTimer();
      onEngineRef.current?.(null);
      unsubscribe();
      active.dispose();
    };
  }, [clearLadderTimer, engine, exercise, startEngine]);

  // Mirror configuration changes into the engine. Tempo stays live; structural
  // changes reset an idle run to the new slice.
  useEffect(() => {
    const active = engineRef.current;
    if (!active) return;
    const current = active.getSnapshot().config;
    if (Math.abs(current.tempoScale - config.tempoScale) > 1e-9) {
      active.setTempoScale(config.tempoScale);
    }
    if (
      current.mode !== config.mode ||
      current.hands !== config.hands ||
      current.loop !== config.loop ||
      current.fromBar !== config.fromBar ||
      current.toBar !== config.toBar ||
      (current.reading === true) !== (config.reading === true) ||
      (current.rhythmTap === true) !== (config.rhythmTap === true)
    ) {
      active.setConfig({
        mode: config.mode,
        hands: config.hands,
        loop: config.loop,
        fromBar: config.fromBar,
        toBar: config.toBar,
        reading: config.reading === true,
        rhythmTap: config.rhythmTap === true,
        accompany: config.accompany,
      });
    }
    if (current.click !== config.click) active.setClick(config.click);
    if (active.getSnapshot().config.accompany !== config.accompany) {
      active.setAccompany(config.accompany);
    }
  }, [
    engine,
    config.mode,
    config.hands,
    config.loop,
    config.fromBar,
    config.toBar,
    config.click,
    config.tempoScale,
    config.accompany,
    config.reading,
    config.rhythmTap,
  ]);

  // A pending tempo-ladder restart belongs to the current settings; any
  // manual change cancels it.
  useEffect(() => {
    clearLadderTimer();
  }, [
    clearLadderTimer,
    config.mode,
    config.hands,
    config.loop,
    config.fromBar,
    config.toBar,
    config.tempoScale,
    config.accompany,
    config.reading,
    config.rhythmTap,
  ]);

  // Played notes (MIDI and the on-screen practise keys) feed the engine.
  useEffect(
    () => practiceInput.subscribe((midi, at) => engineRef.current?.noteOn(midi, at)),
    [],
  );

  // Pause a timed run when the tab is hidden: the animation-frame clock stops
  // while hidden, so without this the returning tab sees a burst of missed notes.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'hidden') return;
      const active = engineRef.current;
      if (!active) return;
      const phase = active.getSnapshot().phase;
      if (phase === 'countin' || phase === 'playing' || phase === 'settle') active.pause();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Follow a surrounding focus session's pause/resume state.
  useEffect(() => {
    const active = engineRef.current;
    if (!active) return;
    if (paused) active.pause();
    else active.resume();
  }, [paused]);

  // Optionally begin as soon as the block opens (used by focus blocks). Track
  // the engine rather than a boolean so StrictMode's effect replay or an
  // adopted engine still gets its auto-start exactly once.
  const autoStartedForRef = useRef<ExerciseEngine | null>(null);
  useEffect(() => {
    if (!autoStart || paused) return;
    const active = engineRef.current;
    if (!active || autoStartedForRef.current === active) return;
    autoStartedForRef.current = active;
    startEngine(active);
  }, [autoStart, paused, startEngine]);

  // Subscribe to the engine currently owned by this hook. Keeping its identity
  // in state makes useSyncExternalStore re-subscribe when an effect swaps in a
  // new engine for the same mounted exercise.
  const subscribe = useCallback(
    (listener: () => void) => liveEngine.subscribe(listener),
    [liveEngine],
  );
  const getSnapshot = useCallback(() => liveEngine.getSnapshot(), [liveEngine]);
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const startFromTop = useCallback(
    (active: ExerciseEngine) => {
      clearLadderTimer();
      if (active.getSnapshot().config.reading === true) {
        void active.startReading().catch(() => undefined);
      } else {
        startEngine(active);
      }
    },
    [clearLadderTimer, startEngine],
  );

  return {
    engineRef,
    snapshot,
    ladderNotice,
    setLadderNotice,
    clearLadderTimer,
    startEngine,
    startFromTop,
  };
}
