import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { ExercisePlayer, type PlayerConfigPatch, type PlayerController, type RunOutcome } from '../components/ExercisePlayer';
import { ViewErrorBoundary } from '../components/ViewErrorBoundary';

const ImportScoreDialog = lazy(() =>
  import('../components/ImportScoreDialog').then((module) => ({ default: module.ImportScoreDialog })),
);
import { ReadingStaff } from '../components/ScoreSheet';
import type { LivePiano } from '../hooks/useLivePiano';
import type { MidiPhase } from '../midi';
import {
  CORE_LIBRARY,
  LIBRARY,
  exerciseNumber,
  getExercise,
  unitInfo,
  unitLabel,
  type Exercise,
} from '../music/exercises';
import {
  READING_LIBRARY,
  getReadingDrill,
  nextReadingDrillInCategory,
  type ReadingDrill,
} from '../music/reading';
import {
  PRACTICE_GOALS,
  STRANDS,
  goalInfo,
  readingCategoryLabel,
  type PracticeStrand,
  type ReadingCategory,
} from '../music/strands';
import { practiceInput } from '../practice/input';
import type { RunSummary } from '../practice/engine';
import { barHeatForExercise } from '../practice/history';
import {
  getExerciseProgress,
  getExerciseRuns,
  isUnlocked,
  nextExerciseId,
  progressStore,
  recordRun,
} from '../state/progress';
import {
  nextHands,
  practiceSettingsStore,
  snapTempo,
  updatePracticeSettings,
  type PracticeSettings,
} from '../state/practiceSettings';
import { shortcutLabel, type ShortcutAction, type ShortcutMap } from '../state/shortcuts';
import { useStore } from '../state/store';
import {
  deleteImportedExercise,
  importedEntries,
  importsStore,
  type ImportedEntry,
} from '../state/imports';
import { PiecesLibrary, ReadingLibrary } from './practice/PracticeLibrary';
import { handleTabKey, type LibraryTab } from './practice/tabs';
import { useScoreImport } from './practice/useScoreImport';

const STRAND_IDS: readonly PracticeStrand[] = STRANDS.map((strand) => strand.id);

export interface PracticeActions {
  trigger(action: ShortcutAction): boolean;
}

interface PracticeViewProps {
  live: LivePiano;
  midiPhase: MidiPhase;
  registerActions(actions: PracticeActions | null): void;
  shortcuts: ShortcutMap;
}

function settingsToConfig(exercise: Exercise, settings: PracticeSettings) {
  const reading = exercise.track === 'reading';
  const drill = reading ? getReadingDrill(exercise.id) : undefined;
  const stepping = !reading && settings.mode === 'step';
  // Step-through never loops, but the bar selectors still choose the walk range.
  const loop = reading || stepping ? false : settings.loop;
  return {
    mode: reading ? ('timed' as const) : settings.mode,
    hands: reading ? ('both' as const) : settings.hands,
    tempoScale: settings.tempoScale,
    loop,
    fromBar: reading ? 0 : stepping || loop ? settings.fromBar : 0,
    toBar: reading ? exercise.barCount - 1 : stepping || loop ? settings.toBar : exercise.barCount - 1,
    click: settings.click,
    accompany: reading ? false : settings.accompany,
    reading,
    rhythmTap: reading && drill?.staff === 'single-line' && settings.readingTap,
  };
}

function readingDrillForGoal(goalId: PracticeSettings['goal']): ReadingDrill {
  const goal = goalId ? goalInfo(goalId) : null;
  const category = goal?.strand === 'reading' ? goal.readingCategory : undefined;
  return (
    (category ? READING_LIBRARY.find((drill) => drill.category === category) : undefined) ??
    READING_LIBRARY[0]
  );
}

function furthestUnlocked(state: ReturnType<typeof progressStore.get>): string {
  let id = CORE_LIBRARY[0].id;
  for (const exercise of CORE_LIBRARY) {
    if (isUnlocked(state, exercise.id)) id = exercise.id;
    else break;
  }
  return id;
}

