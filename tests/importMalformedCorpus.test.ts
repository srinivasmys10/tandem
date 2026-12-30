import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  IMPORT_TIMEOUT_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  MAX_MIDI_NOTES,
  MAX_MUSICXML_ELEMENTS,
  MAX_MUSICXML_MEASURES,
  MAX_MUSICXML_PARTS,
  MIDI_NOTE_LIMIT_MESSAGE,
  MUSICXML_COMPLEXITY_MESSAGE,
  MXL_SCORE_TOO_LARGE_MESSAGE,
  parseImportFile,
  type ImportParseOptions,
  type ParsedScore,
  type XmlParser,
} from '../src/music/import';
import { createStrictXmlParser } from '../src/music/import/xmldomParser';

// Same strict XML parser the import worker and main-thread fallback use.
const parser = createStrictXmlParser();

function fixture(name: string): Uint8Array {
  return new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
}

/**
 * Known user-facing import failures. Anything else escaping parseImportFile
 * means a malformed input produced an internal exception rather than a
 * controlled validation error.
 */
const CONTROLLED_ERROR_MESSAGES = new Set<string>([
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  MXL_SCORE_TOO_LARGE_MESSAGE,
  MIDI_NOTE_LIMIT_MESSAGE,
  MUSICXML_COMPLEXITY_MESSAGE,
  IMPORT_TIMEOUT_MESSAGE,
  'Choose a MusicXML (.musicxml, .xml, .mxl) or MIDI (.mid, .midi) file.',
  'That file is empty.',
  'That MIDI file is truncated.',
  'That MIDI file has a damaged variable-length value.',
  'That MIDI file uses running status without a previous status byte.',
  'That MIDI file is truncated in the middle of a track.',
  'That file is too small to be a MIDI file.',
  'That file isn’t a Standard MIDI File.',
  'That MIDI file has a damaged header.',
  'Only MIDI format 0 and format 1 files are supported.',
  'SMPTE-timed MIDI files aren’t supported.',
  'That MIDI file has no ticks-per-beat resolution.',
  'That MIDI file has no tracks.',
  'This MIDI file doesn’t contain any playable notes.',
  'MusicXML parsing is not available in this environment.',
  'That file isn’t valid MusicXML.',
  'Score-timewise MusicXML isn’t supported. Export the score as MusicXML (score-partwise) instead.',
  'That XML file doesn’t look like a MusicXML score-partwise score.',
  'That MusicXML score has no parts.',
  'This MusicXML score doesn’t contain any playable pitched notes.',
  'That .mxl file isn’t a valid compressed MusicXML archive.',
  'That .mxl archive has an oversized container file.',
  'That .mxl archive doesn’t contain a MusicXML score.',
  'Couldn’t read the MusicXML score inside that .mxl archive.',
]);

function assertScoreShape(score: ParsedScore, fileName: string): void {
  expect(score.format, fileName).toMatch(/^(musicxml|midi)$/);
  expect(typeof score.title, fileName).toBe('string');
  expect(score.title.length, fileName).toBeGreaterThan(0);
  expect(Number.isFinite(score.tempo), fileName).toBe(true);
  expect(score.tempo, fileName).toBeGreaterThan(0);
  expect(score.timeSignature, fileName).toHaveLength(2);
  expect(score.timeSignature[0], fileName).toBeGreaterThan(0);
  expect(score.timeSignature[1], fileName).toBeGreaterThan(0);
  expect(score.parts.length, fileName).toBeGreaterThan(0);
  expect(score.suggestedPartIndex, fileName).toBeGreaterThanOrEqual(0);
  expect(score.suggestedPartIndex, fileName).toBeLessThan(score.parts.length);

  let noteCount = 0;
  for (const part of score.parts) {
    expect(part.notes.length + (part.rests?.length ?? 0), fileName).toBeGreaterThanOrEqual(0);
    expect(part.staffCount, fileName).toBeGreaterThanOrEqual(1);
    for (const note of part.notes) {
      noteCount += 1;
      expect(Number.isFinite(note.midi), fileName).toBe(true);
      expect(Number.isFinite(note.beat), fileName).toBe(true);
      expect(note.beat, fileName).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(note.duration), fileName).toBe(true);
      expect(note.duration, fileName).toBeGreaterThan(0);
      expect(note.staff, fileName).toBeGreaterThanOrEqual(1);
    }
    for (const rest of part.rests ?? []) {
      expect(Number.isFinite(rest.beat), fileName).toBe(true);
      expect(rest.beat, fileName).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(rest.duration), fileName).toBe(true);
      expect(rest.duration, fileName).toBeGreaterThan(0);
    }
  }
  expect(noteCount, fileName).toBeGreaterThan(0);
}

