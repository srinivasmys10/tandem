import { useEffect, useMemo, useState } from 'react';
import { chordName } from '../music/chords';
import {
  appendChordEntry,
  CHORD_HISTORY_SETTLE_MS,
  type ChordHistoryEntry,
} from '../music/chordHistory';

/**
 * Watches the currently held notes and appends a chord name once the held set
 * has been stable for ~200 ms. Consecutive identical chords are collapsed and
 * the list keeps the latest eight.
 */
export function useChordHistory(pressed: Readonly<Record<number, number>>): ChordHistoryEntry[] {
  const [entries, setEntries] = useState<ChordHistoryEntry[]>([]);
  const key = useMemo(
    () =>
      Object.keys(pressed)
        .map(Number)
        .sort((a, b) => a - b)
        .join(','),
    [pressed],
  );

  useEffect(() => {
    if (key === '') return;
    const midis = key.split(',').map(Number);
    const name = chordName(midis);
    if (!name) return;
    const timer = window.setTimeout(() => {
      setEntries((previous) => appendChordEntry(previous, { name, midis, at: Date.now() }));
    }, CHORD_HISTORY_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [key]);

  return entries;
}
