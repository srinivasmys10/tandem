import { parsePitch, type Accidental } from './pitch';
import { resolveKeySignature, type KeySignature } from './keySignature';
import {
  computeWrittenAccidentals,
  type TieKind,
} from './engraving';
import { RAW_READING_DRILLS, readingExerciseRaw } from './readingData';

export type Hand = 'left' | 'right';
export type HandFilter = 'both' | 'left' | 'right';
export type Track = 'core' | 'songbook' | 'import' | 'reading';
export type RestHand = Hand | 'both';

export interface ExerciseNote {
  hand: Hand;
  midi: number;
  /** Spelled display name, e.g. "F♯4". */
  name: string;
  letter: number;
  accidental: Accidental;
  octave: number;
  /** octave * 7 + letter — used for staff placement. */
  diatonic: number;
  /** Onset in quarter-note beats from the start of the piece. */
  beat: number;
  /** Length in quarter-note beats. */
  duration: number;
  /**
   * Accidental to print beside this note, computed from the key signature and
   * earlier accidentals in the same bar. Undefined means no printed sign.
   */
  writtenAccidental?: Accidental;
  /** Tie to the next/previous note of the same pitch in the same hand. */
  tie?: TieKind;
  finger?: number;
  /** A tied continuation is written on the score but never struck again. */
  attack?: boolean;
}

export interface ExerciseRest {
  hand: RestHand;
  /** Onset in quarter-note beats from the start of the piece. */
  beat: number;
  /** Length in quarter-note beats. */
  duration: number;
}

export interface NoteGroup {
  beat: number;
  notes: ExerciseNote[];
}

export interface Exercise {
  id: string;
  track: Track;
  unit: number;
  order: number;
  title: string;
  subtitle: string;
  key: string;
  keySignature: KeySignature;
  timeSignature: [number, number];
  /** Quarter-note beats in one bar (4/4 = 4, 3/4 = 3, 6/8 = 3). */
  barBeats: number;
  barCount: number;
  totalBeats: number;
  /** Tempo at 100%; slower working tempos scale from here. */
  baseBpm: number;
  source: string;
  composer?: string;
  license?: string;
  sourceUrl?: string;
  tip: string;
  /** Every written note, including tie continuations, sorted by beat. */
  notes: readonly ExerciseNote[];
  /** Written rests, sorted by beat. */
  rests: readonly ExerciseRest[];
  /**
   * Attack notes that start together, across both hands, sorted by beat.
   * Tie continuations are excluded: they are held, not played again.
   */
  groups: readonly NoteGroup[];
  counts: Record<Hand, number>;
  range: { min: number; max: number };
}

export interface UnitInfo {
  id: number;
  track: Track;
  title: string;
  blurb: string;
}

export const UNITS: readonly UnitInfo[] = [
  {
    id: 1,
    track: 'core',
    title: 'Together',
    blurb: 'Both hands from the very first bar: slow steps, rocking fifths and a first waltz.',
  },
  {
    id: 2,
    track: 'core',
    title: 'In motion',
    blurb: 'Eighth notes, five-finger patterns and an echo that passes between the hands.',
  },
  {
    id: 3,
    track: 'core',
    title: 'With expression',
    blurb: 'Longer phrases, dotted rhythms, compound time and four-part harmony in miniature.',
  },
  {
    id: 4,
    track: 'songbook',
    title: 'First tunes',
    blurb: 'Eight well-loved melodies in simple two-hand settings, open from the start.',
  },
  {
    id: 5,
    track: 'songbook',
    title: 'Folk & dance',
    blurb: 'Songs and dances from Scotland, England, America and the Viennese ballroom.',
  },
  {
    id: 6,
    track: 'songbook',
    title: 'Classical & vintage pop',
    blurb: 'Concert-hall favourites and four vintage public-domain pop tunes.',
  },
];

/** Hard upper bounds so stored or backup-supplied exercises stay renderable. */
export const MAX_EXERCISE_TEXT_LENGTH = 2_000;
export const MAX_EXERCISE_NOTES = 20_000;
export const MAX_EXERCISE_RESTS = 20_000;
export const MAX_EXERCISE_BARS = 2_000;
export const MAX_EXERCISE_BEAT = 100_000;
export const MAX_EXERCISE_NOTE_DURATION = 1_000;
export const MAX_TIME_SIGNATURE_NUMERATOR = 64;
export const MAX_TIME_SIGNATURE_DENOMINATOR = 64;

