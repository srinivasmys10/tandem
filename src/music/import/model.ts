/** Shared intermediate model for MusicXML and MIDI imports. */
import type { TieKind } from '../engraving';
import type { KeySignature } from '../keySignature';

export type ImportFormat = 'musicxml' | 'midi';

export type ImportedHand = 'left' | 'right';

export interface RawImportNote {
  /** MIDI note number (A0 = 21, C8 = 108). */
  midi: number;
  /** Onset in quarter-note beats from the start of the score. */
  beat: number;
  /** Length in quarter-note beats. */
  duration: number;
  /** 1-based staff number (MusicXML only). */
  staff?: number;
  /** Written pitch spelling when the source provides it (MusicXML). */
  letter?: number;
  accidental?: -1 | 0 | 1;
  octave?: number;
  /** Written tie when the source provides it (MusicXML). */
  tie?: TieKind;
  /** Printed fingering (1–5) when the source provides it (MusicXML). */
  finger?: number;
}

export interface RawImportRest {
  beat: number;
  duration: number;
  /** 1-based staff number (MusicXML only). */
  staff?: number;
}

export interface RawImportPart {
  id: string;
  name: string;
  notes: RawImportNote[];
  /** Written rests when the source provides them (MusicXML). */
  rests?: RawImportRest[];
  /** Highest staff number found in the part (1 for MIDI or single-staff scores). */
  staffCount: number;
}

export interface ParsedScore {
  format: ImportFormat;
  title: string;
  composer?: string;
  key: string;
  /** Structured key signature from the source file, when available. */
  keySignature?: KeySignature;
  timeSignature: [number, number];
  /** Quarter-note BPM. */
  tempo: number;
  parts: RawImportPart[];
  /** Best guess at the piano part when the file contains several. */
  suggestedPartIndex: number;
  warnings: string[];
}

export interface SimplifyOptions {
  /** Index into ParsedScore.parts. */
  partIndex: number;
  /** 0-based inclusive bar range of the excerpt (in the exercise's time signature). */
  fromBar: number;
  toBar: number;
  timeSignature: [number, number];
  /** Single-staff / MIDI hand split: notes below this MIDI pitch go left. */
  splitMidi: number;
  /** Maximum notes kept per hand at each onset (highest pitches win). */
  maxNotesPerHand: number;
}

export interface SimplifiedNote {
  hand: ImportedHand;
  midi: number;
  beat: number;
  duration: number;
  /** Written spelling carried through from MusicXML, when present. */
  letter?: number;
  accidental?: -1 | 0 | 1;
  octave?: number;
  tie?: TieKind;
  /** Printed fingering (1–5) carried through from MusicXML. */
  finger?: number;
}

export interface SimplifiedRest {
  hand: ImportedHand | 'both';
  beat: number;
  duration: number;
}

export interface SimplifiedScore {
  notes: SimplifiedNote[];
  rests: SimplifiedRest[];
  /** Bars needed to hold the simplified notes (at least 1). */
  barCount: number;
  counts: Record<ImportedHand, number>;
  range: { min: number; max: number } | null;
  warnings: string[];
  partName: string;
  /** True when the selected MusicXML part carries two or more written staves. */
  usesStaves: boolean;
  excerptBars: number;
}

export function barBeatsFor([numerator, denominator]: [number, number]): number {
  return (numerator * 4) / denominator;
}

export function partForIndex(parsed: ParsedScore, index: number): RawImportPart {
  return parsed.parts[index] ?? parsed.parts[0] ?? {
    id: 'empty',
    name: 'Score',
    notes: [],
    staffCount: 1,
  };
}

/** Total bars in a raw part for the given time signature (used by the bar-range UI). */
export function rawPartBarCount(parsed: ParsedScore, partIndex: number, timeSignature: [number, number]): number {
  const part = partForIndex(parsed, partIndex);
  const barBeats = barBeatsFor(timeSignature);
  let maxEnd = 0;
  for (const note of part.notes) {
    maxEnd = Math.max(maxEnd, note.beat + note.duration);
  }
  for (const rest of part.rests ?? []) {
    maxEnd = Math.max(maxEnd, rest.beat + rest.duration);
  }
  return Math.max(1, Math.ceil(maxEnd / barBeats - 1e-6));
}

/** True when this part's hands should come from its staves rather than a pitch split. */
export function partUsesStaves(part: RawImportPart): boolean {
  return part.staffCount >= 2 && part.notes.some((note) => (note.staff ?? 1) >= 2);
}
