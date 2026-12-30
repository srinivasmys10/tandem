import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PlayerController, RunOutcome } from '../../components/ExercisePlayer';
import { CORE_LIBRARY, getExercise } from '../../music/exercises';
import type { PracticeConfig, RunSummary } from '../../practice/engine';
import { practiceInput } from '../../practice/input';
import { BREAK_MS, buildFocusPlan, formatSpan, type FocusLength } from '../../focus/plan';
import {
  isUnlocked,
  masteryLabel,
  nextUnmasteredExercise,
  progressStore,
  recordRun,
  recordSession,
  type ProgressState,
  type SessionRecord,
} from '../../state/progress';
import { practiceSettingsStore, type PracticeSettings } from '../../state/practiceSettings';
import { useStore } from '../../state/store';
import {
  clearFocusDraft,
  saveFocusDraft,
} from '../../state/focusDraft';
import {
  activeSessionRecord,
  blockConfigFor,
  blockElapsed,
  breakElapsed,
  describeBlockExercise,
  finalizeRecord,
  makeRecord,
  newActiveSession,
  pauseActiveSession,
  type ActiveSession,
  type FocusViewProps,
  type Stage,
} from './sessionModel';

export function useFocusSession({ live, midiPhase }: FocusViewProps) {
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

  // Focus sessions plan only from the core curriculum; the Songbook is free-choice practise.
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

  const setPlayerPaused = useCallback((nextPaused: boolean) => {
    const controller = controllerRef.current;
    if (!controller) return;
    if (nextPaused) controller.pause();
    else controller.resume();
  }, []);

  // Leaving the Focus view mid-session (route change) still saves the session.
  // Hard reloads/tab closes are covered by the synchronous localStorage draft
  // below; React cleanups do not run on unload.
  useEffect(() => {
    return () => {
      const current = sessionRef.current;
      const currentStage = stageRef.current;
      if (!current || (currentStage !== 'running' && currentStage !== 'break')) return;
      const at = Date.now();
      if (currentStage === 'running') stopActivePlayer();
      const record = activeSessionRecord(
        { ...current, runs: runsRef.current },
        currentStage,
        at,
      );
      recordSession(record);
      clearFocusDraft();
      sessionRef.current = null;
    };
  }, [stopActivePlayer]);

  // Persist a durable draft after every block/state change while a session is
  // active. This is a synchronous localStorage write, so it still lands when
  // the page is hidden or closed immediately afterwards.
  useEffect(() => {
    if (!session || (stage !== 'running' && stage !== 'break')) return;
    saveFocusDraft(activeSessionRecord(session, stage, Date.now()));
  }, [session, stage]);

  // Pause on hide so sleep/background time is never counted as practise, and
  // flush the draft on pagehide/close. Resume stays an explicit user action.
  useEffect(() => {
    const onVisibilityChange = () => {
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
      const current = sessionRef.current;
      const currentStage = stageRef.current;
      if (!current || (currentStage !== 'running' && currentStage !== 'break')) return;
      const at = Date.now();
      if (currentStage === 'running') {
        stopActivePlayer();
        setPlayerPaused(true);
      }
      const paused = pauseActiveSession(current, currentStage, at);
      sessionRef.current = paused;
      setNow(at);
      setSession(paused);
      saveFocusDraft(activeSessionRecord(paused, currentStage, at), at);
    };
    const onPageHide = () => {
      const current = sessionRef.current;
      const currentStage = stageRef.current;
      if (!current || (currentStage !== 'running' && currentStage !== 'break')) return;
      const at = Date.now();
      saveFocusDraft(activeSessionRecord(current, currentStage, at), at);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [setPlayerPaused, stopActivePlayer]);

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
        sessionRef.current = null;
        clearFocusDraft();
        setSummary(record);
        setSession(null);
        setStage('summary');
        setAnnouncement(
          `Session complete. ${formatSpan(record.actualMs)} of practise across ${records.length} blocks.`,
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
    sessionRef.current = null;
    clearFocusDraft();
    setSummary(record);
    setSession(null);
    setStage('summary');
    setAnnouncement(`Session ended early after ${formatSpan(record.actualMs)} of practise.`);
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

  const planAnother = useCallback(() => setStage('setup'), []);

  return {
    stage,
    length,
    setLength,
    mainOverride,
    setMainOverride,
    unlockedExercises,
    autoMainId,
    plan,
    progressState,
    settings,
    summary,
    session,
    currentBlock,
    now,
    announcement,
    startSession,
    planAnother,
    togglePause,
    skipBlock,
    skipBreak,
    endSession,
    handleEngine,
    handleRunComplete,
    handleBlockConfigChange,
    handleVirtualNoteOn,
  };
}

export type FocusSessionController = ReturnType<typeof useFocusSession>;
export type { ProgressState };
