import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { ExercisePlayer, type PlayerConfigPatch, type PlayerController, type RunOutcome } from '../components/ExercisePlayer';
import { nextTabId } from '../lib/tabKeys';
import { ViewErrorBoundary } from '../components/ViewErrorBoundary';
import type { PendingImport } from '../components/ImportScoreDialog';

const ImportScoreDialog = lazy(() =>
  import('../components/ImportScoreDialog').then((module) => ({ default: module.ImportScoreDialog })),
);
import { ReadingStaff } from '../components/ScoreSheet';
import type { LivePiano } from '../hooks/useLivePiano';
import type { MidiPhase } from '../midi';
import {
  CORE_LIBRARY,
  LIBRARY,
  SONGBOOK_LIBRARY,
  UNITS,
  exerciseNumber,
  getExercise,
  unitInfo,
  unitLabel,
  type Exercise,
} from '../music/exercises';
import {
  IMPORT_FILE_ACCEPT,
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  formatLabel,
  isAcceptedImportFile,
  parseImportFile,
  type ParsedScore,
} from '../music/import';
import {
  READING_LIBRARY,
  getReadingDrill,
  nextReadingDrillInCategory,
  type ReadingDrill,
} from '../music/reading';
import {
  PRACTICE_GOALS,
  READING_CATEGORIES,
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
  formatReviewDue,
  getExerciseProgress,
  getExerciseRuns,
  isMastered,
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

type LibraryTab = number | 'mymusic';
type ReadingTab = 'all' | ReadingCategory;

const STRAND_IDS: readonly PracticeStrand[] = STRANDS.map((strand) => strand.id);
const UNIT_TAB_IDS: readonly LibraryTab[] = [...UNITS.map((entry) => entry.id), 'mymusic'];
const READING_TAB_IDS: readonly ReadingTab[] = ['all', ...READING_CATEGORIES.map((category) => category.id)];

/** APG tabs keyboard support: arrows wrap, Home/End jump to the ends. */
function handleTabKey<T>(
  event: ReactKeyboardEvent<HTMLButtonElement>,
  ids: readonly T[],
  current: T,
  select: (id: T) => void,
): void {
  const next = nextTabId(ids, current, event.key);
  if (next === null) return;
  event.preventDefault();
  const tabs = Array.from(
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]') ?? [],
  );
  select(next);
  tabs[ids.indexOf(next)]?.focus();
}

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

function previousInTrack(entry: Exercise): Exercise | null {
  const list = entry.track === 'songbook' ? SONGBOOK_LIBRARY : CORE_LIBRARY;
  const index = list.findIndex((item) => item.id === entry.id);
  return index > 0 ? list[index - 1] : null;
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
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [importError, setImportError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const replaceIdRef = useRef<string | undefined>(undefined);
  const importRequestRef = useRef(0);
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

  const openImportPicker = useCallback((replaceId?: string) => {
    replaceIdRef.current = replaceId;
    setImportError('');
    if (importInputRef.current) {
      importInputRef.current.value = '';
      importInputRef.current.click();
    }
  }, []);

  const handleImportFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    setImportError('');
    if (!isAcceptedImportFile(file.name)) {
      replaceIdRef.current = undefined;
      setImportError('Choose a MusicXML (.musicxml, .xml, .mxl) or MIDI (.mid, .midi) file.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      replaceIdRef.current = undefined;
      setImportError(IMPORT_FILE_TOO_LARGE_MESSAGE);
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const parsed: ParsedScore = parseImportFile(file.name, buffer);
      const replaceId = replaceIdRef.current;
      replaceIdRef.current = undefined;
      importRequestRef.current += 1;
      setPendingImport({
        requestId: importRequestRef.current,
        parsed,
        fileName: file.name,
        ...(replaceId ? { replaceId } : {}),
      });
    } catch (error) {
      replaceIdRef.current = undefined;
      setImportError(error instanceof Error ? error.message : 'Tandem couldn’t read that score file.');
    }
  }, []);

  const closeImportDialog = useCallback(() => setPendingImport(null), []);

  const handleImportSaved = useCallback(
    (entry: ImportedEntry) => {
      setPendingImport(null);
      setImportError('');
      selectExercise(entry.id);
      setUnit('mymusic');
      setNotice(
        `“${entry.exercise.title}” saved to My music — it’s always open and stays on this device.`,
      );
    },
    [selectExercise],
  );

  const handleDeleteImport = useCallback((entry: ImportedEntry) => {
    const wasSelected = settingsRef.current.exerciseId === entry.id;
    deleteImportedExercise(entry.id);
    setDeleteConfirmId(null);
    setImportError('');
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
  }, []);

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    // A dropped file is always a fresh import, never a leftover Replace target
    // from a file picker the user cancelled.
    replaceIdRef.current = undefined;
    const file = event.dataTransfer.files?.[0];
    if (file) void handleImportFile(file);
    else setImportError('Drop a MusicXML or MIDI file to import it.');
  };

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
    nextId && (isReading || isUnlocked(progressState, nextId)) ? getExercise(nextId) : null;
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
                onChange={(event: ChangeEvent<HTMLInputElement>) => {
                  const file = event.target.files?.[0];
                  event.target.value = '';
                  void handleImportFile(file);
                }}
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
                    Import a MusicXML or MIDI file above to turn it into a practice-size excerpt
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
                          <>
                            <span className="import-confirm">Delete score and progress?</span>
                            <button
                              type="button"
                              className="import-action import-action-danger"
                              onClick={() => handleDeleteImport(entry)}
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              className="import-action"
                              onClick={() => setDeleteConfirmId(null)}
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="import-action"
                              onClick={() => openImportPicker(entry.id)}
                            >
                              Replace
                            </button>
                            <button
                              type="button"
                              className="import-action import-action-danger"
                              onClick={() => setDeleteConfirmId(entry.id)}
                            >
                              Delete
                            </button>
                          </>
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

        ) : (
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
              onClose={closeImportDialog}
              onSaved={handleImportSaved}
            />
          </Suspense>
        </ViewErrorBoundary>
      )}
    </section>
  );
}
