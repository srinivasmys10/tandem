/** Shared import safety limits, enforced before reading/decompressing files. */

export const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const IMPORT_FILE_TOO_LARGE_MESSAGE =
  'That score file is too large (10 MB maximum). Choose a smaller file.';

export const MAX_MXL_CONTAINER_BYTES = 512 * 1024;
export const MAX_MXL_SCORE_BYTES = 20 * 1024 * 1024;
export const MXL_SCORE_TOO_LARGE_MESSAGE =
  'The MusicXML score inside that .mxl archive is too large to open safely.';

/** Upper bound on playable notes in one MIDI file, checked while parsing. */
export const MAX_MIDI_NOTES = 200_000;
export const MIDI_NOTE_LIMIT_MESSAGE =
  'That MIDI file has too many notes to open safely. Choose a shorter piece.';

/** MusicXML is much heavier per note than MIDI, so its structural caps are tighter. */
export const MAX_MUSICXML_NOTES = 50_000;
export const MUSICXML_NOTE_LIMIT_MESSAGE =
  'That MusicXML score has too many notes to open safely. Choose a shorter piece.';
export const MAX_MUSICXML_PARTS = 64;
export const MAX_MUSICXML_MEASURES = 20_000;
export const MAX_MUSICXML_ELEMENTS = 1_000_000;
export const MAX_MUSICXML_TEXT_CHARS = MAX_MXL_SCORE_BYTES;
export const MUSICXML_COMPLEXITY_MESSAGE =
  'That MusicXML score is too large or complex to open safely. Choose a shorter piece.';

/** Maximum time an import may spend parsing (worker timeout and fallback budget). */
export const IMPORT_TIMEOUT_MS = 30_000;
export const IMPORT_TIMEOUT_MESSAGE =
  'Reading that score took too long. Try a smaller file or reload the page.';

export interface ImportParseOptions {
  /** Optional `performance.now()` deadline used by the Worker-less fallback. */
  deadline?: number;
}

export function checkImportDeadline(options?: ImportParseOptions): void {
  if (options?.deadline !== undefined && performance.now() >= options.deadline) {
    throw new Error(IMPORT_TIMEOUT_MESSAGE);
  }
}
