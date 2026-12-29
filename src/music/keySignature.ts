/**
 * Key signatures shared by the library parser, the importers and the score
 * renderer. Fifths follow the circle-of-fifths convention: positive values are
 * sharps, negative values are flats (-7 … 7).
 */

export type KeyMode = 'major' | 'minor';

export interface KeySignature {
  fifths: number;
  mode: KeyMode;
}

export const DEFAULT_KEY_SIGNATURE: KeySignature = { fifths: 0, mode: 'major' };

const MAJOR_KEYS: Record<number, string> = {
  '-7': 'Cb major',
  '-6': 'Gb major',
  '-5': 'Db major',
  '-4': 'Ab major',
  '-3': 'Eb major',
  '-2': 'Bb major',
  '-1': 'F major',
  '0': 'C major',
  '1': 'G major',
  '2': 'D major',
  '3': 'A major',
  '4': 'E major',
  '5': 'B major',
  '6': 'F# major',
  '7': 'C# major',
};

const MINOR_KEYS: Record<number, string> = {
  '-7': 'Ab minor',
  '-6': 'Eb minor',
  '-5': 'Bb minor',
  '-4': 'F minor',
  '-3': 'C minor',
  '-2': 'G minor',
  '-1': 'D minor',
  '0': 'A minor',
  '1': 'E minor',
  '2': 'B minor',
  '3': 'F# minor',
  '4': 'C# minor',
  '5': 'G# minor',
  '6': 'D# minor',
  '7': 'A# minor',
};

const MAJOR_FIFTHS: Record<string, number> = {
  Cb: -7,
  Gb: -6,
  Db: -5,
  Ab: -4,
  Eb: -3,
  Bb: -2,
  F: -1,
  C: 0,
  G: 1,
  D: 2,
  A: 3,
  E: 4,
  B: 5,
  'F#': 6,
  'C#': 7,
};

const MINOR_FIFTHS: Record<string, number> = {
  Ab: -7,
  Eb: -6,
  Bb: -5,
  F: -4,
  C: -3,
  G: -2,
  D: -1,
  A: 0,
  E: 1,
  B: 2,
  'F#': 3,
  'C#': 4,
  'G#': 5,
  'D#': 6,
  'A#': 7,
};

/** Letter indices in sharp order (F C G D A E B). */
const SHARP_LETTERS = [3, 0, 4, 1, 5, 2, 6] as const;
/** Letter indices in flat order (B E A D G C F). */
const FLAT_LETTERS = [6, 2, 5, 1, 4, 0, 3] as const;

export function clampFifths(fifths: number): number {
  return Math.max(-7, Math.min(7, Math.round(fifths)));
}

export function keySignatureName(signature: Pick<KeySignature, 'fifths' | 'mode'>): string {
  const fifths = clampFifths(signature.fifths);
  const table = signature.mode === 'minor' ? MINOR_KEYS : MAJOR_KEYS;
  return table[fifths] ?? 'C major';
}

/**
 * Reads a key name such as "F major", "B♭ major", "A minor" or "F# minor".
 * Returns null when the text is not a recognised key.
 */
export function keySignatureFromName(name: string): KeySignature | null {
  const cleaned = name.trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, ' ');
  const match = /^([A-Ga-g])([#b]?)(?:\s+(major|minor|maj|min))?$/i.exec(cleaned);
  if (!match) return null;
  const tonic = `${match[1].toUpperCase()}${match[2]}`;
  const modeText = (match[3] ?? 'major').toLowerCase();
  const mode: KeyMode = modeText === 'minor' || modeText === 'min' ? 'minor' : 'major';
  const table = mode === 'minor' ? MINOR_FIFTHS : MAJOR_FIFTHS;
  const fifths = table[tonic];
  if (fifths === undefined) return null;
  return { fifths, mode };
}

/** Validates a raw keySignature value (e.g. from JSON or a backup). */
export function parseKeySignature(raw: unknown): KeySignature | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const fifths = record.fifths;
  const mode = record.mode;
  if (typeof fifths !== 'number' || !Number.isInteger(fifths) || fifths < -7 || fifths > 7) return null;
  if (mode !== 'major' && mode !== 'minor') return null;
  return { fifths, mode };
}

/**
 * Resolves the key signature for an exercise: an explicit value wins, then the
 * key name is read, and anything unrecognised falls back to C major so old
 * saved imports keep loading.
 */
export function resolveKeySignature(raw: unknown, keyName: string): KeySignature {
  const explicit = parseKeySignature(raw);
  if (explicit) return explicit;
  return keySignatureFromName(keyName) ?? { ...DEFAULT_KEY_SIGNATURE };
}

/**
 * The default accidental for each letter (C = 0 … B = 6) implied by the key
 * signature: -1 flat, 0 natural, 1 sharp.
 */
export function keySignatureAlterations(signature: KeySignature): number[] {
  const alterations = [0, 0, 0, 0, 0, 0, 0];
  const fifths = clampFifths(signature.fifths);
  if (fifths > 0) {
    for (let i = 0; i < fifths; i += 1) alterations[SHARP_LETTERS[i]] = 1;
  } else if (fifths < 0) {
    for (let i = 0; i < -fifths; i += 1) alterations[FLAT_LETTERS[i]] = -1;
  }
  return alterations;
}

/** The letters whose alteration is printed in the key signature, in order. */
export function keySignatureLetters(signature: KeySignature): { letter: number; accidental: -1 | 1 }[] {
  const fifths = clampFifths(signature.fifths);
  if (fifths > 0) return SHARP_LETTERS.slice(0, fifths).map((letter) => ({ letter, accidental: 1 }));
  if (fifths < 0) return FLAT_LETTERS.slice(0, -fifths).map((letter) => ({ letter, accidental: -1 }));
  return [];
}
