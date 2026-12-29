import type { ImportRawExercise } from '../music/import/build';
import type { ImportFormat } from '../music/import/model';
import { parseExercise, type Exercise } from '../music/exercises';
import { spelledToPitchString } from '../music/pitch';
import { clearExerciseProgress } from './progress';
import { clearExerciseFingerOverrides } from './fingering';
import { createPersistentStore, saveRecoveryCopy } from './store';

/**
 * Locally imported scores ("My music"). Only the simplified exercise JSON is
 * stored — never the original MusicXML/MIDI file — and everything stays in
 * this browser's localStorage.
 */

export const IMPORTS_KEY = 'tandem.imports.v1';
export const MAX_IMPORTS = 30;
/** Character budget for the serialized store; keeps us well inside localStorage. */
export const MAX_IMPORT_BYTES = 1_000_000;

export interface StoredImport {
  id: string;
  importedAt: number;
  format: ImportFormat;
  exercise: ImportRawExercise;
}

export interface StoredImports {
  version: 1;
  imports: StoredImport[];
}

export interface ImportedEntry {
  id: string;
  importedAt: number;
  format: ImportFormat;
  exercise: Exercise;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function compactRaw(exercise: Exercise): ImportRawExercise {
  return {
    id: exercise.id,
    track: 'import',
    unit: 0,
    order: 0,
    title: exercise.title,
    subtitle: exercise.subtitle,
    key: exercise.key,
    keySignature: exercise.keySignature,
    timeSignature: exercise.timeSignature,
    baseBpm: exercise.baseBpm,
    source: exercise.source,
    ...(exercise.composer ? { composer: exercise.composer } : {}),
    tip: exercise.tip,
    notes: exercise.notes.map((note) => ({
      hand: note.hand,
      pitch: spelledToPitchString(note.letter, note.accidental, note.octave),
      beat: note.beat,
      duration: note.duration,
      ...(note.tie !== undefined ? { tie: note.tie } : {}),
      ...(note.finger !== undefined ? { finger: note.finger } : {}),
    })),
    ...(exercise.rests.length > 0
      ? {
          rests: exercise.rests.map((rest) => ({
            hand: rest.hand,
            beat: rest.beat,
            duration: rest.duration,
          })),
        }
      : {}),
  };
}

function normalizeStoredImport(raw: unknown): StoredImport | null {
  if (!isRecord(raw)) return null;
  if (typeof raw.id !== 'string' || raw.id.trim() === '' || !raw.id.startsWith('import-')) return null;
  if (typeof raw.importedAt !== 'number' || !Number.isFinite(raw.importedAt)) return null;
  if (raw.format !== 'musicxml' && raw.format !== 'midi') return null;
  let exercise: Exercise;
  try {
    exercise = parseExercise(raw.exercise);
  } catch {
    return null;
  }
  if (exercise.track !== 'import' || exercise.id !== raw.id) return null;
  return {
    id: raw.id,
    importedAt: raw.importedAt,
    format: raw.format,
    exercise: compactRaw(exercise),
  };
}

/** Strict normaliser for tandem.imports.v1 and backups; rejects anything damaged. */
export function normalizeImports(raw: unknown): StoredImports | null {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.imports)) return null;
  if (raw.imports.length > MAX_IMPORTS) return null;
  const seen = new Set<string>();
  const imports: StoredImport[] = [];
  for (const item of raw.imports) {
    const parsed = normalizeStoredImport(item);
    if (!parsed || seen.has(parsed.id)) return null;
    seen.add(parsed.id);
    imports.push(parsed);
  }
  return { version: 1, imports };
}

const EMPTY_IMPORTS: StoredImports = { version: 1, imports: [] };

export interface LiveImportsResult {
  state: StoredImports;
  /** Number of entries skipped because they were damaged or duplicated. */
  dropped: number;
}

/**
 * Lenient normaliser for the live store: a single damaged import is skipped
 * instead of discarding every other saved score.
 */
export function normalizeImportsLive(raw: unknown): LiveImportsResult | null {
  if (!isRecord(raw) || raw.version !== 1 || !Array.isArray(raw.imports)) return null;
  let dropped = 0;
  const seen = new Set<string>();
  const imports: StoredImport[] = [];
  for (const item of raw.imports) {
    const parsed = normalizeStoredImport(item);
    if (!parsed || seen.has(parsed.id)) {
      dropped += 1;
      continue;
    }
    if (imports.length >= MAX_IMPORTS) {
      dropped += 1;
      continue;
    }
    seen.add(parsed.id);
    imports.push(parsed);
  }
  return { state: { version: 1, imports }, dropped };
}

