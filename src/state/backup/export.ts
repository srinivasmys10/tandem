import { getExercise, withExerciseOverlay } from '../../music/exercises';
import { saveTextFile } from '../../lib/fileTransfer';
import {
  IMPORTS_KEY,
  exercisesFromStoredImports,
  normalizeImports,
  type StoredImports,
} from '../imports';
import {
  PROGRESS_KEY,
  flushSessionHistory,
  normalizeProgress,
  normalizeProgressLive,
  sessionSummaryFromSessions,
  type ProgressState,
  type SessionRecord,
} from '../progress';
import { stampBackupExported } from '../backupMeta';
import {
  getAllSessions,
  sessionHistoryAvailable,
  sessionHistorySchemaUnsupported,
} from '../sessionHistory';
import {
  BACKUP_EXPORT_TOO_LARGE_MESSAGE,
  BACKUP_KEYS,
  BACKUP_VERSION,
  MAX_BACKUP_BYTES,
  VALIDATORS,
  fileDateStamp,
  type BackupFile,
  type BackupKey,
  type BackupReport,
  type DownloadBackupResult,
} from './config';
import { mergeSessionLists } from './sessions';

interface ProgressForBackup {
  state: ProgressState | null;
  /** Progress entries skipped because they were damaged or unresolved. */
  dropped: number;
}

/**
 * Progress for an exported backup. Lenient parsing keeps every valid exercise,
 * session and run record while skipping damaged entries; archived IndexedDB
 * sessions are merged in first, then unresolved imports are filtered out (for
 * example when the imports key is damaged). The result is strictly validated
 * again so the file stays re-importable. The number of dropped entries is
 * reported so the export never claims success in full when part of the stored
 * progress was left behind.
 */
function progressForBackup(
  raw: unknown,
  resolves: (id: string) => boolean,
  archivedSessions: readonly SessionRecord[],
): ProgressForBackup {
  const live = normalizeProgressLive(raw);
  if (!live) return { state: null, dropped: 0 };
  let dropped = live.dropped;
  const exercises: ProgressState['exercises'] = {};
  for (const [id, value] of Object.entries(live.state.exercises)) {
    if (resolves(id)) exercises[id] = value;
    else dropped += 1;
  }
  const sessions = mergeSessionLists(archivedSessions, live.state.sessions).map((session) => ({
    ...session,
    blocks: session.blocks.filter((block) => {
      if (block.exerciseId === null || resolves(block.exerciseId)) return true;
      dropped += 1;
      return false;
    }),
  }));
  const runs: NonNullable<ProgressState['runs']> = {};
  for (const [id, value] of Object.entries(live.state.runs ?? {})) {
    if (resolves(id)) runs[id] = value;
    else dropped += 1;
  }
  return {
    state: normalizeProgress({
      ...live.state,
      exercises,
      sessions,
      sessionSummary: sessionSummaryFromSessions(sessions),
      runs,
    }),
    dropped,
  };
}

/** Reads and validates everything currently stored; returns null for empty keys. */
export async function buildBackupReport(now: Date = new Date()): Promise<BackupReport> {
  // Flush pending session detail to IndexedDB first when possible; if it
  // fails, those sessions are still in localStorage and are merged below.
  try {
    await flushSessionHistory();
  } catch {
    // Export includes the localStorage fallback records below.
  }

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

  let archivedSessions: SessionRecord[] = [];
  const historyAvailable = await sessionHistoryAvailable();
  if (sessionHistorySchemaUnsupported()) {
    throw new Error(
      'Session history was saved by a newer version of Tandem, so this backup was not created. Reload or update Tandem before exporting.',
    );
  }
  if (historyAvailable) {
    try {
      archivedSessions = await getAllSessions();
    } catch (error) {
      throw new Error(
        'Tandem couldn’t read this browser’s session history, so the backup was not created. Try again; if it keeps failing, download diagnostics before clearing any site data.',
        { cause: error },
      );
    }
  }
  // Only synthesize progress from archived sessions when the key was absent.
  // If it existed but was corrupt, keep it reported as skipped rather than
  // claiming it was left out while also including a partial replacement.
  if (
    !parsedByKey.has(PROGRESS_KEY) &&
    !skipped.includes(PROGRESS_KEY) &&
    archivedSessions.length > 0
  ) {
    parsedByKey.set(PROGRESS_KEY, { version: 1, exercises: {}, sessions: [], runs: {} });
  }

  const data: Partial<Record<BackupKey, unknown>> = {};
  let droppedProgress = 0;
  // Validate imports first so progress and practise settings can resolve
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
        let valid: unknown;
        if (key === PROGRESS_KEY) {
          const progress = progressForBackup(raw, resolves, archivedSessions);
          valid = progress.state;
          if (progress.state !== null) droppedProgress = progress.dropped;
        } else {
          valid = VALIDATORS[key](raw);
        }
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
    droppedProgress,
  };
}

export async function buildBackup(now: Date = new Date()): Promise<BackupFile> {
  return (await buildBackupReport(now)).file;
}

export function backupFilename(now: Date = new Date()): string {
  return `tandem-backup-${fileDateStamp(now)}.json`;
}

/**
 * Exports the current backup. On the iPad wrapper this opens the native share
 * sheet; iOS browsers use Web Share when available. Only a completed export is
 * recorded so cancelling the sheet does not count as a backup.
 */
export async function downloadBackup(): Promise<DownloadBackupResult> {
  const { file, skipped, droppedProgress } = await buildBackupReport();
  const filename = backupFilename();
  const content = JSON.stringify(file, null, 2) + '\n';
  if (content.length > MAX_BACKUP_BYTES) throw new Error(BACKUP_EXPORT_TOO_LARGE_MESSAGE);
  const method = await saveTextFile(filename, content, 'application/json');
  // Only a complete export resets the reminder; an incomplete file must not
  // look like the user's data is safely backed up.
  if (method !== 'cancelled' && skipped.length === 0 && droppedProgress === 0) {
    stampBackupExported();
  }
  return { filename, skipped, droppedProgress, method };
}
