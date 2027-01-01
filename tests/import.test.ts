import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { strToU8, zipSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SPLIT_MIDI,
  IMPORT_TIMEOUT_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  MAX_MUSICXML_MEASURES,
  MAX_MUSICXML_NOTES,
  MAX_MUSICXML_PARTS,
  MAX_MUSICXML_TEXT_CHARS,
  MAX_MXL_CONTAINER_BYTES,
  MAX_MXL_SCORE_BYTES,
  MAX_MIDI_NOTES,
  MIDI_NOTE_LIMIT_MESSAGE,
  MUSICXML_COMPLEXITY_MESSAGE,
  MUSICXML_NOTE_LIMIT_MESSAGE,
  buildImportRaw,
  clampImportTempo,
  parseImportFile,
  parseMidi,
  parseMusicXml,
  parseMxl,
  simplifyScore,
  type ParsedScore,
  type SimplifyOptions,
} from '../src/music/import';
import { createStrictXmlParser } from '../src/music/import/xmldomParser';
import {
  MAX_EXERCISE_BARS,
  MAX_EXERCISE_BEAT,
  MAX_EXERCISE_NOTE_DURATION,
  MAX_EXERCISE_NOTES,
  MAX_EXERCISE_RESTS,
  MAX_EXERCISE_TEXT_LENGTH,
  MAX_TIME_SIGNATURE_DENOMINATOR,
  MAX_TIME_SIGNATURE_NUMERATOR,
  parseExercise,
} from '../src/music/exercises';

// Same strict parser the import worker uses.
const parser = createStrictXmlParser();

function fixture(name: string): Buffer {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
}

function xmlFixture(name: string): string {
  return fixture(name).toString('utf8');
}

function baseOptions(overrides: Partial<SimplifyOptions> = {}): SimplifyOptions {
  return {
    partIndex: 0,
    fromBar: 0,
    toBar: 15,
    timeSignature: [4, 4],
    splitMidi: DEFAULT_SPLIT_MIDI,
    maxNotesPerHand: 2,
    ...overrides,
  };
}

function buildExercise(parsed: ParsedScore, options: SimplifyOptions) {
  const simplified = simplifyScore(parsed, options);
  const raw = buildImportRaw(parsed, simplified, {
    id: 'import-test-1',
    title: parsed.title,
    composer: parsed.composer,
    key: parsed.key,
    timeSignature: options.timeSignature,
    tempo: parsed.tempo,
    fileName: 'fixture.musicxml',
  });
  return { simplified, raw, exercise: parseExercise(raw) };
}

