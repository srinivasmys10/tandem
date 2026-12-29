import { describe, expect, it } from 'vitest';
import { buildRegion, parseExercise } from '../src/music/exercises';
import {
  accompanimentAtBeat,
  accompanimentNotes,
  drainDueNotes,
  otherHand,
  rewindCursor,
} from '../src/practice/accompaniment';

function exerciseFrom(notes: Record<string, unknown>[], extra: Record<string, unknown> = {}) {
  return parseExercise({
    id: 't',
    track: 'core',
    unit: 1,
    order: 1,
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

const tiny = exerciseFrom([
  { hand: 'left', pitch: 'C3', beat: 0, duration: 1 },
  { hand: 'right', pitch: 'E4', beat: 0, duration: 1 },
  { hand: 'left', pitch: 'G3', beat: 1, duration: 1 },
  { hand: 'right', pitch: 'C4', beat: 2, duration: 1 },
  { hand: 'left', pitch: 'C3', beat: 4, duration: 1 },
]);

describe('otherHand', () => {
  it('returns the hand Tandem plays', () => {
    expect(otherHand('left')).toBe('right');
    expect(otherHand('right')).toBe('left');
    expect(otherHand('both')).toBeNull();
  });
});

describe('accompanimentNotes', () => {
  it('selects the unselected hand inside the chosen bars', () => {
    const full = buildRegion(tiny, 'left', 0, 1);
    expect(accompanimentNotes(tiny, full)).toEqual([
      { midi: 64, beat: 0, duration: 1 },
      { midi: 60, beat: 2, duration: 1 },
    ]);

    const secondBar = buildRegion(tiny, 'left', 1, 1);
    expect(accompanimentNotes(tiny, secondBar)).toEqual([]);

    const rightPlays = buildRegion(tiny, 'right', 0, 1);
    expect(accompanimentNotes(tiny, rightPlays)).toEqual([
      { midi: 48, beat: 0, duration: 1 },
      { midi: 55, beat: 1, duration: 1 },
      { midi: 48, beat: 4, duration: 1 },
    ]);
  });

  it('is empty when both hands are selected', () => {
    const both = buildRegion(tiny, 'both', 0, 1);
    expect(accompanimentNotes(tiny, both)).toEqual([]);
  });

  it('merges tie chains into one longer note', () => {
    const tied = exerciseFrom([
      { hand: 'left', pitch: 'C3', beat: 0, duration: 2 },
      { hand: 'right', pitch: 'E4', beat: 0, duration: 1, tie: 'start' },
      { hand: 'right', pitch: 'E4', beat: 1, duration: 1, tie: 'stop' },
      { hand: 'left', pitch: 'G3', beat: 2, duration: 1 },
    ]);
    const region = buildRegion(tied, 'left', 0, 1);
    expect(accompanimentNotes(tied, region)).toEqual([{ midi: 64, beat: 0, duration: 2 }]);
  });

  it('returns sorted notes for each beat', () => {
    const chord = exerciseFrom([
      { hand: 'left', pitch: 'C3', beat: 0, duration: 1 },
      { hand: 'right', pitch: 'E4', beat: 0, duration: 1 },
      { hand: 'right', pitch: 'G4', beat: 0, duration: 1 },
    ]);
    expect(accompanimentAtBeat(chord, 0, 'right').map((note) => note.midi)).toEqual([64, 67]);
    expect(accompanimentAtBeat(chord, 1, 'left')).toEqual([]);
    expect(accompanimentAtBeat(chord, 1, 'right')).toEqual([]);
  });
});

describe('lookahead cursor', () => {
  const notes = [
    { midi: 60, beat: 0, duration: 1 },
    { midi: 62, beat: 1, duration: 1 },
    { midi: 64, beat: 2, duration: 1 },
  ];
  const timeForBeat = (beat: number) => 1000 + beat * 500;

  it('drains only notes inside the horizon and advances past them', () => {
    expect(drainDueNotes(notes, 0, timeForBeat, 0, 150)).toEqual({ due: [], cursor: 0 });
    const first = drainDueNotes(notes, 0, timeForBeat, 900, 150);
    expect(first.due).toEqual([{ note: notes[0], at: 1000 }]);
    expect(first.cursor).toBe(1);
    const second = drainDueNotes(notes, first.cursor, timeForBeat, 1400, 150);
    expect(second.due).toEqual([{ note: notes[1], at: 1500 }]);
    expect(second.cursor).toBe(2);
  });

  it('skips notes that are too far in the past without replaying them', () => {
    const late = drainDueNotes(notes, 0, timeForBeat, 1100, 1000, 40);
    expect(late.due.map((entry) => entry.note.midi)).toEqual([62, 64]);
    expect(late.cursor).toBe(3);
  });

  it('rewinds to the first note still ahead of now', () => {
    expect(rewindCursor(notes, timeForBeat, 0)).toBe(0);
    expect(rewindCursor(notes, timeForBeat, 900)).toBe(0);
    expect(rewindCursor(notes, timeForBeat, 1005)).toBe(0);
    expect(rewindCursor(notes, timeForBeat, 1100)).toBe(1);
    expect(rewindCursor(notes, timeForBeat, 1600)).toBe(2);
    expect(rewindCursor(notes, timeForBeat, 5000)).toBe(3);
  });
});
