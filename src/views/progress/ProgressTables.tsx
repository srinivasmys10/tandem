import { useState } from 'react';
import {
  exerciseNumber,
  type Exercise,
} from '../../music/exercises';
import type { ReadingDrill } from '../../music/reading';
import { readingCategoryLabel } from '../../music/strands';
import {
  formatReviewDue,
  getExerciseProgress,
  isMastered,
  isUnlocked,
  type ProgressState,
} from '../../state/progress';
import { practiseExercise, scoreOrDash } from './progressModel';

interface CurriculumTableProps {
  exercises: readonly Exercise[];
  state: ProgressState;
  now: number;
  /** Core pieces hide locked rows behind a disclosure until this is true. */
  collapsibleLocked?: boolean;
}

export function CurriculumTable({ exercises, state, now, collapsibleLocked = false }: CurriculumTableProps) {
  const [showLocked, setShowLocked] = useState(false);
  const lockedCount = collapsibleLocked
    ? exercises.filter((exercise) => !isUnlocked(state, exercise.id)).length
    : 0;
  const visibleExercises =
    collapsibleLocked && !showLocked
      ? exercises.filter((exercise) => isUnlocked(state, exercise.id))
      : exercises;

  return (
    <>
      <div className="curriculum-scroll" id={collapsibleLocked ? 'core-curriculum-table' : undefined}>
        <table className="curriculum-table">
          <thead>
            <tr>
              <th scope="col">Piece</th>
              <th scope="col">Status</th>
              <th scope="col">Clean</th>
              <th scope="col">Best</th>
              <th scope="col">Left</th>
              <th scope="col">Right</th>
              <th scope="col">Review</th>
              <th scope="col">
                <span className="sr-only">Practise</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleExercises.map((exercise) => {
              const progress = getExerciseProgress(state, exercise.id);
              const unlocked = isUnlocked(state, exercise.id);
              const mastered = isMastered(progress);
              const due = mastered && progress.reviewDueAt !== null && progress.reviewDueAt <= now;
              return (
                <tr
                  key={exercise.id}
                  data-exercise-id={exercise.id}
                  data-locked={unlocked ? 'false' : 'true'}
                  data-mastered={mastered ? 'true' : 'false'}
                >
                  <th scope="row">
                    <span className="curriculum-no">{exerciseNumber(exercise)}</span>
                    <span className="curriculum-title">
                      <strong>{exercise.title}</strong>
                      <span>
                        {exercise.key} · {exercise.timeSignature[0]}/{exercise.timeSignature[1]} ·{' '}
                        {exercise.baseBpm} BPM
                      </span>
                    </span>
                  </th>
                  <td data-label="Status">
                    <span
                      className="exercise-state"
                      data-tone={
                        !unlocked ? 'locked' : mastered ? 'mastered' : progress.passes > 0 ? 'progress' : 'open'
                      }
                    >
                      {!unlocked
                        ? 'Locked'
                        : mastered
                          ? due
                            ? 'Review due'
                            : 'Mastered'
                          : progress.passes > 0
                            ? 'In progress'
                            : 'Open'}
                    </span>
                  </td>
                  <td data-label="Clean">
                    <span
                      className="clean-pips"
                      role="img"
                      aria-label={`${Math.min(progress.passes, 2)} of 2 clean passes`}
                    >
                      <span className="clean-pip" data-filled={progress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                      <span className="clean-pip" data-filled={progress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                    </span>
                  </td>
                  <td className="curriculum-score" data-label="Best">{progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}</td>
                  <td className="curriculum-score" data-label="Left">{scoreOrDash(progress.bestLeft)}</td>
                  <td className="curriculum-score" data-label="Right">{scoreOrDash(progress.bestRight)}</td>
                  <td className="curriculum-review" data-label="Review">
                    {mastered ? formatReviewDue(progress.reviewDueAt, now) : unlocked ? 'After 2 clean passes' : '—'}
                  </td>
                  <td className="curriculum-action" data-label="">
                    <button
                      type="button"
                      className="row-action"
                      disabled={!unlocked}
                      onClick={() => practiseExercise(exercise.id)}
                      aria-label={unlocked ? `Practise ${exercise.title}` : `${exercise.title} is locked`}
                    >
                      {unlocked ? 'Practise' : 'Locked'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {collapsibleLocked && lockedCount > 0 && (
        <div className="curriculum-toggle-row">
          <button
            type="button"
            className="disclosure-button"
            aria-expanded={showLocked}
            aria-controls={collapsibleLocked ? 'core-curriculum-table' : undefined}
            onClick={() => setShowLocked((value) => !value)}
          >
            {showLocked ? 'Hide locked pieces' : `Show locked (${lockedCount})`}
          </button>
        </div>
      )}
    </>
  );
}

interface ReadingTableProps {
  drills: readonly ReadingDrill[];
  state: ProgressState;
  now: number;
}

export function ReadingTable({ drills, state, now }: ReadingTableProps) {
  return (
    <div className="curriculum-scroll">
      <table className="curriculum-table reading-table">
        <thead>
          <tr>
            <th scope="col">Drill</th>
            <th scope="col">Status</th>
            <th scope="col">Clean reads</th>
            <th scope="col">Best</th>
            <th scope="col">Left</th>
            <th scope="col">Right</th>
            <th scope="col">Review</th>
            <th scope="col">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {drills.map((drill) => {
            const exercise = drill.exercise;
            const progress = getExerciseProgress(state, exercise.id);
            const mastered = isMastered(progress);
            return (
              <tr
                key={exercise.id}
                data-exercise-id={exercise.id}
                data-mastered={mastered ? 'true' : 'false'}
              >
                <th scope="row">
                  <span className="curriculum-no">L{drill.level}</span>
                  <span className="curriculum-title">
                    <strong>{exercise.title}</strong>
                    <span>
                      {readingCategoryLabel(drill.category)} ·{' '}
                      {drill.staff === 'single-line' ? 'Rhythm line' : 'Grand staff'} · {exercise.key} ·{' '}
                      {exercise.timeSignature[0]}/{exercise.timeSignature[1]}
                    </span>
                  </span>
                </th>
                <td data-label="Status">
                  <span
                    className="exercise-state"
                    data-tone={mastered ? 'mastered' : progress.passes > 0 ? 'progress' : 'open'}
                  >
                    {mastered ? 'Mastered' : progress.passes > 0 ? 'In progress' : 'Open'}
                  </span>
                </td>
                <td data-label="Clean">
                  <span
                    className="clean-pips"
                    role="img"
                    aria-label={`${Math.min(progress.passes, 2)} of 2 clean reads`}
                  >
                    <span className="clean-pip" data-filled={progress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                    <span className="clean-pip" data-filled={progress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                  </span>
                </td>
                <td className="curriculum-score" data-label="Best">{progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}</td>
                <td className="curriculum-score" data-label="Left">{scoreOrDash(progress.bestLeft)}</td>
                <td className="curriculum-score" data-label="Right">{scoreOrDash(progress.bestRight)}</td>
                <td className="curriculum-review" data-label="Review">
                  {mastered ? formatReviewDue(progress.reviewDueAt, now) : 'After 2 clean reads'}
                </td>
                <td className="curriculum-action" data-label="">
                  <button
                    type="button"
                    className="row-action"
                    onClick={() => practiseExercise(exercise.id)}
                    aria-label={`Read ${exercise.title}`}
                  >
                    Read
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