function assertControlledParse(
  fileName: string,
  bytes: Uint8Array,
  options?: ImportParseOptions,
): { ok: boolean; message?: string } {
  let score: ParsedScore | undefined;
  let thrown: unknown;
  try {
    score = parseImportFile(fileName, bytes, parser, options);
  } catch (error) {
    thrown = error;
  }

  if (score) {
    assertScoreShape(score, fileName);
    return { ok: true };
  }

  expect(thrown, fileName).toBeInstanceOf(Error);
  const error = thrown as Error;
  // TypeError/RangeError/SyntaxError/etc. are internal failures; only plain
  // Error instances with user-facing messages are acceptable import failures.
  expect(Object.getPrototypeOf(error), `${fileName}: ${error.message}`).toBe(Error.prototype);
  expect(error.name, `${fileName}: ${error.message}`).toBe('Error');
  expect(
    CONTROLLED_ERROR_MESSAGES.has(error.message),
    `${fileName}: unexpected error message: ${error.message}`,
  ).toBe(true);
  // A timeout on these tiny fixtures means a mutation hit a stalled loop
  // rather than a fast validation path.
  expect(error.message, fileName).not.toBe(IMPORT_TIMEOUT_MESSAGE);
  return { ok: false, message: error.message };
}

function assertCorpusOutcomes(outcomes: Array<{ ok: boolean; message?: string }>): void {
  const errors = new Set<string>();
  for (const outcome of outcomes) {
    if (!outcome.ok && outcome.message) errors.add(outcome.message);
  }
  expect(errors.size).toBeGreaterThan(0);
}

