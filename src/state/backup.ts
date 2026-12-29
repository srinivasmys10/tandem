import { getExercise, withExerciseOverlay } from '../music/exercises';
import {
  IMPORTS_KEY,
  exercisesFromStoredImports,
  normalizeImports,
  type StoredImports,
} from './imports';
import {
  normalizeProgress,
  PROGRESS_KEY,
  type ProgressState,
} from './progress';
import { normalizePracticeSettings, PRACTICE_SETTINGS_KEY } from './practiceSettings';
import { normalizeShortcuts, SHORTCUT_KEY } from './shortcuts';
import { FINGERING_KEY, normalizeFingerOverrides } from './fingering';
import {
  BACKUP_META_KEY,
  normalizeBackupMeta,
  stampBackupExported,
  stampBackupImported,
} from './backupMeta';
import { RESTORE_EVENT } from './store';

/**
 * Backup of everything Tandem keeps in localStorage. Backups are plain JSON
 * files the user chooses where to keep; nothing is uploaded anywhere.
 */

export const BACKUP_VERSION = 1;

const METRONOME_KEY = 'tandem.metronome';
const SOUND_ENABLED_KEY = 'tandem.sound.enabled';
const SOUND_VOLUME_KEY = 'tandem.sound.volume';

// Imports come first: progress and practice settings may reference imported
// IDs, so they must be restored and refreshed before those sections load.
export const BACKUP_KEYS = [
  IMPORTS_KEY,
  PROGRESS_KEY,
  PRACTICE_SETTINGS_KEY,
  SHORTCUT_KEY,
  METRONOME_KEY,
  SOUND_ENABLED_KEY,
  SOUND_VOLUME_KEY,
  FINGERING_KEY,
  BACKUP_META_KEY,
] as const;

export type BackupKey = (typeof BACKUP_KEYS)[number];

export interface BackupFile {
  app: 'tandem';
  kind: 'backup';
  version: number;
  exportedAt: string;
  data: Partial<Record<BackupKey, unknown>>;
}

function isMetronome(value: unknown): value is { bpm: number; beats: number } {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.bpm === 'number' &&
    Number.isInteger(record.bpm) &&
    record.bpm >= 40 &&
    record.bpm <= 208 &&
    typeof record.beats === 'number' &&
    [2, 3, 4, 6].includes(record.beats)
  );
}

const VALIDATORS: { [K in BackupKey]: (value: unknown) => unknown | null } = {
  [PROGRESS_KEY]: (value) => normalizeProgress(value),
  [PRACTICE_SETTINGS_KEY]: (value) => normalizePracticeSettings(value),
  [IMPORTS_KEY]: (value) => normalizeImports(value),
  [SHORTCUT_KEY]: (value) => normalizeShortcuts(value),
  [METRONOME_KEY]: (value) => (isMetronome(value) ? value : null),
  [SOUND_ENABLED_KEY]: (value) => (typeof value === 'boolean' ? value : null),
  [SOUND_VOLUME_KEY]: (value) =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null,
  [FINGERING_KEY]: (value) => normalizeFingerOverrides(value),
  [BACKUP_META_KEY]: (value) => normalizeBackupMeta(value),
};

/**
 * Progress for an exported backup. Strict validation runs first so the file
 * stays re-importable; if only imported-score references are unresolved (for
 * example the imports key is damaged), keep the built-in progress and drop
 * just those orphaned entries rather than omitting all progress.
 */
