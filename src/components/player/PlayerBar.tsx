import { PlayIcon, StopIcon } from '../Icons';
import { PlayerScoreCards } from '../PlayerScoreCards';
import type { Exercise, Region } from '../../music/exercises';
import type { EnginePhase, PassSummary, PracticeMode } from '../../practice/engine';
import type { BarHeat } from '../../practice/history';

export interface PlayerBarProps {
  running: boolean;
  reading: boolean;
  mode: PracticeMode;
  phase: EnginePhase;
  phaseLabel: string;
  startLabel: string;
  startAria: string;
  startKeyLabel?: string | null;
  region: Region;
  bpm: string;
  activeGroup: number;
  exercise: Exercise;
  displayScores: PassSummary;
  barHeat?: ReadonlyMap<number, BarHeat> | null;
  onStartStop(): void;
}

export function PlayerBar({
  running,
  reading,
  mode,
  phase,
  phaseLabel,
  startLabel,
  startAria,
  startKeyLabel,
  region,
  bpm,
  activeGroup,
  exercise,
  displayScores,
  barHeat,
  onStartStop,
}: PlayerBarProps) {
  return (
    <div className="player-bar">
      <div className="player-transport">
        <button
          type="button"
          className="button-primary player-start"
          data-running={running}
          onClick={onStartStop}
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

      <PlayerScoreCards
        mode={mode}
        phase={phase}
        activeGroup={activeGroup}
        region={region}
        exerciseBarCount={exercise.barCount}
        barBeats={exercise.barBeats}
        displayScores={displayScores}
        barHeat={barHeat}
      />
    </div>
  );
}