describe('MusicXML parser', () => {
  it('reads a two-staff score with chords, ties, voices, backup/forward and ignores lyrics/dynamics', () => {
    const parsed = parseMusicXml(xmlFixture('two-staff.musicxml'), 'two-staff.musicxml', parser);
    expect(parsed.format).toBe('musicxml');
    expect(parsed.title).toBe('Fixture Waltz');
    expect(parsed.composer).toBe('Test Composer');
    expect(parsed.key).toBe('C major');
    expect(parsed.timeSignature).toEqual([3, 4]);
    expect(parsed.tempo).toBe(90);
    expect(parsed.parts).toHaveLength(1);
    expect(parsed.suggestedPartIndex).toBe(0);
    expect(parsed.warnings).toEqual([]);

    const notes = parsed.parts[0].notes;
    expect(parsed.parts[0].staffCount).toBe(2);
    expect(notes).toHaveLength(11);

    // Staff 1 → right hand candidates; chord shares onset and does not advance the cursor.
    const rightBeats = notes
      .filter((note) => note.staff === 1)
      .map((note) => [note.midi, note.beat, note.duration]);
    expect(rightBeats).toEqual([
      [72, 0, 1], // C5
      [64, 0, 1], // E4 chord
      [74, 1, 1], // D5
      [76, 2, 1], // E5
      [67, 3, 1], // G4 tied across the barline (start)
      [67, 4, 1], // G4 tied continuation written in bar 2
      [69, 5, 1], // A4
    ]);
    // Written ties stay as two notes with tie metadata rather than merging.
    expect(notes.filter((note) => note.midi === 67).map((note) => note.tie)).toEqual([
      'start',
      'stop',
    ]);
    // MusicXML spelling is preserved.
    expect(notes.find((note) => note.midi === 72)).toMatchObject({
      letter: 0,
      accidental: 0,
      octave: 5,
    });

    // Staff 2 → left hand, including the third voice after a forward.
    const leftBeats = notes
      .filter((note) => note.staff === 2)
      .map((note) => [note.midi, note.beat, note.duration]);
    expect(leftBeats).toEqual([
      [48, 0, 2], // C3
      [55, 2, 1], // G3
      [52, 1, 1], // E3 (voice 3 after forward)
      [48, 3, 3], // C3 next bar
    ]);
  });

  it('handles single-staff scores, pitch split, ranges and irregular bar warnings', () => {
    const parsed = parseMusicXml(xmlFixture('single-staff.musicxml'), 'single-staff.musicxml', parser);
    expect(parsed.title).toBe('Single Line Study');
    expect(parsed.composer).toBeUndefined();
    expect(parsed.key).toBe('G major');
    expect(parsed.timeSignature).toEqual([4, 4]);
    expect(parsed.tempo).toBe(96);
    expect(parsed.parts[0].staffCount).toBe(1);
    expect(parsed.warnings.some((warning) => /irregular bars/i.test(warning))).toBe(true);

    const simplified = simplifyScore(parsed, baseOptions({ splitMidi: 60 }));
    expect(simplified.usesStaves).toBe(false);
    expect(simplified.counts).toEqual({ left: 2, right: 4 });
    expect(simplified.barCount).toBe(2);
    // B3 (59) goes left at the C4 threshold; C4 (60) goes right.
    expect(simplified.notes.filter((note) => note.midi === 59)[0].hand).toBe('left');
    expect(simplified.notes.filter((note) => note.midi === 60)[0].hand).toBe('right');

    const higherSplit = simplifyScore(parsed, baseOptions({ splitMidi: 62 }));
    expect(higherSplit.counts).toEqual({ left: 3, right: 3 });
    expect(higherSplit.notes.filter((note) => note.midi === 60)[0].hand).toBe('left');
  });

  it('suggests the piano part in a multi-part score and lets the preview pick another', () => {
    const parsed = parseMusicXml(xmlFixture('multi-part.musicxml'), 'multi-part.musicxml', parser);
    expect(parsed.title).toBe('Two Parts');
    expect(parsed.key).toBe('F major');
    expect(parsed.tempo).toBe(84);
    expect(parsed.parts.map((part) => part.name)).toEqual(['Voice', 'Piano']);
    expect(parsed.suggestedPartIndex).toBe(1);

    const piano = simplifyScore(parsed, baseOptions({ partIndex: 1, timeSignature: [4, 4] }));
    expect(piano.usesStaves).toBe(true);
    expect(piano.partName).toBe('Piano');
    expect(piano.counts).toEqual({ left: 1, right: 3 });
    expect(piano.barCount).toBe(1);

    const voice = simplifyScore(parsed, baseOptions({ partIndex: 0, timeSignature: [4, 4] }));
    expect(voice.usesStaves).toBe(false);
    expect(voice.partName).toBe('Voice');
    expect(voice.counts).toEqual({ left: 0, right: 1 });
  });

  it('rejects malformed or unsupported XML', () => {
    expect(() => parseMusicXml('<score-timewise></score-timewise>', 'x.xml', parser)).toThrow(/timewise/i);
    expect(() => parseMusicXml('<not-a-score></not-a-score>', 'x.xml', parser)).toThrow(/MusicXML/i);
    expect(() => parseMusicXml('<score-partwise></score-partwise>', 'x.xml', parser)).toThrow(/no parts/i);
  });

  it('rejects malformed XML with the strict worker parser', () => {
    const malformed: [string, string][] = [
      ['missing closing tag', '<score-partwise><part></score-partwise>'],
      ['duplicate attribute', '<score-partwise version="1" version="2"></score-partwise>'],
      ['mismatched tags', '<score-partwise><part></b></score-partwise>'],
      ['invalid XML declaration', '<?xml version="2.0"?><score-partwise/>'],
      ['trailing content after the root', '<score-partwise></score-partwise><extra/>'],
      ['unknown entity', '<score-partwise>&nbsp;</score-partwise>'],
    ];
    for (const [label, xml] of malformed) {
      expect(() => parseMusicXml(xml, 'broken.musicxml', parser), label).toThrow(/valid MusicXML/i);
    }
  });

  it('keeps harmless parser warnings recoverable with the strict worker parser', () => {
    const parsed = parseMusicXml(xmlFixture('two-staff.musicxml'), 'two-staff.musicxml', parser);
    expect(parsed.parts[0].notes).toHaveLength(11);

    // xmldom reports an unquoted attribute as a warning, not an error, and
    // browsers accept the same document: it must still import.
    const sloppy = xmlFixture('single-staff.musicxml').replace('version="3.1"', 'version=3.1');
    expect(sloppy).not.toBe(xmlFixture('single-staff.musicxml'));
    expect(() => parseMusicXml(sloppy, 'sloppy.musicxml', parser)).not.toThrow();
  });

  it('rejects internal DTD entity declarations and external entities', () => {
    const entityBomb = `<?xml version="1.0"?>
      <!DOCTYPE score-partwise [
        <!ENTITY lol "lol">
        <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
      ]>
      <score-partwise version="3.1">
        <work-title>&lol2;</work-title>
      </score-partwise>`;
    const externalEntity = `<?xml version="1.0"?>
      <!DOCTYPE score-partwise [
        <!ENTITY xxe SYSTEM "file:///etc/passwd">
      ]>
      <score-partwise version="3.1">
        <work-title>&xxe;</work-title>
      </score-partwise>`;

    const internalSubset = `<!DOCTYPE score-partwise [ <!ENTITY example "value"> ]>
      <score-partwise version="3.1"><part id="P1"/></score-partwise>`;
    expect(() => parser.parse(internalSubset)).toThrow(/XML entities/i);
    expect(() => parser.parse(entityBomb)).toThrow();
    expect(() => parser.parse(externalEntity)).toThrow();
    expect(() => parseMusicXml(entityBomb, 'bomb.musicxml', parser)).toThrow(/valid MusicXML/i);
    expect(() => parseMusicXml(externalEntity, 'xxe.musicxml', parser)).toThrow(/valid MusicXML/i);
    expect(() => parseMusicXml(internalSubset, 'dtd.musicxml', parser)).toThrow(/valid MusicXML/i);

    // The standard external MusicXML DOCTYPE does not define entities and stays allowed.
    expect(xmlFixture('two-staff.musicxml')).toContain('<!DOCTYPE score-partwise');
    expect(() => parseMusicXml(xmlFixture('two-staff.musicxml'), 'two-staff.musicxml', parser)).not.toThrow();
  });

  it('rounds fractional alter values so microtonal notes stay playable', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="3.1">
        <part-list>
          <score-part id="P1"><part-name>Piano</part-name></score-part>
        </part-list>
        <part id="P1">
          <measure number="1">
            <attributes>
              <divisions>4</divisions>
              <time><beats>4</beats><beat-type>4</beat-type></time>
            </attributes>
            <note>
              <pitch><step>C</step><alter>0.5</alter><octave>4</octave></pitch>
              <duration>4</duration>
            </note>
            <note>
              <pitch><step>D</step><alter>-0.25</alter><octave>4</octave></pitch>
              <duration>4</duration>
            </note>
          </measure>
        </part>
      </score-partwise>`;
    const parsed = parseMusicXml(xml, 'microtonal.musicxml', parser);
    expect(parsed.parts[0].notes.map((note) => note.midi)).toEqual([61, 62]);
    expect(parsed.warnings.some((warning) => /microtonal/i.test(warning))).toBe(true);

    const simplified = simplifyScore(parsed, baseOptions({ timeSignature: [4, 4] }));
    const raw = buildImportRaw(parsed, simplified, {
      id: 'import-microtonal',
      title: parsed.title,
      key: parsed.key,
      timeSignature: [4, 4],
      tempo: parsed.tempo,
      fileName: 'microtonal.musicxml',
    });
    const exercise = parseExercise(raw);
    expect(exercise.notes.map((note) => note.midi)).toEqual([61, 62]);
  });

  it('carries printed MusicXML fingerings through import and ignores invalid ones', () => {
    const noteXml = (step: string, fingering?: string) => `
      <note>
        <pitch><step>${step}</step><octave>4</octave></pitch>
        <duration>1</duration>
        ${
          fingering === undefined
            ? ''
            : `<notations><technical><fingering>${fingering}</fingering></technical></notations>`
        }
      </note>`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="3.1">
        <part-list>
          <score-part id="P1"><part-name>Piano</part-name></score-part>
        </part-list>
        <part id="P1">
          <measure number="1">
            <attributes>
              <divisions>1</divisions>
              <time><beats>4</beats><beat-type>4</beat-type></time>
            </attributes>
            ${noteXml('C', '1')}
            ${noteXml('D', '2')}
            ${noteXml('E', '9')}
            ${noteXml('F')}
          </measure>
        </part>
      </score-partwise>`;
    const parsed = parseMusicXml(xml, 'fingered.musicxml', parser);
    expect(parsed.parts[0].notes.map((note) => note.finger)).toEqual([1, 2, undefined, undefined]);

    const { simplified, raw, exercise } = buildExercise(parsed, baseOptions({ toBar: 0 }));
    expect(simplified.notes.map((note) => note.finger)).toEqual([1, 2, undefined, undefined]);
    expect(raw.notes.map((note) => note.finger)).toEqual([1, 2, undefined, undefined]);
    expect(exercise.notes.map((note) => note.finger)).toEqual([1, 2, undefined, undefined]);
  });

  it('returns the first key and time signature as metadata while still tracking changes', () => {
    const quarter = (step: string) => `
      <note><pitch><step>${step}</step><octave>4</octave></pitch><duration>1</duration></note>`;
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="3.1">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1">
            <attributes>
              <divisions>1</divisions>
              <key><fifths>0</fifths><mode>major</mode></key>
              <time><beats>4</beats><beat-type>4</beat-type></time>
            </attributes>
            ${quarter('C')}${quarter('D')}${quarter('E')}${quarter('F')}
          </measure>
          <measure number="2">
            <attributes>
              <key><fifths>1</fifths><mode>major</mode></key>
              <time><beats>3</beats><beat-type>4</beat-type></time>
            </attributes>
            ${quarter('G')}${quarter('A')}${quarter('B')}
          </measure>
          <measure number="3">
            <attributes>
              <key><fifths>2</fifths><mode>major</mode></key>
            </attributes>
            ${quarter('D')}${quarter('E')}${quarter('F')}
          </measure>
        </part>
      </score-partwise>`;
    const parsed = parseMusicXml(xml, 'changes.musicxml', parser);
    // Preview metadata keeps the opening signatures, matching the warning text.
    expect(parsed.key).toBe('C major');
    expect(parsed.keySignature).toEqual({ fifths: 0, mode: 'major' });
    expect(parsed.timeSignature).toEqual([4, 4]);
    expect(parsed.warnings.some((warning) => /changes key signature.*first key/i.test(warning))).toBe(true);
    expect(parsed.warnings.some((warning) => /changes time signature/i.test(warning))).toBe(true);
    // Later bars are still measured with the time signature in force (3/4 here),
    // so a 3-beat third bar is not reported as irregular.
    expect(parsed.warnings.some((warning) => /irregular bars/i.test(warning))).toBe(false);
    expect(parsed.parts[0].notes.map((note) => note.beat)).toEqual([
      0, 1, 2, 3,
      4, 5, 6,
      7, 8, 9,
    ]);
  });

  it('keeps default metadata when no key or time signature is declared', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="3.1">
        <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
        <part id="P1">
          <measure number="1">
            <attributes><divisions>1</divisions></attributes>
            <note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration></note>
          </measure>
        </part>
      </score-partwise>`;
    const parsed = parseMusicXml(xml, 'bare.musicxml', parser);
    expect(parsed.key).toBe('C major');
    expect(parsed.keySignature).toBeUndefined();
    expect(parsed.timeSignature).toEqual([4, 4]);
    expect(parsed.warnings).toEqual([]);
  });

  it('caps MusicXML complexity, text size and parse time', () => {
    const note = '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>';
    const score = (parts: string, notes = note.repeat(1)) =>
      `<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>${parts.replace('NOTES', notes)}</score-partwise>`;
    const onePart = (notes: string, measures = 1) =>
      `<part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>${notes}</measure>${'<measure/>'.repeat(measures - 1)}</part>`;

    expect(() =>
      parseMusicXml(
        score(onePart(note.repeat(MAX_MUSICXML_NOTES + 1))),
        'too-many-notes.musicxml',
        parser,
      ),
    ).toThrow(MUSICXML_NOTE_LIMIT_MESSAGE);

    expect(() =>
      parseMusicXml(
        score(
          onePart(
            '<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>',
            MAX_MUSICXML_MEASURES + 1,
          ),
        ),
        'too-many-measures.musicxml',
        parser,
      ),
    ).toThrow(MUSICXML_COMPLEXITY_MESSAGE);

    const tooManyParts = Array.from(
      { length: MAX_MUSICXML_PARTS + 1 },
      (_, index) => `<part id="P${index + 1}"/>`,
    ).join('');
    expect(() =>
      parseMusicXml(score(tooManyParts), 'too-many-parts.musicxml', parser),
    ).toThrow(MUSICXML_COMPLEXITY_MESSAGE);

    expect(() =>
      parseMusicXml(
        'x'.repeat(MAX_MUSICXML_TEXT_CHARS + 1),
        'too-large-text.musicxml',
        parser,
      ),
    ).toThrow(MUSICXML_COMPLEXITY_MESSAGE);

    // Deadline polling stops a long parse once the fallback time budget expires.
    const now = vi.spyOn(performance, 'now');
    try {
      let calls = 0;
      now.mockImplementation(() => {
        calls += 1;
        return calls <= 2 ? 0 : 10_000;
      });
      expect(() =>
        parseMusicXml(
          xmlFixture('two-staff.musicxml'),
          'slow.musicxml',
          parser,
          { deadline: 5_000 },
        ),
      ).toThrow(IMPORT_TIMEOUT_MESSAGE);
    } finally {
      now.mockRestore();
    }
    expect(() =>
      parseMidi(fixture('format0.mid'), 'slow.mid', { deadline: performance.now() - 1 }),
    ).toThrow(IMPORT_TIMEOUT_MESSAGE);
  }, 30_000);
});

