import { READING_EXERCISES, type Exercise } from './exercises';
import { getExerciseProgress, isMastered, type ProgressState } from '../state/progress';
import { RAW_READING_DRILLS, type ReadingLevel, type ReadingStaffKind } from './readingData';
import type { ReadingCategory } from './strands';

/**
 * The Reading strand: a small, deterministic library of one-pass sight-reading
 * drills built on the same Exercise model and notation v2 engraver as pieces.
 *
 * Every drill is written as plain raw exercise JSON and parsed once at module
 * load. Drills are always open: they live outside CORE_LIBRARY, SONGBOOK_LIBRARY
 * and LIBRARY, never gate pieces, and are never scheduled by Focus.
 */

export type { ReadingLevel, ReadingStaffKind } from './readingData';

export interface ReadingDrill {
  exercise: Exercise;
  level: ReadingLevel;
  category: ReadingCategory;
  staff: ReadingStaffKind;
  /** Short prompt shown above the staff before the one-pass run. */
  instruction: string;
}

const READING_EXERCISE_BY_ID = new Map(READING_EXERCISES.map((exercise) => [exercise.id, exercise]));

/** All reading drills, ordered by level and source order. */
export const READING_LIBRARY: readonly ReadingDrill[] = RAW_READING_DRILLS.map((raw) => {
  const exercise = READING_EXERCISE_BY_ID.get(raw.id);
  if (!exercise) throw new Error(`Reading drill ${raw.id} was not parsed`);
  return {
    exercise,
    level: raw.level,
    category: raw.category,
    staff: raw.staff,
    instruction: raw.instruction,
  };
});

const BY_ID = new Map(READING_LIBRARY.map((drill) => [drill.exercise.id, drill]));

export function getReadingDrill(id: string): ReadingDrill | undefined {
  return BY_ID.get(id);
}

export function isReadingExerciseId(id: string): boolean {
  return BY_ID.has(id);
}

export function readingDrillsByLevel(level: ReadingLevel): ReadingDrill[] {
  return READING_LIBRARY.filter((drill) => drill.level === level);
}

export function nextReadingDrillId(id: string): string | null {
  const index = READING_LIBRARY.findIndex((drill) => drill.exercise.id === id);
  if (index < 0 || index >= READING_LIBRARY.length - 1) return null;
  return READING_LIBRARY[index + 1].exercise.id;
}

/**
 * Suggested next drill in the same reading category after two clean reads:
 * the next drill in library order that isn't mastered yet, wrapping around
 * the category, or null when the category has no other drill.
 */
export function nextReadingDrillInCategory(state: ProgressState, id: string): string | null {
  const current = BY_ID.get(id);
  if (!current) return null;
  if (!isMastered(getExerciseProgress(state, id))) return null;
  const currentIndex = READING_LIBRARY.findIndex((drill) => drill.exercise.id === id);
  const sameCategory = READING_LIBRARY.filter(
    (drill) => drill.category === current.category && drill.exercise.id !== id,
  );
  if (sameCategory.length === 0) return null;
  const ordered = [
    ...sameCategory.filter(
      (drill) => READING_LIBRARY.indexOf(drill) > currentIndex,
    ),
    ...sameCategory.filter(
      (drill) => READING_LIBRARY.indexOf(drill) < currentIndex,
    ),
  ];
  const nextUnmastered = ordered.find(
    (drill) => !isMastered(getExerciseProgress(state, drill.exercise.id)),
  );
  return (nextUnmastered ?? ordered[0]).exercise.id;
}
