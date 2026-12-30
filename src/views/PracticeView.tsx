import { Suspense, lazy, type ChangeEvent } from 'react';
import { ExercisePlayer } from '../components/ExercisePlayer';
import { ViewErrorBoundary } from '../components/ViewErrorBoundary';

const ImportScoreDialog = lazy(() =>
  import('../components/ImportScoreDialog').then((module) => ({ default: module.ImportScoreDialog })),
);

import { ReadingStaff } from '../components/ScoreSheet';
import type { LivePiano } from '../hooks/useLivePiano';
import type { MidiPhase } from '../midi';
import { PRACTICE_GOALS, STRANDS } from '../music/strands';
import type { ShortcutAction, ShortcutMap } from '../state/shortcuts';
import { PiecesLibrary, ReadingLibrary } from './practice/PracticeLibrary';
import { handleTabKey } from './practice/tabs';
import { usePracticeController } from './practice/usePracticeController';

const STRAND_IDS = STRANDS.map((strand) => strand.id);

export interface PracticeActions {
  trigger(action: ShortcutAction): boolean;
}

interface PracticeViewProps {
  live: LivePiano;
  midiPhase: MidiPhase;
  registerActions(actions: PracticeActions | null): void;
  shortcuts: ShortcutMap;
}

export function PracticeView({ live, midiPhase, registerActions, shortcuts }: PracticeViewProps) {
  const {
    settings,
    progressState,
    imported,
    activeStrand,
    unit,
    setUnit,
    readingFilter,
    setReadingFilter,
    notice,
    setNotice,
    outcome,
    now,
    deleteConfirmId,
    setDeleteConfirmId,
    playerRef,
    exercise,
    readingDrill,
    isReading,
    progress,
    unitExercises,
    config,
    barHeat,
    selectExercise,
    selectStrand,
    handleSelectGoal,
    importController,
    pendingImport,
    importError,
    dragging,
    importInputRef,
    openImportPicker,
    handleImportInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleDeleteImport,
    handleRunComplete,
    handleConfigChange,
    handleVirtualNoteOn,
    handleEngine,
    nextExercise,
    pieceEyebrow,
    activeGoal,
    filteredReading,
    startKeyLabel,
  } = usePracticeController({ live, midiPhase, registerActions, shortcuts });

  return (
    <section className="view practice-view" aria-labelledby="practice-title">
      <div className="shell">
        <header className="view-head practice-head">
          <p className="eyebrow">Practise</p>
          <h1 id="practice-title">
            Two hands, one step at a time
            <span className="title-stop" aria-hidden="true" />
          </h1>
          <p className="lede">
            Pick a piece and press start. Core pieces unlock in order; the Songbook, My music and
            Reading are always open.
          </p>
        </header>

        <div className="strand-bar">
          <div className="strand-switcher" role="tablist" aria-label="Practise strand">
            {STRANDS.map((strand) => (
              <button
                key={strand.id}
                type="button"
                role="tab"
                id={`strand-tab-${strand.id}`}
                className="strand-tab"
                data-strand={strand.id}
                aria-selected={activeStrand === strand.id}
                aria-controls="strand-panel"
                tabIndex={activeStrand === strand.id ? 0 : -1}
                onClick={() => selectStrand(strand.id)}
                onKeyDown={(event) => handleTabKey(event, STRAND_IDS, activeStrand, selectStrand)}
              >
                <span className="strand-tab-label">{strand.label}</span>
                <span className="strand-tab-short">{strand.short}</span>
              </button>
            ))}
          </div>
          <div className="goal-picker">
            <label className="goal-label" htmlFor="practice-goal">
              What are you working on?
            </label>
            <select
              id="practice-goal"
              className="goal-select"
              value={settings.goal ?? ''}
              onChange={(event: ChangeEvent<HTMLSelectElement>) => handleSelectGoal(event.target.value)}
            >
              <option value="">No goal chosen</option>
              {PRACTICE_GOALS.map((goal) => (
                <option key={goal.id} value={goal.id}>
                  {goal.label}
                </option>
              ))}
            </select>
            {activeGoal && (
              <div className="goal-suggestion" role="note">
                <span>{activeGoal.suggestion}</span>
                {activeGoal.strand !== activeStrand && (
                  <button
                    type="button"
                    className="goal-jump"
                    onClick={() => selectStrand(activeGoal.strand)}
                  >
                    Open {activeGoal.strand === 'reading' ? 'Reading' : 'Pieces'}
                  </button>
                )}
                {activeGoal.href && (
                  <a className="goal-link" href={activeGoal.href}>
                    {activeGoal.hrefLabel}
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        <section
          className="practice-piece"
          aria-labelledby="piece-title"
          ref={playerRef}
          tabIndex={-1}
        >
          <div className="piece-head">
            <div className="piece-head-main">
              <p className="eyebrow">{pieceEyebrow}</p>
              <h2 id="piece-title">{exercise.title}</h2>
              <p className="piece-sub">{exercise.subtitle}</p>
            </div>
            <dl className="piece-facts">
              <div>
                <dt>Key</dt>
                <dd>{exercise.key}</dd>
              </div>
              <div>
                <dt>Time</dt>
                <dd>
                  {exercise.timeSignature[0]}/{exercise.timeSignature[1]}
                </dd>
              </div>
              <div>
                <dt>Base tempo</dt>
                <dd>{exercise.baseBpm} BPM</dd>
              </div>
              <div>
                <dt>Length</dt>
                <dd>
                  {exercise.barCount} {exercise.barCount === 1 ? 'bar' : 'bars'}
                </dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>
                  {exercise.sourceUrl ? (
                    <a href={exercise.sourceUrl} target="_blank" rel="noopener noreferrer">
                      {exercise.source}
                    </a>
                  ) : (
                    exercise.source
                  )}
                </dd>
              </div>
              {exercise.composer && (
                <div>
                  <dt>Composer</dt>
                  <dd>{exercise.composer}</dd>
                </div>
              )}
              {exercise.license && (
                <div>
                  <dt>Licence</dt>
                  <dd>{exercise.license}</dd>
                </div>
              )}
            </dl>
          </div>

          {isReading && readingDrill && (
            <div className="reading-preview">
              <div className="reading-preview-head">
                <span className="reading-preview-label">Before you start</span>
                <p>{readingDrill.instruction}</p>
              </div>
              <ReadingStaff
                exercise={exercise}
                singleLine={readingDrill.staff === 'single-line'}
                layer="reading"
              />
              <p className="reading-preview-hint">
                Study the staff at your own pace. Starting the run plays one timed pass from the
                first bar with the count-in — hand colours, falling notes and looping are hidden.
              </p>
            </div>
          )}

          <ExercisePlayer
            key={exercise.id}
            exercise={exercise}
            config={config}
            onConfigChange={handleConfigChange}
            showKeyboard={settings.keyboard}
            showFalling={settings.falling}
            showFingerHints={settings.fingerHints}
            onRunComplete={handleRunComplete}
            outcome={outcome}
            progress={progress}
            pressed={live.pressed}
            onVirtualNoteOn={handleVirtualNoteOn}
            onVirtualNoteOff={live.releaseVirtualNote}
            onEngine={handleEngine}
            onGoToNext={selectExercise}
            nextExercise={nextExercise ? { id: nextExercise.id, title: nextExercise.title } : null}
            startKeyLabel={startKeyLabel}
            readingStaff={isReading ? readingDrill?.staff : undefined}
            barHeat={barHeat}
            accompanyVolume={settings.accompanyVolume}
            tempoLadder={settings.tempoLadder}
            noteNames={settings.noteNames}
            readingTap={settings.readingTap}
          />

          <p className="piece-tip piece-tip-after">
            <span className="piece-tip-label">Tip</span>
            {exercise.tip}
          </p>
        </section>

        <div
          id="strand-panel"
          className="strand-panel"
          role="tabpanel"
          aria-labelledby={`strand-tab-${activeStrand}`}
        >
          {midiPhase !== 'connected' && (
            <p className="view-callout">
              <strong>Your piano isn’t connected.</strong> You can still tap the practise keys in the
              player above, or <a href="#live">open Live to connect</a>.
            </p>
          )}
          {activeStrand === 'pieces' ? (
            <PiecesLibrary
              progressState={progressState}
              imported={imported}
              exercise={exercise}
              now={now}
              unit={unit}
              setUnit={setUnit}
              notice={notice}
              setNotice={setNotice}
              importError={importError}
              dragging={dragging}
              importInputRef={importInputRef}
              openImportPicker={openImportPicker}
              handleImportInputChange={handleImportInputChange}
              handleDragOver={handleDragOver}
              handleDragLeave={handleDragLeave}
              handleDrop={handleDrop}
              deleteConfirmId={deleteConfirmId}
              setDeleteConfirmId={setDeleteConfirmId}
              handleDeleteImport={handleDeleteImport}
              selectExercise={selectExercise}
              unitExercises={unitExercises}
            />
          ) : (
            <ReadingLibrary
              readingFilter={readingFilter}
              setReadingFilter={setReadingFilter}
              filteredReading={filteredReading}
              progressState={progressState}
              exercise={exercise}
              isReading={isReading}
              progress={progress}
              nextExercise={nextExercise}
              readingDrill={readingDrill}
              selectExercise={selectExercise}
              notice={notice}
            />
          )}
        </div>

        <p className="sr-only" aria-live="polite">
          {outcome?.becameMastered
            ? isReading
              ? `Clean read on ${exercise.title}. Reading never locks or unlocks pieces.`
              : `Mastered ${exercise.title}. ${outcome.unlockedId ? 'A new piece is unlocked.' : ''}`
            : ''}
        </p>
      </div>
      {pendingImport && (
        <ViewErrorBoundary key={pendingImport.requestId} label="The import window">
          <Suspense fallback={null}>
            <ImportScoreDialog
              pending={pendingImport}
              onClose={importController.closeImportDialog}
              onSaved={importController.completeImport}
            />
          </Suspense>
        </ViewErrorBoundary>
      )}
    </section>
  );
}