describe('MXL parser', () => {
  it('unzips a compressed MusicXML archive via META-INF/container.xml', () => {
    const parsed = parseMxl(fixture('two-staff.mxl'), 'two-staff.mxl', parser);
    expect(parsed.title).toBe('Fixture Waltz');
    expect(parsed.composer).toBe('Test Composer');
    expect(parsed.timeSignature).toEqual([3, 4]);
    expect(parsed.parts[0].notes).toHaveLength(11);
  });

  it('reports a friendly error for a damaged archive', () => {
    expect(() => parseMxl(new Uint8Array([1, 2, 3, 4]), 'broken.mxl', parser)).toThrow(/\.mxl/i);
  });

  it('caps file sizes and only extracts the chosen score from an archive', () => {
    expect(() => parseImportFile('huge.musicxml', new Uint8Array(MAX_IMPORT_FILE_BYTES + 1))).toThrow(
      /too large/i,
    );

    const container = strToU8(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>',
    );
    // Highly compressible zero bytes keep the archive itself under the 10 MB
    // file cap while still declaring an oversized unused entry.
    const unused = new Uint8Array(MAX_MXL_SCORE_BYTES + 1);
    const archive = zipSync(
      {
        'META-INF/container.xml': container,
        'score.musicxml': strToU8(xmlFixture('two-staff.musicxml')),
        'unused-huge.bin': unused,
      },
      { level: 1 },
    );
    const parsed = parseMxl(archive, 'mixed.mxl', parser);
    expect(parsed.title).toBe('Fixture Waltz');
    expect(parsed.parts[0].notes).toHaveLength(11);

    const unit = '<step>C</step>';
    const hugeScore = strToU8(
      `<score-partwise>${unit.repeat(Math.ceil((MAX_MXL_SCORE_BYTES + 1) / unit.length))}</score-partwise>`,
    );
    const hugeArchive = zipSync(
      {
        'META-INF/container.xml': container,
        'score.musicxml': hugeScore,
      },
      { level: 1 },
    );
    expect(() => parseMxl(hugeArchive, 'huge.mxl', parser)).toThrow(/too large/i);
  }, 30_000);

  it('bounds decompression by actual output when ZIP metadata lies about size', () => {
    const patchDeclaredUncompressedSize = (archive: Uint8Array, declared: number) => {
      const bytes = archive.slice();
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      let eocd = bytes.length - 22;
      while (eocd >= 0 && view.getUint32(eocd, true) !== 0x06054b50) eocd -= 1;
      expect(eocd).toBeGreaterThanOrEqual(0);
      const entries = view.getUint16(eocd + 10, true);
      let cursor = view.getUint32(eocd + 16, true);
      for (let index = 0; index < entries; index += 1) {
        expect(view.getUint32(cursor, true)).toBe(0x02014b50);
        view.setUint32(cursor + 24, declared, true);
        const nameLength = view.getUint16(cursor + 28, true);
        const extraLength = view.getUint16(cursor + 30, true);
        const commentLength = view.getUint16(cursor + 32, true);
        const localOffset = view.getUint32(cursor + 42, true);
        view.setUint32(localOffset + 22, declared, true);
        cursor += 46 + nameLength + extraLength + commentLength;
      }
      return bytes;
    };

    const container = strToU8(
      '<?xml version="1.0"?><container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>',
    );
    const archive = zipSync(
      {
        'META-INF/container.xml': container,
        'score.musicxml': strToU8(xmlFixture('two-staff.musicxml')),
        'META-INF/notes.txt': strToU8('A'.repeat(MAX_MXL_CONTAINER_BYTES + 16)),
      },
      { level: 1 },
    );
    // Forge every entry to claim a 1-byte uncompressed payload, including the
    // container candidate if the chosen score is switched to a forged entry.
    const forged = patchDeclaredUncompressedSize(archive, 1);
    const parsed = parseMxl(forged, 'forged-ok.mxl', parser);
    expect(parsed.title).toBe('Fixture Waltz');

    const forgedContainerArchive = zipSync(
      {
        'META-INF/container.xml': strToU8('A'.repeat(MAX_MXL_CONTAINER_BYTES + 16)),
        'score.musicxml': strToU8(xmlFixture('two-staff.musicxml')),
      },
      { level: 1 },
    );
    expect(() =>
      parseMxl(
        patchDeclaredUncompressedSize(forgedContainerArchive, 1),
        'forged-container.mxl',
        parser,
      ),
    ).toThrow(/oversized container/i);
  });
});

