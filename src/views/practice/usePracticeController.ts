import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  PlayerConfigPatch,
  PlayerController,
} from '../../components/ExercisePlayer';
import type { LivePiano } from '../../hooks/useLivePiano';
import type { MidiPhase } from '../../midi';
import { CORE_LIBRARY, getExercise, type Exercise } from '../../music/exercises';
import type { ReadingDrill } from '../../music/reading';
import { practiceInput } from '../../practice/input';
import type { RunSummary } from '../../practice/engine';
import { progressStore, recordRun } from '../../state/progress';
import {
  practiceSettingsStore,
  updatePracticeSettings,
} from '../../state/practiceSettings';
import { shortcutLabel, type ShortcutAction, type ShortcutMap } from '../../state/shortcuts';
import { useStore } from '../../state/store';
import {
  deleteImportedExercise,
  importedEntries,
  importsStore,
  type ImportedEntry,
} from '../../state/imports';
import { usePracticeNavigation } from './usePracticeNavigation';
import { usePracticeShortcuts } from './usePracticeShortcuts';
import { useScoreImport } from './useScoreImport';
import { furthestUnlocked } from './practiceSelectors';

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
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const navigation = usePracticeNavigation({ settings, settingsRef, progressState });
  const {
    exercise,
    activeStrand,
    requested,
    unit,
    setUnit,
    readingFilter,
    setReadingFilter,
    notice,
    setNotice,
    outcome,
    setOutcome,
    now,
    playerRef,
    readingDrill,
    isReading,
    progress,
    unitExercises,
    config,
    barHeat,
    selectExercise,
    selectStrand,
    handleSelectGoal,
    nextExercise,
    pieceEyebrow,
    activeGoal,
    filteredReading,
  } = navigation;

  const handleImportSaved = useCallback(
    (entry: ImportedEntry) => {
      selectExercise(entry.id);
      setUnit('mymusic');
      setNotice(
        `“${entry.exercise.title}” saved to My music — it’s always open and stays on this device.`,
      );
    },
    [selectExercise, setNotice, setUnit],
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
    [clearImportError, reportImportError, setNotice, setOutcome, setUnit],
  );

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
    [setOutcome],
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

  usePracticeShortcuts({ settingsRef, controllerRef, registerActions });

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
