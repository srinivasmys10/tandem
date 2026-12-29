import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  MAX_TEMPO_SCALE,
  MIN_TEMPO_SCALE,
  handShort,
  type Exercise,
  type Hand,
  type HandFilter,
} from '../music/exercises';
import {
  ExerciseEngine,
  type EnginePhase,
  type EngineSnapshot,
  type PassSummary,
  type PracticeConfig,
  type PracticeMode,
  type RunSummary,
} from '../practice/engine';
import { audioEngine } from '../audio/audioEngine';
import { needsFingerHints, suggestFingers } from '../music/fingering';
import { practiceInput } from '../practice/input';
import type { BarHeat } from '../practice/history';
import { nextLadderTempo, nextRunLadderTempo } from '../practice/ladder';
import { PreviewGuard, schedulePreview, type PreviewScope } from '../practice/preview';
import { otherHand } from '../practice/accompaniment';
import {
  fingeringStore,
  getFingerOverrides,
  nextFingerValue,
  setFingerOverride,
} from '../state/fingering';
import { isMastered, type ExerciseProgress } from '../state/progress';
import { useStore } from '../state/store';
import { FallingLane } from './FallingLane';
import { RunResult, type RunOutcome } from './RunResult';

export type { RunOutcome } from './RunResult';
import { PlayIcon, StopIcon } from './Icons';
import { ScoreSheet } from './ScoreSheet';
import { PlayerDeck } from './PlayerDeck';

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

