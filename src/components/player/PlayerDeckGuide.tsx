import { clearExerciseFingerOverrides } from '../../state/fingering';
import { isMastered } from '../../state/progress';
import { MASTERY_MIN_TEMPO } from '../../practice/engine';
import type { DeckGuideModel } from './playerDeckTypes';

export function PlayerDeckGuide({ model }: { model: DeckGuideModel }) {
  const {
    exercise,
    config,
    reading,
    singleLine,
    focusMode,
    showFalling,
    showKeyboard,
    showFingerHints,
    needsHints,
    hasFingerOverrides,
    noteNames,
    readingTap,
    progress,
    onConfigChange,
    handleClicks,
  } = model;

  return (
    <>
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
    </>
  );
}
