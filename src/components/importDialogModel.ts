import { midiToSpelledName } from '../music/pitch';
import {
  DEFAULT_MAX_NOTES_PER_HAND,
  DEFAULT_SPLIT_MIDI,
  clampImportTempo,
  defaultBarRange,
  partBarCount,
  type ParsedScore,
} from '../music/import';
import type { ImportFormSnapshot } from '../music/import/formState';

export interface PendingImport {
  /** Unique per opened preview so the dialog remounts with fresh local state. */
  requestId: number;
  parsed: ParsedScore;
  fileName: string;
  replaceId?: string;
}

export const NUMERATORS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
export const DENOMINATORS = [2, 4, 8, 16];

function splitOptions(): number[] {
  const options: number[] = [];
  for (let midi = 36; midi <= 84; midi += 1) options.push(midi);
  return options;
}

export const SPLIT_OPTIONS = splitOptions();
export const SPLIT_OPTION_LABELS = new Map(
  SPLIT_OPTIONS.map((midi) => [midi, `${midiToSpelledName(midi)} (${midi})`]),
);

export function initialTitle(parsed: ParsedScore, fileName: string): string {
  const parsedTitle = parsed.title.trim();
  if (parsedTitle) return parsedTitle;
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
  return base || 'Imported score';
}

export function initialImportForm(parsed: ParsedScore, fileName: string): ImportFormSnapshot {
  const bars = partBarCount(parsed, parsed.suggestedPartIndex, parsed.timeSignature);
  return {
    title: initialTitle(parsed, fileName),
    composer: parsed.composer ?? '',
    tempo: String(clampImportTempo(parsed.tempo)),
    keyName: parsed.key,
    numerator: parsed.timeSignature[0],
    denominator: parsed.timeSignature[1],
    partIndex: parsed.suggestedPartIndex,
    splitMidi: DEFAULT_SPLIT_MIDI,
    maxNotesPerHand: DEFAULT_MAX_NOTES_PER_HAND,
    fromBar: 0,
    toBar: defaultBarRange(bars).toBar,
  };
}

export function optionsWithCurrent(values: readonly number[], current: number): number[] {
  return values.includes(current) ? [...values] : [...values, current].sort((a, b) => a - b);
}

export function isValidTimeSignature(numerator: number, denominator: number): boolean {
  return (
    Number.isInteger(numerator) &&
    numerator >= 1 &&
    Number.isInteger(denominator) &&
    denominator >= 2
  );
}

export function importSaveError(input: {
  saveError: string;
  titleValid: boolean;
  keyValid: boolean;
  tempoValid: boolean;
  timeSignatureValid: boolean;
}): string | null {
  if (input.saveError) return input.saveError;
  if (!input.titleValid) return 'Give the score a title before saving.';
  if (!input.keyValid) return 'Enter a key (for example C major).';
  if (!input.tempoValid) return 'Enter a tempo between 30 and 208 BPM.';
  if (!input.timeSignatureValid) return 'Choose a valid time signature.';
  return null;
}
