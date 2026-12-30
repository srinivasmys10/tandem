import type { Exercise, Region } from '../../music/exercises';
import type {
  EnginePhase,
  ExerciseEngine,
  FeedbackEvent,
  PracticeMode,
  TargetState,
} from '../../practice/engine';
import type { BarHeat } from '../../practice/history';
import { FallingLane } from '../FallingLane';
import { ScoreSheet } from '../ScoreSheet';

export interface PlayerScoreAreaProps {
  exercise: Exercise;
  region: Region;
  targets: readonly TargetState[];
  activeGroup: number;
  smooth: boolean;
  playheadBeat: number;
  getBeat(): number;
  reading: boolean;
  singleLine: boolean;
  fingerHints: ReadonlyMap<string, number> | null;
  barHeat?: ReadonlyMap<number, BarHeat> | null;
  onBarClick?: (bar: number) => void;
  noteNames: boolean;
  fingerOverrides: Readonly<Record<string, number>>;
  onFingerClick?: (key: string) => void;
  phase: EnginePhase;
  countInBeat: number;
  feedback: FeedbackEvent | null;
  showGuide: boolean;
  showFalling: boolean;
  showKeyboard: boolean;
  mode: PracticeMode;
  engine: ExerciseEngine;
  pressed: Record<number, number>;
  onVirtualNoteOn(note: number): void;
  onVirtualNoteOff(note: number): void;
}

export function PlayerScoreArea({
  exercise,
  region,
  targets,
  activeGroup,
  smooth,
  playheadBeat,
  getBeat,
  reading,
  singleLine,
  fingerHints,
  barHeat,
  onBarClick,
  noteNames,
  fingerOverrides,
  onFingerClick,
  phase,
  countInBeat,
  feedback,
  showGuide,
  showFalling,
  showKeyboard,
  mode,
  engine,
  pressed,
  onVirtualNoteOn,
  onVirtualNoteOff,
}: PlayerScoreAreaProps) {
  return (
    <>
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
          onBarClick={onBarClick}
          noteNames={!reading && noteNames}
          fingerOverrides={reading ? undefined : fingerOverrides}
          onFingerClick={onFingerClick}
        />

        {countInBeat >= 0 && phase === 'countin' && (
          <div className="countin-badge" aria-hidden="true">
            <span>{countInBeat + 1}</span>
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
    </>
  );
}
