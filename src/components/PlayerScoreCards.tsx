import type { CSSProperties } from 'react';
import type { PassSummary, PracticeMode } from '../practice/engine';
import type { BarHeat } from '../practice/history';
import { scoreText } from './playerDisplay';

const HAND_COLOUR: Record<'left' | 'right', string> = {
  left: 'var(--hand-left)',
  right: 'var(--hand-right)',
};

export interface PlayerScoreCardsProps {
  mode: PracticeMode;
  phase: string;
  activeGroup: number;
  region: {
    hands: 'both' | 'left' | 'right';
    barCount: number;
    groups: readonly { beat: number }[];
    fromBeat: number;
    toBeat: number;
  };
  exerciseBarCount: number;
  barBeats: number;
  displayScores: PassSummary;
  barHeat?: ReadonlyMap<number, BarHeat> | null;
}

export function PlayerScoreCards({
  mode,
  phase,
  activeGroup,
  region,
  exerciseBarCount,
  barBeats,
  displayScores,
  barHeat,
}: PlayerScoreCardsProps) {
  const stepGroupBeat = activeGroup >= 0 ? (region.groups[activeGroup]?.beat ?? 0) : 0;
  const stepBar = Math.floor(stepGroupBeat / (barBeats || 1) + 1e-6) + 1;
  const heatEntries =
    barHeat ? [...barHeat.values()].sort((a, b) => a.bar - b.bar) : [];
  const heatSummary = heatEntries
    .map((entry) => `bar ${entry.bar + 1} ${entry.level}, ${Math.round(entry.score)}%`)
    .join('; ');

  return (
    <>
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
              {phase === 'idle' ? '—' : `${stepBar} / ${exerciseBarCount}`}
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
          <div
            className="score-card score-card-overall"
            data-score={displayScores.overall >= 90 ? 'clean' : 'open'}
          >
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
                  <span
                    className="hand-dot"
                    style={{ background: HAND_COLOUR[hand] } as CSSProperties}
                    aria-hidden="true"
                  />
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
          <span className="heat-legend-item">Select a bar to loop it</span>
          <span className="sr-only">Recent bar scores: {heatSummary}.</span>
        </div>
      )}
    </>
  );
}