function parseStoredImports(raw: unknown, rawText: string): StoredImports | null {
  const normalized = normalizeImportsLive(raw);
  if (!normalized) return null;
  if (normalized.dropped > 0) saveRecoveryCopy(IMPORTS_KEY, rawText);
  return normalized.state;
}

export const importsStore = createPersistentStore<StoredImports>(
  IMPORTS_KEY,
  EMPTY_IMPORTS,
  parseStoredImports,
);

let cachedStored: StoredImports | null = null;
let cachedEntries: ImportedEntry[] = [];

/** Imported exercises from an arbitrary stored snapshot (used for backup validation). */
export function exercisesFromStoredImports(stored: StoredImports): Exercise[] {
  const result: Exercise[] = [];
  for (const item of stored.imports) {
    try {
      result.push(parseExercise(item.exercise));
    } catch {
      // normalizeImports already validated; ignore impossible failures.
    }
  }
  return result;
}

export function importedEntries(): ImportedEntry[] {
  const stored = importsStore.get();
  if (stored !== cachedStored) {
    cachedStored = stored;
    cachedEntries = stored.imports.map((item) => ({
      ...item,
      exercise: parseExercise(item.exercise),
    }));
  }
  return cachedEntries;
}

export function getImportedExercises(): Exercise[] {
  return importedEntries().map((entry) => entry.exercise);
}

export function getImportedExercise(id: string): Exercise | undefined {
  return importedEntries().find((entry) => entry.id === id)?.exercise;
}

function writeImports(next: StoredImport[]): void {
  if (next.length > MAX_IMPORTS) {
    throw new Error(
      `My music is full (${MAX_IMPORTS} scores). Delete a score you no longer need, then import this one.`,
    );
  }
  const stored: StoredImports = { version: 1, imports: next };
  const serialized = JSON.stringify(stored);
  if (serialized.length > MAX_IMPORT_BYTES) {
    throw new Error(
      'This score is too large to keep in My music. Choose a shorter bar range, then try again.',
    );
  }
  if (typeof window === 'undefined') {
    throw new Error('Scores can only be saved in the browser.');
  }
  try {
    window.localStorage.setItem(IMPORTS_KEY, serialized);
  } catch {
    throw new Error(
      'Tandem couldn’t save this score because browser storage is full. Delete a score from My music and try again.',
    );
  }
  importsStore.reload();
}

/**
 * Saves a validated, compact imported exercise. Passing `replaceId` overwrites
 * that import in place and clears its old progress records.
 */
export function saveImportedExercise(
  raw: ImportRawExercise,
  format: ImportFormat,
  replaceId?: string,
): ImportedEntry {
  const exercise = parseExercise(raw);
  if (exercise.track !== 'import') throw new Error('Only imported scores can be saved here.');
  const current = importsStore.get().imports;
  const replacing = replaceId !== undefined && current.some((item) => item.id === replaceId);
  const id = replacing ? (replaceId as string) : raw.id;
  if (!replacing && current.some((item) => item.id === id)) {
    throw new Error('An import with that ID already exists. Try importing the file again.');
  }
  const checked = id === exercise.id ? exercise : parseExercise({ ...compactRaw(exercise), id });
  const next: StoredImport[] = [
    {
      id,
      importedAt: Date.now(),
      format,
      exercise: compactRaw(checked),
    },
    ...current.filter((item) => item.id !== id),
  ];
  writeImports(next);
  if (replacing) {
    clearExerciseProgress(id);
    clearExerciseFingerOverrides(id);
  }
  return importedEntries().find((entry) => entry.id === id) as ImportedEntry;
}

/** Removes an import and any progress/session blocks that referenced it. */
export function deleteImportedExercise(id: string): void {
  const current = importsStore.get().imports;
  if (!current.some((item) => item.id === id)) return;
  writeImports(current.filter((item) => item.id !== id));
  clearExerciseProgress(id);
  clearExerciseFingerOverrides(id);
}

/** Test hook: resets the cached view after storage changes. */
export function reloadImports(): void {
  importsStore.reload();
}
