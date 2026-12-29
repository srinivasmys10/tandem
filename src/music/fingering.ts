import { noteKey, type Exercise, type ExerciseNote, type Hand } from './exercises';

/**
 * Suggested fingering for notes without a printed finger.
 *
 * A clean-room, rule-based model inspired by the ergonomic rules piano
 * teachers use (Parncutt et al., 1997): every possible finger (or finger shape
 * for a chord) is priced for the hand and the path with the lowest total cost
 * over the whole piece is kept. Authored fingers always win and act as fixed
 * anchors. Deterministic and dependency-free.
 */

const FINGERS = [1, 2, 3, 4, 5] as const;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

/**
 * Semitone offset of each finger (index finger-1) from the thumb's position on
 * the keyboard. The right thumb sits on the low side of the hand and the left
 * thumb on the high side, so the left-hand offsets are mirrored.
 */
const FINGER_OFFSETS: Record<Hand, readonly number[]> = {
  right: [0, 2, 4, 5, 7],
  left: [0, -2, -4, -5, -7],
};

/** Neutral thumb position before anything has been played (C4 / C3). */
const START_THUMB: Record<Hand, number> = { right: 60, left: 48 };

/** Extra cost of playing a black key with each finger (1..5). */
const BLACK_KEY_COST = [1.0, 0.1, 0.1, 0.4, 0.8];
/** Small bias toward the strong fingers. */
const WEAK_FINGER_COST = [0, 0, 0, 0.05, 0.15];

/** Comfortable stretch in semitones between two fingers (keys "low-high"). */
const COMFORT_SPAN: Record<string, number> = {
  '1-2': 3,
  '1-3': 5,
  '1-4': 7,
  '1-5': 9,
  '2-3': 2,
  '2-4': 4,
  '2-5': 6,
  '3-4': 2,
  '3-5': 4,
  '4-5': 2,
};

/** Hard stretch limit in semitones between two fingers; shapes beyond it are dropped. */
const MAX_STRETCH: Record<string, number> = {
  '1-2': 5,
  '1-3': 7,
  '1-4': 9,
  '1-5': 12,
  '2-3': 4,
  '2-4': 6,
  '2-5': 9,
  '3-4': 4,
  '3-5': 6,
  '4-5': 4,
};

function spanKey(a: number, b: number): string {
  return a <= b ? `${a}-${b}` : `${b}-${a}`;
}

/** All strictly increasing finger tuples of length `size` from 1..5. */
function combinations(size: number): number[][] {
  const result: number[][] = [];
  const walk = (start: number, chosen: number[]) => {
    if (chosen.length === size) {
      result.push([...chosen]);
      return;
    }
    for (let finger = start; finger <= 5 - (size - chosen.length) + 1; finger += 1) {
      chosen.push(finger);
      walk(finger + 1, chosen);
      chosen.pop();
    }
  };
  walk(1, []);
  return result;
}

interface Shape {
  /** Finger numbers aligned with the event's notes (sorted low pitch → high). */
  fingers: number[];
  /** Implied thumb position on the keyboard. */
  anchor: number;
  cost: number;
}

interface FingerEvent {
  beat: number;
  notes: ExerciseNote[]; // sorted low pitch → high pitch
  shapes: Shape[];
}

function isBlack(midi: number): boolean {
  return BLACK_PITCH_CLASSES.has(((midi % 12) + 12) % 12);
}

