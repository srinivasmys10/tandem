import type { CSSProperties } from 'react';
import { audioEngine } from '../audio/audioEngine';
import {
  MAX_TEMPO_SCALE,
  MIN_TEMPO_SCALE,
  TEMPO_STEP,
  type Exercise,
  type HandFilter,
} from '../music/exercises';
import {
  MASTERY_MIN_TEMPO,
  type PracticeConfig,
  type PracticeMode,
} from '../practice/engine';
import type { PreviewScope } from '../practice/preview';
import { clearExerciseFingerOverrides } from '../state/fingering';
import { isMastered, type ExerciseProgress } from '../state/progress';
import type { PlayerConfigPatch } from './ExercisePlayer';

export interface PlayerDeckProps {
  exercise: Exercise;
  config: PracticeConfig;
  mode: PracticeMode;
  reading: boolean;
  singleLine: boolean;
  running: boolean;
  focusMode: boolean;
  hands: HandFilter;
  progress: ExerciseProgress;
  bpm: string;
  scalePercent: number;
  accompanyVolume: number;
  previewing: PreviewScope | null;
  showFalling: boolean;
  showKeyboard: boolean;
  showFingerHints: boolean;
  needsHints: boolean;
  hasFingerOverrides: boolean;
  tempoLadder: boolean;
  noteNames: boolean;
  readingTap: boolean;
  onConfigChange: (patch: PlayerConfigPatch) => void;
  handleMode: (next: PracticeMode) => void;
  handleHands: (next: HandFilter) => void;
  handleAccompany: (next: boolean) => void;
  handlePreview: (scope: PreviewScope) => void | Promise<void>;
  handleTempo: (scale: number) => void;
  handleClicks: (next: boolean) => void;
  handleLoop: (next: boolean) => void;
  handleFromBar: (value: number) => void;
  handleToBar: (value: number) => void;
}

/**
 * Practice controls under the score: mode, hands, accompaniment previews,
 * tempo, bar range, guide layers and clean-pass progress.
 */
export function PlayerDeck({
  exercise,
  config,
  mode,
  reading,
  singleLine,
  running,
  focusMode,
  hands,
  progress,
  bpm,
  scalePercent,
  accompanyVolume,
  previewing,
  showFalling,
  showKeyboard,
  showFingerHints,
  needsHints,
  hasFingerOverrides,
  tempoLadder,
  noteNames,
  readingTap,
  onConfigChange,
  handleMode,
  handleHands,
  handleAccompany,
  handlePreview,
  handleTempo,
  handleClicks,
  handleLoop,
  handleFromBar,
  handleToBar,
}: PlayerDeckProps) {
  return (
      <div className="deck" data-reading={reading ? 'true' : 'false'} aria-label="Practice controls">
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

        <div className="deck-group">
          <span className="deck-label">Guide</span>
          <div className="switch-list">
            <button
              type="button"
              role="switch"
              aria-checked={config.click}
              className="switch-row"
              onClick={() => handleClicks(!config.click)}
            >
              <span>Clicks</span>
              <span className="switch" data-on={config.click} aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </button>
            {!reading && (
              <button
                type="button"
                role="switch"
                aria-checked={showFalling}
                className="switch-row"
                onClick={() => onConfigChange({ falling: !showFalling })}
              >
                <span>Falling notes</span>
                <span className="switch" data-on={showFalling} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            {!reading && !focusMode && (needsHints || hasFingerOverrides) && (
              <button
                type="button"
                role="switch"
                aria-checked={showFingerHints}
                className="switch-row"
                onClick={() => onConfigChange({ fingerHints: !showFingerHints })}
              >
                <span>Suggested fingering</span>
                <span className="switch" data-on={showFingerHints} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            {!reading && !focusMode && (
              <button
                type="button"
                role="switch"
                aria-checked={noteNames}
                className="switch-row"
                onClick={() => onConfigChange({ noteNames: !noteNames })}
              >
                <span>Note names</span>
                <span className="switch" data-on={noteNames} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            {reading && singleLine && (
              <button
                type="button"
                role="switch"
                aria-checked={readingTap}
                className="switch-row"
                onClick={() => onConfigChange({ readingTap: !readingTap })}
              >
                <span>Rhythm tap (any key)</span>
                <span className="switch" data-on={readingTap} aria-hidden="true">
                  <span className="switch-thumb" />
                </span>
              </button>
            )}
            <button
              type="button"
              role="switch"
              aria-checked={showKeyboard}
              className="switch-row"
              onClick={() => onConfigChange({ keyboard: !showKeyboard })}
            >
              <span>Keyboard</span>
              <span className="switch" data-on={showKeyboard} aria-hidden="true">
                <span className="switch-thumb" />
              </span>
            </button>
          </div>
          {!reading && !focusMode && hasFingerOverrides && (
            <button
              type="button"
              className="row-action finger-reset"
              onClick={() => clearExerciseFingerOverrides(exercise.id)}
            >
              Reset my fingerings
            </button>
          )}
          {!reading && !focusMode && (
            <p className="deck-hint">
              Click any finger number while stopped or finished to cycle it 1–5 then back to auto.
            </p>
          )}
          <p className="deck-hint">
            {reading
              ? singleLine
                ? 'The count-in always clicks. With Rhythm tap on, any key press scores the current rhythm group — pitch is ignored.'
                : 'The count-in always clicks. Clicks continue through the one reading pass when on.'
              : 'The count-in always clicks, even with clicks off.'}
          </p>
        </div>

        <div className="deck-group deck-clean">
          <span className="deck-label">{reading ? 'Reading record' : 'Clean passes'}</span>
          {reading ? (
            <p className="deck-reading-record">
              <strong>{progress.passes} clean {progress.passes === 1 ? 'read' : 'reads'}</strong>
              <span>
                {progress.attempts} {progress.attempts === 1 ? 'attempt' : 'attempts'} · best{' '}
                {progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}
              </span>
            </p>
          ) : (
            <>
              <div className="clean-pips" role="img" aria-label={`${Math.min(progress.passes, 2)} of 2 clean passes`}>
                {[0, 1].map((index) => (
                  <span key={index} className="clean-pip" data-filled={index < progress.passes ? 'true' : 'false'} />
                ))}
                <span className="clean-pips-text">
                  {isMastered(progress) ? 'Mastered' : `${Math.min(progress.passes, 1)} of 2`}
                </span>
              </div>
              <p className="deck-hint">
                90% or more overall and in every hand you play. Two clean full passes at {Math.round(MASTERY_MIN_TEMPO * 100)}% tempo
                or faster unlock the next piece.
              </p>
            </>
          )}
          {reading && (
            <p className="deck-hint">
              90% or more overall and in every hand played. Clean reads are kept for this drill only —
              they never lock or unlock pieces.
            </p>
          )}
        </div>
      </div>
  );
}
