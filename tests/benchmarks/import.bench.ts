import { test } from 'vitest';
import { parseExercise, type Exercise } from '../../src/music/exercises';
import { MAX_MIDI_NOTES, parseMidi } from '../../src/music/import';
import { suggestFingers } from '../../src/music/fingering';

function exerciseFrom(notes: Record<string, unknown>[]): Exercise {
  return parseExercise({
    id: 'bench',
    track: 'import',
    unit: 0,
    order: 0,
    title: 'Bench',
    subtitle: 's',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 60,
    source: 'Original',
    tip: 't',
    notes,
  });
}

function overlappingMidi(count: number): Uint8Array {
  const events: number[] = [];
  for (let index = 0; index < count; index += 1) {
    if (index === 0) events.push(0x00, 0x90, 0x3c, 0x50);
    else events.push(0x00, 0x3c, 0x50);
  }
  for (let index = 0; index < count; index += 1) {
    const delta = index === 0 ? 0x83 : 0x00;
    if (index === 0) events.push(delta, 0x60, 0x80, 0x3c, 0x00);
    else events.push(0x00, 0x3c, 0x00);
  }
  events.push(0x00, 0xff, 0x2f, 0x00);
  return new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6,
    0, 0, 0, 1, 0x01, 0xe0,
    0x4d, 0x54, 0x72, 0x6b,
    (events.length >>> 24) & 255,
    (events.length >>> 16) & 255,
    (events.length >>> 8) & 255,
    events.length & 255,
    ...events,
  ]);
}

const midi = overlappingMidi(MAX_MIDI_NOTES);
const longExercise = exerciseFrom(
  Array.from({ length: 1400 }, (_, index) => ({
    hand: index % 3 === 0 ? 'left' : 'right',
    pitch: index % 3 === 0 ? `C3` : `C4`,
    beat: index * 0.5,
    duration: 0.5,
  })),
);

test('import parsing performance', async ({ bench }) => {
  await bench('parseMidi at the note cap with overlapping pitches', () => {
    parseMidi(midi, 'bench.mid');
  }).run();
  await bench('suggestFingers for a 1400-note import', () => {
    suggestFingers(longExercise);
  }).run();
});
