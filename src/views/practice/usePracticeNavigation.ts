import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RunOutcome } from '../../components/RunResult';
import {
  CORE_LIBRARY,
  LIBRARY,
  exerciseNumber,
  getExercise,
  unitInfo,
  unitLabel,
} from '../../music/exercises';
import {
  READING_LIBRARY,
  getReadingDrill,
  nextReadingDrillInCategory,
} from '../../music/reading';
import {
  goalInfo,
  readingCategoryLabel,
  type PracticeStrand,
  type ReadingCategory,
} from '../../music/strands';
import { barHeatForExercise } from '../../practice/history';
import {
  getExerciseProgress,
  getExerciseRuns,
  isUnlocked,
  nextExerciseId,
  progressStore,
  type ProgressState,
} from '../../state/progress';
import {
  updatePracticeSettings,
  type PracticeSettings,
} from '../../state/practiceSettings';
import type { LibraryTab } from './tabs';
import { furthestUnlocked, readingDrillForGoal, settingsToConfig } from './practiceSelectors';

interface PracticeNavigationOptions {
  settings: PracticeSettings;
  settingsRef: { readonly current: PracticeSettings };
  progressState: ProgressState;
}

/** Exercise resolution, library/strand selection and review-label ticking. */
export function usePracticeNavigation({
  settings,
  settingsRef,
  progressState,
}: PracticeNavigationOptions) {
  const requested = getExercise(settings.exerciseId) ?? CORE_LIBRARY[0];
  const activeStrand: PracticeStrand = settings.strand;
  const [unit, setUnit] = useState<LibraryTab>(() =>
    requested.track === 'import' ? 'mymusic' : requested.track === 'reading' ? 1 : requested.unit,
  );
  const [readingFilter, setReadingFilter] = useState<'all' | ReadingCategory>('all');
  const [notice, setNotice] = useState('');
  const [outcome, setOutcome] = useState<RunOutcome | null>(null);
  const [now, setNow] = useState(() => Date.now());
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

  return {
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
    nextExercise,
    pieceEyebrow,
    activeGoal,
    filteredReading,
  };
}
