import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExercisePlayer, type PlayerController, type RunOutcome } from '../components/ExercisePlayer';
import { MetronomePanel } from '../components/MetronomePanel';
import { PianoKeyboard } from '../components/PianoKeyboard';
import { SoundPanel } from '../components/SoundPanel';
import { CORE_LIBRARY, getExercise } from '../music/exercises';
import type { PracticeConfig, RunSummary } from '../practice/engine';
import { practiceInput } from '../practice/input';
import {
  BREAK_MS,
  buildFocusPlan,
  formatCountdown,
  formatSpan,
  type FocusLength,
} from '../focus/plan';
import {
  getExerciseProgress,
  isUnlocked,
  masteryLabel,
  nextUnmasteredExercise,
  progressStore,
  recordRun,
  recordSession,
  type ProgressState,
  type SessionRecord,
} from '../state/progress';
import { practiceSettingsStore, type PracticeSettings } from '../state/practiceSettings';
import { useStore } from '../state/store';
import { FocusSetup } from './focus/FocusSetup';
import { FocusSummary } from './focus/FocusSummary';
import {
  blockConfigFor,
  blockElapsed,
  breakElapsed,
  describeBlockExercise,
  finalizeRecord,
  makeRecord,
  newActiveSession,
  type ActiveSession,
  type FocusViewProps,
  type Stage,
} from './focus/sessionModel';

export type { FocusViewProps } from './focus/sessionModel';

