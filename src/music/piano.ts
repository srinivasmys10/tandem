export const LOWEST_KEY = 21; // A0
export const HIGHEST_KEY = 108; // C8
export const KEY_COUNT = HIGHEST_KEY - LOWEST_KEY + 1; // 88
export const WHITE_KEY_COUNT = 52;
export const SUSTAIN_CONTROLLER = 64;

const PITCH_CLASS_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;
const BLACK_PITCH_CLASSES = new Set([1, 3, 6, 8, 10]);

export type KeyKind = 'white' | 'black';

export interface KeyLayout {
  note: number;
  name: string;
  kind: KeyKind;
  /** Slot on the 52-key grid. White keys use their index; black keys use the boundary they straddle. */
  slot: number;
  /** Only shown on C keys and the first key, A0. */
  label: string | null;
}

export function isBlackKey(note: number): boolean {
  return BLACK_PITCH_CLASSES.has(note % 12);
}

export function midiNoteName(note: number): string {
  const pitchClass = ((note % 12) + 12) % 12;
  const octave = Math.floor(note / 12) - 1;
  return `${PITCH_CLASS_NAMES[pitchClass]}${octave}`;
}

export function midiToFrequency(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

/** Full 88-key layout, A0 (MIDI 21) through C8 (MIDI 108). */
export const KEY_LAYOUT: readonly KeyLayout[] = (() => {
  const keys: KeyLayout[] = [];
  let whiteIndex = 0;

  for (let note = LOWEST_KEY; note <= HIGHEST_KEY; note += 1) {
    const name = midiNoteName(note);
    if (isBlackKey(note)) {
      keys.push({
        note,
        name,
        kind: 'black',
        slot: whiteIndex, // straddles the boundary before the next white key
        label: null,
      });
    } else {
      const shouldLabel = note === LOWEST_KEY || note % 12 === 0;
      keys.push({
        note,
        name,
        kind: 'white',
        slot: whiteIndex,
        label: shouldLabel ? name : null,
      });
      whiteIndex += 1;
    }
  }

  return keys;
})();

export const KEY_BY_NOTE = new Map(KEY_LAYOUT.map((key) => [key.note, key]));

/** Formats an inter-onset gap for the live timing readout. */
export function formatTimingDelta(milliseconds: number): string {
  if (milliseconds < 1000) {
    return `${Math.round(milliseconds)} ms`;
  }
  return `${(milliseconds / 1000).toFixed(2)} s`;
}
