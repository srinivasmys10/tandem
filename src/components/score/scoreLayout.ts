import { GLYPHS, type GlyphName } from '../../music/glyphs';
import {
  type Exercise,
  type ExerciseNote,
  type ExerciseRest,
  type Hand,
} from '../../music/exercises';
import {
  computeBeamRuns,
  computeTiePairs,
  noteShape,
  restShape,
  stemUpFor,
  type NoteShape,
  type RestShape,
  type TiePair,
} from '../../music/engraving';
import { keySignatureLetters, type KeySignature } from '../../music/keySignature';
import type { Accidental } from '../../music/pitch';
import { noteKey } from '../../music/exercises';
import type { TargetState } from '../../practice/engine';

/**
 * Pure notation geometry and engraving calculations for ScoreSheet: staff
 * coordinates, key/time-signature placement, beam/tie geometry, rests and
 * finger state. Kept free of React/SVG so it can be tested independently.
 */

export const SPACE = 10;
export const BEAT_W = 64;
export const RIGHT = 48;
export const HEIGHT = 236;
export const STAFF_TOP = 48;
export const STAFF_BOTTOM = 176;
export const TREBLE_BOTTOM_LINE = 88; // E4
export const BASS_BOTTOM_LINE = 176; // G2
export const TREBLE_MIDDLE = 68;
export const BASS_MIDDLE = 156;
export const GLYPH_SCALE = SPACE / 357;
export const PLAYHEAD_ANCHOR = 0.3;
export const SINGLE_LINE_Y = 88;
export const SINGLE_LINE_HEIGHT = 150;

export const STAFF_LINES = [48, 58, 68, 78, 88, 136, 146, 156, 166, 176];

/** Ink colours that hold up on cream paper. */
export const HAND_INK: Record<Hand, string> = {
  left: '#b4532f',
  right: '#1e7c6a',
};
export const PAPER_INK = '#161d17';
export const PAPER_MISS = '#b03a18';
export const HALO = '#f2b84b';
export const STAFF_INK = 'rgba(22, 29, 23, 0.38)';
export const BAR_INK = 'rgba(22, 29, 23, 0.62)';

export function staffY(note: Pick<ExerciseNote, 'hand' | 'diatonic'>): number {
  return note.hand === 'right'
    ? TREBLE_BOTTOM_LINE - (note.diatonic - 30) * 5
    : BASS_BOTTOM_LINE - (note.diatonic - 18) * 5;
}

export interface StaffLayout {
  left: number;
  timeX: number;
  keyLetters: { letter: number; accidental: -1 | 1 }[];
}

export function layoutFor(exercise: Exercise): StaffLayout {
  const keyLetters = keySignatureLetters(exercise.keySignature);
  const keyWidth = keyLetters.length * 8;
  return {
    left: 88 + keyWidth,
    timeX: 60 + keyWidth,
    keyLetters,
  };
}

// Diatonic staff positions for each key-signature accidental on each staff.
// Indexed by letter (C = 0 … B = 6) and then sharp/flat.
export const KEY_SIG_DIATONIC: Record<Hand, { sharp: number[]; flat: number[] }> = {
  right: {
    sharp: [35, 36, 37, 38, 39, 33, 34], // C5 D5 E5 F5 G5 A4 B4
    flat: [35, 36, 37, 31, 32, 33, 34], // C5 D5 E5 F4 G4 A4 B4
  },
  left: {
    sharp: [21, 22, 23, 24, 25, 19, 20], // C3 D3 E3 F3 G3 A2 B2
    flat: [21, 22, 23, 24, 18, 19, 20], // C3 D3 E3 F3 G2 A2 B2
  },
};

export function keySignatureY(hand: Hand, letter: number, accidental: -1 | 1): number {
  const table = KEY_SIG_DIATONIC[hand];
  const diatonic = (accidental === 1 ? table.sharp : table.flat)[letter] ?? 30;
  return hand === 'right'
    ? TREBLE_BOTTOM_LINE - (diatonic - 30) * 5
    : BASS_BOTTOM_LINE - (diatonic - 18) * 5;
}