export function FocusView({
  live,
  midiPhase,
  soundEnabled,
  soundVolume,
  onSoundToggle,
  onSoundVolume,
}: FocusViewProps) {
  const progressState = useStore(progressStore);
  const settings = useStore(practiceSettingsStore);

  const [stage, setStage] = useState<Stage>('setup');
  const [length, setLength] = useState<FocusLength>(10);
  const [mainOverride, setMainOverride] = useState('');
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [summary, setSummary] = useState<SessionRecord | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [planNow, setPlanNow] = useState(() => Date.now());
  const [announcement, setAnnouncement] = useState('');

  // The freshest progress/settings for event handlers fired from timers and engine callbacks.
  const progressRef = useRef<ProgressState>(progressState);
  progressRef.current = progressState;
  const settingsRef = useRef<PracticeSettings>(settings);
  settingsRef.current = settings;
  const sessionRef = useRef<ActiveSession | null>(session);
  sessionRef.current = session;
  const stageRef = useRef<Stage>(stage);
  stageRef.current = stage;
  const runsRef = useRef<RunSummary[]>([]);
  const controllerRef = useRef<PlayerController | null>(null);

  // Focus sessions plan only from the core curriculum; the Songbook is free-choice practice.
  const unlockedExercises = useMemo(
    () => CORE_LIBRARY.filter((exercise) => isUnlocked(progressState, exercise.id)),
    [progressState],
  );
  const autoMainId = useMemo(() => nextUnmasteredExercise(progressState), [progressState]);

  // Keep the override valid as progress changes, and core-only.
  useEffect(() => {
    if (mainOverride && !CORE_LIBRARY.some((exercise) => exercise.id === mainOverride && isUnlocked(progressState, exercise.id))) {
      setMainOverride('');
    }
  }, [mainOverride, progressState]);

  const plan = useMemo(
    () =>
      buildFocusPlan(
        progressState,
        length,
        planNow,
        CORE_LIBRARY.some((exercise) => exercise.id === mainOverride && isUnlocked(progressState, exercise.id))
          ? mainOverride
          : null,
      ),
    [progressState, length, mainOverride, planNow],
  );

  // The preview plan keeps its review timing fresh while setup stays open.
  useEffect(() => {
    if (stage !== 'setup') return;
    setPlanNow(Date.now());
    const timer = window.setInterval(() => setPlanNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, [stage]);

  // The only clock for the running session. Ticks while a block or break is on screen.
  useEffect(() => {
    if (stage !== 'running' && stage !== 'break') return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, [stage]);

  const handleEngine = useCallback((controller: PlayerController | null) => {
    controllerRef.current = controller;
  }, []);

  const stopActivePlayer = useCallback(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const phase = controller.phase();
    if (phase === 'countin' || phase === 'playing' || phase === 'settle') controller.stop();
  }, []);

  // Leaving the Focus view mid-session (route change, closing the tab) must
  // still save the session. Mirror endSession() without React state updates.
  useEffect(() => {
    return () => {
      const current = sessionRef.current;
      const currentStage = stageRef.current;
      if (!current || (currentStage !== 'running' && currentStage !== 'break')) return;
      const at = Date.now();
      let records = current.records;
      if (currentStage === 'running') {
        stopActivePlayer();
        const block = current.blocks[current.index];
        const elapsed = blockElapsed(current, at);
        records = [...records, makeRecord(block, elapsed, runsRef.current)];
      }
      const record = finalizeRecord(current, records, false, at);
      recordSession(record);
      sessionRef.current = null;
    };
  }, [stopActivePlayer]);

  const setPlayerPaused = useCallback((nextPaused: boolean) => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (nextPaused) controller.pause();
    else controller.resume();
  }, []);

  // A cable coming loose mid-block ends the run (and keeps the partial pass).
  const previousMidiPhase = useRef(midiPhase);
  useEffect(() => {
    const previous = previousMidiPhase.current;
    previousMidiPhase.current = midiPhase;
    if (previous === 'connected' && midiPhase !== 'connected') {
      stopActivePlayer();
    }
  }, [midiPhase, stopActivePlayer]);

  const enterBlock = useCallback((current: ActiveSession, nextIndex: number, nowMs: number) => {
    const nextBlock = current.blocks[nextIndex];
    const settingsNow = settingsRef.current;
    runsRef.current = [];
    setSession({
      ...current,
      index: nextIndex,
      runs: [],
      outcome: null,
      elapsedBefore: 0,
      segmentStartedAt: null,
      breakBefore: 0,
      breakStartedAt: nowMs,
      config: blockConfigFor(nextBlock, settingsNow),
      showKeyboard: settingsNow.keyboard,
      showFalling: settingsNow.falling,
      showFingerHints: settingsNow.fingerHints,
    });
    setStage('break');
    setAnnouncement(
      `Break. Next up: ${masteryLabel(nextBlock.kind)}${describeBlockExercise(nextBlock)}.`,
    );
  }, []);

  const completeBlock = useCallback(
    (current: ActiveSession, timedOut: boolean, at: number) => {
      // Finish any run still on screen so its partial pass is recorded and
      // counted in this block before the player unmounts.
      stopActivePlayer();
      const block = current.blocks[current.index];
      const elapsed = blockElapsed(current, at);
      const actualMs = timedOut ? block.plannedMs : elapsed;
      const records = [...current.records, makeRecord(block, actualMs, runsRef.current)];
      const nextIndex = current.index + 1;
      if (nextIndex >= current.blocks.length) {
        const record = finalizeRecord(current, records, true, at);
        recordSession(record);
        setSummary(record);
        setSession(null);
        setStage('summary');
        setAnnouncement(
          `Session complete. ${formatSpan(record.actualMs)} of practice across ${records.length} blocks.`,
        );
        return;
      }
      enterBlock({ ...current, records }, nextIndex, at);
    },
    [enterBlock, stopActivePlayer],
  );

  const endBreak = useCallback(
    (at: number) => {
      const current = sessionRef.current;
      if (!current) return;
      setSession({
        ...current,
        breakBefore: 0,
        breakStartedAt: null,
        elapsedBefore: 0,
        segmentStartedAt: at,
      });
      setStage('running');
      const block = current.blocks[current.index];
      setAnnouncement(`${masteryLabel(block.kind)} started${describeBlockExercise(block)}.`);
    },
    [],
  );

  // Auto-advance when a block's time is up or a break finishes.
  useEffect(() => {
    if (stage !== 'running' || !session) return;
    if (session.segmentStartedAt === null) return;
    const block = session.blocks[session.index];
    if (blockElapsed(session, now) >= block.plannedMs) {
      completeBlock(session, true, now);
    }
  }, [now, stage, session, completeBlock]);

  useEffect(() => {
    if (stage !== 'break' || !session) return;
    if (session.breakStartedAt === null) return;
    if (breakElapsed(session, now) >= BREAK_MS) {
      endBreak(now);
    }
  }, [now, stage, session, endBreak]);

  // ── Setup actions ──────────────────────────────────────────────────────

  const startSession = () => {
    const startAt = Date.now();
    const freshPlan = buildFocusPlan(
      progressRef.current,
      length,
      startAt,
      CORE_LIBRARY.some((exercise) => exercise.id === mainOverride && isUnlocked(progressRef.current, exercise.id))
        ? mainOverride
        : null,
    );
    const next = newActiveSession(freshPlan.blocks, length, settingsRef.current, startAt);
    runsRef.current = [];
    setSession(next);
    setSummary(null);
    setNow(startAt);
    setStage('running');
    const first = freshPlan.blocks[0];
    setAnnouncement(`${masteryLabel(first.kind)} started${describeBlockExercise(first)}.`);
  };

  // ── Running actions ────────────────────────────────────────────────────

  const currentBlock = session ? session.blocks[session.index] : null;

  const togglePause = () => {
    const current = sessionRef.current;
    if (!current) return;
    const at = Date.now();
    setNow(at);
    if (stage === 'running') {
      if (current.segmentStartedAt === null) {
        setPlayerPaused(false);
        setSession({ ...current, segmentStartedAt: at });
        setAnnouncement('Resumed.');
      } else {
        setPlayerPaused(true);
        setSession({
          ...current,
          elapsedBefore: blockElapsed(current, at),
          segmentStartedAt: null,
        });
        setAnnouncement('Paused.');
      }
    } else if (stage === 'break') {
      if (current.breakStartedAt === null) {
        setSession({ ...current, breakStartedAt: at });
        setAnnouncement('Break resumed.');
      } else {
        setSession({
          ...current,
          breakBefore: breakElapsed(current, at),
          breakStartedAt: null,
        });
        setAnnouncement('Break paused.');
      }
    }
  };

  const skipBlock = () => {
    const current = sessionRef.current;
    if (!current || stage !== 'running') return;
    completeBlock(current, false, Date.now());
  };

  const skipBreak = () => {
    if (stage !== 'break') return;
    endBreak(Date.now());
  };

  const endSession = () => {
    const current = sessionRef.current;
    if (!current) return;
    const at = Date.now();
    let records = current.records;
    if (stage === 'running') {
      stopActivePlayer();
      const block = current.blocks[current.index];
      const elapsed = blockElapsed(current, at);
      records = [...records, makeRecord(block, elapsed, runsRef.current)];
    } else if (stage === 'break') {
      // The finished block is already recorded; add nothing for the unplayed next one.
      records = current.records;
    }
    const record = finalizeRecord(current, records, false, at);
    recordSession(record);
    setSummary(record);
    setSession(null);
    setStage('summary');
    setAnnouncement(`Session ended early after ${formatSpan(record.actualMs)} of practice.`);
  };

  const handleRunComplete = useCallback((run: RunSummary) => {
    const result = recordRun(run);
    const unlocked = result.unlockedId ? getExercise(result.unlockedId) : undefined;
    const outcome: RunOutcome = {
      run,
      progress: result.progress,
      becameMastered: result.becameMastered,
      unlockedId: result.unlockedId,
      unlockedTitle: unlocked?.title ?? null,
    };
    const current = sessionRef.current;
    if (current) {
      runsRef.current = [...runsRef.current, run];
      const runs = runsRef.current;
      setSession((previous) =>
        previous && previous.id === current.id ? { ...previous, runs, outcome } : previous,
      );
    }
    if (result.becameMastered) {
      setAnnouncement(
        `Mastered ${getExercise(run.exerciseId)?.title ?? 'exercise'}.${
          unlocked ? ` ${unlocked.title} is unlocked.` : ''
        }`,
      );
    }
  }, []);

  const handleBlockConfigChange = useCallback(
    (patch: Partial<PracticeConfig> & { keyboard?: boolean; falling?: boolean; fingerHints?: boolean }) => {
      setSession((previous) => {
        if (!previous) return previous;
        const { keyboard, falling, fingerHints, ...configPatch } = patch;
        return {
          ...previous,
          config: { ...previous.config, ...configPatch },
          showKeyboard: keyboard !== undefined ? keyboard : previous.showKeyboard,
          showFalling: falling !== undefined ? falling : previous.showFalling,
          showFingerHints: fingerHints !== undefined ? fingerHints : previous.showFingerHints,
        };
      });
    },
    [],
  );

  const handleVirtualNoteOn = useCallback(
    (note: number) => {
      live.pressVirtualNote(note, 88);
      practiceInput.emit(note);
    },
    [live],
  );

  // ── Render: setup ──────────────────────────────────────────────────────

  if (stage === 'setup') {
    return (
      <FocusSetup
        midiPhase={midiPhase}
        length={length}
        setLength={setLength}
        mainOverride={mainOverride}
        setMainOverride={setMainOverride}
        autoMainId={autoMainId}
        unlockedExercises={unlockedExercises}
        plan={plan}
        progressState={progressState}
        settings={settings}
        startSession={startSession}
        announcement={announcement}
      />
    );
  }

  // ── Render: summary ────────────────────────────────────────────────────

  if (stage === 'summary' && summary) {
    return (
      <FocusSummary
        summary={summary}
        onPlanAnother={() => setStage('setup')}
        announcement={announcement}
      />
    );
  }

  // ── Render: running / break ────────────────────────────────────────────

  if (!session || !currentBlock) return null;
  const block = currentBlock;
  const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
  const paused =
    stage === 'running' ? session.segmentStartedAt === null : session.breakStartedAt === null;
  const elapsed = stage === 'running' ? blockElapsed(session, now) : breakElapsed(session, now);
  const remaining = stage === 'running' ? Math.max(0, block.plannedMs - elapsed) : Math.max(0, BREAK_MS - elapsed);
  const total = stage === 'running' ? block.plannedMs : BREAK_MS;
  const percent = Math.min(100, Math.max(0, (elapsed / total) * 100));
  const blockProgress = getExerciseProgress(progressState, block.exerciseId ?? '');
  // During a break the current index already points at the block that is up next.
  const nextBlock =
    stage === 'break' ? (session.blocks[session.index] ?? null) : (session.blocks[session.index + 1] ?? null);
  const liveOutcome =
    session.outcome && session.outcome.run.exerciseId === block.exerciseId ? session.outcome : null;

  return (
    <section className="view focus-view focus-running" aria-labelledby="focus-run-title">
      <div className="shell">
        <div className="session-bar" data-stage={stage} data-paused={paused ? 'true' : 'false'}>
          <div className="session-head">
            <p className="eyebrow">
              Focus · {session.plannedMinutes} min · {stage === 'break' ? 'Break' : `Block ${session.index + 1} of ${session.blocks.length}`}
            </p>
            <h1 id="focus-run-title">
              {stage === 'break'
                ? 'Breathe for a minute'
                : block.kind === 'free'
                  ? 'Free play'
                  : `${masteryLabel(block.kind)} · ${exercise?.title ?? ''}`}
            </h1>
            <p className="session-sub">
              {stage === 'break'
                ? nextBlock
                  ? nextBlock.exerciseId
                    ? `Up next: ${masteryLabel(nextBlock.kind)} — ${getExercise(nextBlock.exerciseId)?.title ?? ''}`
                    : `Up next: ${masteryLabel(nextBlock.kind)}`
                  : ''
                : block.kind === 'free'
                  ? 'Play anything. The keyboard below is live, and the metronome and Tandem piano are yours.'
                  : block.kind === 'warm-up'
                    ? `A gentle start in wait mode at ${Math.round(session.config.tempoScale * 100)}% tempo.`
                    : 'Saved mode, hands and tempo. Change any control — it applies to this block.'}
            </p>
          </div>

          <div className="session-clock" role="timer" aria-label={`Time remaining ${formatCountdown(remaining)}`}>
            <span className="session-time">{formatCountdown(remaining)}</span>
            <span className="session-time-label">
              {paused ? 'Paused' : stage === 'break' ? 'Break left' : 'left in this block'}
            </span>
            <span className="session-progress" aria-hidden="true">
              <span className="session-progress-fill" style={{ width: `${percent}%` }} />
            </span>
          </div>

          <div className="session-actions">
            <button type="button" className="button-ghost button-compact" onClick={togglePause}>
              {paused ? 'Resume' : 'Pause'}
            </button>
            {stage === 'break' ? (
              <button type="button" className="button-primary button-compact" onClick={skipBreak}>
                Skip break
              </button>
            ) : (
              <button type="button" className="button-ghost button-compact" onClick={skipBlock}>
                Skip block
              </button>
            )}
            <button type="button" className="button-quiet" onClick={endSession}>
              End session
            </button>
          </div>
        </div>

        {stage === 'break' ? (
          <div className="break-card">
            <p className="break-mark" aria-hidden="true">
              60
            </p>
            <h2>{paused ? 'Break paused' : 'Rest your hands'}</h2>
            <p>
              Roll your shoulders, look across the room, and let the last block settle. The next
              block starts on its own when the countdown ends.
            </p>
          </div>
        ) : block.kind === 'free' ? (
          <div className="free-play">
            <div className="piano-case free-piano-case">
              <div className="piano-lid" aria-hidden="true">
                <span className="piano-maker">Tandem</span>
                <span className="piano-range">Free play · 88 keys</span>
              </div>
              <div className="felt-strip" aria-hidden="true" />
              <PianoKeyboard
                pressed={live.pressed}
                sustained={live.sustainedSet}
                onNoteOn={live.pressVirtualNote}
                onNoteOff={live.releaseVirtualNote}
              />
            </div>
            <div className="tools free-tools">
              <MetronomePanel />
              <SoundPanel
                enabled={soundEnabled}
                volume={soundVolume}
                onToggle={onSoundToggle}
                onVolumeChange={onSoundVolume}
              />
            </div>
          </div>
        ) : exercise ? (
          <div className="focus-player">
            <ExercisePlayer
              key={`${session.id}-${session.index}`}
              exercise={exercise}
              config={session.config}
              onConfigChange={handleBlockConfigChange}
              showKeyboard={session.showKeyboard}
              showFalling={session.showFalling}
              showFingerHints={session.showFingerHints}
              onRunComplete={handleRunComplete}
              outcome={liveOutcome}
              progress={blockProgress}
              pressed={live.pressed}
              onVirtualNoteOn={handleVirtualNoteOn}
              onVirtualNoteOff={live.releaseVirtualNote}
              onEngine={handleEngine}
              autoStart
              paused={paused}
              focusMode
            />
          </div>
        ) : null}

        <p className="sr-only" role="status" aria-live="polite">
          {announcement}
        </p>
      </div>
    </section>
  );
}

