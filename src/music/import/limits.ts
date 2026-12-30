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
