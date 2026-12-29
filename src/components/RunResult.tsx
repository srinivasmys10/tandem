import { isMastered, type ExerciseProgress } from '../state/progress';
import { MASTERY_MIN_TEMPO, type RunSummary } from '../practice/engine';
import { groupBarRuns, reviewBars } from '../practice/review';

export interface RunOutcome {
  run: RunSummary;
  progress: ExerciseProgress;
  becameMastered: boolean;
  unlockedId: string | null;
  unlockedTitle?: string | null;
}

// ── Run result card ──────────────────────────────────────────────────────

interface RunResultProps {
  run: RunSummary;
  outcome: RunOutcome | null;
  progress: ExerciseProgress;
  reading?: boolean;
  onAgain(): void;
  onNext?: () => void;
  onTryFaster?: () => void;
  ladderNotice?: number | null;
  onLoopBars?: (fromBar: number, toBar: number) => void;
  /** False inside Focus blocks, where extra practise controls stay out of the way. */
  showReview?: boolean;
  nextExercise: { id: string; title: string } | null;
}

export function RunResult({
  run,
  outcome,
  progress,
  reading = false,
  onAgain,
  onNext,
  onTryFaster,
  ladderNotice = null,
  onLoopBars,
  showReview = true,
  nextExercise,
}: RunResultProps) {
  const best = run.best;
  const weakRuns = groupBarRuns(reviewBars(run));
  const mastered = isMastered(progress);
  const clean = run.clean;
  const isReading = reading || run.reading;
  let stamp: string;
  let heading: string;
  let body: string;

  if (isReading) {
    if (clean) {
      stamp = 'Clean read';
      heading =
        progress.passes >= 2 ? 'Another clean read.' : 'Clean read — every note in time.';
      body =
        'Reading is a parallel track: it never locks or unlocks pieces. Try the next drill when you are ready, or read this one again to keep it sharp.';
    } else {
      stamp = 'Keep reading';
      if (best.overall >= 90) heading = 'One hand held you back.';
      else if (best.overall >= 75) heading = 'Nearly there — aim for 90%.';
      else if (best.overall >= 50) heading = 'Slow the tempo a little and look ahead.';
      else heading = 'Take it slowly — one bar at a time.';
      const gaps: string[] = [];
      if (best.overall < 90) gaps.push(`Overall ${best.overall}%`);
      if (best.left !== null && best.left < 90) gaps.push(`Left hand ${best.left}%`);
      if (best.right !== null && best.right < 90) gaps.push(`Right hand ${best.right}%`);
      const strayCount = best.strays.left + best.strays.right + best.strays.none;
      body = gaps.length > 0 ? `${gaps.join(', ')} — each needs 90%.` : 'Keep both hands even.';
      if (best.missed > 0) body += ` ${best.missed} missed ${best.missed === 1 ? 'note' : 'notes'}.`;
      if (strayCount > 0) body += ` ${strayCount} stray ${strayCount === 1 ? 'note' : 'notes'} cost you credit.`;
    }
  } else if (clean && run.tempoScale < MASTERY_MIN_TEMPO - 1e-9) {
    stamp = 'Clean pass — too slow to count';
    heading = 'Strong and accurate. Now bring it up to speed.';
    body = `Clean passes count toward mastery and keep reviews current at ${Math.round(MASTERY_MIN_TEMPO * 100)}% tempo or faster. Nudge the tempo up and play it again.`;
  } else if (clean && outcome?.becameMastered) {
    stamp = 'Mastered';
    heading = 'Two clean passes done.';
    body = outcome.unlockedId && outcome.unlockedTitle
      ? `“${outcome.unlockedTitle}” is unlocked and waiting for you.`
      : 'This piece is now in your review rotation.';
  } else if (clean && mastered) {
    stamp = 'Clean pass';
    heading = 'Still sharp.';
    body = 'Another clean pass keeps this piece fresh in your review schedule.';
  } else if (clean) {
    stamp = 'Clean pass';
    heading = `Clean pass ${Math.min(progress.passes, 2)} of 2.`;
    body = 'One more clean pass and this piece is mastered.';
  } else {
    stamp = 'Not clean yet';
    if (best.overall >= 90) heading = 'One hand held you back.';
    else if (best.overall >= 75) heading = 'So close — aim for 90%.';
    else if (best.overall >= 50) heading = 'Getting there — take it steady.';
    else heading = 'Slow it down and try again.';
    const gaps: string[] = [];
    if (best.overall < 90) gaps.push(`Overall ${best.overall}%`);
    if (best.left !== null && best.left < 90) gaps.push(`Left hand ${best.left}%`);
    if (best.right !== null && best.right < 90) gaps.push(`Right hand ${best.right}%`);
    const strayCount = best.strays.left + best.strays.right + best.strays.none;
    body = gaps.length > 0 ? `${gaps.join(', ')} — each needs 90%.` : 'Keep both hands even.';
    if (strayCount > 0) body += ` ${strayCount} stray ${strayCount === 1 ? 'note' : 'notes'} cost you credit.`;
  }

  return (
    <div className="run-result" data-clean={clean ? 'true' : 'false'} data-reading={isReading ? 'true' : 'false'} role="group" aria-label={isReading ? 'Result of this reading run' : 'Result of this run'}>
      <div className="run-result-main">
        <span className="run-stamp" data-tone={clean ? 'clean' : 'open'}>
          {stamp}
        </span>
        <h3>{heading}</h3>
        <p>{body}</p>
        {ladderNotice !== null && (
          <p className="ladder-notice" role="status">
            Tempo ladder: starting again at {Math.round(ladderNotice * 100)}%…
          </p>
        )}
        <div className="run-actions">
          <button type="button" className="button-ghost" onClick={onAgain}>
            {isReading ? 'Read it again' : 'Play it again'}
          </button>
          {onTryFaster && (
            <button type="button" className="button-ghost button-compact" onClick={onTryFaster}>
              Try 5% faster
            </button>
          )}
          {onNext && nextExercise && (
            <button
              type="button"
              className="button-primary button-compact"
              onClick={onNext}
              aria-label={isReading ? `Next drill: ${nextExercise.title}` : undefined}
              title={isReading ? nextExercise.title : undefined}
            >
              {isReading ? 'Next drill →' : `Next: ${nextExercise.title}`}
            </button>
          )}
        </div>
      </div>

      <dl className="run-scores">
        <div>
          <dt>Overall</dt>
          <dd>{best.overall}%</dd>
        </div>
        <div data-hand="left">
          <dt>Left</dt>
          <dd>{best.left === null ? '—' : `${best.left}%`}</dd>
        </div>
        <div data-hand="right">
          <dt>Right</dt>
          <dd>{best.right === null ? '—' : `${best.right}%`}</dd>
        </div>
        <div>
          <dt>Strays</dt>
          <dd>{best.strays.left + best.strays.right + best.strays.none}</dd>
        </div>
      </dl>

      {showReview && weakRuns.length > 0 && (
        <section className="run-review" aria-label="Bars worth another go">
          <h4>Worth another go</h4>
          <ul className="run-review-list">
            {weakRuns.map((range) => {
              const rangeLabel =
                range.fromBar === range.toBar
                  ? `bar ${range.fromBar + 1}`
                  : `bars ${range.fromBar + 1}–${range.toBar + 1}`;
              return (
                <li key={`${range.fromBar}-${range.toBar}`}>
                  <span className="run-review-bars">
                    {range.bars
                      .map((bar) => {
                        const parts: string[] = [];
                        if (bar.totalMissed > 0) parts.push(`${bar.totalMissed} missed`);
                        if (bar.totalStrays > 0) {
                          parts.push(`${bar.totalStrays} stray${bar.totalStrays === 1 ? '' : 's'}`);
                        }
                        parts.push(`${bar.worstOverall}%`);
                        return `Bar ${bar.bar + 1}: ${parts.join(' · ')}`;
                      })
                      .join('   ')}
                  </span>
                  {onLoopBars && (
                    <button
                      type="button"
                      className="button-ghost button-compact run-review-loop"
                      onClick={() => onLoopBars(range.fromBar, range.toBar)}
                    >
                      Loop {rangeLabel}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {run.passes.length > 1 && (
        <ol className="run-passes" aria-label="Passes in this run">
          {run.passes.map((pass) => (
            <li key={pass.pass} data-clean={pass.clean ? 'true' : 'false'}>
              <span className="run-pass-no">Pass {pass.pass}</span>
              <span className="run-pass-score">{pass.overall}%</span>
              <span className="run-pass-hands">
                L {pass.left === null ? '—' : `${pass.left}%`} · R {pass.right === null ? '—' : `${pass.right}%`}
              </span>
              <span className="run-pass-flag">{pass.clean ? 'Clean' : '—'}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
