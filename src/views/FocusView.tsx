import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ExercisePlayer, type PlayerController, type RunOutcome } from '../components/ExercisePlayer';
import { MetronomePanel } from '../components/MetronomePanel';
import { PianoKeyboard } from '../components/PianoKeyboard';
import { SoundPanel } from '../components/SoundPanel';
import type { LivePiano } from '../hooks/useLivePiano';
import type { MidiPhase } from '../midi';
import { CORE_LIBRARY, getExercise } from '../music/exercises';
import type { PracticeConfig, RunSummary } from '../practice/engine';
import { practiceInput } from '../practice/input';
import {
  BREAK_MS,
  FOCUS_LENGTHS,
  buildFocusPlan,
  formatCountdown,
  formatSpan,
  warmUpTempoScale,
  type FocusLength,
  type PlannedBlock,
} from '../focus/plan';
import {
  getExerciseProgress,
  isMastered,
  isUnlocked,
  masteryLabel,
  newSessionId,
  nextUnmasteredExercise,
  progressStore,
  recordRun,
  recordSession,
  summarizeRuns,
  type ProgressState,
  type SessionBlockRecord,
  type SessionRecord,
} from '../state/progress';
import { practiceSettingsStore, type PracticeSettings } from '../state/practiceSettings';
import { useStore } from '../state/store';

interface FocusViewProps {
  live: LivePiano;
  midiPhase: MidiPhase;
  soundEnabled: boolean;
  soundVolume: number;
  onSoundToggle(next: boolean): void;
  onSoundVolume(next: number): void;
}

interface ActiveSession {
  id: string;
  startedAt: number;
  plannedMinutes: FocusLength;
  plannedMs: number;
  blocks: PlannedBlock[];
  index: number;
  records: SessionBlockRecord[];
  runs: RunSummary[];
  outcome: RunOutcome | null;
  /** Accumulated ms in the current block before the current segment. */
  elapsedBefore: number;
  /** Start of the current running segment, or null while paused / on break. */
  segmentStartedAt: number | null;
  /** Accumulated ms in the current break before its current segment. */
  breakBefore: number;
  breakStartedAt: number | null;
  config: PracticeConfig;
  showKeyboard: boolean;
  showFalling: boolean;
  showFingerHints: boolean;
}

type Stage = 'setup' | 'running' | 'break' | 'summary';

function blockConfigFor(block: PlannedBlock, settings: PracticeSettings): PracticeConfig {
  const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
  const lastBar = Math.max(0, (exercise?.barCount ?? 1) - 1);
  if (block.kind === 'warm-up') {
    return {
      mode: 'wait',
      hands: 'both',
      tempoScale: warmUpTempoScale(settings.tempoScale),
      loop: false,
      fromBar: 0,
      toBar: lastBar,
      click: settings.click,
      accompany: false,
    };
  }
  const fromBar = Math.min(settings.fromBar, lastBar);
  const toBar = Math.min(settings.toBar, lastBar);
  return {
    // Step-through is a browsing mode of its own; focus blocks always run.
    mode: settings.mode === 'step' ? 'wait' : settings.mode,
    hands: settings.hands,
    tempoScale: settings.tempoScale,
    loop: settings.loop,
    fromBar: Math.min(fromBar, toBar),
    toBar,
    click: settings.click,
    accompany: settings.hands === 'both' ? false : settings.accompany,
  };
}

function newActiveSession(
  plan: PlannedBlock[],
  minutes: FocusLength,
  settings: PracticeSettings,
  now: number,
): ActiveSession {
  return {
    id: newSessionId(now),
    startedAt: now,
    plannedMinutes: minutes,
    plannedMs: minutes * 60_000,
    blocks: plan,
    index: 0,
    records: [],
    runs: [],
    outcome: null,
    elapsedBefore: 0,
    segmentStartedAt: now,
    breakBefore: 0,
    breakStartedAt: null,
    config: blockConfigFor(plan[0], settings),
    showKeyboard: settings.keyboard,
    showFalling: settings.falling,
    showFingerHints: settings.fingerHints,
  };
}

function blockElapsed(session: ActiveSession, now: number): number {
  return (
    session.elapsedBefore +
    (session.segmentStartedAt === null ? 0 : Math.max(0, now - session.segmentStartedAt))
  );
}

