import { CLEAN_PASSES } from '../practice/mastery';
import { CORE_LIBRARY, SONGBOOK_LIBRARY, getExercise } from '../music/exercises';
import {
  EMPTY_EXERCISE_PROGRESS,
  type ExerciseProgress,
  type ProgressState,
  type RunRecord,
} from './progressModel';

export function getExerciseProgress(state: ProgressState, id: string): ExerciseProgress {
  return state.exercises[id] ?? EMPTY_EXERCISE_PROGRESS;
}

/** Most recent runs for an exercise, oldest first. */
export function getExerciseRuns(state: ProgressState, id: string): readonly RunRecord[] {
  return state.runs?.[id] ?? [];
}

export function isMastered(progress: ExerciseProgress): boolean {
  return progress.passes >= CLEAN_PASSES;
}

export function nextExerciseId(exerciseId: string): string | null {
  const exercise = getExercise(exerciseId);
  if (!exercise) return null;
  if (exercise.track === 'import' || exercise.track === 'reading') return null;
  const list = exercise.track === 'songbook' ? SONGBOOK_LIBRARY : CORE_LIBRARY;
  const index = list.findIndex((entry) => entry.id === exerciseId);
  return index >= 0 && index < list.length - 1 ? list[index + 1].id : null;
}

/**
 * The core curriculum is strictly linear: every earlier core piece needs two
 * clean passes. Songbook pieces are always open and never gate the core.
 */
export function isUnlocked(state: ProgressState, exerciseId: string): boolean {
  const exercise = getExercise(exerciseId);
  if (!exercise) return false;
  // Songbook tunes, reading drills and locally imported scores are always open;
  // only the core curriculum is gated. Reading never unlocks or locks a piece,
  // and pieces never unlock or lock a reading drill.
  if (exercise.track === 'songbook' || exercise.track === 'import' || exercise.track === 'reading') {
    return true;
  }
  for (const entry of CORE_LIBRARY) {
    if (entry.id === exerciseId) return true;
    if (!isMastered(getExerciseProgress(state, entry.id))) return false;
  }
  return false;
}

