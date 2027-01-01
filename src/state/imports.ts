import type { ImportRawExercise } from '../music/import/build';
import type { ImportFormat } from '../music/import/model';
import {
  parseExercise,
  registerImportedExercisesProvider,
  type Exercise,
} from '../music/exercises';
import { spelledToPitchString } from '../music/pitch';
import { clearExerciseProgress } from './progress';
import { clearExerciseFingerOverrides } from './fingering';
import { StorageWriteError, createPersistentStore, saveRecoveryCopy } from './store';

/**
 * Locally imported scores ("My music"). Only the simplified exercise JSON is
 * stored — never the original MusicXML/MIDI file — and everything stays in
 * this browser's localStorage.
 */

export const IMPORTS_KEY = 'tandem.imports.v1';
export const MAX_IMPORTS = 30;
/** Character budget for the serialised store; keeps us well inside localStorage. */
export const MAX_IMPORT_CHARS = 1_000_000;
/** @deprecated Use MAX_IMPORT_CHARS; kept as an alias for existing callers. */
export const MAX_IMPORT_BYTES = MAX_IMPORT_CHARS;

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
  { version: 1 },
);

let cachedStored: StoredImports | null = null;
let cachedEntries: ImportedEntry[] = [];
const parsedById = new Map<
  string,
  { importedAt: number; format: ImportFormat; signature: string; entry: ImportedEntry }
>();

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
    // Preserve parsed exercise identity for imports that did not change, so
    // editing or deleting another score does not recreate the selected
    // exercise and swap the practice engine underneath the player.
    const next: ImportedEntry[] = [];
    const liveIds = new Set<string>();
    for (const item of stored.imports) {
      liveIds.add(item.id);
      const cached = parsedById.get(item.id);
      // Include the stored content in the key: replacing an import within the
      // same millisecond can reuse its id, timestamp and format.
      const signature = JSON.stringify(item.exercise);
      if (
        cached &&
        cached.importedAt === item.importedAt &&
        cached.format === item.format &&
        cached.signature === signature
      ) {
        next.push(cached.entry);
      } else {
        const entry: ImportedEntry = {
          id: item.id,
          importedAt: item.importedAt,
          format: item.format,
          exercise: parseExercise(item.exercise),
        };
        parsedById.set(item.id, {
          importedAt: item.importedAt,
          format: item.format,
          signature,
          entry,
        });
        next.push(entry);
      }
    }
    for (const id of Array.from(parsedById.keys())) {
      if (!liveIds.has(id)) parsedById.delete(id);
    }
    cachedEntries = next;
  }
  return cachedEntries;
}

export function getImportedExercises(): Exercise[] {
  return importedEntries().map((entry) => entry.exercise);
}

registerImportedExercisesProvider(getImportedExercises);

export function getImportedExercise(id: string): Exercise | undefined {
  return importedEntries().find((entry) => entry.id === id)?.exercise;
}

function validateImports(next: StoredImport[]): void {
  if (next.length > MAX_IMPORTS) {
    throw new Error(
      `My music is full (${MAX_IMPORTS} scores). Delete a score you no longer need, then import this one.`,
    );
  }
  const serialized = JSON.stringify({ version: 1, imports: next } satisfies StoredImports);
  if (serialized.length > MAX_IMPORT_CHARS) {
    throw new Error(
      'This score is too large to keep in My music. Choose a shorter bar range, then try again.',
    );
  }
}

/**
 * Runs an import mutation inside the store's cross-tab transaction: the
 * updater sees fresh storage, limits are re-checked against that list, and any
 * validation or storage error rejects the caller without partial writes.
 */
async function mutateImports<R>(
  update: (current: StoredImports) => {
    next: StoredImports;
    result: R;
  },
): Promise<R> {
  if (typeof window === 'undefined') {
    throw new Error('Scores can only be saved in the browser.');
  }
  try {
    return await importsStore.transact((current) => {
      const { next, result } = update(current);
      validateImports(next.imports);
      return { next, result };
    });
  } catch (error) {
    if (error instanceof StorageWriteError) {
      throw new Error(
        'Tandem couldn’t save this score because browser storage is full. Delete a score from My music and try again.',
      );
    }
    throw error;
  }
}

/**
 * Saves a validated, compact imported exercise. Passing `replaceId` overwrites
 * that import in place and clears its old progress records; if another tab
 * already removed that score, the import is saved as a new entry instead.
 */
export async function saveImportedExercise(
  raw: ImportRawExercise,
  format: ImportFormat,
  replaceId?: string,
): Promise<ImportedEntry> {
  const exercise = parseExercise(raw);
  if (exercise.track !== 'import') throw new Error('Only imported scores can be saved here.');
  const { entry, replacedId } = await mutateImports((current) => {
    const imports = current.imports;
    const replacing = replaceId !== undefined && imports.some((item) => item.id === replaceId);
    const id = replacing ? (replaceId as string) : raw.id;
    if (!replacing && imports.some((item) => item.id === id)) {
      throw new Error('An import with that ID already exists. Try importing the file again.');
    }
    const checked = id === exercise.id ? exercise : parseExercise({ ...compactRaw(exercise), id });
    const importedAt = Date.now();
    const storedExercise = compactRaw(checked);
    return {
      next: {
        version: 1,
        imports: [
          { id, importedAt, format, exercise: storedExercise },
          ...imports.filter((item) => item.id !== id),
        ],
      },
      result: {
        entry: { id, importedAt, format, exercise: parseExercise(storedExercise) },
        replacedId: replacing ? id : null,
      },
    };
  });
  if (replacedId !== null) {
    await clearExerciseProgress(replacedId);
    clearExerciseFingerOverrides(replacedId);
  }
  return entry;
}

/** Removes an import and any progress/session blocks that referenced it. */
export async function deleteImportedExercise(id: string): Promise<void> {
  const { removed } = await mutateImports((current) => {
    if (!current.imports.some((item) => item.id === id)) {
      return { next: current, result: { removed: false } };
    }
    return {
      next: { version: 1, imports: current.imports.filter((item) => item.id !== id) },
      result: { removed: true },
    };
  });
  if (!removed) return;
  // Clear overrides while the ID is absent from imports too; the tolerant
  // parser keeps every other exercise's choices and drops the orphan.
  clearExerciseFingerOverrides(id);
  await clearExerciseProgress(id);
}

/** Test hook: resets the cached view after storage changes. */
export function reloadImports(): void {
  importsStore.reload();
}
