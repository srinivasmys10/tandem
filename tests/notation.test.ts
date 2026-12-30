import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_KEY_SIGNATURE,
  clampFifths,
  keySignatureAlterations,
  keySignatureFromName,
  keySignatureLetters,
  keySignatureName,
  parseKeySignature,
  resolveKeySignature,
} from '../src/music/keySignature';
import type { Accidental } from '../src/music/pitch';
import {
  computeBeamRuns,
  computeTiePairs,
  computeWrittenAccidentals,
  noteShape,
  restShape,
} from '../src/music/engraving';
import { getExercise, noteKey, parseExercise } from '../src/music/exercises';
import { midiToPitchString, spelledToPitchString } from '../src/music/pitch';
import {
  DEFAULT_SPLIT_MIDI,
  buildImportRaw,
  parseMusicXml,
  simplifyScore,
  type SimplifyOptions,
  type XmlParser,
} from '../src/music/import';
import { ExerciseEngine } from '../src/practice/engine';
import { createStrictXmlParser } from '../src/music/import/xmldomParser';

const parser: XmlParser = createStrictXmlParser();

function fixture(name: string): Buffer {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
}

function options(overrides: Partial<SimplifyOptions> = {}): SimplifyOptions {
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

describe('key signatures', () => {
  it('reads key names and prints the circle-of-fifths accidentals in order', () => {
    expect(keySignatureFromName('F major')).toEqual({ fifths: -1, mode: 'major' });
    expect(keySignatureFromName('A minor')).toEqual({ fifths: 0, mode: 'minor' });
    expect(keySignatureFromName('D♭ major')).toEqual({ fifths: -5, mode: 'major' });
    expect(keySignatureFromName('F# minor')).toEqual({ fifths: 3, mode: 'minor' });
    expect(keySignatureFromName('nonsense')).toBeNull();

    expect(keySignatureName({ fifths: -2, mode: 'major' })).toBe('Bb major');
    expect(keySignatureName({ fifths: 1, mode: 'minor' })).toBe('E minor');

    expect(keySignatureAlterations({ fifths: -1, mode: 'major' })).toEqual([0, 0, 0, 0, 0, 0, -1]);
    expect(keySignatureAlterations({ fifths: 2, mode: 'major' })).toEqual([1, 0, 0, 1, 0, 0, 0]);
    expect(keySignatureLetters({ fifths: -2, mode: 'major' })).toEqual([
      { letter: 6, accidental: -1 as Accidental },
      { letter: 2, accidental: -1 },
    ]);
  });

  it('validates stored signatures and falls back for old records', () => {
    expect(parseKeySignature({ fifths: 3, mode: 'minor' })).toEqual({ fifths: 3, mode: 'minor' });
    expect(parseKeySignature({ fifths: 12, mode: 'major' })).toBeNull();
    expect(parseKeySignature({ fifths: 0, mode: 'dorian' })).toBeNull();
    expect(clampFifths(99)).toBe(7);
    expect(clampFifths(-99)).toBe(-7);

    expect(resolveKeySignature(undefined, 'G major')).toEqual({ fifths: 1, mode: 'major' });
    expect(resolveKeySignature(undefined, 'not a key')).toEqual(DEFAULT_KEY_SIGNATURE);
    // An explicit signature wins over a contradictory key label.
    expect(resolveKeySignature({ fifths: -3, mode: 'major' }, 'C major')).toEqual({
      fifths: -3,
      mode: 'major',
    });
  });
});

describe('engraving rules', () => {
  const base = { hand: 'right' as const, octave: 4, duration: 1, beat: 0, letter: 3, accidental: 0 as Accidental };

  it('prints accidentals from the key signature and carries them within a bar', () => {
    const notes = [
      { ...base, beat: 0, letter: 6, accidental: 0 as Accidental }, // B natural vs F major key
      { ...base, beat: 1, letter: 6, accidental: 0 as Accidental }, // same bar carries the natural
      { ...base, beat: 4, letter: 6, accidental: 0 as Accidental }, // new bar repeats the natural
      { ...base, beat: 5, letter: 0, accidental: 1 as Accidental }, // C sharp
      { ...base, beat: 5.5, letter: 0, accidental: 1 as Accidental }, // carries
      { ...base, beat: 6, letter: 0, accidental: 0 as Accidental }, // natural cancels sharp
      { ...base, beat: 7, letter: 6, accidental: -1 as Accidental }, // B flat after the B natural in this bar
    ];
    const written = computeWrittenAccidentals(notes, 4, { fifths: -1, mode: 'major' });
    expect(written).toEqual([0, undefined, 0, 1, undefined, 0, -1]);
  });

  it('does not reprint an accidental on a tied continuation', () => {
    const notes = [
      { ...base, beat: 0, letter: 0, accidental: 1 as Accidental, tie: 'start' as const },
      { ...base, beat: 1, letter: 0, accidental: 1 as Accidental, tie: 'stop' as const },
    ];
    expect(computeWrittenAccidentals(notes, 4, { fifths: 0, mode: 'major' })).toEqual([
      1,
      undefined,
    ]);
  });

  it('classifies sixteenths, dotted values, rests and beams', () => {
    expect(noteShape(0.25)).toMatchObject({ value: 'sixteenth', flags: 2, dots: 0 });
    expect(noteShape(0.75)).toMatchObject({ value: 'eighth', flags: 1, dots: 1 });
    expect(noteShape(1.5)).toMatchObject({ value: 'quarter', flags: 0, dots: 1 });
    expect(restShape(0.25)).toEqual({ value: 'sixteenth', dots: 0 });

    const notes = [
      { hand: 'right' as const, beat: 0, duration: 0.25, diatonic: 31 },
      { hand: 'right' as const, beat: 0.25, duration: 0.25, diatonic: 32 },
      { hand: 'right' as const, beat: 0.5, duration: 0.25, diatonic: 33 },
      { hand: 'right' as const, beat: 1, duration: 0.5, diatonic: 34 },
      { hand: 'right' as const, beat: 1.5, duration: 0.25, diatonic: 34 },
      { hand: 'right' as const, beat: 2, duration: 0.25, diatonic: 35 },
    ];
    const runs = computeBeamRuns(notes, 4, [4, 4]);
    expect(runs).toEqual([
      [0, 1, 2],
      [3, 4],
    ]);
  });

  it('pairs ties across barlines and chains continuations', () => {
    const tied = { ...base, letter: 4, accidental: 0 as Accidental };
    const notes = [
      { ...tied, beat: 0, duration: 1, tie: 'start' as const },
      { ...tied, beat: 1, duration: 1, tie: 'continue' as const },
      { ...tied, beat: 2, duration: 1, tie: 'stop' as const },
      { ...tied, beat: 2, duration: 1, tie: 'start' as const },
      { ...tied, beat: 3, duration: 1, tie: 'stop' as const },
    ];
    // The last start at beat 2 has no matching stop at beat 3? It does: index 4.
    expect(computeTiePairs(notes)).toEqual([
      { from: 0, to: 1 },
      { from: 1, to: 2 },
      { from: 3, to: 4 },
    ]);
  });
});

describe('notation v2 exercise model', () => {
  it('keeps rests and key signatures in the generated library', () => {
    const echo = getExercise('echo');
    expect(echo?.keySignature).toEqual({ fifths: 1, mode: 'major' });
    expect(echo?.rests).toEqual([
      { hand: 'left', beat: 0, duration: 4 },
      { hand: 'right', beat: 28, duration: 4 },
    ]);
    expect(echo?.barCount).toBe(8);

    const minor = getExercise('minor-shades');
    expect(minor?.keySignature).toEqual({ fifths: 0, mode: 'minor' });
    expect(minor?.rests).toEqual([]);
  });

  it('excludes tied continuations from playable groups and counts', () => {
    const exercise = parseExercise({
      id: 'tie-test',
      track: 'core',
      unit: 1,
      order: 1,
      title: 'Tie test',
      subtitle: 'Tied C4 across a barline',
      key: 'C major',
      timeSignature: [4, 4],
      baseBpm: 80,
      source: 'test',
      tip: 'Hold the tied note.',
      rests: [{ hand: 'right', beat: 3, duration: 1 }],
      notes: [
        { hand: 'right', pitch: 'C4', beat: 0, duration: 2 },
        { hand: 'right', pitch: 'C4', beat: 2, duration: 2, tie: 'start' },
        { hand: 'right', pitch: 'C4', beat: 4, duration: 2, tie: 'stop' },
        { hand: 'right', pitch: 'E4', beat: 6, duration: 2 },
      ],
    });
    expect(exercise.notes.map((note) => note.attack)).toEqual([true, true, false, true]);
    expect(exercise.groups.map((group) => group.beat)).toEqual([0, 2, 6]);
    expect(exercise.counts).toEqual({ left: 0, right: 3 });
    expect(exercise.barCount).toBe(2);
    expect(exercise.totalBeats).toBe(8);
    expect(exercise.rests).toEqual([{ hand: 'right', beat: 3, duration: 1 }]);
  });

  it('rejects duplicate note identities but keeps chords and cross-hand octaves', () => {
    const base = {
      id: 'duplicate-note-test',
      track: 'core',
      unit: 1,
      order: 1,
      title: 'Duplicate note test',
      subtitle: 'One target per note identity',
      key: 'C major',
      timeSignature: [4, 4],
      baseBpm: 80,
      source: 'test',
      tip: 'Keep note identities unique.',
    };

    expect(() =>
      parseExercise({
        ...base,
        notes: [
          { hand: 'right', pitch: 'C4', beat: 0, duration: 1 },
          { hand: 'right', pitch: 'C4', beat: 0, duration: 2 },
        ],
      }),
    ).toThrow('Exercise duplicate-note-test: duplicate note at beat 0 (C4, right hand)');

    const valid = parseExercise({
      ...base,
      notes: [
        { hand: 'right', pitch: 'C4', beat: 0, duration: 1 },
        { hand: 'right', pitch: 'E4', beat: 0, duration: 1 },
        { hand: 'left', pitch: 'C4', beat: 0, duration: 1 },
      ],
    });
    expect(valid.notes).toHaveLength(3);
    expect(new Set(valid.notes.map(noteKey)).size).toBe(3);
  });

  it('updates spelling helpers for flat keys and spelled pitches', () => {
    expect(midiToPitchString(70, false)).toBe('A#4');
    expect(midiToPitchString(70, true)).toBe('Bb4');
    expect(spelledToPitchString(6, -1, 4)).toBe('Bb4');
    expect(spelledToPitchString(3, 0, 4)).toBe('F4');
  });
});

describe('import preserves notation v2', () => {
  it('keeps flat spelling, natural, rests, ties, dotted eighths and sixteenths', () => {
    const parsed = parseMusicXml(
      fixture('notation.musicxml').toString('utf8'),
      'notation.musicxml',
      parser,
    );
    expect(parsed.key).toBe('F major');
    expect(parsed.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(parsed.timeSignature).toEqual([4, 4]);
    expect(parsed.parts[0].rests).toEqual([
      { beat: 3, duration: 1, staff: 1 },
      { beat: 7, duration: 1, staff: 1 },
    ]);

    const notes = parsed.parts[0].notes;
    expect(
      notes.map((note) => [
        note.midi,
        note.beat,
        note.duration,
        note.letter,
        note.accidental,
        note.octave,
        note.tie,
      ]),
    ).toEqual([
      [70, 0, 2, 6, -1, 4, 'start'],
      [70, 2, 1, 6, -1, 4, 'stop'],
      [65, 4, 0.75, 3, 0, 4, undefined],
      [67, 4.75, 0.25, 4, 0, 4, undefined],
      [71, 5, 1, 6, 0, 4, undefined],
      [69, 6, 1, 5, 0, 4, undefined],
    ]);

    const simplified = simplifyScore(parsed, options());
    expect(simplified.rests).toEqual([
      { hand: 'both', beat: 3, duration: 1 },
      { hand: 'both', beat: 7, duration: 1 },
    ]);
    expect(simplified.notes[0]).toMatchObject({ midi: 70, letter: 6, accidental: -1, tie: 'start' });
    expect(simplified.barCount).toBe(2);

    const raw = buildImportRaw(parsed, simplified, {
      id: 'import-notation',
      title: parsed.title,
      composer: parsed.composer,
      key: parsed.key,
      timeSignature: [4, 4],
      tempo: parsed.tempo,
      fileName: 'notation.musicxml',
    });
    expect(raw.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(raw.notes.map((note) => note.pitch)).toEqual(['Bb4', 'Bb4', 'F4', 'G4', 'B4', 'A4']);
    expect(raw.notes.map((note) => note.tie)).toEqual(['start', 'stop', undefined, undefined, undefined, undefined]);
    expect(raw.rests).toEqual([
      { hand: 'both', beat: 3, duration: 1 },
      { hand: 'both', beat: 7, duration: 1 },
    ]);

    const exercise = parseExercise(raw);
    expect(exercise.keySignature).toEqual({ fifths: -1, mode: 'major' });
    expect(exercise.groups.map((group) => group.beat)).toEqual([0, 4, 4.75, 5, 6]);
    // B natural cancels the key signature's B flat; B flat and its tie do not print one.
    expect(exercise.notes.map((note) => note.writtenAccidental)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      0,
      undefined,
    ]);
    expect(exercise.barCount).toBe(2);
  });

  it('keeps old imports without the new fields valid', () => {
    const old = parseExercise({
      id: 'import-old',
      track: 'import',
      unit: 0,
      order: 0,
      title: 'Old import',
      subtitle: 'MIDI import · 1 bar',
      key: 'C major',
      timeSignature: [4, 4],
      baseBpm: 90,
      source: 'Imported MIDI',
      tip: 'Old saved import.',
      notes: [
        { hand: 'left', pitch: 'C3', beat: 0, duration: 2 },
        { hand: 'right', pitch: 'C4', beat: 0, duration: 1 },
        { hand: 'right', pitch: 'E4', beat: 1, duration: 1 },
      ],
    });
    expect(old.keySignature).toEqual({ fifths: 0, mode: 'major' });
    expect(old.rests).toEqual([]);
    expect(old.notes.every((note) => note.attack === true)).toBe(true);
    expect(old.groups).toHaveLength(2);
  });
});

describe('engine welcome for rests and one-pass reading', () => {
  afterEach(() => {
    delete (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame;
    delete (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame;
  });

  function installFrameStubs() {
    (globalThis as { requestAnimationFrame?: unknown }).requestAnimationFrame = () => 1;
    (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame = () => {};
  }

  function exerciseWithRest() {
    return parseExercise({
      id: 'engine-rest',
      track: 'core',
      unit: 1,
      order: 1,
      title: 'Rest test',
      subtitle: 'A shared rest between phrases',
      key: 'C major',
      timeSignature: [4, 4],
      baseBpm: 60,
      source: 'test',
      tip: 'Rest and listen.',
      rests: [
        { hand: 'left', beat: 1, duration: 1 },
        { hand: 'right', beat: 1, duration: 1 },
      ],
      notes: [
        { hand: 'left', pitch: 'C3', beat: 0, duration: 1 },
        { hand: 'right', pitch: 'C4', beat: 0, duration: 1 },
        { hand: 'left', pitch: 'G2', beat: 2, duration: 1 },
        { hand: 'right', pitch: 'G4', beat: 2, duration: 1 },
      ],
    });
  }

  it('auto-advances an all-hand rest in wait mode without input', async () => {
    installFrameStubs();
    const engine = new ExerciseEngine(exerciseWithRest(), {
      mode: 'wait',
      tempoScale: 1,
    });
    await engine.start();
    expect(engine.getSnapshot().phase).toBe('playing');
    expect(engine.getSnapshot().activeGroup).toBe(0);

    engine.noteOn(48);
    engine.noteOn(60);
    const settle = engine.getSnapshot();
    expect(settle.phase).toBe('settle');
    // The playhead should move across the rest while the engine waits.
    const during = engine.beatNow(performance.now() + 30);
    expect(during).toBeGreaterThan(0.9);
    engine.tick(performance.now() + 2000);
    const afterRest = engine.getSnapshot();
    expect(afterRest.phase).toBe('playing');
    expect(afterRest.activeGroup).toBe(1);
    expect(afterRest.region.groups[1].beat).toBe(2);
    engine.dispose();
  });

  it('rebases an active rest settle when the tempo changes', async () => {
    installFrameStubs();
    const engine = new ExerciseEngine(exerciseWithRest(), {
      mode: 'wait',
      tempoScale: 1,
    });
    await engine.start();
    engine.noteOn(48);
    engine.noteOn(60);
    expect(engine.getSnapshot().phase).toBe('settle');
    const t0 = performance.now();
    // Halving the tempo doubles the one-beat rest from 1 s to 2 s.
    engine.setTempoScale(0.5);
    engine.tick(t0 + 1500);
    expect(engine.getSnapshot().phase).toBe('settle');
    expect(engine.beatNow(t0 + 1500)).toBeCloseTo(1.75, 1);
    engine.tick(t0 + 2200);
    expect(engine.getSnapshot().phase).toBe('playing');
    expect(engine.getSnapshot().activeGroup).toBe(1);
    engine.dispose();
  });

  it('rebases a leading rest settle when the tempo changes', async () => {
    installFrameStubs();
    const exercise = parseExercise({
      id: 'engine-lead-rest',
      track: 'core',
      unit: 1,
      order: 1,
      title: 'Lead rest',
      subtitle: 'A rest before the first note',
      key: 'C major',
      timeSignature: [4, 4],
      baseBpm: 60,
      source: 'test',
      tip: 'Wait through the rest.',
      rests: [
        { hand: 'left', beat: 0, duration: 1 },
        { hand: 'right', beat: 0, duration: 1 },
      ],
      notes: [
        { hand: 'left', pitch: 'C3', beat: 1, duration: 1 },
        { hand: 'right', pitch: 'C4', beat: 1, duration: 1 },
      ],
    });
    const engine = new ExerciseEngine(exercise, { mode: 'wait', tempoScale: 1 });
    await engine.start();
    expect(engine.getSnapshot().phase).toBe('settle');
    const t0 = performance.now();
    engine.setTempoScale(0.5);
    engine.tick(t0 + 1500);
    expect(engine.getSnapshot().phase).toBe('settle');
    expect(engine.beatNow(t0 + 1500)).toBeCloseTo(0.75, 1);
    engine.tick(t0 + 2200);
    expect(engine.getSnapshot().phase).toBe('playing');
    engine.dispose();
  });

  it('starts a one-pass reading run in timed mode over the whole piece', async () => {
    installFrameStubs();
    const engine = new ExerciseEngine(exerciseWithRest(), {
      mode: 'wait',
      tempoScale: 1,
      loop: true,
      hands: 'right',
      fromBar: 0,
      toBar: 0,
    });
    await engine.startReading();
    const snapshot = engine.getSnapshot();
    expect(snapshot.config.reading).toBe(true);
    expect(snapshot.config.mode).toBe('timed');
    expect(snapshot.config.loop).toBe(false);
    expect(snapshot.config.hands).toBe('right');
    expect(snapshot.config.fromBar).toBe(0);
    expect(snapshot.config.toBar).toBe(0);
    expect(snapshot.phase).toBe('countin');
    expect(snapshot.targets).toHaveLength(2);

    // Jump past the count-in and the single pass; the run records one pass and
    // is marked as a reading run.
    const end = performance.now() + 60_000;
    engine.tick(end);
    const finished = engine.getSnapshot();
    expect(finished.phase).toBe('complete');
    expect(finished.run?.reading).toBe(true);
    expect(finished.run?.passes).toHaveLength(1);
    expect(finished.run?.mode).toBe('timed');
    engine.dispose();
  });
});
