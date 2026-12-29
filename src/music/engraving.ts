/**
 * Pure engraving rules: which accidentals to print, what a duration looks like,
 * and how notes are beamed. Kept free of React and SVG so the notation rules
 * can be unit-tested and reused by reading drills.
 */
import type { Accidental } from './pitch';
import { keySignatureAlterations, type KeySignature } from './keySignature';

export type TieKind = 'start' | 'stop' | 'continue';
export type StaffHand = 'left' | 'right';

export interface StaffNoteLike {
  hand: StaffHand;
  letter: number;
  octave: number;
  accidental: Accidental;
  beat: number;
  duration: number;
  tie?: TieKind;
}

const EPSILON = 1e-6;

/**
 * Returns the accidental glyph to draw for each note, in input order, or
 * undefined when the note needs no printed accidental.
 *
 * Rules: the key signature sets the default alteration per letter; an
 * accidental printed earlier in the same bar (same staff, same letter and
 * octave) carries to later notes; a note tied over from the previous note does
 * not repeat its accidental.
 */
export function computeWrittenAccidentals<T extends StaffNoteLike>(
  notes: readonly T[],
  barBeats: number,
  signature: KeySignature,
): (Accidental | undefined)[] {
  const result: (Accidental | undefined)[] = Array.from({ length: notes.length }, () => undefined);
  const keyDefaults = keySignatureAlterations(signature);
  const hands: StaffHand[] = ['left', 'right'];

  for (const hand of hands) {
    const indices = notes
      .map((note, index) => ({ note, index }))
      .filter((entry) => entry.note.hand === hand)
      .sort((a, b) => a.note.beat - b.note.beat || a.index - b.index);
    let currentBar = -1;
    let state = new Map<string, Accidental>();

    for (const { note, index } of indices) {
      const bar = Math.floor(note.beat / barBeats + EPSILON);
      if (bar !== currentBar) {
        currentBar = bar;
        state = new Map<string, Accidental>();
      }
      const stateKey = `${note.letter}:${note.octave}`;
      const active: Accidental = state.has(stateKey)
        ? (state.get(stateKey) as Accidental)
        : ((keyDefaults[note.letter] ?? 0) as Accidental);
      const tiedFromPrevious = note.tie === 'stop' || note.tie === 'continue';
      if (tiedFromPrevious) {
        result[index] = undefined;
      } else if (note.accidental !== active) {
        result[index] = note.accidental;
      } else {
        result[index] = undefined;
      }
      state.set(stateKey, note.accidental);
    }
  }
  return result;
}

export type NoteValue = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth';

export interface NoteShape {
  value: NoteValue;
  dots: 0 | 1;
  /** Hollow notehead (whole and half notes). */
  open: boolean;
  stem: boolean;
  /** Number of flags when the note is not beamed. */
  flags: 0 | 1 | 2;
}

const VALUE_TABLE: { value: NoteValue; beats: number }[] = [
  { value: 'whole', beats: 4 },
  { value: 'half', beats: 2 },
  { value: 'quarter', beats: 1 },
  { value: 'eighth', beats: 0.5 },
  { value: 'sixteenth', beats: 0.25 },
];

/** Classifies a duration in quarter-note beats into a written note value. */
export function noteShape(duration: number): NoteShape {
  for (const entry of VALUE_TABLE) {
    if (Math.abs(duration - entry.beats * 1.5) < EPSILON) {
      return shapeFor(entry.value, 1);
    }
  }
  let picked: NoteValue = 'sixteenth';
  for (const entry of VALUE_TABLE) {
    if (duration >= entry.beats - EPSILON) {
      picked = entry.value;
      break;
    }
  }
  return shapeFor(picked, 0);
}

function shapeFor(value: NoteValue, dots: 0 | 1): NoteShape {
  return {
    value,
    dots,
    open: value === 'whole' || value === 'half',
    stem: value !== 'whole',
    flags: value === 'eighth' ? 1 : value === 'sixteenth' ? 2 : 0,
  };
}

export interface RestShape {
  value: NoteValue;
  dots: 0 | 1;
}

/** Base value and dot count for a written rest. */
export function restShape(duration: number): RestShape {
  const shape = noteShape(duration);
  return { value: shape.value, dots: shape.dots };
}

/** True when this note's duration is written with a beam/flag at all. */
export function isBeamable(duration: number): boolean {
  const { value } = noteShape(duration);
  return value === 'eighth' || value === 'sixteenth';
}

