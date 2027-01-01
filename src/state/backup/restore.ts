import { withExerciseOverlay } from '../../music/exercises';
import { exercisesFromStoredImports, IMPORTS_KEY, normalizeImports } from '../imports';
import {
  flushSessionHistory,
  PROGRESS_KEY,
  sessionSummaryFromSessions,
  type ProgressState,
  type SessionRecord,
  type SessionSummary,
} from '../progress';
import { stampBackupImported } from '../backupMeta';
import { RESTORE_EVENT, withRestoreLock, withStoreLock } from '../store';
import {
  deleteSessionSnapshot,
  getAllSessions,
  hasIndexedDb,
  replaceAllSessions,
  sessionHistoryAvailable,
  sessionHistorySchemaUnsupported,
} from '../sessionHistory';
import {
  BACKUP_KEYS,
  BACKUP_TOO_LARGE_MESSAGE,
  BACKUP_VERSION,
  VALIDATORS,
  describeKey,
  isBackupTooLarge,
  type BackupKey,
  type BackupPreview,
  type ImportResult,
  type ValidatedBackup,
} from './config';
import { mergeSessionLists } from './sessions';
import {
  beginRestoreInProgress,
  clearRestoreInProgress,
  currentLocalState,
  readPreRestoreSnapshotFromRaw,
  restorePreviousSafety,
  savePreRestoreCopy,
  snapshotSafetyCopy,
} from './safety';

function validateBackup(text: string): ValidatedBackup {
  // Reject by UTF-8 byte size before parsing so multibyte text cannot slip
  // under the character count and still exceed the file-size limit.
  if (isBackupTooLarge(text)) throw new Error(BACKUP_TOO_LARGE_MESSAGE);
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
  if (record.partial === true) {
    throw new Error(
      'That backup is marked partial and may omit session history. Export a complete backup and restore that instead.',
    );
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

  // Validate imported scores first so progress and practise settings that refer
  // to an import arriving in this same backup resolve while they are checked.
  const incomingImports = IMPORTS_KEY in data ? normalizeImports(data[IMPORTS_KEY]) : null;
  if (IMPORTS_KEY in data && incomingImports === null) {
    throw new Error(`The backup’s ${describeKey(IMPORTS_KEY)} section is damaged.`);
  }
  const overlay = incomingImports ? exercisesFromStoredImports(incomingImports) : [];

  const writes: { key: BackupKey; serialized: string }[] = [];
  let progressSessions: SessionRecord[] | null = null;
  let progressSummary: SessionSummary = sessionSummaryFromSessions([]);
  withExerciseOverlay(overlay, () => {
    for (const key of BACKUP_KEYS) {
      if (!(key in data)) continue;
      const raw = data[key];
      const valid = VALIDATORS[key](raw);
      if (valid === null) {
        throw new Error(`The backup’s ${describeKey(key)} section is damaged.`);
      }
      if (key === PROGRESS_KEY) {
        const progress = valid as ProgressState;
        // A backup's sessions array is the complete session history (older
        // backups stored it directly, new ones include the IndexedDB rows).
        // Recalculate lifetime totals from it so a damaged/forged summary in
        // the file cannot contradict the restored records.
        const rawHasSessions =
          typeof raw === 'object' &&
          raw !== null &&
          Array.isArray((raw as Record<string, unknown>).sessions);
        // null means "leave archived sessions alone"; an empty array would
        // erase history from older or hand-edited backups without sessions.
        progressSessions = rawHasSessions ? progress.sessions : null;
        progressSummary = rawHasSessions
          ? sessionSummaryFromSessions(progress.sessions)
          : (progress.sessionSummary ?? sessionSummaryFromSessions([]));
        writes.push({
          key,
          serialized: JSON.stringify({ ...progress, sessionSummary: progressSummary }),
        });
      } else {
        writes.push({ key, serialized: JSON.stringify(valid) });
      }
    }
  });
  if (writes.length === 0) {
    throw new Error('The backup doesn’t contain any Tandem settings or progress.');
  }
  return { exportedAt: record.exportedAt, writes, progressSessions, progressSummary };
}

/** Validates a backup and describes its contents without writing anything. */
export function previewBackup(text: string): BackupPreview {
  const { exportedAt, writes } = validateBackup(text);
  const details: string[] = [];
  const seen = new Set<string>();
  for (const write of writes) {
    let detail: string;
    if (write.key === PROGRESS_KEY) {
      const progress = JSON.parse(write.serialized) as ProgressState;
      const pieces = Object.keys(progress.exercises).length;
      const sessions = progress.sessionSummary?.count ?? progress.sessions.length;
      detail = `progress and sessions (${pieces} ${pieces === 1 ? 'piece' : 'pieces'}, ${sessions} ${sessions === 1 ? 'session' : 'sessions'})`;
    } else if (write.key === IMPORTS_KEY) {
      const imported = JSON.parse(write.serialized) as import('../imports').StoredImports;
      detail = `imported scores (${imported.imports.length})`;
    } else {
      detail = describeKey(write.key);
    }
    if (!seen.has(detail)) {
      seen.add(detail);
      details.push(detail);
    }
  }
  return { exportedAt, keys: writes.map((write) => write.key), details };
}

/** localStorage-only restore used when the browser has no IndexedDB at all. */
function importBackupLegacy(validated: ValidatedBackup): ImportResult {
  const { current, previousSafetyRaw } = currentLocalState();
  const safetyData: Partial<Record<BackupKey, string>> = {};
  for (const entry of current) {
    if (entry.value !== null) safetyData[entry.key] = entry.value;
  }
  savePreRestoreCopy(safetyData);
  try {
    beginRestoreInProgress('import', previousSafetyRaw);
  } catch (error) {
    restorePreviousSafety(previousSafetyRaw);
    throw error;
  }

  const writes = validated.writes;
  const previous = writes.map((write) => ({
    key: write.key,
    value: current.find((entry) => entry.key === write.key)?.value ?? null,
  }));
  const written: typeof writes = [];
  try {
    for (const write of writes) {
      window.localStorage.setItem(write.key, write.serialized);
      written.push(write);
    }
  } catch {
    let rollbackOk = true;
    for (const write of written) {
      const before = previous.find((entry) => entry.key === write.key)?.value ?? null;
      try {
        if (before === null) window.localStorage.removeItem(write.key);
        else window.localStorage.setItem(write.key, before);
      } catch {
        rollbackOk = false;
      }
    }
    if (rollbackOk) {
      clearRestoreInProgress();
      restorePreviousSafety(previousSafetyRaw);
    }
    for (const write of written) {
      window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: write.key } }));
    }
    throw new Error('Tandem couldn’t write to this browser’s storage. Nothing was imported.');
  }
  clearRestoreInProgress();
  for (const write of writes) {
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: write.key } }));
  }
  stampBackupImported();
  return {
    keys: writes.map((write) => write.key),
    exportedAt: validated.exportedAt,
  };
}

