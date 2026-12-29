import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  PlayerConfigPatch,
  PlayerController,
  RunOutcome,
} from '../../components/ExercisePlayer';
import type { LivePiano } from '../../hooks/useLivePiano';
import type { MidiPhase } from '../../midi';
import {
  CORE_LIBRARY,
  LIBRARY,
  exerciseNumber,
  getExercise,
  unitInfo,
  unitLabel,
  type Exercise,
} from '../../music/exercises';
import {
  READING_LIBRARY,
  getReadingDrill,
  nextReadingDrillInCategory,
  type ReadingDrill,
} from '../../music/reading';
import {
  goalInfo,
  readingCategoryLabel,
  type PracticeStrand,
  type ReadingCategory,
} from '../../music/strands';
import { practiceInput } from '../../practice/input';
import type { RunSummary } from '../../practice/engine';
import { barHeatForExercise } from '../../practice/history';
import {
  getExerciseProgress,
  getExerciseRuns,
  isUnlocked,
  nextExerciseId,
  progressStore,
  recordRun,
} from '../../state/progress';
import {
  nextHands,
  practiceSettingsStore,
  snapTempo,
  updatePracticeSettings,
  type PracticeSettings,
} from '../../state/practiceSettings';
import {
  shortcutLabel,
  type ShortcutAction,
  type ShortcutMap,
} from '../../state/shortcuts';
import { useStore } from '../../state/store';
import {
  deleteImportedExercise,
  importedEntries,
  importsStore,
  type ImportedEntry,
} from '../../state/imports';
import type { LibraryTab } from './tabs';
import { useScoreImport } from './useScoreImport';
import {
  furthestUnlocked,
  readingDrillForGoal,
  settingsToConfig,
} from './practiceSelectors';

interface PracticeControllerArgs {
  live: LivePiano;
  midiPhase: MidiPhase;
  registerActions(actions: { trigger(action: ShortcutAction): boolean } | null): void;
  shortcuts: ShortcutMap;
}

export function usePracticeController({
  live,
  midiPhase,
  registerActions,
  shortcuts,
}: PracticeControllerArgs) {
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
    reportImportError,
    dragging,
    importInputRef,
    openImportPicker,
    handleImportInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
  } = importController;

  const handleDeleteImport = useCallback(
    async (entry: ImportedEntry) => {
      try {
        await deleteImportedExercise(entry.id);
      } catch (error) {
        reportImportError(
          error instanceof Error ? error.message : 'Tandem couldn’t delete this score.',
        );
        return;
      }
      const wasSelected = settingsRef.current.exerciseId === entry.id;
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
    },
    [clearImportError, reportImportError],
  );

  const handleRunComplete = useCallback((run: RunSummary) => {
    const result = recordRun(run);
    const unlocked = result.unlockedId ? getExercise(result.unlockedId) : undefined;
    setOutcome({
      run,
      progress: result.progress,
      becameMastered: result.becameMastered,
      unlockedId: result.unlockedId,
      unlockedTitle: unlocked?.title ?? null,
    });
  }, []);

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

  return {
    settings,
    progressState,
    imported,
    activeStrand,
    requested,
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
    readingDrill: readingDrill as ReadingDrill | undefined,
    isReading,
    progress,
    unitExercises,
    config,
    barHeat,
    selectExercise,
    selectStrand,
    handleSelectGoal,
    handleImportSaved,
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
  };
}

export type PracticeController = ReturnType<typeof usePracticeController>;
export type { Exercise };