export function ledgerLines(note: ExerciseNote, y: number): number[] {
  const lines: number[] = [];
  if (note.hand === 'right') {
    for (let ly = STAFF_TOP - SPACE; ly >= y - 1; ly -= SPACE) lines.push(ly);
    for (let ly = TREBLE_BOTTOM_LINE + SPACE; ly <= y + 1; ly += SPACE) lines.push(ly);
  } else {
    for (let ly = 136 - SPACE; ly >= y - 1; ly -= SPACE) lines.push(ly);
    for (let ly = STAFF_BOTTOM + SPACE; ly <= y + 1; ly += SPACE) lines.push(ly);
  }
  return lines;
}

export function timeSigGlyphName(digit: string): GlyphName | null {
  const name = `timeSig${digit}` as GlyphName;
  return name in GLYPHS ? name : null;
}
export type ScoreLayer = 'guided' | 'reading';

export interface NoteGeometry {
  index: number;
  note: ExerciseNote;
  target?: TargetState;
  x: number;
  y: number;
  shape: NoteShape;
  open: boolean;
  stemUp: boolean;
  stemX: number;
  stemEndY: number;
  ledger: number[];
  colour: string;
  opacity: number;
  missed: boolean;
  hit: boolean;
  isActive: boolean;
  beamed: boolean;
  writtenAccidental?: Accidental;
  noteId: string;
}

export interface BeamGeometry {
  x1: number;
  x2: number;
  y: number;
  up: boolean;
  secondary: { x1: number; x2: number; y: number }[];
  colour: string;
  opacity: number;
}

export interface TieGeometry {
  from: NoteGeometry;
  to: NoteGeometry;
  above: boolean;
}

export interface Engraving {
  notes: NoteGeometry[];
  beams: BeamGeometry[];
  ties: TieGeometry[];
}

export function buildEngraving(exercise: Exercise, layout: StaffLayout, options: {
  layer: ScoreLayer;
  singleLine: boolean;
  targets?: readonly TargetState[];
  activeGroup?: number;
}): Engraving {
  const { layer, singleLine } = options;
  const targetByNote = new Map<string, TargetState>();
  if (layer === 'guided' && options.targets) {
    for (const target of options.targets) {
      targetByNote.set(`${target.beat}:${target.hand}:${target.midi}`, target);
    }
  }

  const geoms: NoteGeometry[] = exercise.notes.map((note, index) => {
    const target = layer === 'guided' ? targetByNote.get(noteKey(note)) : undefined;
    const x = layout.left + note.beat * BEAT_W;
    const y = singleLine ? SINGLE_LINE_Y : staffY(note);
    const shape = noteShape(note.duration);
    const handColour = HAND_INK[note.hand];
    const isActive = target !== undefined && target.group === options.activeGroup;
    const dimmed = layer === 'guided' && target === undefined && note.attack !== false;
    const missed = layer === 'guided' && target?.status === 'missed';
    const hit = layer === 'guided' && target?.status === 'hit';
    const colour = layer === 'reading' ? PAPER_INK : missed ? PAPER_MISS : hit ? PAPER_INK : handColour;
    const opacity = layer === 'reading' ? 1 : dimmed ? 0.26 : hit ? 0.62 : 1;
    const open = shape.open || missed;
    const stemUp = singleLine ? true : stemUpFor(note.hand, note.diatonic);
    const stemX = stemUp ? x + 5.8 : x - 5.8;
    const stemEndY = stemUp ? y - 32 : y + 32;
    return {
      index,
      note,
      target,
      x,
      y,
      shape,
      open,
      stemUp,
      stemX,
      stemEndY,
      ledger: singleLine ? [] : ledgerLines(note, y),
      colour,
      opacity,
      missed,
      hit,
      isActive,
      beamed: false,
      writtenAccidental: note.writtenAccidental,
      noteId: `${note.hand}-${note.beat}-${note.midi}`,
    };
  });

  // Beam consecutive eighth/sixteenth notes inside each beat group.
  const beamInput = singleLine
    ? exercise.notes.map((note) => ({ ...note, hand: 'right' as const, diatonic: 30 }))
    : exercise.notes;
  const beamRuns = computeBeamRuns(beamInput, exercise.barBeats, exercise.timeSignature);
  const beams: BeamGeometry[] = [];
  for (const run of beamRuns) {
    const entries = run.map((index) => geoms[index]).filter((entry): entry is NoteGeometry => entry !== undefined);
    if (entries.length < 2) continue;
    const up = entries[0].stemUp;
    const y = up
      ? Math.min(...entries.map((entry) => entry.stemEndY))
      : Math.max(...entries.map((entry) => entry.stemEndY));
    for (const entry of entries) {
      entry.beamed = true;
      entry.stemEndY = y;
    }
    const x1 = entries[0].stemX;
    const x2 = entries[entries.length - 1].stemX;
    const secondary: { x1: number; x2: number; y: number }[] = [];
    let startX: number | null = null;
    let lastX: number | null = null;
    const flushSecondary = () => {
      if (startX === null || lastX === null) return;
      const endX = Math.abs(lastX - startX) < 1 ? startX + 6 : lastX;
      secondary.push({ x1: startX, x2: endX, y: y + (up ? 6 : -6) });
      startX = null;
      lastX = null;
    };
    for (const entry of entries) {
      if (entry.shape.flags === 2) {
        if (startX === null) startX = entry.stemX;
        lastX = entry.stemX;
      } else {
        flushSecondary();
      }
    }
    flushSecondary();
    beams.push({
      x1,
      x2,
      y,
      up,
      secondary,
      colour: entries[0].colour,
      opacity: entries[0].opacity,
    });
  }

  const ties: TieGeometry[] = [];
  const pairs: TiePair[] = computeTiePairs(exercise.notes);
  for (const pair of pairs) {
    const from = geoms[pair.from];
    const to = geoms[pair.to];
    if (!from || !to) continue;
    ties.push({
      from,
      to,
      above: singleLine ? true : !from.stemUp,
    });
  }

  return { notes: geoms, beams, ties };
}