describe('MIDI parser', () => {
  it('parses format 0 with running status, tempo/time/key meta, and ignores percussion/sustain', () => {
    const parsed = parseImportFile('format0.mid', fixture('format0.mid'));
    expect(parsed.format).toBe('midi');
    expect(parsed.title).toBe('MIDI Fixture');
    expect(parsed.tempo).toBeCloseTo(120, 5);
    expect(parsed.timeSignature).toEqual([3, 4]);
    expect(parsed.key).toBe('F major');
    expect(parsed.warnings.some((warning) => /percussion/i.test(warning))).toBe(true);
    expect(parsed.parts[0].staffCount).toBe(1);

    const notes = parsed.parts[0].notes.map((note) => [note.midi, note.beat, note.duration]);
    expect(notes).toEqual([
      [48, 0, 2], // C3
      [60, 0, 1], // C4
      [64, 1, 1], // E4 via running status
    ]);

    const { simplified, exercise } = buildExercise(parsed, baseOptions({ timeSignature: [3, 4] }));
    expect(simplified.usesStaves).toBe(false);
    expect(simplified.counts).toEqual({ left: 1, right: 2 });
    expect(simplified.barCount).toBe(1);
    expect(exercise.track).toBe('import');
    expect(exercise.unit).toBe(0);
    expect(exercise.baseBpm).toBe(120);
    expect(exercise.timeSignature).toEqual([3, 4]);
    expect(exercise.notes).toHaveLength(3);
    expect(exercise.notes.map((note) => note.hand)).toEqual(['left', 'right', 'right']);
    expect(exercise.barCount).toBe(1);
    expect(exercise.groups).toHaveLength(2);
  });

  it('parses format 1 with a separate conductor track and PPQ timing', () => {
    const parsed = parseMidi(new Uint8Array(fixture('format1.mid')), 'format1.mid');
    expect(parsed.title).toBe('format1');
    expect(parsed.tempo).toBeCloseTo(150, 5);
    expect(parsed.timeSignature).toEqual([4, 4]);
    expect(parsed.key).toBe('C major');
    expect(parsed.parts[0].notes.map((note) => [note.midi, note.beat, note.duration])).toEqual([
      [67, 0, 2],
      [72, 2, 2],
    ]);
  });

  it('rejects non-MIDI and truncated files', () => {
    expect(() => parseMidi(new Uint8Array([1, 2, 3]), 'x.mid')).toThrow(/too small/i);
    expect(() => parseMidi(new Uint8Array(20), 'x.mid')).toThrow(/Standard MIDI/i);
  });

  it('bounds variable-length reads and payloads to their own track and rejects zero tracks', () => {
    const midiFile = (trackCount: number, tracks: number[][]) => {
      const bytes = [
        0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
        0, 1, (trackCount >> 8) & 255, trackCount & 255, 0x01, 0xe0,
      ];
      for (const track of tracks) {
        const length = track.length;
        bytes.push(
          0x4d, 0x54, 0x72, 0x6b,
          (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
          ...track,
        );
      }
      return new Uint8Array(bytes);
    };

    // A delta var-len that would otherwise consume the next chunk's 'M'.
    const nextTrack = [0x00, 0x90, 0x3c, 0x60, 0x00, 0x80, 0x3c, 0x00, 0x00, 0xff, 0x2f, 0x00];
    expect(() => parseMidi(midiFile(2, [[0x81], nextTrack]), 'split-delta.mid')).toThrow(
      /truncated/i,
    );
    // A meta length var-len that crosses the track boundary.
    expect(() =>
      parseMidi(midiFile(2, [[0x00, 0xff, 0x01, 0x81], nextTrack]), 'split-meta-len.mid'),
    ).toThrow(/truncated/i);
    // A meta payload that crosses the track boundary.
    expect(() =>
      parseMidi(midiFile(2, [[0x00, 0xff, 0x01, 0x05, 0x41], nextTrack]), 'split-meta-payload.mid'),
    ).toThrow(/truncated/i);
    // A SysEx payload that crosses the track boundary.
    expect(() =>
      parseMidi(midiFile(2, [[0x00, 0xf0, 0x05, 0x01], nextTrack]), 'split-sysex.mid'),
    ).toThrow(/truncated/i);
    // Channel data that crosses the track boundary.
    expect(() =>
      parseMidi(midiFile(2, [[0x00, 0x90, 0x3c], nextTrack]), 'split-channel.mid'),
    ).toThrow(/truncated/i);

    // A header claiming zero tracks is not silently treated as one track.
    expect(() => parseMidi(midiFile(0, []), 'zero-tracks.mid')).toThrow(/no tracks/i);
  });

  it('matches overlapping same-pitch notes in linear time and caps note count', () => {
    const buildMidi = (count: number) => {
      const events: number[] = [];
      // Every note starts at tick 0 and ends at tick 480 (one beat).
      for (let index = 0; index < count; index += 1) {
        if (index === 0) events.push(0x00, 0x90, 0x3c, 0x50);
        else events.push(0x00, 0x3c, 0x50); // running status
      }
      for (let index = 0; index < count; index += 1) {
        const delta = index === 0 ? 0x83 : 0x00; // first note-off after 480 ticks
        if (index === 0) events.push(delta, 0x60, 0x80, 0x3c, 0x00);
        else events.push(0x00, 0x3c, 0x00); // running status
      }
      events.push(0x00, 0xff, 0x2f, 0x00);
      const length = events.length;
      return new Uint8Array([
        0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
        0, 0, 0, 1, 0x01, 0xe0,
        0x4d, 0x54, 0x72, 0x6b,
        (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
        ...events,
      ]);
    };
    const parsed = parseMidi(buildMidi(MAX_MIDI_NOTES), 'many.mid');
    expect(parsed.parts[0].notes).toHaveLength(MAX_MIDI_NOTES);
    expect(parsed.parts[0].notes[0]).toMatchObject({ midi: 60, beat: 0, duration: 1 });
    expect(() => parseMidi(buildMidi(MAX_MIDI_NOTES + 1), 'too-many.mid')).toThrow(
      MIDI_NOTE_LIMIT_MESSAGE,
    );
  });

  it('keeps reasonable time signatures and ignores absurd denominator exponents', () => {
    const midiFile = (timeMeta: number[]) => {
      const track = [
        0x00, 0xff, 0x58, 0x04, ...timeMeta,
        0x00, 0x90, 0x3c, 0x60,
        0x83, 0x60, 0x80, 0x3c, 0x00,
        0x00, 0xff, 0x2f, 0x00,
      ];
      const length = track.length;
      return new Uint8Array([
        0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
        0, 0, 0, 1, 0x01, 0xe0,
        0x4d, 0x54, 0x72, 0x6b,
        (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255,
        ...track,
      ]);
    };
    expect(parseMidi(midiFile([13, 3, 24, 8]), '13-8.mid').timeSignature).toEqual([13, 8]);
    expect(parseMidi(midiFile([13, 8, 24, 8]), 'absurd.mid').timeSignature).toEqual([4, 4]);
  });
});

describe('simplification and exercise building', () => {
  const rawScore: ParsedScore = {
    format: 'musicxml',
    title: 'Synthetic',
    key: 'C major',
    timeSignature: [4, 4],
    tempo: 100,
    suggestedPartIndex: 0,
    warnings: [],
    parts: [
      {
        id: 'P1',
        name: 'Piano',
        staffCount: 2,
        notes: [
          { midi: 60, beat: 0.1, duration: 0.3, staff: 1 }, // quantises to beat 0 / 0.25
          { midi: 64, beat: 0, duration: 1, staff: 1 },
          { midi: 67, beat: 0, duration: 1, staff: 1 },
          { midi: 72, beat: 0, duration: 1, staff: 1 }, // fourth in chord → dropped (top 2 keep 72, 67)
          { midi: 10, beat: 0, duration: 1, staff: 1 }, // outside A0–C8
          { midi: 60, beat: 2, duration: 1, staff: 2 }, // same pitch as right hand at beat 2? no; see next
          { midi: 60, beat: 4, duration: 1, staff: 1 },
          { midi: 60, beat: 4, duration: 1, staff: 2 }, // cross-hand conflict → right wins
          { midi: 48, beat: 70, duration: 1, staff: 2 }, // outside 16-bar excerpt
        ],
      },
    ],
  };

  it('quantises, thins chords, drops out-of-range/conflicting notes and reports warnings', () => {
    const simplified = simplifyScore(rawScore, baseOptions({ fromBar: 0, toBar: 15 }));
    expect(simplified.usesStaves).toBe(true);
    // Beat 0 right: 72 and 67 kept (60 & 64 thinned). Beat 2 left C4. Beat 4 right C4 only.
    expect(simplified.notes.map((note) => [note.hand, note.midi, note.beat, note.duration])).toEqual([
      ['right', 67, 0, 1],
      ['right', 72, 0, 1],
      ['left', 60, 2, 1],
      ['right', 60, 4, 1],
    ]);
    expect(simplified.barCount).toBe(2);
    expect(simplified.warnings.some((warning) => /nudged/i.test(warning))).toBe(true);
    expect(simplified.warnings.some((warning) => /dropped/i.test(warning))).toBe(true);
  });

  it('quantises a fractional onset/duration and slices bar ranges', () => {
    const fractional: ParsedScore = {
      ...rawScore,
      parts: [
        {
          id: 'P1',
          name: 'Piano',
          staffCount: 1,
          notes: [
            { midi: 60, beat: 0.13, duration: 0.4, staff: 1 },
            { midi: 62, beat: 5, duration: 1, staff: 1 },
          ],
        },
      ],
    };
    const simplified = simplifyScore(fractional, baseOptions({ fromBar: 1, toBar: 1 }));
    expect(simplified.notes).toEqual([{ hand: 'right', midi: 62, beat: 1, duration: 1 }]);
    expect(simplified.excerptBars).toBe(1);
    expect(simplified.barCount).toBe(1);
  });

  it('clamps tempo and builds a valid Exercise that survives parseExercise', () => {
    expect(clampImportTempo(5)).toBe(30);
    expect(clampImportTempo(999)).toBe(208);
    const simplified = simplifyScore(rawScore, baseOptions({ fromBar: 0, toBar: 1 }));
    const raw = buildImportRaw(
      { ...rawScore, format: 'midi' },
      simplified,
      {
        id: 'import-abc-123',
        title: '  My tune  ',
        composer: '  A Composer ',
        key: 'C major',
        timeSignature: [4, 4],
        tempo: 250,
        fileName: 'my-tune.mid',
      },
    );
    expect(raw.id).toBe('import-abc-123');
    expect(raw.title).toBe('My tune');
    expect(raw.composer).toBe('A Composer');
    expect(raw.baseBpm).toBe(208);
    expect(raw.source).toBe('Imported MIDI · my-tune.mid');
    const exercise = parseExercise(raw);
    expect(exercise.track).toBe('import');
    expect(exercise.notes).toHaveLength(4);
    expect(exercise.range).toEqual({ min: 60, max: 72 });
    expect(exercise.key).toBe('C major');
  });

  it('rejects unsupported file types', () => {
    expect(() => parseImportFile('notes.txt', new Uint8Array([1]))).toThrow(/MusicXML/i);
    expect(() => parseImportFile('empty.mid', new Uint8Array(0))).toThrow(/empty/i);
  });
});

describe('MusicXML repeats and alternate endings', () => {
  it('warns in the preview when repeats and endings are not expanded', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="3.1">
        <part-list>
          <score-part id="P1"><part-name>Piano</part-name></score-part>
        </part-list>
        <part id="P1">
          <measure number="1">
            <attributes>
              <divisions>1</divisions>
              <time><beats>4</beats><beat-type>4</beat-type></time>
            </attributes>
            <barline location="left">
              <ending number="1" type="start"/>
              <repeat direction="forward"/>
            </barline>
            <note>
              <pitch><step>C</step><octave>4</octave></pitch>
              <duration>4</duration>
            </note>
            <barline location="right">
              <ending number="1" type="stop"/>
              <repeat direction="backward"/>
            </barline>
          </measure>
          <measure number="2">
            <note>
              <pitch><step>D</step><octave>4</octave></pitch>
              <duration>4</duration>
            </note>
          </measure>
        </part>
      </score-partwise>`;

    const parsed = parseMusicXml(xml, 'repeats.musicxml', parser);
    expect(parsed.warnings.some((warning) => /repeat signs/i.test(warning))).toBe(true);
    expect(parsed.warnings.some((warning) => /alternate endings/i.test(warning))).toBe(true);
    // The written notes are kept once each; the parser does not duplicate them.
    expect(parsed.parts[0].notes).toHaveLength(2);

    const simplified = simplifyScore(parsed, baseOptions({ toBar: 1 }));
    expect(simplified.warnings.some((warning) => /repeat signs/i.test(warning))).toBe(true);
  });

  it('warns about D.C., D.S., coda and segno jumps that are not expanded', () => {
    const score = (measureBody: string) => `<?xml version="1.0" encoding="UTF-8"?>
      <score-partwise version="3.1">
        <part-list>
          <score-part id="P1"><part-name>Piano</part-name></score-part>
        </part-list>
        <part id="P1">
          <measure number="1">
            <attributes>
              <divisions>1</divisions>
              <time><beats>4</beats><beat-type>4</beat-type></time>
            </attributes>
            ${measureBody}
            <note>
              <pitch><step>C</step><octave>4</octave></pitch>
              <duration>4</duration>
            </note>
          </measure>
        </part>
      </score-partwise>`;
    const cases = [
      '<direction><direction-type><words>D.C. al Fine</words></direction-type></direction>',
      '<direction><direction-type><words>D.S. al Coda</words></direction-type></direction>',
      '<direction><direction-type><words>To Coda</words></direction-type></direction>',
      '<direction><direction-type><words>Fine</words></direction-type></direction>',
      '<direction><direction-type><segno/></direction-type></direction>',
      '<direction><direction-type><coda/></direction-type></direction>',
      '<sound dacapo="yes"/>',
      '<direction><sound dacapo="yes"/></direction>',
      '<direction><direction-type><words>To Coda</words></direction-type><sound tocoda="coda1"/></direction>',
    ];
    for (const body of cases) {
      const parsed = parseMusicXml(score(body), 'jumps.musicxml', parser);
      expect(
        parsed.warnings.some((warning) => /D\.C\., D\.S\., coda/.test(warning)),
        body,
      ).toBe(true);
    }

    const plain = parseMusicXml(
      score('<direction><direction-type><words>Allegro</words></direction-type></direction>'),
      'plain.musicxml',
      parser,
    );
    expect(plain.warnings.some((warning) => /D\.C\., D\.S\., coda/.test(warning))).toBe(false);
  });
});


describe('parseExercise resource bounds', () => {
  function rawExercise(overrides: Record<string, unknown> = {}) {
    return {
      id: 'bounded',
      track: 'import',
      unit: 0,
      order: 0,
      title: 'Bounded',
      subtitle: 'Test',
      key: 'C major',
      timeSignature: [4, 4],
      baseBpm: 90,
      source: 'Test',
      tip: 'Test',
      notes: [{ hand: 'right', pitch: 'C4', beat: 0, duration: 1 }],
      ...overrides,
    };
  }

  it('accepts values at the limit and rejects each oversized dimension', () => {
    expect(
      parseExercise(
        rawExercise({
          title: 't'.repeat(MAX_EXERCISE_TEXT_LENGTH),
          notes: [{ hand: 'right', pitch: 'C4', beat: 0, duration: MAX_EXERCISE_NOTE_DURATION }],
        }),
      ).title,
    ).toHaveLength(MAX_EXERCISE_TEXT_LENGTH);
    expect(
      parseExercise(
        rawExercise({
          timeSignature: [MAX_TIME_SIGNATURE_NUMERATOR, MAX_TIME_SIGNATURE_DENOMINATOR],
        }),
      ).timeSignature,
    ).toEqual([MAX_TIME_SIGNATURE_NUMERATOR, MAX_TIME_SIGNATURE_DENOMINATOR]);

    expect(() =>
      parseExercise(rawExercise({ title: 't'.repeat(MAX_EXERCISE_TEXT_LENGTH + 1) })),
    ).toThrow(/too long/i);
    expect(() =>
      parseExercise(rawExercise({ subtitle: 's'.repeat(MAX_EXERCISE_TEXT_LENGTH + 1) })),
    ).toThrow(/too long/i);
    expect(() =>
      parseExercise(
        rawExercise({
          notes: Array.from({ length: MAX_EXERCISE_NOTES + 1 }, () => ({
            hand: 'right',
            pitch: 'C4',
            beat: 0,
            duration: 1,
          })),
        }),
      ),
    ).toThrow(/too many notes/i);
    expect(() =>
      parseExercise(
        rawExercise({
          rests: Array.from({ length: MAX_EXERCISE_RESTS + 1 }, () => ({
            hand: 'left',
            beat: 0,
            duration: 1,
          })),
        }),
      ),
    ).toThrow(/too many rests/i);
    expect(() =>
      parseExercise(
        rawExercise({ notes: [{ hand: 'right', pitch: 'C4', beat: MAX_EXERCISE_BEAT + 1, duration: 1 }] }),
      ),
    ).toThrow(/invalid beat/i);
    expect(() =>
      parseExercise(
        rawExercise({
          notes: [{ hand: 'right', pitch: 'C4', beat: 0, duration: MAX_EXERCISE_NOTE_DURATION + 1 }],
        }),
      ),
    ).toThrow(/invalid duration/i);
    expect(() => parseExercise(rawExercise({ timeSignature: [MAX_TIME_SIGNATURE_NUMERATOR + 1, 4] }))).toThrow(
      /timeSignature/,
    );
    expect(() =>
      parseExercise(rawExercise({ timeSignature: [4, MAX_TIME_SIGNATURE_DENOMINATOR + 1] })),
    ).toThrow(/timeSignature/);
    expect(() =>
      parseExercise(rawExercise({ notes: [{ hand: 'right', pitch: 'C4', beat: (MAX_EXERCISE_BARS + 1) * 4, duration: 1 }] })),
    ).toThrow(/too long/i);
  });
});
