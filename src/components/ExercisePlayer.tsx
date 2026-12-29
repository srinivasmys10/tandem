import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import {
  MAX_TEMPO_SCALE,
  MIN_TEMPO_SCALE,
  TEMPO_STEP,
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
import { groupBarRuns, reviewBars } from '../practice/review';
import type { BarHeat } from '../practice/history';
import { nextLadderTempo } from '../practice/ladder';
import { schedulePreview, type PreviewScope } from '../practice/preview';
import { otherHand } from '../practice/accompaniment';
import {
  clearExerciseFingerOverrides,
  fingeringStore,
  getFingerOverrides,
  nextFingerValue,
  setFingerOverride,
} from '../state/fingering';
import { isMastered, type ExerciseProgress } from '../state/progress';
import { useStore } from '../state/store';
import { FallingLane } from './FallingLane';
import { PlayIcon, StopIcon } from './Icons';
import { ScoreSheet } from './ScoreSheet';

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

export interface RunOutcome {
  run: RunSummary;
  progress: ExerciseProgress;
  becameMastered: boolean;
  unlockedId: string | null;
  unlockedTitle?: string | null;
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
        const next =
          autoLadderRef.current && finished.clean && !finished.reading && finished.mode !== 'step'
            ? nextLadderTempo(finished.tempoScale)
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
    if (previewTimerRef.current !== null) {
      window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
    audioEngine.cancelScheduledAccompaniment();
    setPreviewing(null);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  // Played notes (MIDI and the on-screen practice keys) feed the engine.
  useEffect(() => practiceInput.subscribe((midi) => engineRef.current?.noteOn(midi)), []);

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
      if (!active || active.getSnapshot().phase !== 'playing') return;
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
    const context = await audioEngine.unlock();
    if (!context || !aliveRef.current) return;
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
    previewTimerRef.current = window.setTimeout(() => {
      previewTimerRef.current = null;
      setPreviewing(null);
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

      <div className="deck" data-reading={reading ? 'true' : 'false'} aria-label="Practice controls">
        {reading && (
          <div className="deck-group deck-reading-note">
            <span className="deck-label">Reading run</span>
            <p className="deck-reading-copy">
              One timed pass from the first bar to the last, with the count-in. Hand colours,
              falling notes and looping are off so you read the staff itself. Reading is a parallel
              track — your piece progress is untouched.
            </p>
          </div>
        )}
        {!reading && (
        <div className="deck-group">
          <span className="deck-label" id="deck-mode-label">
            Mode
          </span>
          <div className="segmented" role="group" aria-labelledby="deck-mode-label">
            <button
              type="button"
              className="segment"
              aria-pressed={mode === 'wait'}
              disabled={running}
              onClick={() => handleMode('wait')}
              data-shortcut="mode-wait"
            >
              Wait for me
            </button>
            <button
              type="button"
              className="segment"
              aria-pressed={mode === 'timed'}
              disabled={running}
              onClick={() => handleMode('timed')}
              data-shortcut="mode-timed"
            >
              With the beat
            </button>
            <button
              type="button"
              className="segment"
              aria-pressed={mode === 'step'}
              disabled={running}
              onClick={() => handleMode('step')}
              data-shortcut="mode-step"
            >
              Step through
            </button>
          </div>
          <p className="deck-hint">
            {mode === 'wait'
              ? 'The score waits at each note until you play it.'
              : mode === 'step'
                ? 'Walk the notes with ← and →, no clock and no score.'
                : 'A one-bar count-in, then the score moves at tempo.'}
          </p>
        </div>
        )}

        {!reading && (
        <div className="deck-group">
          <span className="deck-label" id="deck-hands-label">
            Hands
          </span>
          <div className="segmented" role="group" aria-labelledby="deck-hands-label">
            {(['both', 'left', 'right'] as const).map((hand) => (
              <button
                key={hand}
                type="button"
                className="segment"
                aria-pressed={snapshot.config.hands === hand}
                disabled={running}
                onClick={() => handleHands(hand)}
              >
                {hand === 'both' ? 'Both' : hand === 'left' ? 'Left' : 'Right'}
              </button>
            ))}
          </div>
          <p className="deck-hint">
            {snapshot.config.hands === 'both'
              ? 'Both hands, each judged on its own line.'
              : config.accompany
                ? `Only the ${snapshot.config.hands} hand is scored; Tandem plays the ${snapshot.config.hands === 'left' ? 'right' : 'left'} hand for you.`
                : `Only the ${snapshot.config.hands} hand is scored; the other line is greyed out.`}
          </p>
          {snapshot.config.hands !== 'both' && mode !== 'step' && (
            <>
              <div className="switch-list">
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.accompany}
                  className="switch-row"
                  onClick={() => handleAccompany(!config.accompany)}
                >
                  <span>Play the other hand</span>
                  <span className="switch" data-on={config.accompany} aria-hidden="true">
                    <span className="switch-thumb" />
                  </span>
                </button>
              </div>
              <div className="accomp-controls">
                <div className="accomp-preview" role="group" aria-label="Hear how it should sound">
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    disabled={running || previewing !== null}
                    onClick={() => void handlePreview('other')}
                  >
                    {previewing === 'other' ? 'Playing…' : 'Hear the other hand'}
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    disabled={running || previewing !== null}
                    onClick={() => void handlePreview('both')}
                  >
                    {previewing === 'both' ? 'Playing…' : 'Hear both hands'}
                  </button>
                </div>
                <label className="accomp-volume" htmlFor="player-accomp-volume">
                  <span>Accompaniment volume</span>
                  <output htmlFor="player-accomp-volume">{Math.round(accompanyVolume * 100)}%</output>
                </label>
                <input
                  id="player-accomp-volume"
                  className="range tempo-slider"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={Math.round(accompanyVolume * 100)}
                  style={{ '--fill': `${accompanyVolume * 100}%` } as CSSProperties}
                  onChange={(event) => {
                    const value = Number(event.target.value) / 100;
                    audioEngine.setAccompanimentVolume(value);
                    onConfigChange({ accompanyVolume: value });
                  }}
                  aria-valuetext={`${Math.round(accompanyVolume * 100)} percent`}
                />
                <p className="deck-hint">
                  Previews play the first two bars at {scalePercent}% tempo. Available before you
                  start or after a run.
                </p>
              </div>
            </>
          )}
        </div>
        )}

        <div className="deck-group deck-tempo">
          <div className="deck-label-row">
            <label className="deck-label" htmlFor="player-tempo">
              Tempo
            </label>
            <output className="tempo-readout" htmlFor="player-tempo">
              <strong>{bpm}</strong> BPM · {scalePercent}%
            </output>
          </div>
          <div className="tempo-row deck-tempo-row">
            <button
              type="button"
              className="step-button"
              onClick={() => handleTempo(config.tempoScale - TEMPO_STEP)}
              disabled={config.tempoScale <= MIN_TEMPO_SCALE + 1e-9}
              aria-label="Five percent slower"
            >
              −
            </button>
            <input
              id="player-tempo"
              className="range tempo-slider"
              type="range"
              min={MIN_TEMPO_SCALE * 100}
              max={MAX_TEMPO_SCALE * 100}
              step={TEMPO_STEP * 100}
              value={scalePercent}
              style={{ '--fill': `${((scalePercent - MIN_TEMPO_SCALE * 100) / ((MAX_TEMPO_SCALE - MIN_TEMPO_SCALE) * 100)) * 100}%` } as CSSProperties}
              onChange={(event) => handleTempo(Number(event.target.value) / 100)}
              aria-valuetext={`${bpm} beats per minute, ${scalePercent} percent`}
            />
            <button
              type="button"
              className="step-button"
              onClick={() => handleTempo(config.tempoScale + TEMPO_STEP)}
              disabled={config.tempoScale >= MAX_TEMPO_SCALE - 1e-9}
              aria-label="Five percent faster"
            >
              +
            </button>
          </div>
          {!reading && !focusMode && mode !== 'step' && (
            <div className="switch-list">
              <button
                type="button"
                role="switch"
                aria-checked={tempoLadder}
                className="switch-row"
                onClick={() => onConfigChange({ tempoLadder: !tempoLadder })}
              >
                <span>Nudge me up when it’s clean</span>
                <span className="switch" data-on={tempoLadder} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            </div>
          )}
          <p className="deck-hint">
            {tempoLadder && !reading && !focusMode && mode !== 'step'
              ? 'After a clean run, Tandem restarts 5% faster, up to 100%.'
              : `40% to 100% of ${exercise.baseBpm} BPM. Tempo can change mid-pass.`}
          </p>
        </div>

        {!reading && (
        <div className="deck-group">
          {mode === 'step' ? (
            <span className="deck-label">Bars to step through</span>
          ) : (
            <div className="deck-toggle-row">
              <span className="deck-label">Repeat</span>
              <button
                type="button"
                role="switch"
                aria-checked={config.loop}
                aria-label="Loop the chosen bars"
                className="switch"
                data-on={config.loop}
                disabled={running}
                onClick={() => handleLoop(!config.loop)}
              >
                <span className="switch-thumb" aria-hidden="true" />
              </button>
            </div>
          )}
          <div className="bar-range" data-disabled={!(mode === 'step' || config.loop) || running}>
            <label>
              <span>From bar</span>
              <select
                value={config.fromBar + 1}
                disabled={!(mode === 'step' || config.loop) || running}
                onChange={(event) => handleFromBar(Number(event.target.value) - 1)}
              >
                {Array.from({ length: exercise.barCount }, (_, index) => (
                  <option key={index} value={index + 1}>
                    {index + 1}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>To bar</span>
              <select
                value={config.toBar + 1}
                disabled={!(mode === 'step' || config.loop) || running}
                onChange={(event) => handleToBar(Number(event.target.value) - 1)}
              >
                {Array.from({ length: exercise.barCount }, (_, index) => (
                  <option key={index} value={index + 1}>
                    {index + 1}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="deck-hint">
            {mode === 'step'
              ? 'The arrows walk the notes inside these bars only.'
              : config.loop
                ? 'Each pass counts separately. Press Stop to finish and keep them.'
                : 'Turn on to repeat one or two bars, or click a bar on the score.'}
          </p>
        </div>
        )}

        <div className="deck-group">
          <span className="deck-label">Guide</span>
          <div className="switch-list">
            <button
              type="button"
              role="switch"
              aria-checked={config.click}
              className="switch-row"
              onClick={() => handleClicks(!config.click)}
            >
              <span>Clicks</span>
              <span className="switch" data-on={config.click} aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </button>
            {!reading && (
              <button
                type="button"
                role="switch"
                aria-checked={showFalling}
                className="switch-row"
                onClick={() => onConfigChange({ falling: !showFalling })}
              >
                <span>Falling notes</span>
                <span className="switch" data-on={showFalling} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            {!reading && !focusMode && (needsHints || hasFingerOverrides) && (
              <button
                type="button"
                role="switch"
                aria-checked={showFingerHints}
                className="switch-row"
                onClick={() => onConfigChange({ fingerHints: !showFingerHints })}
              >
                <span>Suggested fingering</span>
                <span className="switch" data-on={showFingerHints} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            {!reading && !focusMode && (
              <button
                type="button"
                role="switch"
                aria-checked={noteNames}
                className="switch-row"
                onClick={() => onConfigChange({ noteNames: !noteNames })}
              >
                <span>Note names</span>
                <span className="switch" data-on={noteNames} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            {reading && singleLine && (
              <button
                type="button"
                role="switch"
                aria-checked={readingTap}
                className="switch-row"
                onClick={() => onConfigChange({ readingTap: !readingTap })}
              >
                <span>Rhythm tap (any key)</span>
                <span className="switch" data-on={readingTap} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={showKeyboard}
              className="switch-row"
              onClick={() => onConfigChange({ keyboard: !showKeyboard })}
            >
              <span>Keyboard</span>
              <span className="switch" data-on={showKeyboard} aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </button>
          </div>
          {!reading && !focusMode && hasFingerOverrides && (
            <button
              type="button"
              className="row-action finger-reset"
              onClick={() => clearExerciseFingerOverrides(exercise.id)}
            >
              Reset my fingerings
            </button>
          )}
          {!reading && !focusMode && (
            <p className="deck-hint">
              Click any finger number while stopped or finished to cycle it 1–5 then back to auto.
            </p>
          )}
          <p className="deck-hint">
            {reading
              ? singleLine
                ? 'The count-in always clicks. With Rhythm tap on, any key press scores the current rhythm group — pitch is ignored.'
                : 'The count-in always clicks. Clicks continue through the one reading pass when on.'
              : 'The count-in always clicks, even with clicks off.'}
          </p>
        </div>

        <div className="deck-group deck-clean">
          <span className="deck-label">{reading ? 'Reading record' : 'Clean passes'}</span>
          {reading ? (
            <p className="deck-reading-record">
              <strong>{progress.passes} clean {progress.passes === 1 ? 'read' : 'reads'}</strong>
              <span>
                {progress.attempts} {progress.attempts === 1 ? 'attempt' : 'attempts'} · best{' '}
                {progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}
              </span>
            </p>
          ) : (
            <>
              <div className="clean-pips" role="img" aria-label={`${Math.min(progress.passes, 2)} of 2 clean passes`}>
                {[0, 1].map((index) => (
                  <span key={index} className="clean-pip" data-filled={index < progress.passes ? 'true' : 'false'} />
                ))}
                <span className="clean-pips-text">
                  {isMastered(progress) ? 'Mastered' : `${Math.min(progress.passes, 1)} of 2`}
                </span>
              </div>
              <p className="deck-hint">
                90% or more overall and in every hand you play. Two clean passes unlock the next piece.
              </p>
            </>
          )}
          {reading && (
            <p className="deck-hint">
              90% or more overall and in every hand played. Clean reads are kept for this drill only —
              they never lock or unlock pieces.
            </p>
          )}
        </div>
      </div>

      <p className="sr-only" role="status" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}

// ── Run result card ──────────────────────────────────────────────────────

interface RunResultProps {
  run: RunSummary;
  outcome: RunOutcome | null;
  progress: ExerciseProgress;
  reading?: boolean;
  onAgain(): void;
  onNext?: () => void;
  onTryFaster?: () => void;
  ladderNotice?: number | null;
  onLoopBars?: (fromBar: number, toBar: number) => void;
  /** False inside Focus blocks, where extra practice controls stay out of the way. */
  showReview?: boolean;
  nextExercise: { id: string; title: string } | null;
}

function RunResult({
  run,
  outcome,
  progress,
  reading = false,
  onAgain,
  onNext,
  onTryFaster,
  ladderNotice = null,
  onLoopBars,
  showReview = true,
  nextExercise,
}: RunResultProps) {
  const best = run.best;
  const weakRuns = groupBarRuns(reviewBars(run));
  const mastered = isMastered(progress);
  const clean = run.clean;
  const isReading = reading || run.reading;
  let stamp: string;
  let heading: string;
  let body: string;

  if (isReading) {
    if (clean) {
      stamp = 'Clean read';
      heading =
        progress.passes >= 2 ? 'Another clean read.' : 'Clean read — every note in time.';
      body =
        'Reading is a parallel track: it never locks or unlocks pieces. Try the next drill when you are ready, or read this one again to keep it sharp.';
    } else {
      stamp = 'Keep reading';
      if (best.overall >= 90) heading = 'One hand held you back.';
      else if (best.overall >= 75) heading = 'Nearly there — aim for 90%.';
      else if (best.overall >= 50) heading = 'Slow the tempo a little and look ahead.';
      else heading = 'Take it slowly — one bar at a time.';
      const gaps: string[] = [];
      if (best.overall < 90) gaps.push(`Overall ${best.overall}%`);
      if (best.left !== null && best.left < 90) gaps.push(`Left hand ${best.left}%`);
      if (best.right !== null && best.right < 90) gaps.push(`Right hand ${best.right}%`);
      const strayCount = best.strays.left + best.strays.right + best.strays.none;
      body = gaps.length > 0 ? `${gaps.join(', ')} — each needs 90%.` : 'Keep both hands even.';
      if (best.missed > 0) body += ` ${best.missed} missed ${best.missed === 1 ? 'note' : 'notes'}.`;
      if (strayCount > 0) body += ` ${strayCount} stray ${strayCount === 1 ? 'note' : 'notes'} cost you credit.`;
    }
  } else if (clean && outcome?.becameMastered) {
    stamp = 'Mastered';
    heading = 'Two clean passes done.';
    body = outcome.unlockedId && outcome.unlockedTitle
      ? `“${outcome.unlockedTitle}” is unlocked and waiting for you.`
      : 'This piece is now in your review rotation.';
  } else if (clean && mastered) {
    stamp = 'Clean pass';
    heading = 'Still sharp.';
    body = 'Another clean pass keeps this piece fresh in your review schedule.';
  } else if (clean) {
    stamp = 'Clean pass';
    heading = `Clean pass ${Math.min(progress.passes, 2)} of 2.`;
    body = 'One more clean pass and this piece is mastered.';
  } else {
    stamp = 'Not clean yet';
    if (best.overall >= 90) heading = 'One hand held you back.';
    else if (best.overall >= 75) heading = 'So close — aim for 90%.';
    else if (best.overall >= 50) heading = 'Getting there — take it steady.';
    else heading = 'Slow it down and try again.';
    const gaps: string[] = [];
    if (best.overall < 90) gaps.push(`Overall ${best.overall}%`);
    if (best.left !== null && best.left < 90) gaps.push(`Left hand ${best.left}%`);
    if (best.right !== null && best.right < 90) gaps.push(`Right hand ${best.right}%`);
    const strayCount = best.strays.left + best.strays.right + best.strays.none;
    body = gaps.length > 0 ? `${gaps.join(', ')} — each needs 90%.` : 'Keep both hands even.';
    if (strayCount > 0) body += ` ${strayCount} stray ${strayCount === 1 ? 'note' : 'notes'} cost you credit.`;
  }

  return (
    <div className="run-result" data-clean={clean ? 'true' : 'false'} data-reading={isReading ? 'true' : 'false'} role="group" aria-label={isReading ? 'Result of this reading run' : 'Result of this run'}>
      <div className="run-result-main">
        <span className="run-stamp" data-tone={clean ? 'clean' : 'open'}>
          {stamp}
        </span>
        <h3>{heading}</h3>
        <p>{body}</p>
        {ladderNotice !== null && (
          <p className="ladder-notice" role="status">
            Tempo ladder: starting again at {Math.round(ladderNotice * 100)}%…
          </p>
        )}
        <div className="run-actions">
          <button type="button" className="button-ghost" onClick={onAgain}>
            {isReading ? 'Read it again' : 'Play it again'}
          </button>
          {onTryFaster && (
            <button type="button" className="button-ghost button-compact" onClick={onTryFaster}>
              Try 5% faster
            </button>
          )}
          {onNext && nextExercise && (
            <button
              type="button"
              className="button-primary button-compact"
              onClick={onNext}
              aria-label={isReading ? `Next drill: ${nextExercise.title}` : undefined}
              title={isReading ? nextExercise.title : undefined}
            >
              {isReading ? 'Next drill →' : `Next: ${nextExercise.title}`}
            </button>
          )}
        </div>
      </div>

      <dl className="run-scores">
        <div>
          <dt>Overall</dt>
          <dd>{best.overall}%</dd>
        </div>
        <div data-hand="left">
          <dt>Left</dt>
          <dd>{best.left === null ? '—' : `${best.left}%`}</dd>
        </div>
        <div data-hand="right">
          <dt>Right</dt>
          <dd>{best.right === null ? '—' : `${best.right}%`}</dd>
        </div>
        <div>
          <dt>Strays</dt>
          <dd>{best.strays.left + best.strays.right + best.strays.none}</dd>
        </div>
      </dl>

      {showReview && weakRuns.length > 0 && (
        <section className="run-review" aria-label="Bars worth another go">
          <h4>Worth another go</h4>
          <ul className="run-review-list">
            {weakRuns.map((range) => {
              const rangeLabel =
                range.fromBar === range.toBar
                  ? `bar ${range.fromBar + 1}`
                  : `bars ${range.fromBar + 1}–${range.toBar + 1}`;
              return (
                <li key={`${range.fromBar}-${range.toBar}`}>
                  <span className="run-review-bars">
                    {range.bars
                      .map((bar) => {
                        const parts: string[] = [];
                        if (bar.totalMissed > 0) parts.push(`${bar.totalMissed} missed`);
                        if (bar.totalStrays > 0) {
                          parts.push(`${bar.totalStrays} stray${bar.totalStrays === 1 ? '' : 's'}`);
                        }
                        parts.push(`${bar.worstOverall}%`);
                        return `Bar ${bar.bar + 1}: ${parts.join(' · ')}`;
                      })
                      .join('   ')}
                  </span>
                  {onLoopBars && (
                    <button
                      type="button"
                      className="button-ghost button-compact run-review-loop"
                      onClick={() => onLoopBars(range.fromBar, range.toBar)}
                    >
                      Loop {rangeLabel}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {run.passes.length > 1 && (
        <ol className="run-passes" aria-label="Passes in this run">
          {run.passes.map((pass) => (
            <li key={pass.pass} data-clean={pass.clean ? 'true' : 'false'}>
              <span className="run-pass-no">Pass {pass.pass}</span>
              <span className="run-pass-score">{pass.overall}%</span>
              <span className="run-pass-hands">
                L {pass.left === null ? '—' : `${pass.left}%`} · R {pass.right === null ? '—' : `${pass.right}%`}
              </span>
              <span className="run-pass-flag">{pass.clean ? 'Clean' : '—'}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
