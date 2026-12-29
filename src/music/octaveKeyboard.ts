import { HIGHEST_KEY, LOWEST_KEY, isBlackKey, midiNoteName, type KeyLayout } from './piano';

/** Octaves offered by the touch keyboard (scientific pitch notation, 0 = A0–B0 … 8 = C8). */
export const OCTAVES = [0, 1, 2, 3, 4, 5, 6, 7, 8] as const;

export interface OctaveLayout {
  octave: number;
  keys: KeyLayout[];
  whiteCount: number;
}

export function clampOctave(octave: number): number {
  return Math.min(OCTAVES[OCTAVES.length - 1], Math.max(OCTAVES[0], Math.round(octave)));
}

/**
 * One octave laid out on its own white-key grid, for comfortable tapping on
 * touch screens. Octave 4 is C4–B4 (MIDI 60–71); octave 8 is the single C8 key
 * at the top of the 88-key range. Octave 0 starts at A0 because the piano has
 * no keys below it.
 */
export function octaveLayout(octave: number): OctaveLayout {
  const safeOctave = clampOctave(octave);
  const start = (safeOctave + 1) * 12;
  const end = start + 11;
  const keys: KeyLayout[] = [];
  let whiteIndex = 0;
  for (let note = Math.max(LOWEST_KEY, start); note <= Math.min(HIGHEST_KEY, end); note += 1) {
    const name = midiNoteName(note);
    if (isBlackKey(note)) {
      keys.push({ note, name, kind: 'black', slot: whiteIndex, label: null });
    } else {
      keys.push({ note, name, kind: 'white', slot: whiteIndex, label: name });
      whiteIndex += 1;
    }
  }
  return { octave: safeOctave, keys, whiteCount: Math.max(1, whiteIndex) };
}

export function octaveLabel(octave: number): string {
  const { keys } = octaveLayout(octave);
  const first = keys[0]?.name ?? '';
  const last = keys[keys.length - 1]?.name ?? '';
  return first === last ? first : `${first}–${last}`;
}
