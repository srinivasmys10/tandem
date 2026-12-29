import { describe, expect, it } from 'vitest';
import { noteKey, parseExercise, type Exercise } from '../src/music/exercises';
import { needsFingerHints, suggestFingers } from '../src/music/fingering';

function exerciseFrom(
  notes: Record<string, unknown>[],
  extra: Record<string, unknown> = {},
): Exercise {
  return parseExercise({
    id: 't',
    track: 'import',
    unit: 0,
    order: 0,
    title: 'T',
    subtitle: 's',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 60,
    source: 'Original',
    tip: 't',
    notes,
    ...extra,
  });
}

function attackNotes(exercise: Exercise) {
  return exercise.notes.filter((note) => note.attack !== false);
}

describe('suggestFingers', () => {
  it('fingers every attack note in a scale within 1–5, deterministically', () => {
    const scale = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5'];
    const exercise = exerciseFrom(
      scale.map((pitch, index) => ({ hand: 'right', pitch, beat: index, duration: 1 })),
    );
    const first = suggestFingers(exercise);
    const second = suggestFingers(exercise);
    expect([...first.entries()]).toEqual([...second.entries()]);
    expect(first.size).toBe(scale.length);
    for (const note of attackNotes(exercise)) {
      const finger = first.get(noteKey(note));
      expect(finger).toBeGreaterThanOrEqual(1);
      expect(finger).toBeLessThanOrEqual(5);
    }
    // The hand starts around middle C with the thumb and reaches the octave top with the little finger.
    expect(first.get(noteKey(attackNotes(exercise)[0]))).toBe(1);
    expect(first.get(noteKey(attackNotes(exercise)[scale.length - 1]))).toBe(5);
  });

  it('gives chords distinct fingers ordered down the right hand and up the left', () => {
    const exercise = exerciseFrom([
      { hand: 'right', pitch: 'C4', beat: 0, duration: 2 },
      { hand: 'right', pitch: 'E4', beat: 0, duration: 2 },
      { hand: 'right', pitch: 'G4', beat: 0, duration: 2 },
      { hand: 'left', pitch: 'C3', beat: 0, duration: 2 },
      { hand: 'left', pitch: 'E3', beat: 0, duration: 2 },
      { hand: 'left', pitch: 'G3', beat: 0, duration: 2 },
    ]);
    const hints = suggestFingers(exercise);
    const right = exercise.notes
      .filter((note) => note.hand === 'right')
      .map((note) => hints.get(noteKey(note)) as number);
    const left = exercise.notes
      .filter((note) => note.hand === 'left')
      .map((note) => hints.get(noteKey(note)) as number);
    // notes are sorted low → high within a hand
    expect(right).toEqual([...right].sort((a, b) => a - b));
    expect(new Set(right).size).toBe(3);
    expect(left).toEqual([...left].sort((a, b) => b - a));
    expect(new Set(left).size).toBe(3);
    expect(right[0]).toBe(1);
    expect(right[2]).toBe(5);
    // The left hand mirrors the right: little finger on the lowest note.
    expect(left[0]).toBe(5);
    expect(left[2]).toBe(1);
  });

  it('never overrides authored fingers and skips tie continuations', () => {
    const exercise = exerciseFrom([
      { hand: 'right', pitch: 'C4', beat: 0, duration: 1, finger: 2 },
      { hand: 'right', pitch: 'D4', beat: 1, duration: 1 },
      { hand: 'left', pitch: 'C3', beat: 0, duration: 1, tie: 'start' },
      { hand: 'left', pitch: 'C3', beat: 1, duration: 1, tie: 'stop' },
    ]);
    const hints = suggestFingers(exercise);
    expect(hints.has(noteKey({ beat: 0, hand: 'right', midi: 60 }))).toBe(false);
    expect(hints.get(noteKey({ beat: 1, hand: 'right', midi: 62 }))).toBeDefined();
    const continuation = exercise.notes.find((note) => note.attack === false);
    expect(continuation).toBeDefined();
    expect(hints.has(noteKey(continuation!))).toBe(false);
    const c3 = exercise.notes.find((note) => note.hand === 'left' && note.attack !== false)!;
    expect(hints.get(noteKey(c3))).toBeGreaterThanOrEqual(1);
  });

  it('returns nothing when every note already has a finger, and reports need correctly', () => {
    const authored = exerciseFrom([
      { hand: 'right', pitch: 'C4', beat: 0, duration: 1, finger: 1 },
      { hand: 'left', pitch: 'C3', beat: 0, duration: 1, finger: 5 },
    ]);
    expect(needsFingerHints(authored)).toBe(false);
    expect(suggestFingers(authored).size).toBe(0);

    const partial = exerciseFrom([
      { hand: 'right', pitch: 'C4', beat: 0, duration: 1, finger: 1 },
      { hand: 'left', pitch: 'C3', beat: 0, duration: 1 },
    ]);
    expect(needsFingerHints(partial)).toBe(true);
  });

  it('handles a long import quickly', () => {
    const pitches = ['C4', 'D4', 'E4', 'F4', 'G4', 'A4', 'B4', 'C5', 'B4', 'A4', 'G4', 'F4', 'E4', 'D4'];
    const notes = Array.from({ length: 1400 }, (_, index) => ({
      hand: index % 3 === 0 ? 'left' : 'right',
      pitch: index % 3 === 0 ? pitches[13 - (index % 14)].replace(/(\d)/, '3') : pitches[index % 14],
      beat: index * 0.5,
      duration: 0.5,
    }));
    const exercise = exerciseFrom(notes);
    const started = performance.now();
    const hints = suggestFingers(exercise);
    const elapsed = performance.now() - started;
    expect(hints.size).toBe(attackNotes(exercise).length);
    expect(elapsed).toBeLessThan(1500);
  });
});