function progressForBackup(
  raw: unknown,
  resolves: (id: string) => boolean,
): ProgressState | null {
  const strict = normalizeProgress(raw);
  if (strict) {
    const exercises: ProgressState['exercises'] = {};
    let changed = false;
    for (const [id, value] of Object.entries(strict.exercises)) {
      if (resolves(id)) exercises[id] = value;
      else changed = true;
    }
    const sessions = strict.sessions.map((session) => {
      const blocks = session.blocks.filter(
        (block) => block.exerciseId === null || resolves(block.exerciseId),
      );
      if (blocks.length !== session.blocks.length) changed = true;
      return { ...session, blocks };
    });
    const runs: NonNullable<ProgressState['runs']> = {};
    for (const [id, value] of Object.entries(strict.runs ?? {})) {
      if (resolves(id)) runs[id] = value;
      else changed = true;
    }
    return changed ? normalizeProgress({ ...strict, exercises, sessions, runs }) : strict;
  }
  const relaxed = normalizeProgress(raw, { allowUnresolvedImports: true });
  if (!relaxed) return null;
  const exercises: ProgressState['exercises'] = {};
  for (const [id, value] of Object.entries(relaxed.exercises)) {
    if (resolves(id)) exercises[id] = value;
  }
  const sessions = relaxed.sessions.map((session) => ({
    ...session,
    blocks: session.blocks.filter(
      (block) => block.exerciseId === null || resolves(block.exerciseId),
    ),
  }));
  const runs: NonNullable<ProgressState['runs']> = {};
  for (const [id, value] of Object.entries(relaxed.runs ?? {})) {
    if (resolves(id)) runs[id] = value;
  }
  return normalizeProgress({ ...relaxed, exercises, sessions, runs });
}

export interface BackupReport {
  file: BackupFile;
  /** Stored sections that were damaged and left out of the exported file. */
  skipped: BackupKey[];
}

/** Reads and validates everything currently stored; returns null for empty keys. */
export function buildBackupReport(now: Date = new Date()): BackupReport {
  const parsedByKey = new Map<BackupKey, unknown>();
  const skipped: BackupKey[] = [];
  for (const key of BACKUP_KEYS) {
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(key);
    } catch {
      stored = null;
    }
    if (stored === null) continue;
    try {
      parsedByKey.set(key, JSON.parse(stored) as unknown);
    } catch {
      skipped.push(key);
    }
  }

  const data: Partial<Record<BackupKey, unknown>> = {};
  // Validate imports first so progress and practice settings can resolve
  // imported IDs arriving in this same backup.
  let storedImports: StoredImports | null = null;
  if (parsedByKey.has(IMPORTS_KEY)) {
    try {
      storedImports = normalizeImports(parsedByKey.get(IMPORTS_KEY));
    } catch {
      storedImports = null;
    }
    if (storedImports === null) skipped.push(IMPORTS_KEY);
    else data[IMPORTS_KEY] = storedImports;
  }
  const overlay = storedImports ? exercisesFromStoredImports(storedImports) : [];
  const importedIds = new Set(overlay.map((exercise) => exercise.id));
  const resolves = (id: string) =>
    id.startsWith('import-') ? importedIds.has(id) : getExercise(id) !== undefined;

  withExerciseOverlay(overlay, () => {
    for (const key of BACKUP_KEYS) {
      if (key === IMPORTS_KEY || !parsedByKey.has(key)) continue;
      try {
        const raw = parsedByKey.get(key);
        const valid =
          key === PROGRESS_KEY ? progressForBackup(raw, resolves) : VALIDATORS[key](raw);
        if (valid !== null) data[key] = valid;
        else skipped.push(key);
      } catch {
        // Skip corrupt entries; a backup should never be blocked by one bad key.
        skipped.push(key);
      }
    }
  });

  return {
    file: {
      app: 'tandem',
      kind: 'backup',
      version: BACKUP_VERSION,
      exportedAt: now.toISOString(),
      data,
    },
    skipped,
  };
}

export function buildBackup(now: Date = new Date()): BackupFile {
  return buildBackupReport(now).file;
}

export function backupFilename(now: Date = new Date()): string {
  const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
  return `tandem-backup-${stamp}.json`;
}

export interface DownloadBackupResult {
  filename: string;
  skipped: BackupKey[];
}

