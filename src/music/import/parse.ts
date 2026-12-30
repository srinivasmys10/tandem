import {
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  type ImportParseOptions,
} from './limits';
import { parseMidi } from './midi';
import { parseMxl } from './mxl';
import type { ParsedScore } from './model';
import { parseMusicXml, type XmlParser } from './musicxml';

export const ACCEPTED_IMPORT_EXTENSIONS = ['.musicxml', '.xml', '.mxl', '.mid', '.midi'] as const;
export const IMPORT_FILE_ACCEPT = ACCEPTED_IMPORT_EXTENSIONS.join(',');

export type ImportKind = 'musicxml' | 'mxl' | 'midi';

export function importKindForFile(fileName: string): ImportKind | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mxl')) return 'mxl';
  if (lower.endsWith('.mid') || lower.endsWith('.midi')) return 'midi';
  if (lower.endsWith('.musicxml') || lower.endsWith('.xml')) return 'musicxml';
  return null;
}

export function isAcceptedImportFile(fileName: string): boolean {
  return importKindForFile(fileName) !== null;
}

function decodeXml(bytes: Uint8Array): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  // Strip a UTF-8 BOM if present before handing the text to DOMParser.
  const body =
    bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? bytes.subarray(3)
      : bytes;
  return new TextDecoder('utf-8').decode(body);
}

/** Parses an uploaded MusicXML, compressed MXL or MIDI file into the raw model. */
export function parseImportFile(
  fileName: string,
  data: ArrayBuffer | Uint8Array,
  xmlParser?: XmlParser,
  options?: ImportParseOptions,
): ParsedScore {
  const kind = importKindForFile(fileName);
  if (!kind) {
    throw new Error('Choose a MusicXML (.musicxml, .xml, .mxl) or MIDI (.mid, .midi) file.');
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length === 0) throw new Error('That file is empty.');
  if (bytes.length > MAX_IMPORT_FILE_BYTES) throw new Error(IMPORT_FILE_TOO_LARGE_MESSAGE);

  if (kind === 'midi') return parseMidi(bytes, fileName, options);
  if (kind === 'mxl') return parseMxl(bytes, fileName, xmlParser, options);
  return parseMusicXml(decodeXml(bytes), fileName, xmlParser, options);
}