export const HANDS: readonly Hand[] = ['left', 'right'];
export const MIN_TEMPO_SCALE = 0.4;
export const MAX_TEMPO_SCALE = 1;
export const TEMPO_STEP = 0.05;

/** Stable key for a written note; used to look up live target state. */
export function noteKey(note: Pick<ExerciseNote, 'beat' | 'hand' | 'midi'>): string {
  return `${note.beat}:${note.hand}:${note.midi}`;
}

export function handLabel(hand: Hand): string {
  return hand === 'left' ? 'Left hand' : 'Right hand';
}

export function handShort(hand: Hand): string {
  return hand === 'left' ? 'Left' : 'Right';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(raw: Record<string, unknown>, field: string, id: string): string {
  const value = raw[field];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Exercise ${id}: "${field}" must be a non-empty string`);
  }
  if (value.length > MAX_EXERCISE_TEXT_LENGTH) {
    throw new Error(`Exercise ${id}: "${field}" is too long`);
  }
  return value;
}

/**
 * Validates one exercise JSON object and resolves its notes.
 * Hand ownership comes only from each note's written "hand" field —
 * never from which side of the keyboard the pitch happens to sit on.
 */
export function parseExercise(raw: unknown): Exercise {
  if (!isRecord(raw)) throw new Error('Exercise must be a JSON object');
  const fallbackId = typeof raw.id === 'string' ? raw.id : '(no id)';

  const id = requireString(raw, 'id', fallbackId);
  const title = requireString(raw, 'title', id);
  const subtitle = requireString(raw, 'subtitle', id);
  const key = requireString(raw, 'key', id);
  const source = requireString(raw, 'source', id);
  const tip = requireString(raw, 'tip', id);

  const track = raw.track === undefined ? 'core' : raw.track;
  if (track !== 'core' && track !== 'songbook' && track !== 'import' && track !== 'reading') {
    throw new Error(`Exercise ${id}: "track" must be "core", "songbook", "import" or "reading"`);
  }
  const optionalString = (field: string): string | undefined => {
    const value = raw[field];
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || value.trim() === '') {
      throw new Error(`Exercise ${id}: "${field}" must be a non-empty string when present`);
    }
    if (value.length > MAX_EXERCISE_TEXT_LENGTH) {
      throw new Error(`Exercise ${id}: "${field}" is too long`);
    }
    return value;
  };
  const composer = optionalString('composer');
  const license = optionalString('license');
  const sourceUrl = optionalString('sourceUrl');
  if (sourceUrl !== undefined) {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(sourceUrl);
    } catch {
      throw new Error(`Exercise ${id}: "sourceUrl" must be a valid URL`);
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`Exercise ${id}: "sourceUrl" must start with http:// or https://`);
    }
  }
  if (track === 'songbook' && (composer === undefined || license === undefined)) {
    throw new Error(`Exercise ${id}: songbook pieces must carry "composer" and "license"`);
  }

  const unit = raw.unit;
  const order = raw.order;
  const baseBpm = raw.baseBpm;
  const minimumUnit = track === 'import' || track === 'reading' ? 0 : 1;
  if (typeof unit !== 'number' || !Number.isInteger(unit) || unit < minimumUnit) {
    throw new Error(
      `Exercise ${id}: "unit" must be ${minimumUnit === 0 ? 'a non-negative' : 'a positive'} integer`,
    );
  }
  if (typeof order !== 'number' || !Number.isInteger(order) || order < minimumUnit) {
    throw new Error(
      `Exercise ${id}: "order" must be ${minimumUnit === 0 ? 'a non-negative' : 'a positive'} integer`,
    );
  }
  if (typeof baseBpm !== 'number' || !Number.isFinite(baseBpm) || baseBpm < 30 || baseBpm > 208) {
    throw new Error(`Exercise ${id}: "baseBpm" must be between 30 and 208`);
  }

  const timeSignature = raw.timeSignature;
  if (
    !Array.isArray(timeSignature) ||
    timeSignature.length !== 2 ||
    !timeSignature.every((part) => typeof part === 'number' && Number.isInteger(part) && part > 0) ||
    timeSignature[0] > MAX_TIME_SIGNATURE_NUMERATOR ||
    timeSignature[1] < 2 ||
    timeSignature[1] > MAX_TIME_SIGNATURE_DENOMINATOR
  ) {
    throw new Error(`Exercise ${id}: "timeSignature" must be [beats, unit]`);
  }
  const [numerator, denominator] = timeSignature as [number, number];
  const barBeats = (numerator * 4) / denominator;
  const keySignature = resolveKeySignature(raw.keySignature, key);

  if (!Array.isArray(raw.notes) || raw.notes.length === 0) {
    throw new Error(`Exercise ${id}: "notes" must be a non-empty array`);
  }
  if (raw.notes.length > MAX_EXERCISE_NOTES) {
    throw new Error(`Exercise ${id}: has too many notes (${raw.notes.length})`);
  }

  const rests: ExerciseRest[] = [];
  if (raw.rests !== undefined) {
    if (!Array.isArray(raw.rests)) {
      throw new Error(`Exercise ${id}: "rests" must be an array when present`);
    }
    if (raw.rests.length > MAX_EXERCISE_RESTS) {
      throw new Error(`Exercise ${id}: has too many rests (${raw.rests.length})`);
    }
    raw.rests.forEach((entry, index) => {
      if (!isRecord(entry)) throw new Error(`Exercise ${id}: rest ${index} must be an object`);
      const hand = entry.hand;
      if (hand !== 'left' && hand !== 'right' && hand !== 'both') {
        throw new Error(`Exercise ${id}: rest ${index} has hand "${String(hand)}"`);
      }
      const beat = entry.beat;
      const duration = entry.duration;
      if (typeof beat !== 'number' || !Number.isFinite(beat) || beat < 0 || beat > MAX_EXERCISE_BEAT) {
        throw new Error(`Exercise ${id}: rest ${index} has an invalid beat`);
      }
      if (
        typeof duration !== 'number' ||
        !Number.isFinite(duration) ||
        duration <= 0 ||
        duration > MAX_EXERCISE_NOTE_DURATION ||
        !Number.isFinite(beat + duration)
      ) {
        throw new Error(`Exercise ${id}: rest ${index} has an invalid duration`);
      }
      rests.push({ hand, beat, duration });
    });
    rests.sort(
      (a, b) =>
        a.beat - b.beat ||
        (a.hand === b.hand ? 0 : a.hand === 'both' ? 1 : b.hand === 'both' ? -1 : a.hand === 'left' ? -1 : 1),
    );
  }

  const notes: ExerciseNote[] = raw.notes.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`Exercise ${id}: note ${index} must be an object`);
    const hand = entry.hand;
    if (hand !== 'left' && hand !== 'right') {
      throw new Error(`Exercise ${id}: note ${index} has hand "${String(hand)}"`);
    }
    if (typeof entry.pitch !== 'string') {
      throw new Error(`Exercise ${id}: note ${index} is missing a pitch`);
    }
    let spelled;
    try {
      spelled = parsePitch(entry.pitch);
    } catch (error) {
      throw new Error(`Exercise ${id}: note ${index} — ${(error as Error).message}`);
    }
    if (spelled.midi < 21 || spelled.midi > 108) {
      throw new Error(`Exercise ${id}: note ${index} (${entry.pitch}) is outside the 88 keys`);
    }
    const beat = entry.beat;
    const duration = entry.duration;
    if (typeof beat !== 'number' || !Number.isFinite(beat) || beat < 0 || beat > MAX_EXERCISE_BEAT) {
      throw new Error(`Exercise ${id}: note ${index} has an invalid beat`);
    }
    if (
      typeof duration !== 'number' ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > MAX_EXERCISE_NOTE_DURATION ||
      !Number.isFinite(beat + duration)
    ) {
      throw new Error(`Exercise ${id}: note ${index} has an invalid duration`);
    }
    const note: ExerciseNote = {
      hand,
      midi: spelled.midi,
      name: spelled.name,
      letter: spelled.letter,
      accidental: spelled.accidental,
      octave: spelled.octave,
      diatonic: spelled.diatonic,
      beat,
      duration,
      attack: true,
    };
    if (entry.tie !== undefined) {
      if (entry.tie !== 'start' && entry.tie !== 'stop' && entry.tie !== 'continue') {
        throw new Error(`Exercise ${id}: note ${index} has an invalid tie`);
      }
      note.tie = entry.tie;
      if (entry.tie === 'stop' || entry.tie === 'continue') note.attack = false;
    }
    if (entry.finger !== undefined) {
      const finger = entry.finger;
      if (typeof finger !== 'number' || !Number.isInteger(finger) || finger < 1 || finger > 5) {
        throw new Error(`Exercise ${id}: note ${index} has an invalid finger`);
      }
      note.finger = finger;
    }
    return note;
  });

  // Sort by onset, then left before right, then pitch.
  notes.sort(
    (a, b) =>
      a.beat - b.beat ||
      (a.hand === b.hand ? 0 : a.hand === 'left' ? -1 : 1) ||
      a.midi - b.midi,
  );

  // A note's key is its engine target id. Two notes sharing it would be
  // marked hit or missed together, so reject duplicate identities.
  const seenNotes = new Set<string>();
  for (const note of notes) {
    const key = noteKey(note);
    if (seenNotes.has(key)) {
      throw new Error(
        `Exercise ${id}: duplicate note at beat ${note.beat} (${note.name}, ${note.hand} hand)`,
      );
    }
    seenNotes.add(key);
  }

  // Print accidentals from the key signature and earlier accidentals in the
  // same bar; tied continuations inherit the previous note's accidental.
  const written = computeWrittenAccidentals(notes, barBeats, keySignature);
  notes.forEach((note, index) => {
    const accidental = written[index];
    if (accidental !== undefined) note.writtenAccidental = accidental;
  });

  const groups: NoteGroup[] = [];
  for (const note of notes) {
    if (note.attack === false) continue;
    const last = groups[groups.length - 1];
    if (last && Math.abs(last.beat - note.beat) < 1e-6) {
      last.notes.push(note);
    } else {
      groups.push({ beat: note.beat, notes: [note] });
    }
  }

  let maxEnd = 0;
  const counts: Record<Hand, number> = { left: 0, right: 0 };
  let min = 128;
  let max = 0;
  for (const note of notes) {
    maxEnd = Math.max(maxEnd, note.beat + note.duration);
    if (note.attack !== false) counts[note.hand] += 1;
    min = Math.min(min, note.midi);
    max = Math.max(max, note.midi);
  }
  for (const rest of rests) {
    maxEnd = Math.max(maxEnd, rest.beat + rest.duration);
  }
  const barCount = Math.max(1, Math.ceil(maxEnd / barBeats - 1e-6));
  if (barCount > MAX_EXERCISE_BARS) {
    throw new Error(`Exercise ${id}: is too long (${barCount} bars, maximum ${MAX_EXERCISE_BARS})`);
  }

  return {
    id,
    track,
    unit,
    order,
    title,
    subtitle,
    key,
    keySignature,
    timeSignature: [numerator, denominator],
    barBeats,
    barCount,
    totalBeats: barCount * barBeats,
    baseBpm,
    source,
    ...(composer !== undefined ? { composer } : {}),
    ...(license !== undefined ? { license } : {}),
    ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    tip,
    notes,
    rests,
    groups,
    counts,
    range: { min, max },
  };
}

