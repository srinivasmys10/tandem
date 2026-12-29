import { FOCUS_LENGTHS, formatSpan, warmUpTempoScale, type FocusLength, type PlannedBlock } from '../../focus/plan';
import { getExercise } from '../../music/exercises';
import type { MidiPhase } from '../../midi';
import {
  getExerciseProgress,
  isMastered,
  masteryLabel,
  type ProgressState,
} from '../../state/progress';
import type { PracticeSettings } from '../../state/practiceSettings';

export interface FocusSetupProps {
  midiPhase: MidiPhase;
  length: FocusLength;
  setLength: (length: FocusLength) => void;
  mainOverride: string;
  setMainOverride: (id: string) => void;
  autoMainId: string | null;
  unlockedExercises: readonly NonNullable<ReturnType<typeof getExercise>>[];
  plan: { blocks: PlannedBlock[]; mainId: string };
  progressState: ProgressState;
  settings: PracticeSettings;
  startSession: () => void;
  announcement: string;
}

export function FocusSetup({
  midiPhase,
  length,
  setLength,
  mainOverride,
  setMainOverride,
  autoMainId,
  unlockedExercises,
  plan,
  progressState,
  settings,
  startSession,
  announcement,
}: FocusSetupProps) {
  const planMain = getExercise(plan.mainId);
  const autoMainTitle = autoMainId ? getExercise(autoMainId)?.title : undefined;
  return (
      <section className="view focus-view" aria-labelledby="focus-title">
        <div className="shell">
          <header className="view-head">
            <p className="eyebrow">Focus</p>
            <h1 id="focus-title">
              A short, shaped session
              <span className="title-stop" aria-hidden="true" />
            </h1>
            <p className="lede">
              Pick a length. Tandem chooses a warm-up, one main drill, a review when something is
              due, and a little free play — with a minute’s break between each.
            </p>
          </header>

          {midiPhase !== 'connected' && (
            <p className="view-callout">
              <strong>Your piano isn’t connected.</strong> Tap the keys in the practice blocks, or{' '}
              <a href="#live">open Live to connect</a>.
            </p>
          )}

          <div className="focus-setup">
            <section className="focus-card" aria-labelledby="focus-length-label">
              <h2 className="focus-card-title" id="focus-length-label">
                Session length
              </h2>
              <div className="segmented focus-lengths" role="group" aria-labelledby="focus-length-label">
                {FOCUS_LENGTHS.map((minutes) => (
                  <button
                    key={minutes}
                    type="button"
                    className="segment"
                    aria-pressed={length === minutes}
                    onClick={() => setLength(minutes)}
                  >
                    {minutes} min
                  </button>
                ))}
              </div>
              <p className="focus-hint">
                Countdowns only run while a block is on screen. Pause whenever you need, or skip a
                block to fit your day.
              </p>

              <h2 className="focus-card-title focus-card-gap" id="focus-main-label">
                Main drill
              </h2>
              <label className="focus-select">
                <span className="sr-only">Main drill exercise</span>
                <select
                  aria-labelledby="focus-main-label"
                  value={mainOverride}
                  onChange={(event) => setMainOverride(event.target.value)}
                >
                  <option value="">Auto — {autoMainTitle}</option>
                  {unlockedExercises.map((exercise) => (
                    <option key={exercise.id} value={exercise.id}>
                      {exercise.unit}.{exercise.order} {exercise.title}
                      {isMastered(getExerciseProgress(progressState, exercise.id))
                        ? ' (mastered)'
                        : ''}
                    </option>
                  ))}
                </select>
              </label>
              <p className="focus-hint">
                Auto picks the next piece you haven’t mastered yet.{' '}
                {planMain ? `Today that’s “${planMain.title}”.` : ''}
              </p>
            </section>

            <section className="focus-card focus-plan-card" aria-labelledby="focus-plan-title">
              <div className="focus-plan-head">
                <h2 className="focus-card-title" id="focus-plan-title">
                  Today’s plan
                </h2>
                <span className="focus-plan-total">{length} min</span>
              </div>
              <ol className="focus-plan">
                {plan.blocks.map((block) => {
                  const exercise = block.exerciseId ? getExercise(block.exerciseId) : undefined;
                  return (
                    <li key={block.id} className="focus-plan-row" data-kind={block.kind}>
                      <span className="focus-plan-kind">{masteryLabel(block.kind)}</span>
                      <span className="focus-plan-what">
                        {exercise ? (
                          <>
                            <strong>{exercise.title}</strong>
                            <span>
                              {block.kind === 'warm-up'
                                ? `Wait mode · ${Math.round(warmUpTempoScale(settings.tempoScale) * 100)}% tempo`
                                : block.kind === 'review'
                                  ? 'Saved mode and tempo'
                                  : 'Saved mode, hands and tempo'}
                            </span>
                          </>
                        ) : (
                          <>
                            <strong>88 keys, metronome and Tandem piano</strong>
                            <span>Play whatever you like until the timer runs out</span>
                          </>
                        )}
                      </span>
                      <span className="focus-plan-time">{formatSpan(block.plannedMs)}</span>
                    </li>
                  );
                })}
              </ol>
              <p className="focus-hint">
                A 60-second break sits between blocks. Nothing is saved to the cloud — progress and
                sessions stay on this device.
              </p>
              <button type="button" className="button-primary focus-start" onClick={startSession}>
                Start focus session
              </button>
            </section>
          </div>

          {progressState.sessions.length > 0 && (
            <p className="focus-recent">
              Last session:{' '}
              {formatSpan(progressState.sessions[progressState.sessions.length - 1].actualMs)} of
              practice. See <a href="#progress">Progress</a> for history.
            </p>
          )}

          <p className="sr-only" role="status" aria-live="polite">
            {announcement}
          </p>
        </div>
      </section>
    );
}
