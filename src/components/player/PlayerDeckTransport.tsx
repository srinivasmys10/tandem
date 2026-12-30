import type { CSSProperties } from 'react';
import {
  MAX_TEMPO_SCALE,
  MIN_TEMPO_SCALE,
  TEMPO_STEP,
} from '../../music/exercises';
import type { DeckTransportModel } from './playerDeckTypes';

export function PlayerDeckTransport({ model }: { model: DeckTransportModel }) {
  const {
    exercise,
    config,
    reading,
    running,
    focusMode,
    mode,
    bpm,
    scalePercent,
    tempoLadder,
    onConfigChange,
    handleTempo,
    handleLoop,
    handleFromBar,
    handleToBar,
  } = model;

  return (
    <>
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
    </>
  );
}