/** Triggers a JSON download of the current backup. */
export function downloadBackup(): DownloadBackupResult {
  const { file, skipped } = buildBackupReport();
  const filename = backupFilename();
  const blob = new Blob([JSON.stringify(file, null, 2) + '\n'], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  stampBackupExported();
  return { filename, skipped };
}

export interface ImportResult {
  keys: BackupKey[];
  exportedAt: string;
}

/** Validates a backup file and writes its contents to localStorage. */
export function importBackup(text: string): ImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('That file isn’t valid JSON. Choose a Tandem backup you exported earlier.');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('That file doesn’t look like a Tandem backup.');
  }
  const record = parsed as Record<string, unknown>;
  if (record.app !== 'tandem' || record.kind !== 'backup') {
    throw new Error('That file doesn’t look like a Tandem backup.');
  }
  if (typeof record.version !== 'number' || !Number.isInteger(record.version)) {
    throw new Error('That backup’s format version is damaged.');
  }
  if (record.version > BACKUP_VERSION) {
    throw new Error('That backup was made by a newer version of Tandem.');
  }
  if (record.version !== BACKUP_VERSION) {
    throw new Error('That backup was made by an older, unsupported version of Tandem.');
  }
  if (typeof record.exportedAt !== 'string' || Number.isNaN(Date.parse(record.exportedAt))) {
    throw new Error('The backup’s export date is missing or damaged.');
  }
  if (typeof record.data !== 'object' || record.data === null || Array.isArray(record.data)) {
    throw new Error('The backup has no data section.');
  }

  const data = record.data as Record<string, unknown>;
  const known = new Set<string>(BACKUP_KEYS);
  for (const key of Object.keys(data)) {
    if (key.startsWith('tandem.') && !known.has(key)) {
      throw new Error('The backup contains Tandem data this version doesn’t recognise.');
    }
  }

  // Validate imported scores first so progress and practice settings that refer
  // to an import arriving in this same backup resolve while they are checked.
  const incomingImports = IMPORTS_KEY in data ? normalizeImports(data[IMPORTS_KEY]) : null;
  if (IMPORTS_KEY in data && incomingImports === null) {
    throw new Error(`The backup’s ${describeKey(IMPORTS_KEY)} section is damaged.`);
  }
  const overlay = incomingImports ? exercisesFromStoredImports(incomingImports) : [];

  const writes: { key: BackupKey; serialized: string }[] = [];
  withExerciseOverlay(overlay, () => {
    for (const key of BACKUP_KEYS) {
      if (!(key in data)) continue;
      const valid = VALIDATORS[key](data[key]);
      if (valid === null) {
        throw new Error(`The backup’s ${describeKey(key)} section is damaged.`);
      }
      writes.push({ key, serialized: JSON.stringify(valid) });
    }
  });
  if (writes.length === 0) {
    throw new Error('The backup doesn’t contain any Tandem settings or progress.');
  }

  // Snapshot what was there before so a partial write can be undone.
  const previous: { key: BackupKey; value: string | null }[] = [];
  try {
    for (const write of writes) {
      previous.push({ key: write.key, value: window.localStorage.getItem(write.key) });
    }
  } catch {
    throw new Error('Tandem couldn’t read this browser’s storage.');
  }

  const written: typeof writes = [];
  try {
    for (const write of writes) {
      window.localStorage.setItem(write.key, write.serialized);
      written.push(write);
    }
  } catch {
    // Roll back whatever made it in before the failure.
    for (const write of written) {
      const before = previous.find((entry) => entry.key === write.key)?.value ?? null;
      try {
        if (before === null) window.localStorage.removeItem(write.key);
        else window.localStorage.setItem(write.key, before);
      } catch {
        // Best effort: nothing more can be done if storage is failing.
      }
    }
    for (const write of written) {
      window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: write.key } }));
    }
    throw new Error('Tandem couldn’t write to this browser’s storage. Nothing was imported.');
  }
  for (const write of writes) {
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: write.key } }));
  }
  stampBackupImported();
  return {
    keys: writes.map((write) => write.key),
    exportedAt: record.exportedAt,
  };
}

export function describeKey(key: BackupKey): string {
  switch (key) {
    case PROGRESS_KEY:
      return 'progress and sessions';
    case PRACTICE_SETTINGS_KEY:
      return 'practice settings';
    case IMPORTS_KEY:
      return 'imported scores';
    case SHORTCUT_KEY:
      return 'keyboard shortcuts';
    case METRONOME_KEY:
      return 'metronome';
    case SOUND_ENABLED_KEY:
    case SOUND_VOLUME_KEY:
      return 'piano sound';
    case FINGERING_KEY:
      return 'fingering choices';
    case BACKUP_META_KEY:
      return 'backup reminder';
  }
}
