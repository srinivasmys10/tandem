import type { CSSProperties } from 'react';
import { audioEngine } from '../../audio/audioEngine';
import type { DeckHandsModel } from './playerDeckTypes';

export function PlayerDeckHands({ model }: { model: DeckHandsModel }) {
  const {
    reading,
    mode,
    config,
    hands,
    running,
    accompanyVolume,
    previewing,
    scalePercent,
    onConfigChange,
    handleMode,
    handleHands,
    handleAccompany,
    handlePreview,
  } = model;

  return (
    <>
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
                aria-pressed={hands === hand}
                disabled={running}
                onClick={() => handleHands(hand)}
              >
                {hand === 'both' ? 'Both' : hand === 'left' ? 'Left' : 'Right'}
              </button>
            ))}
          </div>
          <p className="deck-hint">
            {hands === 'both'
              ? 'Both hands, each judged on its own line.'
              : config.accompany
                ? `Only the ${hands} hand is scored; Tandem plays the ${hands === 'left' ? 'right' : 'left'} hand for you.`
                : `Only the ${hands} hand is scored; the other line is greyed out.`}
          </p>
          {hands !== 'both' && mode !== 'step' && (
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
    </>
  );
}
