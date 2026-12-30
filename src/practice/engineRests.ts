import type { Exercise, Hand, HandFilter } from '../music/exercises';

/** True when every selected hand has written rests covering [from, to]. */
export function restsCover(
  exercise: Exercise,
  hands: HandFilter,
  from: number,
  to: number,
): boolean {
  if (to <= from + 1e-6) return false;
  const selected: Hand[] = hands === 'both' ? ['left', 'right'] : [hands];
  for (const hand of selected) {
    const intervals = exercise.rests
      .filter((rest) => rest.hand === hand || rest.hand === 'both')
      .map((rest) => ({
        start: Math.max(from, rest.beat),
        end: Math.min(to, rest.beat + rest.duration),
      }))
      .filter((interval) => interval.end > interval.start + 1e-6)
      .sort((a, b) => a.start - b.start);
    let cursor = from;
    for (const interval of intervals) {
      if (interval.start > cursor + 1e-4) break;
      cursor = Math.max(cursor, interval.end);
      if (cursor >= to - 1e-4) break;
    }
    if (cursor < to - 1e-4) return false;
  }
  return true;
}
