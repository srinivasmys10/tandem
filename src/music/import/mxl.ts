import { Unzip, UnzipInflate, strFromU8, unzipSync } from 'fflate';
import type { ParsedScore } from './model';
import {
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  MAX_MXL_CONTAINER_BYTES,
  MAX_MXL_SCORE_BYTES,
  MXL_SCORE_TOO_LARGE_MESSAGE,
  checkImportDeadline,
  type ImportParseOptions,
} from './limits';
import { parseMusicXml, type XmlParser } from './musicxml';

function localName(node: Node): string {
  const element = node as Element;
  const raw = element.localName || element.nodeName || '';
  const colon = raw.indexOf(':');
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

function findElements(node: Node, name: string, result: Element[] = []): Element[] {
  const list = node.childNodes;
  for (let i = 0; i < list.length; i += 1) {
    const child = list.item(i);
    if (!child) continue;
    if (child.nodeType === 1) {
      const element = child as Element;
      if (localName(element) === name) result.push(element);
      findElements(element, name, result);
    } else {
      findElements(child, name, result);
    }
  }
  return result;
}

function normalisePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
}

interface ZipEntryInfo {
  name: string;
  normalised: string;
  size: number;
  originalSize: number;
}

function entrySize(info: Pick<ZipEntryInfo, 'size' | 'originalSize'>): number {
  return Math.max(info.size, info.originalSize);
}

function archiveError(): Error {
  return new Error('That .mxl file isn’t a valid compressed MusicXML archive.');
}

/** Lists central-directory metadata without decompressing any entry. */
function listEntries(bytes: Uint8Array): ZipEntryInfo[] {
  const entries: ZipEntryInfo[] = [];
  try {
    unzipSync(bytes, {
      filter: (file) => {
        entries.push({
          name: file.name,
          normalised: normalisePath(file.name),
          size: file.size,
          originalSize: file.originalSize,
        });
        return false;
      },
    });
  } catch {
    throw archiveError();
  }
  return entries;
}

/** Extracts one selected entry, counting decompressed bytes as they stream out. */
function extractEntry(
  bytes: Uint8Array,
  info: ZipEntryInfo,
  maxBytes: number,
  tooLargeMessage: string,
  options?: ImportParseOptions,
): Uint8Array | undefined {
  if (entrySize(info) > maxBytes) throw new Error(tooLargeMessage);

  const chunks: Uint8Array[] = [];
  let total = 0;
  let tooLarge = false;
  let finished = false;
  let fileError: unknown;
  const unzip = new Unzip((file) => {
    if (file.name !== info.name) return;
    file.ondata = (error, chunk, final) => {
      if (error) {
        fileError = error;
        return;
      }
      if (chunk && chunk.length > 0) {
        total += chunk.length;
        if (total > maxBytes) {
          tooLarge = true;
          file.terminate();
          return;
        }
        chunks.push(chunk.slice());
      }
      if (final) finished = true;
    };
    file.start();
  });
  unzip.register(UnzipInflate);

  // Push small chunks so a highly compressible or forged stream cannot expand
  // past the cap before the output counter can stop reading it.
  const CHUNK_SIZE = 512;
  for (let offset = 0; offset < bytes.length; offset += CHUNK_SIZE) {
    if (tooLarge || finished || fileError) break;
    checkImportDeadline(options);
    try {
      unzip.push(
        bytes.subarray(offset, Math.min(bytes.length, offset + CHUNK_SIZE)),
        offset + CHUNK_SIZE >= bytes.length,
      );
    } catch {
      throw archiveError();
    }
  }
  if (tooLarge) throw new Error(tooLargeMessage);
  if (fileError) throw archiveError();
  if (!finished) throw archiveError();

  const data = new Uint8Array(total);
  let cursor = 0;
  for (const chunk of chunks) {
    data.set(chunk, cursor);
    cursor += chunk.length;
  }
  return data.length > 0 ? data : undefined;
}

function containerRootPath(text: string, xmlParser: XmlParser): string | undefined {
  try {
    const doc = xmlParser.parse(text);
    const rootfiles = findElements(doc.documentElement, 'rootfile');
    for (const rootfile of rootfiles) {
      const fullPath = rootfile.getAttribute('full-path');
      if (fullPath && fullPath.trim() !== '') return fullPath.trim();
    }
  } catch {
    // Fall through to the extension-based guess below.
  }
  return undefined;
}

/**
 * Extracts and parses the MusicXML root document from a compressed `.mxl`
 * archive (a ZIP with META-INF/container.xml pointing at the score). Only the
 * container and chosen score are decompressed, each under a size cap.
 */
export function parseMxl(
  data: Uint8Array | ArrayBuffer,
  fileName = 'score.mxl',
  xmlParser?: XmlParser,
  options?: ImportParseOptions,
): ParsedScore {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > MAX_IMPORT_FILE_BYTES) throw new Error(IMPORT_FILE_TOO_LARGE_MESSAGE);

  if (!xmlParser) throw new Error('MusicXML parsing is not available in this environment.');
  const parser = xmlParser;
  checkImportDeadline(options);

  const entries = listEntries(bytes);
  checkImportDeadline(options);
  const containerInfo = entries.find((entry) => entry.normalised === 'meta-inf/container.xml');
  let rootPath: string | undefined;
  if (containerInfo) {
    const containerBytes = extractEntry(
      bytes,
      containerInfo,
      MAX_MXL_CONTAINER_BYTES,
      'That .mxl archive has an oversized container file.',
      options,
    );
    if (containerBytes) {
      try {
        rootPath = containerRootPath(strFromU8(containerBytes), parser);
      } catch {
        // Fall through to the extension-based guess below.
      }
    }
  }

  let chosen: ZipEntryInfo | undefined;
  if (rootPath) {
    const normalisedRoot = normalisePath(rootPath);
    chosen = entries.find((entry) => entry.normalised === normalisedRoot);
  }
  if (!chosen) {
    // Some exporters omit container.xml; prefer the first .musicxml, then .xml
    // outside META-INF — still only extracting one chosen entry.
    const candidates = entries.filter((entry) => !entry.normalised.startsWith('meta-inf/'));
    const musicXml = candidates.find((entry) => /\.musicxml$/i.test(entry.name));
    const xml = candidates.find((entry) => /\.xml$/i.test(entry.name));
    chosen = musicXml ?? xml;
  }
  if (!chosen) {
    throw new Error('That .mxl archive doesn’t contain a MusicXML score.');
  }

  const scoreBytes = extractEntry(
    bytes,
    chosen,
    MAX_MXL_SCORE_BYTES,
    MXL_SCORE_TOO_LARGE_MESSAGE,
    options,
  );
  if (!scoreBytes) {
    throw new Error('That .mxl archive doesn’t contain a MusicXML score.');
  }

  let text: string;
  try {
    text = strFromU8(scoreBytes);
  } catch {
    throw new Error('Couldn’t read the MusicXML score inside that .mxl archive.');
  }
  return parseMusicXml(text, chosen.name || fileName, parser, options);
}