const libraryModules = import.meta.glob('./library/*.json', {
  eager: true,
  import: 'default',
}) as Record<string, unknown>;

/** Every exercise JSON in src/music/library/, sorted into curriculum order. */
export const LIBRARY: readonly Exercise[] = Object.entries(libraryModules)
  .map(([path, raw]) => {
    try {
      return parseExercise(raw);
    } catch (error) {
      throw new Error(`Could not load ${path}: ${(error as Error).message}`);
    }
  })
  .sort((a, b) => a.unit - b.unit || a.order - b.order);

let exerciseOverlay: readonly Exercise[] = [];

/**
 * Local imports are provided by state/imports through this registration hook,
 * so the exercise catalogue never imports state at runtime (which used to form
 * a music → state → music cycle).
 */
let importedExercisesProvider: (() => readonly Exercise[]) | null = null;

export function registerImportedExercisesProvider(provider: () => readonly Exercise[]): void {
  importedExercisesProvider = provider;
}

function getImportedExercises(): readonly Exercise[] {
  return importedExercisesProvider?.() ?? [];
}

/**
 * Temporarily resolves extra exercises during backup validation, so progress
 * or settings that reference an import arriving in the same backup validate
 * before anything is written.
 */
export function withExerciseOverlay<T>(exercises: readonly Exercise[], run: () => T): T {
  const previous = exerciseOverlay;
  exerciseOverlay = exercises;
  try {
    return run();
  } finally {
    exerciseOverlay = previous;
  }
}