export interface RestGeometry {
  rest: ExerciseRest;
  x: number;
  middleY: number;
  line4Y: number;
  shape: RestShape;
  colour: string;
  opacity: number;
}

export function buildRests(exercise: Exercise, layout: StaffLayout, layer: ScoreLayer, singleLine: boolean): RestGeometry[] {
  const result: RestGeometry[] = [];
  const fullBar = exercise.barBeats;
  for (const rest of exercise.rests) {
    const centred = rest.duration >= fullBar - 1e-6;
    const x = layout.left + rest.beat * BEAT_W + (centred ? fullBar * 0.5 * BEAT_W : 8);
    const shape = restShape(rest.duration);
    const hands: Hand[] = singleLine
      ? ['right']
      : rest.hand === 'both'
        ? ['right', 'left']
        : [rest.hand];
    for (const hand of hands) {
      const middleY = singleLine ? SINGLE_LINE_Y : hand === 'right' ? TREBLE_MIDDLE : BASS_MIDDLE;
      const line4Y = singleLine ? SINGLE_LINE_Y : hand === 'right' ? 58 : 146;
      const colour =
        layer === 'reading' || rest.hand === 'both' ? PAPER_INK : HAND_INK[hand];
      result.push({
        rest,
        x,
        middleY,
        line4Y,
        shape,
        colour,
        opacity: layer === 'reading' ? 0.86 : 0.7,
      });
    }
  }
  return result;
}

export function fingerState(
  note: ExerciseNote,
  fingerOverrides: Readonly<Record<string, number>> | undefined,
  fingerHints: ReadonlyMap<string, number> | undefined,
) {
  const key = noteKey(note);
  const override = fingerOverrides?.[key];
  const suggestedFinger =
    override === undefined && note.finger === undefined ? fingerHints?.get(key) : undefined;
  const finger = override ?? note.finger ?? suggestedFinger;
  const fingerSource =
    override !== undefined ? 'override' : note.finger !== undefined ? 'authored' : 'suggested';
  return { key, override, suggestedFinger, finger, fingerSource };
}

export function keySignatureLabel(signature: KeySignature): string {
  return signature.fifths === 0
    ? signature.mode === 'minor'
      ? 'A minor'
      : 'C major'
    : `${Math.abs(signature.fifths)} ${signature.fifths > 0 ? 'sharp' : 'flat'}${Math.abs(signature.fifths) === 1 ? '' : 's'} (${signature.mode})`;
}
