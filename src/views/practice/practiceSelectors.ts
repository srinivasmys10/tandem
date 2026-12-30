import { CORE_LIBRARY, getExercise, type Exercise } from '../../music/exercises';
import { READING_LIBRARY, getReadingDrill, type ReadingDrill } from '../../music/reading';
import { goalInfo } from '../../music/strands';
import { isUnlocked, progressStore } from '../../state/progress';
import type { PracticeSettings } from '../../state/practiceSettings';

/** Translates stored practice preferences into the player's config for one exercise. */
export function settingsToConfig(exercise: Exercise, settings: PracticeSettings) {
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

export function readingDrillForGoal(goalId: PracticeSettings['goal']): ReadingDrill {
  const goal = goalId ? goalInfo(goalId) : null;
  const category = goal?.strand === 'reading' ? goal.readingCategory : undefined;
  return (
    (category ? READING_LIBRARY.find((drill) => drill.category === category) : undefined) ??
    READING_LIBRARY[0]
  );
}

export function furthestUnlocked(state: ReturnType<typeof progressStore.get>): string {
  let id = CORE_LIBRARY[0].id;
  for (const exercise of CORE_LIBRARY) {
    if (isUnlocked(state, exercise.id)) id = exercise.id;
    else break;
  }
  return id;
}

/** Fallback used when the stored piece is locked, deleted or unknown. */
export function fallbackExercise(progressState: ReturnType<typeof progressStore.get>): Exercise {
  const id = furthestUnlocked(progressState);
  return getExercise(id) ?? CORE_LIBRARY[0];
}
