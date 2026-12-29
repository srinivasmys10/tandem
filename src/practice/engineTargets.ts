import { noteKey, type Region } from '../music/exercises';
import { clampNumber } from './scoring';
import type { TargetState } from './types';

/** Build the pending target list for one pass over a region. */
export function freshTargets(region: Region): TargetState[] {
  const targets: TargetState[] = [];
  region.groups.forEach((group, groupIndex) => {
    for (const note of group.notes) {
      targets.push({
        id: noteKey(note),
        hand: note.hand,
        midi: note.midi,
        name: note.name,
        beat: note.beat,
        duration: note.duration,
        finger: note.finger,
        group: groupIndex,
        status: 'pending',
        grade: null,
        credit: 0,
      });
    }
  });
  return targets;
}

/**
 * Timing windows for a group, scaled to the gap between neighbouring groups
 * so fast passages stay fair and slow ones are never too forgiving.
 */
export function windowForGroup(
  region: Region,
  beatMs: number,
  groupIndex: number,
): { good: number; perfect: number } {
  const groups = region.groups;
  const beat = groups[groupIndex]?.beat ?? 0;
  const prev = groups[groupIndex - 1]?.beat;
  const next = groups[groupIndex + 1]?.beat;
  let gap = Infinity;
  if (prev !== undefined) gap = Math.min(gap, beat - prev);
  if (next !== undefined) gap = Math.min(gap, next - beat);
  if (!Number.isFinite(gap)) gap = 1;
  const good = clampNumber(gap * beatMs * 0.5, 110, 320);
  return { good, perfect: Math.round(good * 0.55) };
}
