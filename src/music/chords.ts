/**
 * Live chord naming from the keys currently held down.
 *
 * Pure pitch-class template matching with no dependencies: collapse octaves,
 * find the simplest exact template for some root, and name the bass as a
 * slash chord when it is not the root. Chords with an ambiguous set (C6 and
 * Am7 share the same notes) are named from the lowest played note.
 */

export interface ChordMatch {
  /** Display name, e.g. "C", "F♯m7", "C/E", "G5". */
  name: string;
  /** Root pitch class 0–11 (C = 0). */
  root: number;
  /** Template suffix: '', 'm', '7', 'maj7', 'm7♭5', '5', or an interval label for two notes. */
  quality: string;
  /** Bass pitch class when it differs from the root (slash chord), else null. */
  bass: number | null;
  /** Pitch classes present, low to high without duplicates within an octave. */
  pitchClasses: number[];
}

interface Template {
  quality: string;
  /** Semitones above the root, ascending from 0. */
  intervals: readonly number[];
}

/** Most specific first is irrelevant for exact sets; root === bass breaks ties. */
const TEMPLATES: readonly Template[] = [
  { quality: '', intervals: [0, 4, 7] },
  { quality: 'm', intervals: [0, 3, 7] },
  { quality: 'dim', intervals: [0, 3, 6] },
  { quality: 'aug', intervals: [0, 4, 8] },
  { quality: 'sus2', intervals: [0, 2, 7] },
  { quality: 'sus4', intervals: [0, 5, 7] },
  { quality: '6', intervals: [0, 4, 7, 9] },
  { quality: 'm6', intervals: [0, 3, 7, 9] },
  { quality: '7', intervals: [0, 4, 7, 10] },
  { quality: 'maj7', intervals: [0, 4, 7, 11] },
  { quality: 'm7', intervals: [0, 3, 7, 10] },
  { quality: 'm7♭5', intervals: [0, 3, 6, 10] },
  { quality: 'dim7', intervals: [0, 3, 6, 9] },
  { quality: '7sus4', intervals: [0, 5, 7, 10] },
  { quality: 'mMaj7', intervals: [0, 3, 7, 11] },
  { quality: 'aug7', intervals: [0, 4, 8, 10] },
  { quality: '7♭5', intervals: [0, 4, 6, 10] },
  { quality: 'add9', intervals: [0, 2, 4, 7] },
  { quality: 'madd9', intervals: [0, 2, 3, 7] },
  { quality: '6/9', intervals: [0, 2, 4, 7, 9] },
  { quality: 'm6/9', intervals: [0, 2, 3, 7, 9] },
  { quality: '9', intervals: [0, 2, 4, 7, 10] },
  { quality: 'maj9', intervals: [0, 2, 4, 7, 11] },
  { quality: 'm9', intervals: [0, 2, 3, 7, 10] },
  { quality: '7♯9', intervals: [0, 3, 4, 7, 10] },
  { quality: '11', intervals: [0, 2, 4, 5, 7, 10] },
  { quality: 'm11', intervals: [0, 2, 3, 5, 7, 10] },
];

/** Root names use the spelling pianists read most easily in each key. */
const ROOT_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'] as const;

const INTERVAL_NAMES: Record<number, string> = {
  1: 'm2',
  2: 'M2',
  3: 'm3',
  4: 'M3',
  5: 'P4',
  7: 'P5',
  8: 'm6',
  9: 'M6',
  10: 'm7',
  11: 'M7',
};

function pitchClass(midi: number): number {
  return ((Math.round(midi) % 12) + 12) % 12;
}

function sameSet(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * Name the chord formed by the held MIDI notes. Returns null for zero or one
 * distinct pitch class. Duplicate octaves are collapsed, so octave doubling
 * never changes the name.
 */
export function identifyChord(midis: readonly number[]): ChordMatch | null {
  if (midis.length < 2) return null;
  const sorted = [...midis].sort((a, b) => a - b);
  const bassPc = pitchClass(sorted[0]);
  const pcs = [...new Set(sorted.map(pitchClass))].sort((a, b) => a - b);
  if (pcs.length < 2) return null;

  if (pcs.length === 2) {
    const other = pcs.find((pc) => pc !== bassPc) as number;
    const interval = (other - bassPc + 12) % 12;
    if (interval === 7) {
      return { name: `${ROOT_NAMES[bassPc]}5`, root: bassPc, quality: '5', bass: null, pitchClasses: pcs };
    }
    const label = INTERVAL_NAMES[interval];
    if (!label) return null;
    return {
      name: `${ROOT_NAMES[bassPc]}–${ROOT_NAMES[other]} ${label}`,
      root: bassPc,
      quality: label,
      bass: null,
      pitchClasses: pcs,
    };
  }

  let fallback: { root: number; template: Template } | null = null;
  for (let root = 0; root < 12; root += 1) {
    const relative = pcs.map((pc) => (pc - root + 12) % 12).sort((a, b) => a - b);
    for (const template of TEMPLATES) {
      if (!sameSet(relative, template.intervals)) continue;
      if (root === bassPc) {
        return {
          name: `${ROOT_NAMES[root]}${template.quality}`,
          root,
          quality: template.quality,
          bass: null,
          pitchClasses: pcs,
        };
      }
      if (!fallback) fallback = { root, template };
    }
  }
  if (!fallback) return null;

  const { root, template } = fallback;
  const base = `${ROOT_NAMES[root]}${template.quality}`;
  return {
    name: `${base}/${ROOT_NAMES[bassPc]}`,
    root,
    quality: template.quality,
    bass: bassPc,
    pitchClasses: pcs,
  };
}

/** Convenience wrapper returning just the display name, or null. */
export function chordName(midis: readonly number[]): string | null {
  return identifyChord(midis)?.name ?? null;
}