interface ExercisePlayerProps {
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
  /** Recent per-bar scores for the practice-score heatmap. */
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

const HAND_COLOUR: Record<Hand, string> = {
  left: 'var(--hand-left)',
  right: 'var(--hand-right)',
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function snapScale(value: number): number {
  return Math.round(clamp(value, MIN_TEMPO_SCALE, MAX_TEMPO_SCALE) * 100) / 100;
}

function formatBpm(value: number): string {
  return Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1);
}

function scoreText(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

function passNote(pass: PassSummary): string {
  const parts = [`Overall ${pass.overall}%`];
  parts.push(`left ${pass.left === null ? 'not played' : `${pass.left}%`}`);
  parts.push(`right ${pass.right === null ? 'not played' : `${pass.right}%`}`);
  return parts.join(', ');
}

export function ExercisePlayer({
  exercise,
  config,
  onConfigChange,
  showKeyboard,
  showFalling,
  showFingerHints = true,
  onRunComplete,
  outcome,
  progress,
  pressed,
  onVirtualNoteOn,
  onVirtualNoteOff,
  onEngine,
  onGoToNext,
  nextExercise,
  startKeyLabel,
  autoStart = false,
  paused = false,
  focusMode = false,
  readingStaff,
  barHeat,
  accompanyVolume = 0.75,
  tempoLadder = false,
  noteNames = false,
  readingTap = false,
}: ExercisePlayerProps) {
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

  const ladderTimerRef = useRef<number | null>(null);
  const clearLadderTimer = useCallback(() => {
    if (ladderTimerRef.current !== null) {
      window.clearTimeout(ladderTimerRef.current);
      ladderTimerRef.current = null;
    }
  }, []);
  const [ladderNotice, setLadderNotice] = useState<number | null>(null);
  const [previewing, setPreviewing] = useState<PreviewScope | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const previewGuardRef = useRef(new PreviewGuard());
  const aliveRef = useRef(true);
  useEffect(
    () => () => {
      aliveRef.current = false;
    },
    [],
  );

  const adoptedRef = useRef(false);
  const [engine] = useState<ExerciseEngine>(() => new ExerciseEngine(exercise, configRef.current));
  const engineRef = useRef<ExerciseEngine>(engine);
  const lastRunRef = useRef<RunSummary | null>(null);
  const [announcement, setAnnouncement] = useState('');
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
    const active = adoptedRef.current ? new ExerciseEngine(exercise, configRef.current) : engine;
    adoptedRef.current = true;
    engineRef.current = active;
    lastRunRef.current = null;

    const unsubscribe = active.subscribe(() => {
      const snap = active.getSnapshot();
      if (snap.phase === 'complete' && snap.run && snap.run !== lastRunRef.current) {
        lastRunRef.current = snap.run;
        const finished = snap.run;
        onRunCompleteRef.current(finished);
        clearLadderTimer();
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
      clearLadderTimer();
      const phase = active.getSnapshot().phase;
      if (phase === 'countin' || phase === 'playing' || phase === 'settle') {
        active.stop();
      }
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

  // Apply the accompaniment/preview volume to the shared playback bus.
  useEffect(() => {
    audioEngine.setAccompanimentVolume(accompanyVolume);
  }, [accompanyVolume]);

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

  // Played notes (MIDI and the on-screen practice keys) feed the engine.
  useEffect(
    () => practiceInput.subscribe((midi, at) => engineRef.current?.noteOn(midi, at)),
    [],
  );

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

  const subscribe = useCallback(
    (listener: () => void) => (engineRef.current ? engineRef.current.subscribe(listener) : () => undefined),
    [],
  );
  const getSnapshot = useCallback(
    () => engineRef.current?.getSnapshot() ?? engine.getSnapshot(),
    [engine],
  );
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const { phase, region, targets, activeGroup, live, run, feedback } = snapshot;
  const mode = snapshot.config.mode;
  const reading = snapshot.config.reading === true;
  const singleLine = reading && readingStaff === 'single-line';
  // Rhythm-tap reading drills: Space taps the current group. Captured before
  // the global shortcut handler so it never starts/stops the run.
  const rhythmTapActive = reading && singleLine && snapshot.config.rhythmTap === true;
  useEffect(() => {
    if (!rhythmTapActive) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      const active = engineRef.current;
      const snap = active?.getSnapshot();
      const accepting =
        snap &&
        (snap.phase === 'playing' ||
          snap.phase === 'countin' ||
          (snap.phase === 'settle' && snap.pass > 1));
      if (!active || !accepting) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) active.tap();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [rhythmTapActive]);

  const running = phase === 'countin' || phase === 'playing' || phase === 'settle';
  const smooth = phase === 'countin' || phase === 'playing';
  const fingeringState = useStore(fingeringStore);
  const fingerOverrides = useMemo(
    () => getFingerOverrides(fingeringState, exercise.id),
    [fingeringState, exercise.id],
  );
  const hasFingerOverrides = Object.keys(fingerOverrides).length > 0;
  const needsHints = useMemo(() => needsFingerHints(exercise), [exercise]);
  const fingerHints = useMemo(
    () =>
      showFingerHints && !reading && (needsHints || hasFingerOverrides)
        ? suggestFingers(exercise, fingerOverrides)
        : null,
    [exercise, fingerOverrides, hasFingerOverrides, needsHints, reading, showFingerHints],
  );

  const playheadBeat = useMemo(() => {
    if (phase === 'idle') return region.groups[0]?.beat ?? region.fromBeat;
    if (phase === 'complete') return region.toBeat;
    if (mode === 'wait' && (phase === 'playing' || phase === 'settle')) {
      return activeGroup >= 0
        ? (region.groups[activeGroup]?.beat ?? region.toBeat)
        : region.toBeat;
    }
    if (phase === 'settle') {
      return activeGroup >= 0 ? (region.groups[activeGroup]?.beat ?? region.fromBeat) : region.fromBeat;
    }
    return engineRef.current?.beatNow() ?? region.fromBeat;
  }, [activeGroup, mode, phase, region, targets, live, snapshot]);

  const getBeat = useCallback(() => engineRef.current?.beatNow() ?? 0, []);

  // Screen-reader announcements for phases and wait-mode prompts.
  const activeGroupNames = useMemo(() => {
    if (activeGroup < 0 || phase === 'idle' || phase === 'complete') return '';
    const group = region.groups[activeGroup];
    if (!group) return '';
    return group.notes
      .filter((note) => {
        const target = targets.find((entry) => entry.beat === note.beat && entry.hand === note.hand && entry.midi === note.midi);
        return target?.status === 'pending';
      })
      .map((note) => `${note.name}, ${handShort(note.hand).toLowerCase()} hand`)
      .join('; ');
  }, [activeGroup, phase, region, targets]);

  useEffect(() => {
    if (phase === 'countin') {
      setAnnouncement(`Count-in, ${snapshot.countInBeats} beats.`);
    } else if (phase === 'playing') {
      if (mode === 'step') {
        setAnnouncement(
          activeGroupNames
            ? `Step ${activeGroup + 1} of ${region.groups.length}. ${activeGroupNames}.`
            : `Step ${activeGroup + 1} of ${region.groups.length}.`,
        );
      } else if (mode === 'wait') {
        setAnnouncement(
          activeGroupNames ? `Pass ${snapshot.pass}. Now play: ${activeGroupNames}.` : `Pass ${snapshot.pass}.`,
        );
      } else if (reading) {
        setAnnouncement('Reading run started. Keep with the beat and play each written note once.');
      } else {
        setAnnouncement(`Pass ${snapshot.pass} started. Keep with the beat.`);
      }
    } else if (phase === 'settle') {
      setAnnouncement('Nice. Get ready for the next notes.');
    } else if (phase === 'complete' && snapshot.lastPass) {
      setAnnouncement(
        reading
          ? `Reading run complete. ${passNote(snapshot.lastPass)}. ${snapshot.lastPass.clean ? 'Clean read.' : ''}`
          : `Pass complete. ${passNote(snapshot.lastPass)}. ${snapshot.lastPass.clean ? 'Clean pass.' : ''}`,
      );
    } else if (phase === 'idle') {
      setAnnouncement(reading ? 'Ready to read.' : 'Ready.');
    }
  }, [
    phase,
    mode,
    reading,
    snapshot.pass,
    snapshot.countInBeats,
    snapshot.lastPass,
    activeGroup,
    activeGroupNames,
    region.groups.length,
  ]);

  useEffect(() => {
    if (running && (previewing !== null || previewTimerRef.current !== null)) stopPreview();
  }, [previewing, running, stopPreview]);

  // ── Actions ────────────────────────────────────────────────────────────

  const startFromTop = useCallback((active: ExerciseEngine) => {
    clearLadderTimer();
    if (active.getSnapshot().config.reading === true) {
      void active.startReading().catch(() => undefined);
    } else {
      startEngine(active);
    }
  }, [clearLadderTimer, startEngine]);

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

  const handleMode = (next: PracticeMode) => {
    if (next !== mode && !running) onConfigChange({ mode: next });
  };

  const handleHands = (next: HandFilter) => {
    if (next !== snapshot.config.hands && !running) onConfigChange({ hands: next });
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
    startEngine(active);
  };

  /** Turn Repeat on for a weak bar range and start playing it straight away. */
  const handleLoopBars = (fromBar: number, toBar: number) => {
    const active = engineRef.current;
    if (!active) return;
    const patch = { loop: true, fromBar, toBar };
    active.setConfig(patch);
    onConfigChange(patch);
    startEngine(active);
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
      if (active.getSnapshot().phase === 'idle' || active.getSnapshot().phase === 'complete') {
        active.setClick(next);
      }
    }
    onConfigChange({ click: next });
  };

  const scalePercent = Math.round(config.tempoScale * 100);
  const bpm = formatBpm(exercise.baseBpm * config.tempoScale);
  const displayScores = phase === 'complete' && run ? run.best : live;
  const outcomeForRun = outcome && run && outcome.run === run && phase === 'complete' ? outcome : null;
  const showGuide = reading ? showKeyboard : showFalling || showKeyboard;
  const phaseLabel =
    paused && running
      ? 'Paused'
      : phase === 'idle'
      ? reading
        ? 'Ready to sight-read'
        : mode === 'step'
          ? 'Ready to step through'
          : mode === 'wait'
            ? 'Ready when you are'
            : 'Count-in, then off you go'
      : phase === 'countin'
        ? `Count-in · ${Math.min(snapshot.countInBeats, Math.max(0, snapshot.countInBeat) + 1)} of ${snapshot.countInBeats}`
        : phase === 'playing'
          ? reading
            ? 'One-pass reading · keep with the beat'
            : mode === 'step'
              ? `Step ${Math.max(1, activeGroup + 1)} of ${region.groups.length} · use ← and →`
              : mode === 'wait'
                ? `Pass ${snapshot.pass} · play the highlighted keys`
                : `Pass ${snapshot.pass} · keep with the beat`
          : phase === 'settle'
            ? mode === 'wait'
              ? snapshot.lastPass && snapshot.pass > snapshot.lastPass.pass
                ? 'Nice pass — here we go again'
                : 'Next…'
              : 'Breathe — round again'
            : run?.clean
              ? reading
                ? 'Reading complete · clean'
                : 'Pass complete · clean'
              : reading
                ? 'Reading complete'
                : 'Pass complete';

  const startLabel = running
    ? 'Stop'
    : reading
      ? phase === 'complete'
        ? 'Read again'
        : 'Start reading'
      : phase === 'complete'
        ? 'Go again'
        : mode === 'step'
          ? 'Start step-through'
          : 'Start practice';
  const startAria = running
    ? 'Stop'
    : reading
      ? phase === 'complete'
        ? 'Read the drill again'
        : 'Start reading run'
      : phase === 'complete'
        ? 'Play the exercise again'
        : mode === 'step'
          ? 'Start stepping through the notes'
          : 'Start practice';
  const stepGroupBeat = activeGroup >= 0 ? (region.groups[activeGroup]?.beat ?? 0) : 0;
  const stepBar = Math.floor(stepGroupBeat / exercise.barBeats + 1e-6) + 1;
  const heatEntries =
    !reading && barHeat ? [...barHeat.values()].sort((a, b) => a.bar - b.bar) : [];
  const heatSummary = heatEntries
    .map((entry) => `bar ${entry.bar + 1} ${entry.level}, ${Math.round(entry.score)}%`)
    .join('; ');

  return (
    <div
      className="player"
      data-phase={phase}
      data-mode={mode}
      data-reading={reading ? 'true' : 'false'}
      data-paused={paused ? 'true' : 'false'}
    >
      <div className="player-bar">
        <div className="player-transport">
          <button
            type="button"
            className="button-primary player-start"
            data-running={running}
            onClick={handleStartStop}
            aria-label={startAria}
            aria-keyshortcuts={startKeyLabel ?? undefined}
          >
            {running ? <StopIcon size={22} /> : <PlayIcon size={22} />}
            {startLabel}
            {!running && startKeyLabel && (
              <kbd className="keycap" aria-hidden="true">
                {startKeyLabel}
              </kbd>
            )}
          </button>
          <div className="player-state" aria-hidden="true">
            <span className="player-phase">
              {phase === 'countin' && <span className="countin-dot" />}
              {phaseLabel}
            </span>
            <span className="player-sub">
              {region.barCount} {region.barCount === 1 ? 'bar' : 'bars'} · {bpm} BPM
              {reading
                ? ' · one pass, no guidance'
                : mode === 'step'
                  ? ' · step through'
                  : mode === 'wait'
                    ? ' · wait for you'
                    : ' · with the beat'}
            </span>
          </div>
        </div>

        {mode === 'step' ? (
          <div className="score-cards step-readout" role="status" aria-label="Step through progress">
            <div className="score-card step-card">
              <span className="score-card-label">{phase === 'idle' ? 'To step' : 'Step'}</span>
              <span className="score-card-value">
                {phase === 'idle'
                  ? `${region.groups.length} ${region.groups.length === 1 ? 'beat' : 'beats'}`
                  : `${Math.max(1, activeGroup + 1)} of ${region.groups.length}`}
              </span>
            </div>
            <div className="score-card step-card">
              <span className="score-card-label">Bar</span>
              <span className="score-card-value">
                {phase === 'idle' ? '—' : `${stepBar} / ${exercise.barCount}`}
              </span>
            </div>
            <p className="step-readout-hint">
              {phase === 'playing'
                ? 'Use ← and → to walk the notes. Nothing is scored here.'
                : 'No clock and no score: start, then walk the notes with ← and →.'}
            </p>
          </div>
        ) : (
        <div className="score-cards" role="group" aria-label="Scores for this pass">
          <div className="score-card score-card-overall" data-score={displayScores.overall >= 90 ? 'clean' : 'open'}>
            <span className="score-card-label">Overall</span>
            <span className="score-card-value">{displayScores.overall}%</span>
            <span className="score-meter" aria-hidden="true">
              <span className="score-meter-fill" style={{ width: `${displayScores.overall}%` }} />
              <span className="score-meter-mark" />
            </span>
          </div>
          {(['left', 'right'] as const).map((hand) => {
            const value = displayScores[hand];
            const active = region.hands === 'both' || region.hands === hand;
            return (
              <div
                key={hand}
                className="score-card score-card-hand"
                data-hand={hand}
                data-score={value !== null && value >= 90 ? 'clean' : 'open'}
                data-muted={active ? 'false' : 'true'}
              >
                <span className="score-card-label">
                  <span className="hand-dot" style={{ background: HAND_COLOUR[hand] }} aria-hidden="true" />
                  {hand === 'left' ? 'Left hand' : 'Right hand'}
                </span>
                <span className="score-card-value">{active ? scoreText(value) : '—'}</span>
              </div>
            );
          })}
        </div>
        )}

        {heatEntries.length > 0 && (
          <div className="heat-legend" role="group" aria-label="Bar heat from recent runs">
            <span className="heat-legend-label">Recent bars</span>
            <span className="heat-legend-item">
              <span className="heat-swatch" data-level="clean" aria-hidden="true" />
              Clean 90%+
            </span>
            <span className="heat-legend-item">
              <span className="heat-swatch" data-level="shaky" aria-hidden="true" />
              Shaky 70–89%
            </span>
            <span className="heat-legend-item">
              <span className="heat-swatch" data-level="weak" aria-hidden="true" />
              Weak under 70%
            </span>
            <span className="heat-legend-item">
              Select a bar to loop it
            </span>
            <span className="sr-only">Recent bar scores: {heatSummary}.</span>
          </div>
        )}
      </div>

      {snapshot.notice && (
        <p className="player-notice" role="status">
          {snapshot.notice}
        </p>
      )}

      <div className="player-sheet">
        <ScoreSheet
          exercise={exercise}
          region={region}
          targets={targets}
          activeGroup={activeGroup}
          smooth={smooth}
          beat={playheadBeat}
          getBeat={getBeat}
          layer={reading ? 'reading' : 'guided'}
          singleLine={singleLine}
          fingerHints={fingerHints}
          barHeat={reading ? null : barHeat}
          onBarClick={!reading && !focusMode && !running ? handleBarClick : undefined}
          noteNames={!reading && noteNames}
          fingerOverrides={reading ? undefined : fingerOverrides}
          onFingerClick={!reading && !focusMode && !running ? handleFingerClick : undefined}
        />

        {snapshot.countInBeat >= 0 && phase === 'countin' && (
          <div className="countin-badge" aria-hidden="true">
            <span>{snapshot.countInBeat + 1}</span>
          </div>
        )}

        {feedback && phase !== 'idle' && (
          <div
            key={feedback.seq}
            className="feedback-chip"
            data-kind={feedback.kind}
            data-hand={feedback.hand ?? 'none'}
            aria-hidden="true"
          >
            <span className="feedback-kind">
              {feedback.kind === 'perfect'
                ? 'Perfect'
                : feedback.kind === 'good'
                  ? 'Good'
                  : feedback.kind === 'missed'
                    ? 'Missed'
                    : 'Stray'}
            </span>
            <span className="feedback-note">{feedback.name}</span>
          </div>
        )}
      </div>

      {showGuide && (
        <FallingLane
          exercise={exercise}
          targets={targets}
          activeGroup={activeGroup}
          mode={mode}
          phase={phase}
          clock={engine}
          pressed={pressed}
          showLane={!reading && showFalling}
          showKeyboard={showKeyboard}
          fingerHints={fingerHints}
          onNoteOn={onVirtualNoteOn}
          onNoteOff={onVirtualNoteOff}
        />
      )}

      {phase === 'complete' && run && (
        <RunResult
          run={run}
          outcome={outcomeForRun}
          progress={progress}
          reading={reading}
          onAgain={() => {
            const active = engineRef.current;
            if (active) startFromTop(active);
          }}
          onTryFaster={
            !reading && run.clean && config.tempoScale < MAX_TEMPO_SCALE - 1e-9
              ? handleTryFaster
              : undefined
          }
          ladderNotice={ladderNotice}
          onNext={
            !focusMode &&
            onGoToNext &&
            nextExercise &&
            (reading || outcomeForRun?.unlockedId || isMastered(progress))
              ? () => onGoToNext(nextExercise.id)
              : undefined
          }
          onLoopBars={!reading && !focusMode ? handleLoopBars : undefined}
          showReview={!focusMode}
          nextExercise={nextExercise ?? null}
        />
      )}

      <PlayerDeck
        exercise={exercise}
        config={config}
        mode={mode}
        reading={reading}
        singleLine={singleLine}
        running={running}
        focusMode={focusMode}
        hands={snapshot.config.hands}
        progress={progress}
        bpm={bpm}
        scalePercent={scalePercent}
        accompanyVolume={accompanyVolume}
        previewing={previewing}
        showFalling={showFalling}
        showKeyboard={showKeyboard}
        showFingerHints={showFingerHints}
        needsHints={needsHints}
        hasFingerOverrides={hasFingerOverrides}
        tempoLadder={tempoLadder}
        noteNames={noteNames}
        readingTap={readingTap}
        onConfigChange={onConfigChange}
        handleMode={handleMode}
        handleHands={handleHands}
        handleAccompany={handleAccompany}
        handlePreview={handlePreview}
        handleTempo={handleTempo}
        handleClicks={handleClicks}
        handleLoop={handleLoop}
        handleFromBar={handleFromBar}
        handleToBar={handleToBar}
      />

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
