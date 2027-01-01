import { Fragment, useEffect, useRef, type ChangeEvent, type DragEvent, type RefObject } from 'react';
import {
  CORE_LIBRARY,
  LIBRARY,
  SONGBOOK_LIBRARY,
  UNITS,
  exerciseNumber,
  unitLabel,
  type Exercise,
} from '../../music/exercises';
import {
  IMPORT_FILE_ACCEPT,
  formatLabel,
} from '../../music/import';
import { READING_CATEGORIES, readingCategoryLabel } from '../../music/strands';
import { READING_LIBRARY, type ReadingDrill } from '../../music/reading';
import {
  formatReviewDue,
  getExerciseProgress,
  isMastered,
  isUnlocked,
  type ProgressState,
} from '../../state/progress';
import type { ImportedEntry } from '../../state/imports';
import { handleTabKey, UNIT_TAB_IDS, READING_TAB_IDS, type LibraryTab, type ReadingTab } from './tabs';

function previousInTrack(entry: Exercise): Exercise | null {
  const list = entry.track === 'songbook' ? SONGBOOK_LIBRARY : CORE_LIBRARY;
  const index = list.findIndex((item) => item.id === entry.id);
  return index > 0 ? list[index - 1] : null;
}

export interface PiecesLibraryProps {
  progressState: ProgressState;
  imported: readonly ImportedEntry[];
  exercise: Exercise;
  now: number;
  unit: LibraryTab;
  setUnit: (unit: LibraryTab) => void;
  notice: string;
  setNotice: (notice: string) => void;
  importError: string;
  dragging: boolean;
  importInputRef: RefObject<HTMLInputElement | null>;
  openImportPicker: (replaceId?: string) => void;
  handleImportInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  handleDragOver: (event: DragEvent<HTMLDivElement>) => void;
  handleDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  handleDrop: (event: DragEvent<HTMLDivElement>) => void;
  deleteConfirmId: string | null;
  setDeleteConfirmId: (id: string | null) => void;
  handleDeleteImport: (entry: ImportedEntry) => void;
  selectExercise: (id: string) => void;
  unitExercises: readonly Exercise[];
}

