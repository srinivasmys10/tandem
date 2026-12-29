/**
 * Authors the Tandem exercise library.
 *
 * Run `node scripts/generate-exercises.mjs` to regenerate the JSON files in
 * src/music/library/. The JSON files are what the app loads; this script only
 * makes them comfortable to write and checks bar lengths.
 *
 * Token syntax:  PITCH[/FINGER][:DURATION]  joined with "+" for chords.
 *   e.g. C4/1:1   "C4, finger 1, one beat"      r:2   "rest for two beats"
 * Bars are separated by "|" and must each add up to the time signature.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { UNIT_1 } from './exercises/unit1.mjs';
import { UNIT_2 } from './exercises/unit2.mjs';
import { UNIT_3 } from './exercises/unit3.mjs';
import { SONGBOOK } from './exercises/songbook.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'src/music/library');
fs.mkdirSync(outDir, { recursive: true });

const SEMITONES = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const MAJOR_FIFTHS = {
  Cb: -7, Gb: -6, Db: -5, Ab: -4, Eb: -3, Bb: -2, F: -1,
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7,
};
const MINOR_FIFTHS = {
  Ab: -7, Eb: -6, Bb: -5, F: -4, C: -3, G: -2, D: -1,
  A: 0, E: 1, B: 2, 'F#': 3, 'C#': 4, 'G#': 5, 'D#': 6, 'A#': 7,
};

function keySignatureFor(key) {
  const cleaned = String(key).trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, ' ');
  const match = /^([A-Ga-g])([#b]?)(?:\s+(major|minor|maj|min))?$/i.exec(cleaned);
  if (!match) throw new Error(`Unrecognised key: ${key}`);
  const tonic = `${match[1].toUpperCase()}${match[2]}`;
  const mode = /^(minor|min)$/i.test(match[3] ?? '') ? 'minor' : 'major';
  const fifths = (mode === 'minor' ? MINOR_FIFTHS : MAJOR_FIFTHS)[tonic];
  if (fifths === undefined) throw new Error(`Unrecognised key: ${key}`);
  return { fifths, mode };
}

function pitchToMidi(pitch) {
  const match = /^([A-G])([#b]?)(-?\d)$/.exec(pitch);
  if (!match) throw new Error(`Bad pitch: ${pitch}`);
  const [, letter, accidental, octave] = match;
  const offset = accidental === '#' ? 1 : accidental === 'b' ? -1 : 0;
  return 12 * (Number(octave) + 1) + SEMITONES[letter] + offset;
}

function parseHand(source, barBeats, label) {
  const bars = source.split('|').map((bar) => bar.trim());
  const notes = [];
  const rests = [];
  let beat = 0;
  bars.forEach((bar, barIndex) => {
    let barTotal = 0;
    const tokens = bar.split(/\s+/).filter(Boolean);
    for (const token of tokens) {
      const [head, durationRaw] = token.split(':');
      const duration = durationRaw === undefined ? 1 : Number(durationRaw);
      if (!Number.isFinite(duration) || duration <= 0) {
        throw new Error(`${label} bar ${barIndex + 1}: bad duration in "${token}"`);
      }
      if (head === 'r') {
        rests.push({
          hand: label,
          beat: Number((beat + barTotal).toFixed(4)),
          duration: Number(duration.toFixed(4)),
        });
        barTotal += duration;
        continue;
      }
      for (const part of head.split('+')) {
        const [pitch, fingerRaw] = part.split('/');
        const midi = pitchToMidi(pitch);
        if (midi < 21 || midi > 108) throw new Error(`${label}: ${pitch} is outside the 88 keys`);
        const note = {
          hand: label,
          pitch,
          beat: Number((beat + barTotal).toFixed(4)),
          duration: Number(duration.toFixed(4)),
        };
        if (fingerRaw !== undefined) {
          const finger = Number(fingerRaw);
          if (!Number.isInteger(finger) || finger < 1 || finger > 5) {
            throw new Error(`${label} bar ${barIndex + 1}: bad finger in "${token}"`);
          }
          note.finger = finger;
        }
        notes.push(note);
      }
      barTotal += duration;
    }
    if (Math.abs(barTotal - barBeats) > 1e-6) {
      throw new Error(
        `${label} bar ${barIndex + 1}: adds up to ${barTotal} beats, expected ${barBeats} in "${bar}"`,
      );
    }
    beat += barBeats;
  });
  return { notes, rests };
}

const all = [...UNIT_1, ...UNIT_2, ...UNIT_3, ...SONGBOOK];
const seen = new Set();

for (const exercise of all) {
  const [numerator, denominator] = exercise.timeSignature;
  const barBeats = (numerator * 4) / denominator;
  if (seen.has(exercise.id)) throw new Error(`Duplicate id ${exercise.id}`);
  seen.add(exercise.id);

  const left = parseHand(exercise.left, barBeats, 'left');
  const right = parseHand(exercise.right, barBeats, 'right');
  const notes = [...left.notes, ...right.notes].sort(
    (a, b) => a.beat - b.beat || (a.hand === b.hand ? 0 : a.hand === 'left' ? -1 : 1),
  );
  const rests = [...left.rests, ...right.rests].sort(
    (a, b) => a.beat - b.beat || (a.hand === b.hand ? 0 : a.hand === 'left' ? -1 : 1),
  );

  // A note's beat, hand and pitch together are its engine target id, so two
  // identical notes in one hand would share a target. Left and right sharing
  // a pitch on the same beat also cannot be told apart from MIDI input.
  const seenNotes = new Set();
  const sounding = new Map();
  for (const note of notes) {
    const midi = pitchToMidi(note.pitch);
    const noteId = `${note.beat}:${note.hand}:${midi}`;
    if (seenNotes.has(noteId)) {
      throw new Error(
        `${exercise.id}: duplicate ${note.pitch} in the ${note.hand} hand at beat ${note.beat}`,
      );
    }
    seenNotes.add(noteId);
    const soundingId = `${note.beat}:${midi}`;
    if (sounding.has(soundingId) && sounding.get(soundingId) !== note.hand) {
      throw new Error(`${exercise.id}: both hands play ${note.pitch} at beat ${note.beat}`);
    }
    sounding.set(soundingId, note.hand);
  }

  const json = {
    id: exercise.id,
    track: exercise.track ?? 'core',
    unit: exercise.unit,
    order: exercise.order,
    title: exercise.title,
    subtitle: exercise.subtitle,
    key: exercise.key,
    keySignature: exercise.keySignature ?? keySignatureFor(exercise.key),
    timeSignature: exercise.timeSignature,
    baseBpm: exercise.baseBpm,
    source: exercise.source ?? 'Original',
    ...(exercise.composer !== undefined ? { composer: exercise.composer } : {}),
    ...(exercise.license !== undefined ? { license: exercise.license } : {}),
    ...(exercise.sourceUrl !== undefined ? { sourceUrl: exercise.sourceUrl } : {}),
    tip: exercise.tip,
    notes,
    rests,
  };
  fs.writeFileSync(path.join(outDir, `${exercise.id}.json`), JSON.stringify(json, null, 2) + '\n');

  const counts = { left: 0, right: 0 };
  for (const note of notes) counts[note.hand] += 1;
  const bars = notes.reduce((max, n) => Math.max(max, n.beat + n.duration), 0) / barBeats;
  console.log(
    `${String(exercise.unit)}.${String(exercise.order).padEnd(2)} ${exercise.id.padEnd(16)} ${String(bars).padStart(2)} bars  L ${String(counts.left).padStart(3)}  R ${String(counts.right).padStart(3)}  ${exercise.baseBpm} bpm`,
  );
}
console.log(`\nWrote ${all.length} exercises to src/music/library/`);