function buildShape(hand: Hand, notes: ExerciseNote[], fingers: number[]): Shape | null {
  const offsets = FINGER_OFFSETS[hand];
  const lowest = notes[0];
  const highest = notes[notes.length - 1];
  if (notes.length > 1) {
    const outer = spanKey(fingers[0], fingers[fingers.length - 1]);
    const maxSpan = MAX_STRETCH[outer] ?? 12;
    if (highest.midi - lowest.midi > maxSpan) return null;
  }

  let anchorSum = 0;
  for (let index = 0; index < notes.length; index += 1) {
    anchorSum += notes[index].midi - offsets[fingers[index] - 1];
  }
  const anchor = anchorSum / notes.length;

  let cost = Math.abs(anchor - START_THUMB[hand]) * 0.06;
  for (let index = 0; index < notes.length; index += 1) {
    const note = notes[index];
    const finger = fingers[index];
    if (isBlack(note.midi)) cost += BLACK_KEY_COST[finger - 1];
    cost += WEAK_FINGER_COST[finger - 1];
    cost += Math.abs(note.midi - offsets[finger - 1] - anchor) * 0.35;
  }
  if (notes.length > 1) {
    const outer = spanKey(fingers[0], fingers[fingers.length - 1]);
    const excess = Math.max(0, highest.midi - lowest.midi - (COMFORT_SPAN[outer] ?? 4));
    cost += excess * 0.5;
  }
  return { fingers, anchor, cost };
}

/** Override or authored finger — both are fixed constraints for the model. */
function fixedFingerFor(note: ExerciseNote, overrides?: Readonly<Record<string, number>>): number | undefined {
  return overrides?.[noteKey(note)] ?? note.finger;
}

function shapesFor(
  hand: Hand,
  notes: ExerciseNote[],
  overrides?: Readonly<Record<string, number>>,
): Shape[] {
  const size = notes.length;
  if (size < 1 || size > FINGERS.length) return [];
  const shapes: Shape[] = [];
  for (const ascending of combinations(size)) {
    // Right hand: low pitch → low finger. Left hand: low pitch → high finger.
    const fingers = hand === 'right' ? ascending : [...ascending].reverse();
    const shape = buildShape(hand, notes, fingers);
    if (shape) shapes.push(shape);
  }
  // Authored fingers in this chord are fixed anchors.
  const constrained = shapes.filter((shape) =>
    notes.every((note, index) => {
      const fixed = fixedFingerFor(note, overrides);
      return fixed === undefined || fixed === shape.fingers[index];
    }),
  );
  if (constrained.length > 0) return constrained;
  // Conflicting authored fingers (rare): fall back to every shape; authored
  // notes are never overwritten, so only the un-fingered notes use the result.
  return shapes;
}

function transitionCost(
  previous: Shape,
  previousBeat: number,
  previousNotes: ExerciseNote[],
  next: Shape,
  nextBeat: number,
  nextNotes: ExerciseNote[],
): number {
  const gap = nextBeat - previousBeat;
  // After a real rest the hand can move freely again.
  const gapFactor = gap >= 2 ? 0.5 : 1;
  const distance = Math.abs(next.anchor - previous.anchor);
  let cost = distance * 0.45 * gapFactor + Math.max(0, distance - 4) * 0.55 * gapFactor;

  // Repeated notes: prefer the same finger, but never punish a change harshly.
  for (let i = 0; i < nextNotes.length; i += 1) {
    const match = previousNotes.findIndex((note) => note.midi === nextNotes[i].midi);
    if (match < 0) continue;
    cost += next.fingers[i] === previous.fingers[match] ? -0.35 : 0.4;
  }
  return cost;
}