export function PiecesLibrary({
  progressState,
  imported,
  exercise,
  now,
  unit,
  setUnit,
  notice,
  setNotice,
  importError,
  dragging,
  importInputRef,
  openImportPicker,
  handleImportInputChange,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  deleteConfirmId,
  setDeleteConfirmId,
  handleDeleteImport,
  selectExercise,
  unitExercises,
}: PiecesLibraryProps) {
  const cancelDeleteRef = useRef<HTMLButtonElement | null>(null);
  // When confirmation opens, move focus to the safe action so a repeated
  // Enter/Space cannot activate the destructive button in the same place.
  useEffect(() => {
    if (deleteConfirmId === null) return;
    cancelDeleteRef.current?.focus();
  }, [deleteConfirmId]);

  const handleCardClick = (entry: Exercise) => {
    if (isUnlocked(progressState, entry.id)) {
      selectExercise(entry.id);
      return;
    }
    const previous = previousInTrack(entry);
    const prevProgress = previous ? getExerciseProgress(progressState, previous.id) : null;
    const remaining = prevProgress ? Math.max(0, 2 - prevProgress.passes) : 2;
    setNotice(
      previous
        ? `“${entry.title}” is locked. Earn ${remaining} more clean ${remaining === 1 ? 'pass' : 'passes'} on “${previous.title}” to open it.`
        : `“${entry.title}” is locked.`,
    );
  };

  return (
        <section className="library" aria-labelledby="library-title">
          <div className="library-head">
            <div>
              <h2 id="library-title">The library</h2>
              <p>Core units unlock in order. The Songbook and My music are always open.</p>
            </div>
            <div className="unit-tabs" role="tablist" aria-label="Library sections">
              {UNITS.map((entry) => {
                const entries = LIBRARY.filter((item) => item.unit === entry.id);
                const masteredCount = entries.filter((item) => isMastered(getExerciseProgress(progressState, item.id))).length;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    role="tab"
                    id={`unit-tab-${entry.id}`}
                    className="unit-tab"
                    aria-selected={unit === entry.id}
                    aria-controls="exercise-grid"
                    tabIndex={unit === entry.id ? 0 : -1}
                    onClick={() => setUnit(entry.id)}
                    onKeyDown={(event) => handleTabKey(event, UNIT_TAB_IDS, unit, setUnit)}
                  >
                    <span className="unit-tab-no">{unitLabel(entry.id)}</span>
                    <span className="unit-tab-name">{entry.title}</span>
                    <span className="unit-tab-count">
                      {masteredCount}/{entries.length}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                role="tab"
                id="unit-tab-mymusic"
                className="unit-tab unit-tab-mymusic"
                aria-selected={unit === 'mymusic'}
                aria-controls="exercise-grid"
                tabIndex={unit === 'mymusic' ? 0 : -1}
                onClick={() => setUnit('mymusic')}
                onKeyDown={(event) => handleTabKey(event, UNIT_TAB_IDS, unit, setUnit)}
              >
                <span className="unit-tab-name">My music</span>
                <span className="unit-tab-count">{imported.length}</span>
              </button>
            </div>
          </div>

          <p className="library-blurb">
            {unit === 'mymusic'
              ? 'Scores you’ve imported. They’re always unlocked, live outside the Core and Songbook tracks, and stay out of Focus auto-planning.'
              : UNITS.find((entry) => entry.id === unit)?.blurb}
          </p>

          {unit === 'mymusic' && (
            <div
              className="import-zone"
              data-dragging={dragging ? 'true' : 'false'}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <div className="import-zone-copy">
                <strong>Play your own score</strong>
                <span>
                  Drop a MusicXML or MIDI file here, or choose one. Files are parsed in your browser
                  and stay on this device — nothing is uploaded. You’re responsible for having the
                  rights to the music you import.
                </span>
              </div>
              <button type="button" className="import-choose" onClick={() => openImportPicker()}>
                Import score
              </button>
              <input
                ref={importInputRef}
                id="score-import"
                className="sr-only"
                type="file"
                accept={IMPORT_FILE_ACCEPT}
                aria-label="Import MusicXML or MIDI score"
                tabIndex={-1}
                onChange={handleImportInputChange}
              />
            </div>
          )}

          <div
            className="exercise-grid"
            id="exercise-grid"
            role="tabpanel"
            aria-labelledby={`unit-tab-${unit === 'mymusic' ? 'mymusic' : unit}`}
          >
            {unit === 'mymusic' ? (
              imported.length === 0 ? (
                <div className="import-empty">
                  <p className="import-empty-title">Nothing in My music yet</p>
                  <p>
                    Import a MusicXML or MIDI file above to turn it into a practise-size excerpt
                    for both hands. It stays on this device and is always open.
                  </p>
                </div>
              ) : (
                imported.map((entry) => {
                  const entryExercise = entry.exercise;
                  const entryProgress = getExerciseProgress(progressState, entry.id);
                  const mastered = isMastered(entryProgress);
                  const selected = entry.id === exercise.id;
                  const dueSoon =
                    mastered && entryProgress.reviewDueAt !== null && entryProgress.reviewDueAt <= now;
                  const confirming = deleteConfirmId === entry.id;
                  return (
                    <div
                      key={entry.id}
                      className="import-item"
                      data-selected={selected ? 'true' : 'false'}
                    >
                      <button
                        type="button"
                        className="exercise-card import-card"
                        data-exercise-id={entry.id}
                        data-selected={selected ? 'true' : 'false'}
                        data-mastered={mastered ? 'true' : 'false'}
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => selectExercise(entry.id)}
                      >
                        <span className="exercise-card-top">
                          <span className="exercise-number">{formatLabel(entry.format)}</span>
                          <span
                            className="exercise-state"
                            data-tone={mastered ? 'mastered' : entryProgress.passes > 0 ? 'progress' : 'open'}
                          >
                            {mastered
                              ? dueSoon
                                ? 'Review due'
                                : 'Mastered'
                              : entryProgress.passes > 0
                                ? 'In progress'
                                : 'Open'}
                          </span>
                        </span>
                        <span className="exercise-card-title">{entryExercise.title}</span>
                        <span className="exercise-card-meta">
                          {entryExercise.key} · {entryExercise.timeSignature[0]}/{entryExercise.timeSignature[1]} ·{' '}
                          {entryExercise.baseBpm} BPM
                        </span>
                        <span className="exercise-card-meta import-card-sub">
                          {entryExercise.barCount} {entryExercise.barCount === 1 ? 'bar' : 'bars'}
                          {entryExercise.composer ? ` · ${entryExercise.composer}` : ''} ·{' '}
                          {entryExercise.counts.left + entryExercise.counts.right} notes
                        </span>
                        <span className="exercise-card-foot">
                          <span
                            className="clean-pips"
                            role="img"
                            aria-label={`${Math.min(entryProgress.passes, 2)} of 2 clean passes`}
                          >
                            <span className="clean-pip" data-filled={entryProgress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                            <span className="clean-pip" data-filled={entryProgress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                          </span>
                          <span className="exercise-card-note">
                            {mastered
                              ? `${formatReviewDue(entryProgress.reviewDueAt, now)} · best ${entryProgress.bestScore}%`
                              : entryProgress.bestScore > 0
                                ? `Best ${entryProgress.bestScore}%`
                                : 'Ready to try'}
                          </span>
                        </span>
                      </button>
                      <div className="import-item-actions">
                        {confirming ? (
                          <Fragment key="confirm">
                            <span className="import-confirm">Delete score and progress?</span>
                            <button
                              key="confirm-delete"
                              type="button"
                              className="import-action import-action-danger"
                              onClick={() => handleDeleteImport(entry)}
                            >
                              Delete
                            </button>
                            <button
                              key="confirm-cancel"
                              ref={cancelDeleteRef}
                              type="button"
                              className="import-action"
                              onClick={() => setDeleteConfirmId(null)}
                            >
                              Cancel
                            </button>
                          </Fragment>
                        ) : (
                          <Fragment key="actions">
                            <button
                              key="replace"
                              type="button"
                              className="import-action"
                              onClick={() => openImportPicker(entry.id)}
                            >
                              Replace
                            </button>
                            <button
                              key="delete"
                              type="button"
                              className="import-action import-action-danger"
                              onClick={() => setDeleteConfirmId(entry.id)}
                            >
                              Delete
                            </button>
                          </Fragment>
                        )}
                      </div>
                    </div>
                  );
                })
              )
            ) : (
              unitExercises.map((entry) => {
                const entryProgress = getExerciseProgress(progressState, entry.id);
                const unlocked = isUnlocked(progressState, entry.id);
                const mastered = isMastered(entryProgress);
                const selected = entry.id === exercise.id;
                const previous = previousInTrack(entry);
                const dueSoon =
                  mastered && entryProgress.reviewDueAt !== null && entryProgress.reviewDueAt <= now;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="exercise-card"
                    data-exercise-id={entry.id}
                    data-selected={selected ? 'true' : 'false'}
                    data-locked={unlocked ? 'false' : 'true'}
                    data-mastered={mastered ? 'true' : 'false'}
                    aria-disabled={!unlocked}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => handleCardClick(entry)}
                  >
                    <span className="exercise-card-top">
                      <span className="exercise-number">{exerciseNumber(entry)}</span>
                      <span className="exercise-state" data-tone={!unlocked ? 'locked' : mastered ? 'mastered' : entryProgress.passes > 0 ? 'progress' : 'open'}>
                        {!unlocked ? 'Locked' : mastered ? (dueSoon ? 'Review due' : 'Mastered') : entryProgress.passes > 0 ? 'In progress' : 'Open'}
                      </span>
                    </span>
                    <span className="exercise-card-title">{entry.title}</span>
                    <span className="exercise-card-meta">
                      {entry.key} · {entry.timeSignature[0]}/{entry.timeSignature[1]} · {entry.baseBpm} BPM
                    </span>
                    <span className="exercise-card-foot">
                      <span
                        className="clean-pips"
                        role="img"
                        aria-label={`${Math.min(entryProgress.passes, 2)} of 2 clean passes`}
                      >
                        <span className="clean-pip" data-filled={entryProgress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                        <span className="clean-pip" data-filled={entryProgress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                      </span>
                      <span className="exercise-card-note">
                        {!unlocked
                          ? `After “${previous?.title ?? ''}”`
                          : mastered
                            ? `${formatReviewDue(entryProgress.reviewDueAt, now)} · best ${entryProgress.bestScore}%`
                            : entryProgress.bestScore > 0
                              ? `Best ${entryProgress.bestScore}%`
                              : unlocked && entryProgress.passes === 0
                                ? 'Ready to try'
                                : ''}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>

          <p className="library-notice" role="status" aria-live="polite">
            {notice}
          </p>
          {importError && (
            <p className="library-error" role="alert">
              {importError}
            </p>
          )}
        </section>

  );
}

export interface ReadingLibraryProps {
  readingFilter: ReadingTab;
  setReadingFilter: (filter: ReadingTab) => void;
  filteredReading: readonly ReadingDrill[];
  progressState: ProgressState;
  exercise: Exercise;
  isReading: boolean;
  progress: ReturnType<typeof getExerciseProgress>;
  nextExercise: Exercise | null;
  readingDrill: ReadingDrill | undefined;
  selectExercise: (id: string) => void;
  notice: string;
}

export function ReadingLibrary({
  readingFilter,
  setReadingFilter,
  filteredReading,
  progressState,
  exercise,
  isReading,
  progress,
  nextExercise,
  readingDrill,
  selectExercise,
  notice,
}: ReadingLibraryProps) {
  return (
          <section className="library reading-library" aria-labelledby="reading-library-title">
            <div className="library-head">
              <div>
                <h2 id="reading-library-title">Reading drills</h2>
                <p>
                  Read the staff once with no hand colours or falling notes. Every drill is open
                  from the start — Reading never locks or unlocks a piece.
                </p>
              </div>
              <div className="unit-tabs" role="tablist" aria-label="Reading categories">
                <button
                  type="button"
                  role="tab"
                  id="reading-tab-all"
                  className="unit-tab"
                  aria-selected={readingFilter === 'all'}
                  aria-controls="reading-grid"
                  tabIndex={readingFilter === 'all' ? 0 : -1}
                  onClick={() => setReadingFilter('all')}
                  onKeyDown={(event) => handleTabKey(event, READING_TAB_IDS, readingFilter, setReadingFilter)}
                >
                  <span className="unit-tab-name">All</span>
                  <span className="unit-tab-count">{READING_LIBRARY.length}</span>
                </button>
                {READING_CATEGORIES.map((category) => {
                  const count = READING_LIBRARY.filter((drill) => drill.category === category.id).length;
                  return (
                    <button
                      key={category.id}
                      type="button"
                      role="tab"
                      id={`reading-tab-${category.id}`}
                      className="unit-tab"
                      aria-selected={readingFilter === category.id}
                      aria-controls="reading-grid"
                      tabIndex={readingFilter === category.id ? 0 : -1}
                      onClick={() => setReadingFilter(category.id)}
                      onKeyDown={(event) => handleTabKey(event, READING_TAB_IDS, readingFilter, setReadingFilter)}
                    >
                      <span className="unit-tab-name">{category.label}</span>
                      <span className="unit-tab-count">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="library-blurb">
              {readingFilter === 'all'
                ? 'Notes, intervals, keys and rhythm. Start with Level 1 if you are new to reading, or pick the level that matches your goal.'
                : `Reading drills focused on ${readingCategoryLabel(readingFilter).toLowerCase()}.`}
            </p>
            {isReading && progress.passes >= 2 && nextExercise && readingDrill && (
              <p className="reading-next-hint" role="status">
                Two clean reads on this drill — ready for the next one in{' '}
                {readingCategoryLabel(readingDrill.category).toLowerCase()}.{' '}
                <button
                  type="button"
                  className="row-action"
                  onClick={() => selectExercise(nextExercise.id)}
                >
                  Next drill: {nextExercise.title} →
                </button>
              </p>
            )}

            <div
              className="exercise-grid reading-grid"
              id="reading-grid"
              role="tabpanel"
              aria-labelledby={`reading-tab-${readingFilter}`}
            >
              {filteredReading.map((drill) => {
                const entry = drill.exercise;
                const entryProgress = getExerciseProgress(progressState, entry.id);
                const mastered = isMastered(entryProgress);
                const selected = entry.id === exercise.id;
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className="exercise-card reading-card"
                    data-exercise-id={entry.id}
                    data-selected={selected ? 'true' : 'false'}
                    data-mastered={mastered ? 'true' : 'false'}
                    data-reading-level={drill.level}
                    aria-current={selected ? 'true' : undefined}
                    onClick={() => selectExercise(entry.id)}
                  >
                    <span className="exercise-card-top">
                      <span className="exercise-number">Level {drill.level}</span>
                      <span
                        className="exercise-state"
                        data-tone={mastered ? 'mastered' : entryProgress.passes > 0 ? 'progress' : 'open'}
                      >
                        {mastered ? 'Mastered' : entryProgress.passes > 0 ? 'In progress' : 'Open'}
                      </span>
                    </span>
                    <span className="exercise-card-title">{entry.title}</span>
                    <span className="exercise-card-meta">
                      {readingCategoryLabel(drill.category)} · {drill.staff === 'single-line' ? 'Rhythm line' : 'Grand staff'}
                    </span>
                    <span className="exercise-card-meta">
                      {entry.key} · {entry.timeSignature[0]}/{entry.timeSignature[1]} · {entry.baseBpm} BPM ·{' '}
                      {entry.barCount} {entry.barCount === 1 ? 'bar' : 'bars'}
                    </span>
                    <span className="exercise-card-foot">
                      <span
                        className="clean-pips"
                        role="img"
                        aria-label={`${Math.min(entryProgress.passes, 2)} of 2 clean reads`}
                      >
                        <span className="clean-pip" data-filled={entryProgress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                        <span className="clean-pip" data-filled={entryProgress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                      </span>
                      <span className="exercise-card-note">
                        {entryProgress.bestScore > 0
                          ? `Best ${entryProgress.bestScore}%`
                          : 'Ready to read'}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="library-notice" role="status" aria-live="polite">
              {notice}
            </p>
          </section>
  );
}
