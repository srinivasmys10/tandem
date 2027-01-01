import { useSyncExternalStore } from 'react';
import { ExercisePlayer, type PlayerController, type RunOutcome } from '../../components/ExercisePlayer';
import { MetronomePanel } from '../../components/MetronomePanel';
import { PianoKeyboard } from '../../components/PianoKeyboard';
import { SoundPanel } from '../../components/SoundPanel';
import type { LivePiano } from '../../hooks/useLivePiano';
import type { FocusClock } from './focusClock';
import { getExercise, type Exercise } from '../../music/exercises';
import type { PracticeConfig, RunSummary } from '../../practice/engine';
import {
  getExerciseProgress,
  masteryLabel,
  type ProgressState,
} from '../../state/progress';
import { BREAK_MS, formatCountdown, type PlannedBlock } from '../../focus/plan';
import {
  blockElapsed,
  breakElapsed,
  type ActiveSession,
  type Stage,
} from './sessionModel';

export interface FocusRunningProps {
  stage: Extract<Stage, 'running' | 'break'>;
  session: ActiveSession;
  block: PlannedBlock;
  clock: FocusClock;
  progressState: ProgressState;
  live: LivePiano;
  soundEnabled: boolean;
  soundVolume: number;
  accompanyVolume: number;
  onSoundToggle(next: boolean): void;
  onSoundVolume(next: number): void;
  announcement: string;
  onTogglePause(): void;
  onSkipBlock(): void;
  onSkipBreak(): void;
  onEndSession(): void;
  onRunComplete(run: RunSummary): void;
  onBlockConfigChange(
    patch: Partial<PracticeConfig> & { keyboard?: boolean; falling?: boolean; fingerHints?: boolean },
  ): void;
  onEngine(controller: PlayerController | null): void;
  onVirtualNoteOn(note: number): void;
}

function plannedBlockTitle(block: PlannedBlock, exercise: Exercise | undefined): string {
  if (block.kind === 'free') return 'Free play';
  return `${masteryLabel(block.kind)} · ${exercise?.title ?? ''}`;
}

function FocusClockReadout({
  stage,
  session,
  clock,
}: {
  stage: Extract<Stage, 'running' | 'break'>;
  session: ActiveSession;
  clock: FocusClock;
}) {
  const now = useSyncExternalStore(clock.subscribe, clock.getSnapshot, clock.getSnapshot);
  const paused =
    stage === 'running' ? session.segmentStartedAt === null : session.breakStartedAt === null;
  const block = session.blocks[session.index];
  const elapsed = stage === 'running' ? blockElapsed(session, now) : breakElapsed(session, now);
  const remaining =
    stage === 'running' ? Math.max(0, block.plannedMs - elapsed) : Math.max(0, BREAK_MS - elapsed);
  const total = stage === 'running' ? block.plannedMs : BREAK_MS;
  const percent = Math.min(100, Math.max(0, (elapsed / total) * 100));
  return (
    <div className="session-clock" role="timer" aria-label={`Time remaining ${formatCountdown(remaining)}`}>
      <span className="session-time">{formatCountdown(remaining)}</span>
      <span className="session-time-label">
        {paused ? 'Paused' : stage === 'break' ? 'Break left' : 'left in this block'}
      </span>
      <span className="session-progress" aria-hidden="true">
        <span className="session-progress-fill" style={{ width: `${percent}%` }} />
      </span>
    </div>
  );
}

export function FocusRunning({
  stage,
  session,
  block,
  clock,
  progressState,
  live,
  soundEnabled,
  soundVolume,
  accompanyVolume,
  onSoundToggle,
  onSoundVolume,
  announcement,
  onTogglePause,
  onSkipBlock,
  onSkipBreak,
  onEndSession,
  onRunComplete,
  onBlockConfigChange,
  onEngine,
  onVirtualNoteOn,
}: FocusRunningProps) {
  const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
  const paused =
    stage === 'running' ? session.segmentStartedAt === null : session.breakStartedAt === null;
  const blockProgress = getExerciseProgress(progressState, block.exerciseId ?? '');
  // During a break the current index already points at the block that is up next.
  const nextBlock =
    stage === 'break' ? (session.blocks[session.index] ?? null) : (session.blocks[session.index + 1] ?? null);
  const liveOutcome: RunOutcome | null =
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
              {stage === 'break' ? 'Breathe for a minute' : plannedBlockTitle(block, exercise)}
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

          <FocusClockReadout stage={stage} session={session} clock={clock} />

          <div className="session-actions">
            <button type="button" className="button-ghost button-compact" onClick={onTogglePause}>
              {paused ? 'Resume' : 'Pause'}
            </button>
            {stage === 'break' ? (
              <button type="button" className="button-primary button-compact" onClick={onSkipBreak}>
                Skip break
              </button>
            ) : (
              <button type="button" className="button-ghost button-compact" onClick={onSkipBlock}>
                Skip block
              </button>
            )}
            <button type="button" className="button-quiet" onClick={onEndSession}>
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
              onConfigChange={onBlockConfigChange}
              showKeyboard={session.showKeyboard}
              showFalling={session.showFalling}
              showFingerHints={session.showFingerHints}
              onRunComplete={onRunComplete}
              outcome={liveOutcome}
              progress={blockProgress}
              pressed={live.pressed}
              onVirtualNoteOn={onVirtualNoteOn}
              onVirtualNoteOff={live.releaseVirtualNote}
              onEngine={onEngine}
              accompanyVolume={accompanyVolume}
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
