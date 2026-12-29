import { describe, expect, it } from 'vitest';
import {
  CHORD_HISTORY_MAX,
  CHORD_HISTORY_SETTLE_MS,
  appendChordEntry,
  type ChordHistoryEntry,
} from '../src/music/chordHistory';

function entry(name: string, at: number): ChordHistoryEntry {
  return { name, midis: [60, 64, 67], at };
}

describe('chord history', () => {
  it('uses a short settle window and keeps the latest eight entries', () => {
    expect(CHORD_HISTORY_SETTLE_MS).toBe(200);
    expect(CHORD_HISTORY_MAX).toBe(8);
  });

  it('appends chords and collapses consecutive duplicates', () => {
    const start: ChordHistoryEntry[] = [];
    const first = appendChordEntry(start, entry('Cmaj', 1));
    expect(first.map((item) => item.name)).toEqual(['Cmaj']);
    // A repeated held chord is not recorded twice in a row.
    const repeat = appendChordEntry(first, entry('Cmaj', 2));
    expect(repeat.map((item) => item.name)).toEqual(['Cmaj']);
    const next = appendChordEntry(repeat, entry('Amin', 3));
    expect(next.map((item) => item.name)).toEqual(['Cmaj', 'Amin']);
    // Coming back to a chord after a different one is kept.
    const back = appendChordEntry(next, entry('Cmaj', 4));
    expect(back.map((item) => item.name)).toEqual(['Cmaj', 'Amin', 'Cmaj']);
  });

  it('drops the oldest entry once eight are stored', () => {
    let entries: ChordHistoryEntry[] = [];
    for (let index = 0; index < 10; index += 1) {
      entries = appendChordEntry(entries, entry(`Chord${index}`, index));
    }
    expect(entries).toHaveLength(8);
    expect(entries.map((item) => item.name)).toEqual([
      'Chord2',
      'Chord3',
      'Chord4',
      'Chord5',
      'Chord6',
      'Chord7',
      'Chord8',
      'Chord9',
    ]);
  });

  it('honours a custom limit of at least one', () => {
    let entries: ChordHistoryEntry[] = [];
    entries = appendChordEntry(entries, entry('Cmaj', 1), 2);
    entries = appendChordEntry(entries, entry('Gmaj', 2), 2);
    entries = appendChordEntry(entries, entry('Dmin', 3), 2);
    expect(entries.map((item) => item.name)).toEqual(['Gmaj', 'Dmin']);
    expect(appendChordEntry([entry('Cmaj', 1)], entry('Gmaj', 2), 0).map((item) => item.name)).toEqual([
      'Gmaj',
    ]);
  });
});
