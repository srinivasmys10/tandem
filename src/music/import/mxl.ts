import { strFromU8, unzipSync } from 'fflate';
import type { ParsedScore } from './model';
import {
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  MAX_MXL_CONTAINER_BYTES,
  MAX_MXL_SCORE_BYTES,
  MXL_SCORE_TOO_LARGE_MESSAGE,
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

/** Extracts one selected entry with an uncompressed-size cap. */
function extractEntry(
  bytes: Uint8Array,
  info: ZipEntryInfo,
  maxBytes: number,
  tooLargeMessage: string,
): Uint8Array | undefined {
  if (entrySize(info) > maxBytes) throw new Error(tooLargeMessage);
  let tooLarge = false;
  let extracted: Record<string, Uint8Array>;
  try {
    extracted = unzipSync(bytes, {
      filter: (file) => {
        if (file.name !== info.name) return false;
        if (entrySize(file) > maxBytes) {
          tooLarge = true;
          return false;
        }
        return true;
      },
    });
  } catch {
    throw archiveError();
  }
  if (tooLarge) throw new Error(tooLargeMessage);
  const data = extracted[info.name];
  if (!data) return undefined;
  if (data.length > maxBytes) throw new Error(tooLargeMessage);
  return data;
}

function containerRootPath(text: string, xmlParser: XmlParser): string | undefined {
  try {
    const doc = xmlParser.parseFromString(text, 'application/xml');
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
): ParsedScore {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (bytes.length > MAX_IMPORT_FILE_BYTES) throw new Error(IMPORT_FILE_TOO_LARGE_MESSAGE);

  const parser: XmlParser | undefined =
    xmlParser ??
    (typeof DOMParser !== 'undefined' ? (new DOMParser() as unknown as XmlParser) : undefined);
  if (!parser) throw new Error('MusicXML parsing is not available in this environment.');

  const entries = listEntries(bytes);
  const containerInfo = entries.find((entry) => entry.normalised === 'meta-inf/container.xml');
  let rootPath: string | undefined;
  if (containerInfo) {
    const containerBytes = extractEntry(
      bytes,
      containerInfo,
      MAX_MXL_CONTAINER_BYTES,
      'That .mxl archive has an oversized container file.',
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
  return parseMusicXml(text, chosen.name || fileName, parser);
}