function breakElapsed(session: ActiveSession, now: number): number {
  return (
    session.breakBefore +
    (session.breakStartedAt === null ? 0 : Math.max(0, now - session.breakStartedAt))
  );
}

function makeRecord(
  block: PlannedBlock,
  actualMs: number,
  runs: RunSummary[],
): SessionBlockRecord {
  const summary = summarizeRuns(runs);
  return {
    kind: block.kind,
    exerciseId: block.exerciseId,
    plannedMs: block.plannedMs,
    actualMs: Math.max(0, Math.round(Math.min(actualMs, block.plannedMs))),
    ...summary,
  };
}

function finalizeRecord(session: ActiveSession, blocks: SessionBlockRecord[], completed: boolean, endedAt: number): SessionRecord {
  return {
    id: session.id,
    startedAt: session.startedAt,
    endedAt,
    plannedMinutes: session.plannedMinutes,
    plannedMs: session.plannedMs,
    actualMs: blocks.reduce((sum, block) => sum + block.actualMs, 0),
    completed,
    blocks,
  };
}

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
    const planMain = getExercise(plan.mainId);
    return (
      <section className="view focus-view" aria-labelledby="focus-title">
        <div className="shell">
          <header className="view-head">
            <p className="eyebrow">Focus</p>
            <h1 id="focus-title">
              A short, shaped session
              <span className="title-stop" aria-hidden="true" />
            </h1>
            <p className="lede">
              Pick a length. Tandem chooses a warm-up, one main drill, a review when something is
              due, and a little free play — with a minute’s break between each.
            </p>
          </header>

          {midiPhase !== 'connected' && (
            <p className="view-callout">
              <strong>Your piano isn’t connected.</strong> Tap the keys in the practice blocks, or{' '}
              <a href="#live">open Live to connect</a>.
            </p>
          )}

          <div className="focus-setup">
            <section className="focus-card" aria-labelledby="focus-length-label">
              <h2 className="focus-card-title" id="focus-length-label">
                Session length
              </h2>
              <div className="segmented focus-lengths" role="group" aria-labelledby="focus-length-label">
                {FOCUS_LENGTHS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className="segment"
                    aria-pressed={length === minutes}
                    onClick={() => setLength(minutes)}
                  >
                    {minutes} min
                  </button>
                ))}
              </div>
              <p className="focus-hint">
                Countdowns only run while a block is on screen. Pause whenever you need, or skip a
                block to fit your day.
              </p>

              <h2 className="focus-card-title focus-card-gap" id="focus-main-label">
                Main drill
              </h2>
              <label className="focus-select">
                <span className="sr-only">Main drill exercise</span>
                <select
                  aria-labelledby="focus-main-label"
                  value={mainOverride}
                  onChange={(event) => setMainOverride(event.target.value)}
                >
                  <option value="">Auto — {getExercise(autoMainId)?.title}</option>
                  {unlockedExercises.map((exercise) => (
                    <option key={exercise.id} value={exercise.id}>
                      {exercise.unit}.{exercise.order} {exercise.title}
                      {isMastered(getExerciseProgress(progressState, exercise.id))
                        ? ' (mastered)'
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="focus-hint">
                Auto picks the next piece you haven’t mastered yet.{' '}
                {planMain ? `Today that’s “${planMain.title}”.` : ''}
              </p>
            </section>

            <section className="focus-card focus-plan-card" aria-labelledby="focus-plan-title">
              <div className="focus-plan-head">
                <h2 className="focus-card-title" id="focus-plan-title">
                  Today’s plan
                </h2>
                <span className="focus-plan-total">{length} min</span>
              </div>
              <ol className="focus-plan">
                {plan.blocks.map((block) => {
                  const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
                  return (
                    <li key={block.id} className="focus-plan-row" data-kind={block.kind}>
                      <span className="focus-plan-kind">{masteryLabel(block.kind)}</span>
                      <span className="focus-plan-what">
                        {exercise ? (
                          <>
                            <strong>{exercise.title}</strong>
                            <span>
                              {block.kind === 'warm-up'
                                ? `Wait mode · ${Math.round(warmUpTempoScale(settings.tempoScale) * 100)}% tempo`
                                : block.kind === 'review'
                                  ? 'Saved mode and tempo'
                                  : 'Saved mode, hands and tempo'}
                            </span>
                          </>
                        ) : (
                          <>
                            <strong>88 keys, metronome and Tandem piano</strong>
                            <span>Play whatever you like until the timer runs out</span>
                          </>
                        )}
                      </span>
                      <span className="focus-plan-time">{formatSpan(block.plannedMs)}</span>
                    </li>
                  );
                })}
              </ol>
              <p className="focus-hint">
                A 60-second break sits between blocks. Nothing is saved to the cloud — progress and
                sessions stay on this device.
              </p>
              <button type="button" className="button-primary focus-start" onClick={startSession}>
                Start focus session
              </button>
            </section>
          </div>

          {progressState.sessions.length > 0 && (
            <p className="focus-recent">
              Last session:{' '}
              {formatSpan(progressState.sessions[progressState.sessions.length - 1].actualMs)} of
              practice. See <a href="#progress">Progress</a> for history.
            </p>
          )}

          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
        </div>
      </section>
    );
  }

  // ── Render: summary ────────────────────────────────────────────────────

  if (stage === 'summary' && summary) {
    return (
      <section className="view focus-view" aria-labelledby="focus-title">
        <div className="shell">
          <header className="view-head">
            <p className="eyebrow">Focus · session summary</p>
            <h1 id="focus-title">
              {summary.completed ? 'Session complete' : 'Session ended early'}
              <span className="title-stop" aria-hidden="true" />
            </h1>
            <p className="lede">
              {formatSpan(summary.actualMs)} of playing planned against {summary.plannedMinutes}{' '}
              minutes. {summary.completed ? 'Every block done.' : 'Your progress so far is kept.'}
            </p>
          </header>

          <div className="summary-card">
            <div className="summary-head">
              <span className="run-stamp" data-tone={summary.completed ? 'clean' : 'open'}>
                {summary.completed ? 'Complete' : 'Ended early'}
              </span>
              <dl className="summary-facts">
                <div>
                  <dt>Actual</dt>
                  <dd>{formatSpan(summary.actualMs)}</dd>
                </div>
                <div>
                  <dt>Planned</dt>
                  <dd>{summary.plannedMinutes} min</dd>
                </div>
                <div>
                  <dt>Blocks</dt>
                  <dd>{summary.blocks.length}</dd>
                </div>
                <div>
                  <dt>Clean passes</dt>
                  <dd>{summary.blocks.reduce((sum, block) => sum + block.cleanPasses, 0)}</dd>
                </div>
              </dl>
            </div>

            <ol className="summary-blocks">
              {summary.blocks.map((block, index) => {
                const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
                return (
                  <li
                    key={`${block.kind}-${index}`}
                    className="summary-block"
                    data-kind={block.kind}
                  >
                    <span className="summary-block-kind">{masteryLabel(block.kind)}</span>
                    <span className="summary-block-what">
                      <strong>{exercise?.title ?? 'Free play'}</strong>
                      <span>
                        {formatSpan(block.actualMs)} of {formatSpan(block.plannedMs)}
                      </span>
                    </span>
                    <span className="summary-block-stats">
                      {block.runs > 0 ? (
                        <>
                          <span>
                            {block.runs} {block.runs === 1 ? 'run' : 'runs'} · {block.cleanPasses}{' '}
                            clean
                          </span>
                          <span>
                            Best {block.bestScore === null ? '—' : `${block.bestScore}%`} · L avg{' '}
                            {block.avgLeft === null ? '—' : `${block.avgLeft}%`} · R avg{' '}
                            {block.avgRight === null ? '—' : `${block.avgRight}%`}
                          </span>
                        </>
                      ) : (
                        <span>{block.kind === 'free' ? 'Free playing — not scored' : 'No runs played'}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ol>

            <div className="summary-actions">
              <button type="button" className="button-primary" onClick={() => setStage('setup')}>
                Plan another session
              </button>
              <a className="button-ghost summary-link" href="#progress">
                Open Progress
              </a>
            </div>
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
        </div>
      </section>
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

function describeBlockExercise(block: PlannedBlock): string {
  if (!block.exerciseId) return ' — free play';
  const exercise = getExercise(block.exerciseId);
  return exercise ? ` — ${exercise.title}` : '';
}