/** Sight-reading drills, parsed from src/music/readingData.ts. Never in LIBRARY. */
export const READING_EXERCISES: readonly Exercise[] = RAW_READING_DRILLS.map((raw) =>
  parseExercise(readingExerciseRaw(raw)),
);

/** Exercises stored locally under "My music" (validated by state/imports). */
export function getExercise(id: string): Exercise | undefined {
  return (
    LIBRARY.find((exercise) => exercise.id === id) ??
    READING_EXERCISES.find((exercise) => exercise.id === id) ??
    exerciseOverlay.find((exercise) => exercise.id === id) ??
    getImportedExercises().find((exercise) => exercise.id === id)
  );
}

/** Library exercises, reading drills and any local imports. */
export function allExercises(): Exercise[] {
  return [...LIBRARY, ...READING_EXERCISES, ...getImportedExercises()];
}

export function exerciseIndex(id: string): number {
  return LIBRARY.findIndex((exercise) => exercise.id === id);
}

/** The twelve core curriculum pieces, in unlock order. */
export const CORE_LIBRARY: readonly Exercise[] = LIBRARY.filter(
  (exercise) => exercise.track === 'core',
);

/** The Songbook tunes, open from the start and counted separately from the core. */
export const SONGBOOK_LIBRARY: readonly Exercise[] = LIBRARY.filter(
  (exercise) => exercise.track === 'songbook',
);