/** Small deterministic PRNG (mulberry32) so the corpus never varies run to run. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function randomInt(rng: () => number, maxExclusive: number): number {
  return Math.floor(rng() * maxExclusive);
}

function uniqueSorted(values: number[]): number[] {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}

function asciiOffsets(bytes: Uint8Array, text: string): number[] {
  const needle = Array.from(text, (character) => character.charCodeAt(0));
  const offsets: number[] = [];
  for (let start = 0; start <= bytes.length - needle.length; start += 1) {
    let match = true;
    for (let index = 0; index < needle.length; index += 1) {
      if (bytes[start + index] !== needle[index]) {
        match = false;
        break;
      }
    }
    if (match) offsets.push(start);
  }
  return offsets;
}

function withNeighbours(offsets: number[], length: number, radius = 1): number[] {
  const positions: number[] = [];
  for (const offset of offsets) {
    for (let delta = -radius; delta <= radius; delta += 1) {
      const position = offset + delta;
      if (position >= 0 && position < length) positions.push(position);
    }
  }
  return uniqueSorted(positions);
}

function sampleCuts(length: number, boundaries: number[], rng: () => number, randomCount: number): number[] {
  const cuts = new Set<number>([0, 1, 2, 3, length - 1, length]);
  for (const boundary of boundaries) {
    for (let delta = -2; delta <= 2; delta += 1) {
      const cut = boundary + delta;
      if (cut >= 0 && cut <= length) cuts.add(cut);
    }
  }
  for (let index = 0; index < randomCount; index += 1) cuts.add(randomInt(rng, length + 1));
  return uniqueSorted(Array.from(cuts));
}

const EDGE_BYTES = [0x00, 0x01, 0x09, 0x0a, 0x0d, 0x20, 0x26, 0x3c, 0x3e, 0x7f, 0x80, 0xfe, 0xff];

function mutateCase(
  bytes: Uint8Array,
  rng: () => number,
  variant: number,
  position: number,
): Uint8Array {
  const copy = bytes.slice();
  const mode = variant % 5;
  if (mode === 0) {
    copy[position] = EDGE_BYTES[variant % EDGE_BYTES.length];
  } else if (mode === 1) {
    copy[position] ^= 1 << (variant % 8);
  } else if (mode === 2) {
    const run = Math.min(1 + (variant % 8), copy.length - position);
    const value = EDGE_BYTES[(variant + 3) % EDGE_BYTES.length];
    copy.fill(value, position, position + run);
  } else if (mode === 3) {
    const run = Math.min(1 + (variant % 6), copy.length - position);
    for (let index = 0; index < run; index += 1) {
      copy[position + index] = randomInt(rng, 256);
    }
  } else {
    // Delete or duplicate a short run so lengths and offsets move across boundaries.
    const run = Math.min(1 + (variant % 8), copy.length - position);
    if (variant % 2 === 0) {
      return Uint8Array.from([...copy.subarray(0, position), ...copy.subarray(position + run)]);
    }
    return Uint8Array.from([
      ...copy.subarray(0, position),
      ...copy.subarray(position, position + run),
      ...copy.subarray(position),
    ]);
  }
  return copy;
}

interface CorpusCase {
  label: string;
  bytes: Uint8Array;
}

function malformedCorpus(
  bytes: Uint8Array,
  seed: number,
  cuts: number[],
  boundaryPositions: number[],
  randomMutations: number,
): CorpusCase[] {
  const rng = createRng(seed);
  const cases: CorpusCase[] = [];

  for (const cut of cuts) {
    cases.push({ label: `truncated@${cut}`, bytes: bytes.slice(0, cut) });
  }
  for (let index = 0; index < boundaryPositions.length; index += 1) {
    const position = boundaryPositions[index];
    cases.push({
      label: `boundary-mutation@${position}`,
      bytes: mutateCase(bytes, rng, index, position),
    });
  }
  for (let index = 0; index < randomMutations; index += 1) {
    const position = randomInt(rng, bytes.length);
    cases.push({
      label: `random-mutation#${index}@${position}`,
      bytes: mutateCase(bytes, rng, index + boundaryPositions.length, position),
    });
  }
  return cases;
}

function midiCorpus(bytes: Uint8Array, seed: number): CorpusCase[] {
  const markers = asciiOffsets(bytes, 'MThd').concat(asciiOffsets(bytes, 'MTrk'));
  const boundaries = withNeighbours([0, 4, 8, 14, ...markers], bytes.length, 2);
  // MIDI fixtures are small enough to truncate at every single byte boundary.
  const everyCut = Array.from({ length: bytes.length }, (_, index) => index);
  const boundaryPositions = uniqueSorted([
    ...boundaries,
    ...Array.from({ length: 32 }, () => randomInt(createRng(seed), bytes.length)),
  ]).slice(0, 48);
  return malformedCorpus(bytes, seed, uniqueSorted([...everyCut, bytes.length]), boundaryPositions, 24);
}

function musicXmlCorpus(bytes: Uint8Array, seed: number): CorpusCase[] {
  const rng = createRng(seed);
  const markers = [
    '<?xml',
    '<!DOCTYPE',
    '<score-partwise',
    '<part-list',
    '<part ',
    '<measure',
    '<attributes',
    '<note',
    '<pitch',
    '<duration',
    '<barline',
    '</score-partwise>',
  ];
  const markerOffsets = markers.flatMap((marker) => asciiOffsets(bytes, marker));
  const cuts = sampleCuts(
    bytes.length,
    [0, ...markerOffsets, bytes.length],
    rng,
    24,
  );
  const positions = withNeighbours(
    markerOffsets.length > 0 ? markerOffsets : [0, 1, bytes.length - 1],
    bytes.length,
    1,
  );
  // Keep boundary coverage focused and deterministic while still spanning the document.
  const stride = Math.max(1, Math.ceil(positions.length / 48));
  const boundaryPositions = positions.filter((_, index) => index % stride === 0).slice(0, 64);
  return malformedCorpus(bytes, seed + 101, cuts, boundaryPositions, 36);
}

function mxlCorpus(bytes: Uint8Array, seed: number): CorpusCase[] {
  const rng = createRng(seed);
  const signatures = ['PK\u0003\u0004', 'PK\u0001\u0002', 'PK\u0005\u0006'];
  const markerOffsets = signatures.flatMap((signature) => asciiOffsets(bytes, signature));
  const cuts = sampleCuts(bytes.length, [0, ...markerOffsets, bytes.length], rng, 32);
  const positions = withNeighbours(markerOffsets.length > 0 ? markerOffsets : [0, 1], bytes.length, 3);
  const boundaryPositions = positions.slice(0, 64);
  return malformedCorpus(bytes, seed + 202, cuts, boundaryPositions, 48);
}

describe('deterministic malformed-input parser sweep', () => {
  it('keeps valid fixtures as a clean baseline', () => {
    for (const [fileName, format] of [
      ['format0.mid', 'midi'],
      ['format1.mid', 'midi'],
      ['two-staff.musicxml', 'musicxml'],
      ['single-staff.musicxml', 'musicxml'],
      ['two-staff.mxl', 'musicxml'],
    ] as const) {
      const parsed = parseImportFile(fileName, fixture(fileName), parser);
      expect(parsed.format, fileName).toBe(format);
      assertScoreShape(parsed, fileName);
    }
  });

  it('returns a score or a controlled user-facing error for malformed MIDI files', () => {
    const cases = [
      ...midiCorpus(fixture('format0.mid'), 0x51a7_0001).map((entry) => ({
        fileName: 'format0.mid',
        ...entry,
      })),
      ...midiCorpus(fixture('format1.mid'), 0x51a7_0002).map((entry) => ({
        fileName: 'format1.mid',
        ...entry,
      })),
    ];
    expect(cases.length).toBeGreaterThan(100);
    const outcomes = cases.map((entry) =>
      assertControlledParse(
        `${entry.fileName}#${entry.label}`,
        entry.bytes,
        { deadline: performance.now() + 2_000 },
      ),
    );
    assertCorpusOutcomes(outcomes);
  });

  it('returns a score or a controlled user-facing error for malformed MusicXML files', () => {
    const cases = [
      ...musicXmlCorpus(fixture('two-staff.musicxml'), 0x51a7_0003).map((entry) => ({
        fileName: 'two-staff.musicxml',
        ...entry,
      })),
      ...musicXmlCorpus(fixture('single-staff.musicxml'), 0x51a7_0004).map((entry) => ({
        fileName: 'single-staff.musicxml',
        ...entry,
      })),
    ];
    expect(cases.length).toBeGreaterThan(100);
    const outcomes = cases.map((entry) =>
      assertControlledParse(
        `${entry.fileName}#${entry.label}`,
        entry.bytes,
        { deadline: performance.now() + 2_000 },
      ),
    );
    assertCorpusOutcomes(outcomes);
  });

  it('returns a score or a controlled user-facing error for malformed MXL archives', () => {
    const cases = mxlCorpus(fixture('two-staff.mxl'), 0x51a7_0005);
    expect(cases.length).toBeGreaterThan(100);
    const outcomes = cases.map((entry) =>
      assertControlledParse(
        `two-staff.mxl#${entry.label}`,
        entry.bytes,
        { deadline: performance.now() + 2_000 },
      ),
    );
    assertCorpusOutcomes(outcomes);
  });

  it('honours an expired deadline for MIDI, MusicXML and MXL before parsing', () => {
    const options = { deadline: performance.now() - 1 };
    for (const fileName of ['format0.mid', 'two-staff.musicxml', 'two-staff.mxl']) {
      expect(() => parseImportFile(fileName, fixture(fileName), parser, options), fileName).toThrow(
        IMPORT_TIMEOUT_MESSAGE,
      );
    }
  });

  it('rejects inputs that exceed file, note, part and measure caps', () => {
    expect(() =>
      parseImportFile('huge.musicxml', new Uint8Array(MAX_IMPORT_FILE_BYTES + 1), parser),
    ).toThrow(IMPORT_FILE_TOO_LARGE_MESSAGE);

    const noteOn = [0x00, 0x90, 0x3c, 0x50];
    const events = new Uint8Array(noteOn.length * (MAX_MIDI_NOTES + 1));
    for (let index = 0; index < MAX_MIDI_NOTES + 1; index += 1) {
      events.set(noteOn, index * noteOn.length);
    }
    const length = events.length;
    const tooManyMidiNotes = new Uint8Array([
      0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
      0, 0, 0, 1, 0x01, 0xe0,
      0x4d, 0x54, 0x72, 0x6b,
      (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
      ...events,
    ]);
    expect(() => parseImportFile('too-many.mid', tooManyMidiNotes)).toThrow(MIDI_NOTE_LIMIT_MESSAGE);

    const tooManyParts = Array.from(
      { length: MAX_MUSICXML_PARTS + 1 },
      (_, index) => `<part id="P${index + 1}"/>`,
    ).join('');
    expect(() =>
      parseImportFile(
        'too-many-parts.musicxml',
        new TextEncoder().encode(`<score-partwise>${tooManyParts}</score-partwise>`),
        parser,
      ),
    ).toThrow(MUSICXML_COMPLEXITY_MESSAGE);

    const tooManyMeasures = `<score-partwise><part id="P1">${'<measure/>'.repeat(
      MAX_MUSICXML_MEASURES + 1,
    )}</part></score-partwise>`;
    expect(() =>
      parseImportFile(
        'too-many-measures.musicxml',
        new TextEncoder().encode(tooManyMeasures),
        parser,
      ),
    ).toThrow(MUSICXML_COMPLEXITY_MESSAGE);

    const tooManyElementsDoc = {
      documentElement: { localName: 'score-partwise' },
      getElementsByTagName: (name: string) => ({
        length: name === '*' ? MAX_MUSICXML_ELEMENTS + 1 : 0,
      }),
    } as unknown as Document;
    const fakeParser: XmlParser = { parse: () => tooManyElementsDoc };
    expect(() =>
      parseImportFile(
        'too-many-elements.musicxml',
        new TextEncoder().encode('<score-partwise/>'),
        fakeParser,
      ),
    ).toThrow(MUSICXML_COMPLEXITY_MESSAGE);
  }, 30_000);
});