function suggestForHand(
  notes: ExerciseNote[],
  hand: Hand,
  overrides?: Readonly<Record<string, number>>,
): Map<string, number> {
  const result = new Map<string, number>();
  // Attack notes only, grouped into events by onset.
  const attacks = notes
    .filter((note) => note.hand === hand && note.attack !== false)
    .sort((a, b) => a.beat - b.beat || a.midi - b.midi);
  const events: FingerEvent[] = [];
  for (const note of attacks) {
    const last = events[events.length - 1];
    if (last && Math.abs(last.beat - note.beat) < 1e-6) last.notes.push(note);
    else events.push({ beat: note.beat, notes: [note], shapes: [] });
  }
  const usable: FingerEvent[] = [];
  for (const event of events) {
    event.notes.sort((a, b) => a.midi - b.midi);
    event.shapes = shapesFor(hand, event.notes, overrides);
    if (event.shapes.length > 0) usable.push(event);
  }
  if (usable.length === 0) return result;

  // Viterbi: cheapest finger-shape path through the piece.
  const costs: number[][] = [];
  const from: number[][] = [];
  for (let index = 0; index < usable.length; index += 1) {
    const event = usable[index];
    const row: number[] = [];
    const back: number[] = [];
    for (let shapeIndex = 0; shapeIndex < event.shapes.length; shapeIndex += 1) {
      const shape = event.shapes[shapeIndex];
      let best = shape.cost;
      let bestFrom = -1;
      if (index > 0) {
        const previous = usable[index - 1];
        const previousCosts = costs[index - 1];
        for (let prevIndex = 0; prevIndex < previous.shapes.length; prevIndex += 1) {
          const total =
            previousCosts[prevIndex] +
            shape.cost +
            transitionCost(
              previous.shapes[prevIndex],
              previous.beat,
              previous.notes,
              shape,
              event.beat,
              event.notes,
            );
          if (total < best) {
            best = total;
            bestFrom = prevIndex;
          }
        }
      }
      row.push(best);
      back.push(bestFrom);
    }
    costs.push(row);
    from.push(back);
  }

  let bestLast = 0;
  const finalCosts = costs[costs.length - 1];
  for (let index = 1; index < finalCosts.length; index += 1) {
    if (finalCosts[index] < finalCosts[bestLast]) bestLast = index;
  }
  const chosen: number[] = Array.from({ length: usable.length }, () => 0);
  chosen[usable.length - 1] = bestLast;
  for (let index = usable.length - 1; index > 0; index -= 1) {
    chosen[index - 1] = Math.max(0, from[index][chosen[index]]);
  }

  for (let index = 0; index < usable.length; index += 1) {
    const event = usable[index];
    const shape = event.shapes[chosen[index]];
    for (let noteIndex = 0; noteIndex < event.notes.length; noteIndex += 1) {
      const note = event.notes[noteIndex];
      if (fixedFingerFor(note, overrides) !== undefined) continue;
      result.set(noteKey(note), shape.fingers[noteIndex]);
    }
  }
  return result;
}

/**
 * Finger suggestions for every attack note without an authored finger, keyed
 * by noteKey(). Empty when every attack note already carries a finger.
 */
export function suggestFingers(
  exercise: Exercise,
  overrides?: Readonly<Record<string, number>>,
): ReadonlyMap<string, number> {
  const result = new Map<string, number>();
  const hasMissing = exercise.notes.some(
    (note) =>
      note.attack !== false && fixedFingerFor(note, overrides) === undefined,
  );
  if (!hasMissing) return result;
  for (const hand of ['left', 'right'] as const) {
    for (const [key, finger] of suggestForHand(exercise.notes as ExerciseNote[], hand, overrides)) {
      result.set(key, finger);
    }
  }
  return result;
}

export interface EffectiveFinger {
  finger: number;
  source: 'override' | 'authored' | 'suggested';
}

/**
 * Final finger shown on the score for every attack note: the player's override
 * wins, then the authored finger, then the clean-room suggestion. Only attack
 * notes are included, keyed by noteKey().
 */
export function effectiveFingers(
  exercise: Exercise,
  overrides: Readonly<Record<string, number>> | undefined,
  suggestions: ReadonlyMap<string, number> | null | undefined,
): Map<string, EffectiveFinger> {
  const result = new Map<string, EffectiveFinger>();
  for (const note of exercise.notes) {
    if (note.attack === false) continue;
    const key = noteKey(note);
    const override = overrides?.[key];
    if (override !== undefined) {
      result.set(key, { finger: override, source: 'override' });
      continue;
    }
    if (note.finger !== undefined) {
      result.set(key, { finger: note.finger, source: 'authored' });
      continue;
    }
    const suggested = suggestions?.get(key);
    if (suggested !== undefined) result.set(key, { finger: suggested, source: 'suggested' });
  }
  return result;
}

/** True when at least one attack note has no authored finger. */
export function needsFingerHints(exercise: Exercise): boolean {
  return exercise.notes.some((note) => note.attack !== false && note.finger === undefined);
}
