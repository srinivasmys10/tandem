import { parseExercise, type Exercise, type Hand } from '../exercises';
import type { TieKind } from '../engraving';
import { keySignatureFromName, type KeySignature } from '../keySignature';
import { midiToPitchString, spelledToPitchString } from '../pitch';
import { barBeatsFor, type ImportFormat, type ParsedScore, type SimplifiedScore } from './model';

/** Compact shape written to tandem.imports.v1; parseExercise() expands it. */
export interface ImportRawNote {
  hand: Hand;
  pitch: string;
  beat: number;
  duration: number;
  tie?: TieKind;
  finger?: number;
}

export interface ImportRawRest {
  hand: Hand | 'both';
  beat: number;
  duration: number;
}

export interface ImportRawExercise {
  id: string;
  track: 'import';
  unit: 0;
  order: 0;
  title: string;
  subtitle: string;
  key: string;
  keySignature?: KeySignature;
  timeSignature: [number, number];
  baseBpm: number;
  source: string;
  composer?: string;
  tip: string;
  notes: ImportRawNote[];
  rests?: ImportRawRest[];
}

export const MIN_IMPORT_TEMPO = 30;
export const MAX_IMPORT_TEMPO = 208;
export const DEFAULT_SPLIT_MIDI = 60; // C4
export const DEFAULT_MAX_NOTES_PER_HAND = 2;
export const DEFAULT_EXCERPT_BARS = 16;

export function clampImportTempo(bpm: number): number {
  if (!Number.isFinite(bpm)) return 80;
  return Math.max(MIN_IMPORT_TEMPO, Math.min(MAX_IMPORT_TEMPO, Math.round(bpm)));
}

export function newImportId(now: number = Date.now()): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 6)
      : Math.random().toString(36).slice(2, 8);
  return `import-${now.toString(36)}-${random}`;
}

export interface ImportMeta {
  id: string;
  title: string;
  composer?: string;
  key: string;
  timeSignature: [number, number];
  tempo: number;
  /** Original file name, shown as the source credit. */
  fileName: string;
}

export function formatLabel(format: ImportFormat): string {
  return format === 'midi' ? 'MIDI' : 'MusicXML';
}

/** Builds the compact, validated exercise JSON stored for an imported score. */
export function buildImportRaw(
  parsed: ParsedScore,
  simplified: SimplifiedScore,
  meta: ImportMeta,
): ImportRawExercise {
  const label = formatLabel(parsed.format);
  const title = meta.title.trim() || parsed.title.trim() || 'Imported score';
  const key = meta.key.trim() || parsed.key.trim() || 'C major';
  const keySignature =
    keySignatureFromName(key) ?? parsed.keySignature ?? { fifths: 0, mode: 'major' as const };
  const preferFlats = keySignature.fifths < 0;
  const composer = meta.composer?.trim();
  const bars = simplified.barCount;
  const subtitleParts = [`${label} import`, `${bars} ${bars === 1 ? 'bar' : 'bars'}`];
  if (simplified.partName) subtitleParts.push(simplified.partName);
  const rests = simplified.rests ?? [];
  const raw: ImportRawExercise = {
    id: meta.id,
    track: 'import',
    unit: 0,
    order: 0,
    title,
    subtitle: subtitleParts.join(' · '),
    key,
    keySignature,
    timeSignature: meta.timeSignature,
    baseBpm: clampImportTempo(meta.tempo),
    source: meta.fileName.trim() ? `Imported ${label} · ${meta.fileName.trim()}` : `Imported ${label}`,
    ...(composer ? { composer } : {}),
    tip: 'Imported from your own file. Slow it down, let the score wait for you, and take one hand at a time if needed.',
    notes: simplified.notes.map((note) => ({
      hand: note.hand,
      pitch:
        note.letter !== undefined && note.accidental !== undefined && note.octave !== undefined
          ? spelledToPitchString(note.letter, note.accidental, note.octave)
          : midiToPitchString(note.midi, preferFlats),
      beat: note.beat,
      duration: note.duration,
      ...(note.tie !== undefined ? { tie: note.tie } : {}),
      ...(note.finger !== undefined ? { finger: note.finger } : {}),
    })),
    ...(rests.length > 0
      ? {
          rests: rests.map((rest) => ({
            hand: rest.hand,
            beat: rest.beat,
            duration: rest.duration,
          })),
        }
      : {}),
  };
  // Validate up front so a bad preview can never reach storage.
  parseExercise(raw);
  return raw;
}

export function rawToExercise(raw: ImportRawExercise): Exercise {
  return parseExercise(raw);
}

/** Total bars a parsed part covers at the preview's time signature. */
export function partBarCount(parsed: ParsedScore, partIndex: number, timeSignature: [number, number]): number {
  const part = parsed.parts[partIndex] ?? parsed.parts[0];
  if (!part) return 1;
  const barBeats = barBeatsFor(timeSignature);
  let maxEnd = 0;
  for (const note of part.notes) maxEnd = Math.max(maxEnd, note.beat + note.duration);
  for (const rest of part.rests ?? []) maxEnd = Math.max(maxEnd, rest.beat + rest.duration);
  return Math.max(1, Math.ceil(maxEnd / barBeats - 1e-6));
}

/** Default bar range for the preview: the first 16 bars, so long scores stay practise-size. */
export function defaultBarRange(totalBars: number): { fromBar: number; toBar: number } {
  return { fromBar: 0, toBar: Math.min(Math.max(1, totalBars), DEFAULT_EXCERPT_BARS) - 1 };
}
