/**
 * Pure helpers for the live chord history strip on the Live view.
 * A chord is recorded only after the held notes settle for a short window,
 * once per press gesture, with consecutive duplicates collapsed.
 */

export const CHORD_HISTORY_MAX = 8;
export const CHORD_HISTORY_SETTLE_MS = 200;

export interface ChordHistoryEntry {
  name: string;
  /** MIDI notes held when the chord was recognised, low to high. */
  midis: number[];
  /** Wall-clock timestamp the chord settled. */
  at: number;
}

export function appendChordEntry(
  entries: readonly ChordHistoryEntry[],
  entry: ChordHistoryEntry,
  max: number = CHORD_HISTORY_MAX,
): ChordHistoryEntry[] {
  const limit = Math.max(1, max);
  const last = entries[entries.length - 1];
  if (last && last.name === entry.name) return [...entries];
  return [...entries, entry].slice(-limit);
}