/** Validates a backup file and writes its contents to localStorage + IndexedDB. */
export async function importBackup(text: string): Promise<ImportResult> {
  const validated = validateBackup(text);
  const progressSessions = validated.progressSessions;

  if (!hasIndexedDb()) return importBackupLegacy(validated);

  // Flush pending sessions before taking the restore lock: store commits take
  // the restore lock in shared mode, so flushing inside would wait on us.
  try {
    await flushSessionHistory();
  } catch {
    // Pending records stay in localStorage and are captured by the snapshot.
  }

  return withRestoreLock(() => withStoreLock(PROGRESS_KEY, async () => {
    const idbAvailable = await sessionHistoryAvailable();
    if (sessionHistorySchemaUnsupported()) {
      throw new Error(
        'Session history was saved by a newer version of Tandem. Reload or update Tandem before restoring a backup.',
      );
    }
    const { current, previousSafetyRaw } = currentLocalState();

    let archivedBefore: SessionRecord[] = [];
    if (idbAvailable) {
      try {
        archivedBefore = await getAllSessions();
      } catch {
        throw new Error('Tandem couldn’t read this browser’s storage.');
      }
    }

    const newSafety = await snapshotSafetyCopy(current, idbAvailable);

    try {
      beginRestoreInProgress('import', previousSafetyRaw);
    } catch (error) {
      restorePreviousSafety(previousSafetyRaw, newSafety.snapshotId);
      throw error;
    }

    const writes = validated.writes.map((write) => {
      if (write.key !== PROGRESS_KEY || !idbAvailable) return write;
      try {
        const state = JSON.parse(write.serialized) as ProgressState;
        return {
          ...write,
          serialized: JSON.stringify({
            ...state,
            sessions: [],
            sessionSummary: validated.progressSummary,
          }),
        };
      } catch {
        return write;
      }
    });

    if (idbAvailable && progressSessions !== null) {
      try {
        await replaceAllSessions(progressSessions);
      } catch {
        clearRestoreInProgress();
        restorePreviousSafety(previousSafetyRaw, newSafety.snapshotId);
        throw new Error('Tandem couldn’t write to this browser’s storage. Nothing was imported.');
      }
    }

    const previous = writes.map((write) => ({
      key: write.key,
      value: current.find((entry) => entry.key === write.key)?.value ?? null,
    }));
    const written: typeof writes = [];
    try {
      for (const write of writes) {
        window.localStorage.setItem(write.key, write.serialized);
        written.push(write);
      }
    } catch {
      // Roll back whatever made it in before the failure, plus the safety copy.
      // If rollback itself fails, leave the marker and safety snapshot so the
      // next startup finishes the recovery.
      let rollbackOk = true;
      for (const write of written) {
        const before = previous.find((entry) => entry.key === write.key)?.value ?? null;
        try {
          if (before === null) window.localStorage.removeItem(write.key);
          else window.localStorage.setItem(write.key, before);
        } catch {
          rollbackOk = false;
        }
      }
      if (idbAvailable && progressSessions !== null) {
        try {
          await replaceAllSessions(mergeSessionLists(archivedBefore, newSafety.sessions));
        } catch {
          rollbackOk = false;
        }
      }
      if (rollbackOk) {
        clearRestoreInProgress();
        restorePreviousSafety(previousSafetyRaw, newSafety.snapshotId);
      }
      for (const write of written) {
        window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: write.key } }));
      }
      throw new Error('Tandem couldn’t write to this browser’s storage. Nothing was imported.');
    }

    clearRestoreInProgress();
    const previousSnapshotId = readPreRestoreSnapshotFromRaw(previousSafetyRaw)?.sessionsSnapshotId;
    if (previousSnapshotId && previousSnapshotId !== newSafety.snapshotId) {
      void deleteSessionSnapshot(previousSnapshotId).catch(() => undefined);
    }
    for (const write of writes) {
      window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: write.key } }));
    }
    stampBackupImported();
    return {
      keys: writes.map((write) => write.key),
      exportedAt: validated.exportedAt,
    };
  }));
}
