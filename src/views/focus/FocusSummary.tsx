import { getExercise } from '../../music/exercises';
import { formatSpan } from '../../focus/plan';
import { masteryLabel, type SessionRecord } from '../../state/progress';

export interface FocusSummaryProps {
  summary: SessionRecord;
  onPlanAnother: () => void;
  announcement: string;
}

export function FocusSummary({ summary, onPlanAnother, announcement }: FocusSummaryProps) {
    return (
      <section className="view focus-view" aria-labelledby="focus-title">
        <div className="shell">
          <header className="view-head">
            <p className="eyebrow">Focus · session summary</p>
            <h1 id="focus-title">
              {summary.completed ? 'Session complete' : 'Session ended early'}
              <span className="title-stop" aria-hidden="true" />
            </h1>
            <p className="lede">
              {formatSpan(summary.actualMs)} of playing planned against {summary.plannedMinutes}{' '}
              minutes. {summary.completed ? 'Every block done.' : 'Your progress so far is kept.'}
            </p>
          </header>

          <div className="summary-card">
            <div className="summary-head">
              <span className="run-stamp" data-tone={summary.completed ? 'clean' : 'open'}>
                {summary.completed ? 'Complete' : 'Ended early'}
              </span>
              <dl className="summary-facts">
                <div>
                  <dt>Actual</dt>
                  <dd>{formatSpan(summary.actualMs)}</dd>
                </div>
                <div>
                  <dt>Planned</dt>
                  <dd>{summary.plannedMinutes} min</dd>
                </div>
                <div>
                  <dt>Blocks</dt>
                  <dd>{summary.blocks.length}</dd>
                </div>
                <div>
                  <dt>Clean passes</dt>
                  <dd>{summary.blocks.reduce((sum, block) => sum + block.cleanPasses, 0)}</dd>
                </div>
              </dl>
            </div>

            <ol className="summary-blocks">
              {summary.blocks.map((block, index) => {
                const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
                return (
                  <li
                    key={`${block.kind}-${index}`}
                    className="summary-block"
                    data-kind={block.kind}
                  >
                    <span className="summary-block-kind">{masteryLabel(block.kind)}</span>
                    <span className="summary-block-what">
                      <strong>{exercise?.title ?? 'Free play'}</strong>
                      <span>
                        {formatSpan(block.actualMs)} of {formatSpan(block.plannedMs)}
                      </span>
                    </span>
                    <span className="summary-block-stats">
                      {block.runs > 0 ? (
                        <>
                          <span>
                            {block.runs} {block.runs === 1 ? 'run' : 'runs'} · {block.cleanPasses}{' '}
                            clean
                          </span>
                          <span>
                            Best {block.bestScore === null ? '—' : `${block.bestScore}%`} · L avg{' '}
                            {block.avgLeft === null ? '—' : `${block.avgLeft}%`} · R avg{' '}
                            {block.avgRight === null ? '—' : `${block.avgRight}%`}
                          </span>
                        </>
                      ) : (
                        <span>{block.kind === 'free' ? 'Free playing — not scored' : 'No runs played'}</span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ol>

            <div className="summary-actions">
              <button type="button" className="button-primary" onClick={onPlanAnother}>
                Plan another session
              </button>
              <a className="button-ghost summary-link" href="#progress">
                Open Progress
              </a>
            </div>
          </div>

          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
        </div>
      </section>
    );
}
