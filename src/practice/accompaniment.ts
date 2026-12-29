import type { Exercise, ExerciseNote, Hand, HandFilter, Region } from '../music/exercises';

/**
 * Pure helpers for "play the other hand": which notes Tandem sounds when the
 * player practises one hand, and how a lookahead scheduler walks them.
 */

export interface AccompanimentNote {
  midi: number;
  /** Onset in quarter-note beats from the start of the piece. */
  beat: number;
  /** Total written length, with tie chains merged. */
  duration: number;
}

/** The hand Tandem plays for the player, or null when both hands are played. */
export function otherHand(hands: HandFilter): Hand | null {
  if (hands === 'left') return 'right';
  if (hands === 'right') return 'left';
  return null;
}

/** Full length of an attack note, following any written tie chain. */
export function tiedDuration(exercise: Exercise, note: ExerciseNote): number {
  if (note.tie !== 'start') return note.duration;
  let total = note.duration;
  let end = note.beat + note.duration;
  for (let guard = 0; guard < 64; guard += 1) {
    const next = exercise.notes.find(
      (candidate) =>
        candidate.hand === note.hand &&
        candidate.midi === note.midi &&
        candidate.attack === false &&
        Math.abs(candidate.beat - end) < 1e-6,
    );
    if (!next) break;
    total += next.duration;
    end = next.beat + next.duration;
    if (next.tie !== 'continue') break;
  }
  return total;
}

/**
 * The other hand's notes inside the region, in beat order. Uses the written
 * notes rather than the region's groups so bars where the selected hand rests
 * are still accompanied in timed mode.
 */
export function accompanimentNotes(exercise: Exercise, region: Region): AccompanimentNote[] {
  const hand = otherHand(region.hands);
  if (!hand) return [];
  return exercise.notes
    .filter(
      (note) =>
        note.hand === hand &&
        note.attack !== false &&
        note.beat >= region.fromBeat - 1e-6 &&
        note.beat < region.toBeat - 1e-6,
    )
    .sort((a, b) => a.beat - b.beat || a.midi - b.midi)
    .map((note) => ({
      midi: note.midi,
      beat: note.beat,
      duration: tiedDuration(exercise, note),
    }));
}

/** The other hand's attack notes starting exactly at `beat`, if any. */
export function accompanimentAtBeat(
  exercise: Exercise,
  beat: number,
  hand: Hand,
): AccompanimentNote[] {
  const group = exercise.groups.find((candidate) => Math.abs(candidate.beat - beat) < 1e-6);
  if (!group) return [];
  return group.notes
    .filter((note) => note.hand === hand && note.attack !== false)
    .map((note) => ({
      midi: note.midi,
      beat: note.beat,
      duration: tiedDuration(exercise, note),
    }));
}

export interface DueNote {
  note: AccompanimentNote;
  /** Wall-clock time (the same clock as the engine's anchors) to play it. */
  at: number;
}

/**
 * Walk a cursor forward through notes that are due within the lookahead
 * horizon. Notes already further in the past than `pastToleranceMs` are
 * skipped without being returned (they are not replayed).
 */
export function drainDueNotes(
  notes: readonly AccompanimentNote[],
  cursor: number,
  timeForBeat: (beat: number) => number,
  now: number,
  horizonMs: number,
  pastToleranceMs = 40,
): { due: DueNote[]; cursor: number } {
  const due: DueNote[] = [];
  let index = Math.max(0, cursor);
  while (index < notes.length) {
    const note = notes[index];
    const at = timeForBeat(note.beat);
    if (at > now + horizonMs) break;
    if (at >= now - pastToleranceMs) due.push({ note, at });
    index += 1;
  }
  return { due, cursor: index };
}

/** Index of the first note whose scheduled time is still ahead of `now`. */
export function rewindCursor(
  notes: readonly AccompanimentNote[],
  timeForBeat: (beat: number) => number,
  now: number,
  toleranceMs = 10,
): number {
  let index = 0;
  while (index < notes.length && timeForBeat(notes[index].beat) < now - toleranceMs) {
    index += 1;
  }
  return index;
}
