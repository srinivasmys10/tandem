const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const SHARP_NAMES = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'] as const;

export type Accidental = -1 | 0 | 1;

export interface SpelledPitch {
  /** MIDI note number (A0 = 21, C8 = 108). */
  midi: number;
  /** Display name with real accidentals, e.g. "F♯4". */
  name: string;
  /** Letter index C = 0 … B = 6. */
  letter: number;
  accidental: Accidental;
  octave: number;
  /** Diatonic step number used to place the note on a staff: octave * 7 + letter. */
  diatonic: number;
}

/** Parses a spelled pitch such as "C4", "F#3" or "Bb2". */
export function parsePitch(pitch: string): SpelledPitch {
  const match = /^([A-G])([#b]?)(-?\d)$/.exec(pitch);
  if (!match) throw new Error(`Unrecognised pitch "${pitch}"`);
  const [, letter, accidentalRaw, octaveRaw] = match;
  const letterIndex = LETTERS.indexOf(letter as (typeof LETTERS)[number]);
  const accidental: Accidental = accidentalRaw === '#' ? 1 : accidentalRaw === 'b' ? -1 : 0;
  const octave = Number(octaveRaw);
  const midi = 12 * (octave + 1) + SEMITONES[letter] + accidental;
  const display =
    accidental === 0
      ? `${letter}${octave}`
      : `${letter}${accidental === 1 ? '♯' : '♭'}${octave}`;
  return {
    midi,
    name: display,
    letter: letterIndex,
    accidental,
    octave,
    diatonic: octave * 7 + letterIndex,
  };
}

/** Friendly name for a raw MIDI note number, using sharps. */
export function midiToSpelledName(midi: number): string {
  const note = Math.round(midi);
  const pitchClass = ((note % 12) + 12) % 12;
  const octave = Math.floor(note / 12) - 1;
  return `${SHARP_NAMES[pitchClass]}${octave}`;
}

const SHARP_PITCH_STRINGS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;
const FLAT_PITCH_STRINGS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'] as const;

/**
 * ASCII pitch string accepted by parsePitch(), e.g. 61 -> "C#4".
 * Flat keys pass preferFlats so black keys are spelled B♭ / E♭ rather than
 * A♯ / D♯.
 */
export function midiToPitchString(midi: number, preferFlats = false): string {
  const note = Math.round(midi);
  const pitchClass = ((note % 12) + 12) % 12;
  const octave = Math.floor(note / 12) - 1;
  const names = preferFlats ? FLAT_PITCH_STRINGS : SHARP_PITCH_STRINGS;
  return `${names[pitchClass]}${octave}`;
}

const LETTER_NAMES = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;

/** ASCII pitch string from a spelled pitch, e.g. (letter 6, -1, 3) -> "Bb3". */
export function spelledToPitchString(letter: number, accidental: Accidental, octave: number): string {
  const name = LETTER_NAMES[letter];
  if (!name) throw new Error(`Unrecognised letter index ${letter}`);
  const suffix = accidental === 1 ? '#' : accidental === -1 ? 'b' : '';
  return `${name}${suffix}${octave}`;
}

/** Diatonic index of middle C (C4). */
export const MIDDLE_C_DIATONIC = 4 * 7;