export function PracticeView({ live, midiPhase, registerActions, shortcuts }: PracticeViewProps) {
  const settings = useStore(practiceSettingsStore);
  const progressState = useStore(progressStore);
  const storedImports = useStore(importsStore);
  const imported = useMemo(() => importedEntries(), [storedImports]);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const controllerRef = useRef<PlayerController | null>(null);

  const requested = getExercise(settings.exerciseId) ?? CORE_LIBRARY[0];
  const activeStrand: PracticeStrand = settings.strand;
  const [unit, setUnit] = useState<LibraryTab>(() =>
    requested.track === 'import' ? 'mymusic' : requested.track === 'reading' ? 1 : requested.unit,
  );
  const [readingFilter, setReadingFilter] = useState<'all' | ReadingCategory>('all');
  const [notice, setNotice] = useState('');
  const [outcome, setOutcome] = useState<RunOutcome | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const playerRef = useRef<HTMLElement | null>(null);

  // Bring the player heading into view after choosing a piece from the library.
  const focusPlayer = useCallback(() => {
    window.requestAnimationFrame(() => {
      const node = playerRef.current;
      if (!node) return;
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
      node.focus({ preventScroll: true });
    });
  }, []);

  // Keep relative review labels fresh while the view stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Never leave the player parked on a locked, deleted or unknown piece.
  useEffect(() => {
    const stored = getExercise(settings.exerciseId);
    if (!stored || !isUnlocked(progressState, stored.id)) {
      const fallbackId = furthestUnlocked(progressState);
      const fallback = getExercise(fallbackId) ?? CORE_LIBRARY[0];
      updatePracticeSettings({
        exerciseId: fallback.id,
        fromBar: 0,
        toBar: fallback.barCount - 1,
      });
      setUnit(fallback.track === 'import' ? 'mymusic' : fallback.unit);
    }
  }, [progressState, settings.exerciseId]);

  const fallbackReading = readingDrillForGoal(settings.goal).exercise;
  const exercise =
    activeStrand === 'reading'
      ? requested.track === 'reading'
        ? requested
        : fallbackReading
      : isUnlocked(progressState, requested.id)
        ? requested
        : CORE_LIBRARY[0];
  const readingDrill = exercise.track === 'reading' ? getReadingDrill(exercise.id) : undefined;
  const isReading = exercise.track === 'reading';
  const progress = getExerciseProgress(progressState, exercise.id);
  const unitExercises = useMemo(
    () => (typeof unit === 'number' ? LIBRARY.filter((entry) => entry.unit === unit) : []),
    [unit],
  );

  const config = useMemo(() => settingsToConfig(exercise, settings), [exercise, settings]);
  const barHeat = useMemo(
    () => barHeatForExercise(getExerciseRuns(progressState, exercise.id), exercise),
    [exercise, progressState],
  );

  const selectExercise = useCallback(
    (id: string) => {
      const target = getExercise(id);
      if (!target) return;
      updatePracticeSettings({
        exerciseId: id,
        strand: target.track === 'reading' ? 'reading' : 'pieces',
        fromBar: 0,
        toBar: target.barCount - 1,
      });
      if (target.track !== 'reading') setUnit(target.track === 'import' ? 'mymusic' : target.unit);
      setOutcome(null);
      setNotice('');
      focusPlayer();
    },
    [focusPlayer],
  );

  const selectStrand = useCallback((strand: PracticeStrand) => {
    if (strand === settingsRef.current.strand) return;
    const current = getExercise(settingsRef.current.exerciseId);
    if (strand === 'reading') {
      const drill =
        current?.track === 'reading'
          ? getReadingDrill(current.id) ?? readingDrillForGoal(settingsRef.current.goal)
          : readingDrillForGoal(settingsRef.current.goal);
      const goal = settingsRef.current.goal ? goalInfo(settingsRef.current.goal) : null;
      if (goal?.strand === 'reading' && goal.readingCategory) setReadingFilter(goal.readingCategory);
      updatePracticeSettings({
        strand: 'reading',
        exerciseId: drill.exercise.id,
        fromBar: 0,
        toBar: drill.exercise.barCount - 1,
      });
    } else {
      const fallbackId =
        current && current.track !== 'reading' && isUnlocked(progressStore.get(), current.id)
          ? current.id
          : furthestUnlocked(progressStore.get());
      const target = getExercise(fallbackId) ?? CORE_LIBRARY[0];
      updatePracticeSettings({
        strand: 'pieces',
        exerciseId: target.id,
        fromBar: 0,
        toBar: target.barCount - 1,
      });
      setUnit(target.track === 'import' ? 'mymusic' : target.unit);
    }
    setOutcome(null);
    setNotice('');
  }, []);

  const handleSelectGoal = useCallback((raw: string) => {
    updatePracticeSettings({ goal: raw === '' ? null : (raw as PracticeSettings['goal']) });
  }, []);

  const handleImportSaved = useCallback(
    (entry: ImportedEntry) => {
      selectExercise(entry.id);
      setUnit('mymusic');
      setNotice(
        `“${entry.exercise.title}” saved to My music — it’s always open and stays on this device.`,
      );
    },
    [selectExercise],
  );
  const importController = useScoreImport(handleImportSaved);
  const {
    pendingImport,
    importError,
    clearImportError,
    dragging,
    importInputRef,
    openImportPicker,
    handleImportInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = importController;

  const handleDeleteImport = useCallback((entry: ImportedEntry) => {
    const wasSelected = settingsRef.current.exerciseId === entry.id;
    deleteImportedExercise(entry.id);
    setDeleteConfirmId(null);
    clearImportError();
    if (wasSelected) {
      const fallbackId = furthestUnlocked(progressStore.get());
      const fallback = getExercise(fallbackId) ?? CORE_LIBRARY[0];
      updatePracticeSettings({
        exerciseId: fallback.id,
        fromBar: 0,
        toBar: fallback.barCount - 1,
      });
      setUnit(fallback.track === 'import' ? 'mymusic' : fallback.unit);
      setOutcome(null);
    }
    setNotice(`Deleted “${entry.exercise.title}” from My music.`);
  }, [clearImportError]);

  const handleRunComplete = useCallback(
    (run: RunSummary) => {
      const result = recordRun(run);
      const unlocked = result.unlockedId ? getExercise(result.unlockedId) : undefined;
      setOutcome({
        run,
        progress: result.progress,
        becameMastered: result.becameMastered,
        unlockedId: result.unlockedId,
        unlockedTitle: unlocked?.title ?? null,
      });
    },
    [],
  );

  const handleConfigChange = useCallback((patch: PlayerConfigPatch) => {
    const { keyboard, falling, fingerHints, tempoLadder, accompanyVolume, noteNames, readingTap, ...rest } = patch;
    updatePracticeSettings({
      ...rest,
      ...(keyboard !== undefined ? { keyboard } : {}),
      ...(falling !== undefined ? { falling } : {}),
      ...(fingerHints !== undefined ? { fingerHints } : {}),
      ...(tempoLadder !== undefined ? { tempoLadder } : {}),
      ...(accompanyVolume !== undefined ? { accompanyVolume } : {}),
      ...(noteNames !== undefined ? { noteNames } : {}),
      ...(readingTap !== undefined ? { readingTap } : {}),
    });
  }, []);

  const handleVirtualNoteOn = useCallback(
    (note: number) => {
      live.pressVirtualNote(note, 88);
      practiceInput.emit(note);
    },
    [live],
  );

  const handleEngine = useCallback((controller: PlayerController | null) => {
    controllerRef.current = controller;
  }, []);

  // A cable coming loose mid-pass stops the pass (its partial pass is recorded).
  const previousMidiPhase = useRef(midiPhase);
  useEffect(() => {
    const previous = previousMidiPhase.current;
    previousMidiPhase.current = midiPhase;
    if (previous === 'connected' && midiPhase !== 'connected') {
      const controller = controllerRef.current;
      if (controller) {
        const phase = controller.phase();
        if (phase === 'countin' || phase === 'playing' || phase === 'settle') controller.stop();
      }
    }
  }, [midiPhase]);

  // Keyboard shortcuts act on the live settings and engine through refs.
  const trigger = useCallback((action: ShortcutAction): boolean => {
    const current = settingsRef.current;
    const controller = controllerRef.current;
    const phase = controller?.phase() ?? 'idle';
    const running = phase === 'countin' || phase === 'playing' || phase === 'settle';
    const reading = current.strand === 'reading';
    const patch = (value: Parameters<typeof updatePracticeSettings>[0]) => updatePracticeSettings(value);

    switch (action) {
      case 'startStop': {
        if (!controller) return false;
        if (phase === 'idle' || phase === 'complete') controller.start();
        else controller.stop();
        return true;
      }
      case 'toggleWait': {
        if (running || reading) return false;
        patch({ mode: current.mode === 'wait' ? 'timed' : 'wait' });
        return true;
      }
      case 'toggleLoop': {
        if (running || reading) return false;
        patch({ loop: !current.loop });
        return true;
      }
      case 'toggleMetronome': {
        patch({ click: !current.click });
        return true;
      }
      case 'tempoDown':
      case 'tempoUp': {
        const next = snapTempo(current.tempoScale + (action === 'tempoUp' ? 0.05 : -0.05));
        if (Math.abs(next - current.tempoScale) < 1e-9) return true;
        controller?.setTempo(next);
        patch({ tempoScale: next });
        return true;
      }
      case 'cycleHands': {
        if (running || reading) return false;
        patch({ hands: nextHands(current.hands) });
        return true;
      }
      case 'toggleKeyboard': {
        patch({ keyboard: !current.keyboard });
        return true;
      }
      case 'toggleFalling': {
        if (reading) return false;
        patch({ falling: !current.falling });
        return true;
      }
      case 'stepBack':
      case 'stepForward': {
        // Arrows only belong to the player in Step through; elsewhere they
        // keep their normal scrolling behaviour.
        if (reading || current.mode !== 'step' || !controller) return false;
        controller.step(action === 'stepForward' ? 1 : -1);
        return true;
      }
    }
  }, []);

  useEffect(() => {
    registerActions({ trigger });
    return () => registerActions(null);
  }, [registerActions, trigger]);

  const nextId = isReading
    ? nextReadingDrillInCategory(progressState, exercise.id)
    : nextExerciseId(exercise.id);
  const nextExercise =
    (nextId && (isReading || isUnlocked(progressState, nextId)) ? getExercise(nextId) : null) ?? null;
  const unitMeta = unitInfo(exercise.unit);
  const pieceEyebrow = isReading
    ? `Reading · Level ${readingDrill?.level ?? 1} · ${readingCategoryLabel(readingDrill?.category ?? 'notes')}`
    : exercise.track === 'import'
      ? 'My music · Imported score'
      : `${unitLabel(exercise.unit)} · ${unitMeta?.title} · Piece ${exerciseNumber(exercise)}`;
  const activeGoal = settings.goal ? goalInfo(settings.goal) : null;
  const filteredReading = useMemo(
    () =>
      readingFilter === 'all'
        ? READING_LIBRARY
        : READING_LIBRARY.filter((drill) => drill.category === readingFilter),
    [readingFilter],
  );
  const startKeyLabel = shortcutLabel(shortcuts.startStop);

  return (
    <section className="view practice-view" aria-labelledby="practice-title">
      <div className="shell">
        <header className="view-head practice-head">
          <p className="eyebrow">Practice</p>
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
          <div className="strand-switcher" role="tablist" aria-label="Practice strand">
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
                  <dt>License</dt>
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
            <strong>Your piano isn’t connected.</strong> You can still tap the practice keys in the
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