export function unitInfo(unit: number): UnitInfo | undefined {
  return UNITS.find((entry) => entry.id === unit);
}

export function trackUnits(track: Track): readonly UnitInfo[] {
  return UNITS.filter((entry) => entry.track === track);
}

/** 1-based position of a unit within its own track (Songbook 1, 2, 3). */
export function unitTrackNumber(unit: number): number {
  const entry = unitInfo(unit);
  if (!entry) return unit;
  const units = trackUnits(entry.track);
  const index = units.findIndex((item) => item.id === unit);
  return index >= 0 ? index + 1 : unit;
}

/** Tab and eyebrow label: "Unit 1" for the core, "Songbook 1" for the extras. */
export function unitLabel(unit: number): string {
  const entry = unitInfo(unit);
  if (!entry) return `Unit ${unit}`;
  return entry.track === 'songbook'
    ? `Songbook ${unitTrackNumber(unit)}`
    : `Unit ${entry.id}`;
}

/** Within-track numbering: "1.1" in Unit 1, or "1.1" in Songbook 1. */
export function exerciseNumber(exercise: Pick<Exercise, 'unit' | 'order'>): string {
  return `${unitTrackNumber(exercise.unit)}.${exercise.order}`;
}

export interface RegionGroup {
  beat: number;
  notes: ExerciseNote[];
}

export interface Region {
  fromBeat: number;
  toBeat: number;
  fromBar: number;
  toBar: number;
  barCount: number;
  /** Groups inside the region for the selected hands, sorted by beat. */
  groups: RegionGroup[];
  counts: Record<Hand, number>;
  total: number;
  hands: HandFilter;
}

export function handSelected(filter: HandFilter, hand: Hand): boolean {
  return filter === 'both' || filter === hand;
}

export function clampBarRange(exercise: Exercise, fromBar: number, toBar: number) {
  const last = exercise.barCount - 1;
  const a = Math.min(last, Math.max(0, Math.round(fromBar)));
  const b = Math.min(last, Math.max(0, Math.round(toBar)));
  return a <= b ? { fromBar: a, toBar: b } : { fromBar: b, toBar: a };
}

/** Builds the slice of an exercise that a pass will play: a loop of whole bars, one or both hands. */
export function buildRegion(
  exercise: Exercise,
  hands: HandFilter,
  fromBarRaw: number,
  toBarRaw: number,
): Region {
  const { fromBar, toBar } = clampBarRange(exercise, fromBarRaw, toBarRaw);
  const fromBeat = fromBar * exercise.barBeats;
  const toBeat = (toBar + 1) * exercise.barBeats;
  const counts: Record<Hand, number> = { left: 0, right: 0 };
  const groups: RegionGroup[] = [];

  for (const group of exercise.groups) {
    if (group.beat < fromBeat - 1e-6 || group.beat >= toBeat - 1e-6) continue;
    const notes = group.notes.filter((note) => handSelected(hands, note.hand));
    if (notes.length === 0) continue;
    for (const note of notes) counts[note.hand] += 1;
    groups.push({ beat: group.beat, notes });
  }

  return {
    fromBeat,
    toBeat,
    fromBar,
    toBar,
    barCount: toBar - fromBar + 1,
    groups,
    counts,
    total: groups.reduce((sum, group) => sum + group.notes.length, 0),
    hands,
  };
}

/** Formats a beat length as a readable duration at a given tempo. */
export function describeBeatDuration(barBeats: number, beatMs: number): string {
  const seconds = Math.round((barBeats * beatMs) / 100) / 10;
  return `${seconds.toFixed(seconds % 1 === 0 ? 0 : 1)} s`;
}
