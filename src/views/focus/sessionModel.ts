import { getExercise } from '../../music/exercises';
import { newSessionId, summarizeRuns, type SessionBlockRecord, type SessionRecord } from '../../state/progress';
import type { PracticeSettings } from '../../state/practiceSettings';
import type { PracticeConfig, RunSummary } from '../../practice/engine';
import type { RunOutcome } from '../../components/RunResult';
import { warmUpTempoScale, type FocusLength, type PlannedBlock } from '../../focus/plan';
import type { LivePiano } from '../../hooks/useLivePiano';
import type { MidiPhase } from '../../midi';

export interface FocusViewProps {
  live: LivePiano;
  midiPhase: MidiPhase;
  soundEnabled: boolean;
  soundVolume: number;
  onSoundToggle(next: boolean): void;
  onSoundVolume(next: number): void;
}

export interface ActiveSession {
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

export type Stage = 'setup' | 'running' | 'break' | 'summary';

export function blockConfigFor(block: PlannedBlock, settings: PracticeSettings): PracticeConfig {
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

export function newActiveSession(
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

export function blockElapsed(session: ActiveSession, now: number): number {
  return (
    session.elapsedBefore +
    (session.segmentStartedAt === null ? 0 : Math.max(0, now - session.segmentStartedAt))
  );
}

export function breakElapsed(session: ActiveSession, now: number): number {
  return (
    session.breakBefore +
    (session.breakStartedAt === null ? 0 : Math.max(0, now - session.breakStartedAt))
  );
}

export function makeRecord(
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

export function finalizeRecord(session: ActiveSession, blocks: SessionBlockRecord[], completed: boolean, endedAt: number): SessionRecord {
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

/**
 * Pauses a running block (or break) at `at` so a hidden/background gap is never
 * counted as practise time. Returns the same object when already paused.
 */
export function pauseActiveSession(
  session: ActiveSession,
  stage: 'running' | 'break',
  at: number,
): ActiveSession {
  if (stage === 'running' && session.segmentStartedAt !== null) {
    return {
      ...session,
      elapsedBefore: blockElapsed(session, at),
      segmentStartedAt: null,
    };
  }
  if (stage === 'break' && session.breakStartedAt !== null) {
    return {
      ...session,
      breakBefore: breakElapsed(session, at),
      breakStartedAt: null,
    };
  }
  return session;
}

/**
 * Builds the session record that should be kept for an active session at
 * `at`: completed blocks plus the elapsed part of a running current block.
 */
export function activeSessionRecord(
  session: ActiveSession,
  stage: 'running' | 'break',
  at: number,
): SessionRecord {
  let records = session.records;
  if (stage === 'running') {
    const block = session.blocks[session.index];
    if (block) {
      const elapsed = blockElapsed(session, at);
      records = [...records, makeRecord(block, elapsed, session.runs)];
    }
  }
  return finalizeRecord(session, records, false, at);
}


export function describeBlockExercise(block: PlannedBlock): string {
  if (!block.exerciseId) return ' — free play';
  const exercise = getExercise(block.exerciseId);
  return exercise ? ` — ${exercise.title}` : '';
}
