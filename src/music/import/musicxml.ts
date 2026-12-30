import type { KeySignature } from '../keySignature';
import type { ParsedScore, RawImportPart } from './model';
import {
  allDescendants,
  attr,
  baseName,
  childrenNamed,
  firstChildNamed,
  firstDescendant,
  localName,
  textOf,
  type XmlParser,
} from './musicxmlDom';
import { parsePart, type MusicXmlBudget } from './musicxmlPart';
import {
  MAX_MUSICXML_ELEMENTS,
  MAX_MUSICXML_PARTS,
  MAX_MUSICXML_TEXT_CHARS,
  MUSICXML_COMPLEXITY_MESSAGE,
  checkImportDeadline,
  type ImportParseOptions,
} from './limits';

export type { XmlParser } from './musicxmlDom';
export { keyFromFifths } from './musicxmlKeys';

/**
 * Parses a MusicXML score-partwise document into raw parts and score metadata.
 * Staff 1 is the right hand and staff 2+ the left hand; single-staff scores are
 * left for the preview's pitch split.
 */
export function parseMusicXml(
  text: string,
  fileName = 'score.musicxml',
  xmlParser?: XmlParser,
  options?: ImportParseOptions,
): ParsedScore {
  if (!xmlParser) throw new Error('MusicXML parsing is not available in this environment.');
  checkImportDeadline(options);
  if (text.length > MAX_MUSICXML_TEXT_CHARS) throw new Error(MUSICXML_COMPLEXITY_MESSAGE);

  let doc: Document;
  try {
    doc = xmlParser.parse(text);
  } catch {
    throw new Error('That file isn’t valid MusicXML.');
  }
  checkImportDeadline(options);

  const root = doc.documentElement;
  if (
    !root ||
    localName(root) === 'parsererror' ||
    doc.getElementsByTagName('parsererror').length > 0
  ) {
    throw new Error('That file isn’t valid MusicXML.');
  }
  if (localName(root) === 'score-timewise') {
    throw new Error(
      'Score-timewise MusicXML isn’t supported. Export the score as MusicXML (score-partwise) instead.',
    );
  }
  if (localName(root) !== 'score-partwise') {
    throw new Error('That XML file doesn’t look like a MusicXML score-partwise score.');
  }
  if (doc.getElementsByTagName('*').length > MAX_MUSICXML_ELEMENTS) {
    throw new Error(MUSICXML_COMPLEXITY_MESSAGE);
  }

  const title =
    textOf(firstDescendant(root, 'work-title')) ||
    textOf(firstDescendant(root, 'movement-title')) ||
    baseName(fileName);

  let composer: string | undefined;
  for (const creator of allDescendants(root, 'creator')) {
    if (attr(creator, 'type').toLowerCase() === 'composer') {
      const value = textOf(creator);
      if (value) {
        composer = value;
        break;
      }
    }
  }

  const partNames = new Map<string, string>();
  const partList = firstChildNamed(root, 'part-list');
  if (partList) {
    for (const scorePart of childrenNamed(partList, 'score-part')) {
      const id = attr(scorePart, 'id');
      if (!id) continue;
      const name = textOf(firstChildNamed(scorePart, 'part-name')) || id;
      partNames.set(id, name);
    }
  }

  const parts: RawImportPart[] = [];
  const warnings: string[] = [];
  let scoreKey: string | undefined;
  let scoreKeySignature: KeySignature | undefined;
  let scoreTime: [number, number] | undefined;
  let scoreTempo: number | undefined;

  const partElements = childrenNamed(root, 'part');
  if (partElements.length === 0) throw new Error('That MusicXML score has no parts.');
  if (partElements.length > MAX_MUSICXML_PARTS) throw new Error(MUSICXML_COMPLEXITY_MESSAGE);

  const budget: MusicXmlBudget = { notes: 0, measures: 0 };
  partElements.forEach((partEl, index) => {
    checkImportDeadline(options);
    const id = attr(partEl, 'id') || `P${index + 1}`;
    const name = partNames.get(id) || `Part ${index + 1}`;
    const result = parsePart(partEl, `P${index + 1}`, name, budget, options);
    parts.push(result.part);
    if (scoreKey === undefined && result.key) scoreKey = result.key;
    if (scoreKeySignature === undefined && result.keySignature) scoreKeySignature = result.keySignature;
    if (scoreTime === undefined && result.timeSignature) scoreTime = result.timeSignature;
    if (scoreTempo === undefined && result.tempo !== undefined) scoreTempo = result.tempo;
    for (const warning of result.warnings) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }
  });

  if (!parts.some((part) => part.notes.length > 0)) {
    throw new Error('This MusicXML score doesn’t contain any playable pitched notes.');
  }

  let suggestedPartIndex = parts.findIndex(
    (part) =>
      part.notes.length > 0 &&
      part.staffCount >= 2 &&
      /piano|keyboard|klavier|pianoforte/i.test(part.name),
  );
  if (suggestedPartIndex < 0) {
    suggestedPartIndex = parts.findIndex(
      (part) => part.notes.length > 0 && /piano|keyboard|klavier|pianoforte/i.test(part.name),
    );
  }
  if (suggestedPartIndex < 0) {
    suggestedPartIndex = parts.findIndex((part) => part.notes.length > 0 && part.staffCount >= 2);
  }
  if (suggestedPartIndex < 0) {
    suggestedPartIndex = parts.findIndex((part) => part.notes.length > 0);
  }
  if (suggestedPartIndex < 0) suggestedPartIndex = 0;

  return {
    format: 'musicxml',
    title,
    ...(composer !== undefined ? { composer } : {}),
    key: scoreKey ?? 'C major',
    ...(scoreKeySignature !== undefined ? { keySignature: scoreKeySignature } : {}),
    timeSignature: scoreTime ?? [4, 4],
    tempo: scoreTempo ?? 80,
    parts,
    suggestedPartIndex,
    warnings,
  };
}