/** Stem direction used by the renderer: notes below the middle line point up. */
export function stemUpFor(hand: StaffHand, diatonic: number): boolean {
  const middle = hand === 'right' ? 34 : 22; // B4 on treble, D3 on bass
  return diatonic < middle;
}

/** Quarter-note length of one beaming beat group (3 eighths in compound time). */
export function beamGroupLength(timeSignature: [number, number]): number {
  const [numerator, denominator] = timeSignature;
  if (denominator === 8 && numerator % 3 === 0) return 1.5;
  if (denominator === 2) return 2;
  return 1;
}

export interface BeamNoteLike {
  hand: StaffHand;
  beat: number;
  duration: number;
  diatonic: number;
}

/**
 * Groups consecutive beamable notes of one hand within a beaming beat group.
 * Returns arrays of indices into the input notes; every returned run has at
 * least two notes with the same stem direction and no gaps or rests between.
 * Chords (more than one note in a hand at the same onset) are left unbeamed.
 */
export function computeBeamRuns<T extends BeamNoteLike>(
  notes: readonly T[],
  barBeats: number,
  timeSignature: [number, number],
): number[][] {
  const groupLength = Math.max(0.25, beamGroupLength(timeSignature));
  const groupsPerBar = Math.max(1, Math.round(barBeats / groupLength));
  const chordOnsets = new Map<string, number>();
  for (const note of notes) {
    const key = `${note.hand}:${note.beat.toFixed(4)}`;
    chordOnsets.set(key, (chordOnsets.get(key) ?? 0) + 1);
  }

  const runs: number[][] = [];
  for (const hand of ['left', 'right'] as const) {
    const ordered = notes
      .map((note, index) => ({ note, index }))
      .filter((entry) => entry.note.hand === hand)
      .sort((a, b) => a.note.beat - b.note.beat || a.note.diatonic - b.note.diatonic || a.index - b.index);

    let current: number[] = [];
    let currentGroup = -1;
    let currentUp = false;
    let previousEnd = -Infinity;

    const flush = () => {
      if (current.length >= 2) runs.push(current);
      current = [];
    };

    for (const { note, index } of ordered) {
      const onsetKey = `${note.hand}:${note.beat.toFixed(4)}`;
      const inChord = (chordOnsets.get(onsetKey) ?? 0) > 1;
      const bar = Math.floor(note.beat / barBeats + EPSILON);
      const withinBar = note.beat - bar * barBeats;
      const group = bar * groupsPerBar + Math.min(groupsPerBar - 1, Math.floor(withinBar / groupLength + EPSILON));
      const beamable = isBeamable(note.duration) && !inChord;
      const up = stemUpFor(hand, note.diatonic);
      const contiguous = Math.abs(note.beat - previousEnd) < 1e-4;

      if (!beamable) {
        flush();
        currentGroup = -1;
        previousEnd = note.beat + note.duration;
        continue;
      }

      if (current.length > 0 && (group !== currentGroup || up !== currentUp || !contiguous)) {
        flush();
      }
      if (current.length === 0) {
        currentGroup = group;
        currentUp = up;
      }
      current.push(index);
      previousEnd = note.beat + note.duration;
    }
    flush();
  }
  return runs;
}

export interface TiePair {
  from: number;
  to: number;
}

/** Pairs each tie start (or continuation) with the note it is tied into. */
export function computeTiePairs<T extends StaffNoteLike>(notes: readonly T[]): TiePair[] {
  const pairs: TiePair[] = [];
  for (let from = 0; from < notes.length; from += 1) {
    const note = notes[from];
    if (note.tie !== 'start' && note.tie !== 'continue') continue;
    const end = note.beat + note.duration;
    let best = -1;
    let bestDistance = Infinity;
    for (let to = 0; to < notes.length; to += 1) {
      if (to === from) continue;
      const candidate = notes[to];
      if (candidate.tie !== 'stop' && candidate.tie !== 'continue') continue;
      if (candidate.hand !== note.hand) continue;
      if (candidate.letter !== note.letter || candidate.octave !== note.octave) continue;
      if (candidate.accidental !== note.accidental) continue;
      const distance = Math.abs(candidate.beat - end);
      if (distance < 1e-3 && distance < bestDistance) {
        best = to;
        bestDistance = distance;
      }
    }
    if (best >= 0) pairs.push({ from, to: best });
  }
  return pairs;
}
