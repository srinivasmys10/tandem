import { flushSessionHistory, PROGRESS_KEY, type SessionRecord } from '../progress';
import { RECOVERY_SUFFIX, RESTORE_EVENT, withRestoreLock, withStoreLock } from '../store';
import {
  deleteSessionSnapshot,
  getAllSessions,
  hasIndexedDb,
  putSessionSnapshot,
  readSessionSnapshot,
  replaceAllSessions,
  sessionHistoryAvailable,
} from '../sessionHistory';
import { BACKUP_KEYS, type BackupKey, type PreRestoreSummary } from './config';
import {
  mergeSessionLists,
  parseProgressSessions,
  progressWithoutSessions,
} from './sessions';

/** Safety snapshot of the live data taken just before a backup restore. */
export const PRE_RESTORE_KEY = 'tandem.pre-restore.v1';

/**
 * Marker written before live data is mutated by a restore or undo. If the tab
 * crashes partway through, startup sees the marker and rolls the live data back
 * to the safety snapshot captured just before the operation started.
 */
export const RESTORE_IN_PROGRESS_KEY = 'tandem.restore-in-progress.v1';

export interface RestoreInProgress {
  version: 1;
  kind: 'import' | 'undo';
  startedAt: number;
  /** Safety snapshot that was current before this operation replaced it. */
  previousSafetyRaw: string | null;
}

export function beginRestoreInProgress(
  kind: RestoreInProgress['kind'],
  previousSafetyRaw: string | null,
): void {
  const marker: RestoreInProgress = {
    version: 1,
    kind,
    startedAt: Date.now(),
    previousSafetyRaw,
  };
  try {
    window.localStorage.setItem(RESTORE_IN_PROGRESS_KEY, JSON.stringify(marker));
  } catch {
    throw new Error(
      'Tandem couldn’t start the restore safely because browser storage is full. Your current data is unchanged.',
    );
  }
}

export function readRestoreInProgress(): RestoreInProgress | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(RESTORE_IN_PROGRESS_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1 || typeof record.startedAt !== 'number') return null;
    if (record.kind !== 'import' && record.kind !== 'undo') return null;
    const previous = record.previousSafetyRaw;
    if (previous !== null && typeof previous !== 'string') return null;
    return {
      version: 1,
      kind: record.kind,
      startedAt: record.startedAt,
      previousSafetyRaw: previous,
    };
  } catch {
    return null;
  }
}

export function clearRestoreInProgress(): void {
  try {
    window.localStorage.removeItem(RESTORE_IN_PROGRESS_KEY);
  } catch {
    // Best effort: a leftover marker will make the next launch roll back
    // safely using the snapshot that is still in PRE_RESTORE_KEY.
  }
}

/**
 * Completes startup recovery after an interrupted restore/undo. Restores the
 * pre-operation safety snapshot to localStorage and IndexedDB, clears the
 * marker, then puts the older safety copy back if there was one. If recovery
 * fails the marker and snapshot stay in place so the next launch can retry.
 */
export async function recoverInterruptedRestore(): Promise<boolean> {
  // The restore lock is taken before the marker is read: a restore still
  // running in another tab holds the same lock, so recovery waits and then
  // sees that the marker is gone instead of rolling the finished restore back.
  return withRestoreLock(async () => {
    let raw: string | null;
    try {
      raw = window.localStorage.getItem(RESTORE_IN_PROGRESS_KEY);
    } catch {
      return false;
    }
    if (raw === null) return false;
    const marker = readRestoreInProgress();
    if (!marker) {
      clearRestoreInProgress();
      return false;
    }
    const snapshot = readPreRestoreSnapshot();
    if (!snapshot) {
      clearRestoreInProgress();
      return false;
    }

    if (snapshot.sessionsSnapshotId) {
      if (!(await sessionHistoryAvailable())) {
        throw new Error('Tandem can’t recover the interrupted restore without session storage.');
      }
      const saved = await readSessionSnapshot(snapshot.sessionsSnapshotId);
      if (!saved) {
        throw new Error('Tandem couldn’t read the safety copy for the interrupted restore.');
      }
      await replaceAllSessions(saved.sessions);
    }

    for (const key of BACKUP_KEYS) {
      const value = snapshot.data[key];
      if (typeof value === 'string') window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    }

    // Clear the marker before replacing the safety copy: a crash after this
    // point leaves restored live data plus the (now identical) newer snapshot,
    // never an older snapshot that would roll good data back again.
    clearRestoreInProgress();
    if (marker.previousSafetyRaw === null) window.localStorage.removeItem(PRE_RESTORE_KEY);
    else window.localStorage.setItem(PRE_RESTORE_KEY, marker.previousSafetyRaw);
    if (snapshot.sessionsSnapshotId) {
      void deleteSessionSnapshot(snapshot.sessionsSnapshotId).catch(() => undefined);
    }
    return true;
  });
}

export interface PreRestoreSnapshot {
  savedAt: number;
  data: Partial<Record<BackupKey, string>>;
  /** IndexedDB snapshot holding the session detail omitted from `data`. */
  sessionsSnapshotId?: string;
}

export function readPreRestoreSnapshot(): PreRestoreSnapshot | null {
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(PRE_RESTORE_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== 1 || typeof record.savedAt !== 'number' || !Number.isFinite(record.savedAt)) {
      return null;
    }
    if (typeof record.data !== 'object' || record.data === null || Array.isArray(record.data)) {
      return null;
    }
    const stored = record.data as Record<string, unknown>;
    const data: Partial<Record<BackupKey, string>> = {};
    for (const key of BACKUP_KEYS) {
      if (typeof stored[key] === 'string') data[key] = stored[key];
    }
    const snapshot: PreRestoreSnapshot = { savedAt: record.savedAt, data };
    if (typeof record.sessionsSnapshotId === 'string' && record.sessionsSnapshotId !== '') {
      snapshot.sessionsSnapshotId = record.sessionsSnapshotId;
    }
    return snapshot;
  } catch {
    return null;
  }
}

/** Describes the safety copy kept before the most recent restore, if any. */
export function preRestoreSummary(): PreRestoreSummary | null {
  const snapshot = readPreRestoreSnapshot();
  if (!snapshot) return null;
  return {
    savedAt: snapshot.savedAt,
    keys: BACKUP_KEYS.filter((key) => snapshot.data[key] !== undefined),
  };
}

function newSnapshotId(): string {
  return `snap-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function currentArchivedSessions(): Promise<SessionRecord[]> {
  try {
    if (!(await sessionHistoryAvailable())) return [];
    return await getAllSessions();
  } catch {
    return [];
  }
}

function buildSafetyData(
  current: readonly { key: BackupKey; value: string | null }[],
  sessions: readonly SessionRecord[],
  includeSessionsInProgress: boolean,
): Partial<Record<BackupKey, string>> {
  const data: Partial<Record<BackupKey, string>> = {};
  for (const entry of current) {
    if (entry.value === null) continue;
    data[entry.key] =
      entry.key === PROGRESS_KEY && !includeSessionsInProgress
        ? progressWithoutSessions(entry.value, sessions)
        : entry.value;
  }
  return data;
}

export function savePreRestoreCopy(
  data: Partial<Record<BackupKey, string>>,
  sessionsSnapshotId?: string,
): void {
  try {
    window.localStorage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        data,
        ...(sessionsSnapshotId ? { sessionsSnapshotId } : {}),
      }),
    );
  } catch {
    throw new Error(
      'Tandem couldn’t save a safety copy of your current data, so nothing was imported.',
    );
  }
}

export async function snapshotSafetyCopy(
  current: readonly { key: BackupKey; value: string | null }[],
  idbAvailable: boolean,
): Promise<{
  snapshotId?: string;
  sessions: SessionRecord[];
  data: Partial<Record<BackupKey, string>>;
}> {
  const localSessions = parseProgressSessions(
    current.find((entry) => entry.key === PROGRESS_KEY)?.value ?? null,
  );
  const archived = idbAvailable ? await currentArchivedSessions() : [];
  const sessions = mergeSessionLists(archived, localSessions);
  const data = buildSafetyData(current, sessions, !idbAvailable);
  if (!idbAvailable) {
    savePreRestoreCopy(data);
    return { sessions, data };
  }

  const snapshotId = newSnapshotId();
  try {
    await putSessionSnapshot({ id: snapshotId, savedAt: Date.now(), sessions });
  } catch {
    throw new Error(
      'Tandem couldn’t save a safety copy of your current data, so nothing was imported.',
    );
  }
  try {
    savePreRestoreCopy(data, snapshotId);
  } catch (error) {
    await deleteSessionSnapshot(snapshotId).catch(() => undefined);
    throw error;
  }
  return { snapshotId, sessions, data };
}

export function currentLocalState(): {
  current: { key: BackupKey; value: string | null }[];
  previousSafetyRaw: string | null;
} {
  const current: { key: BackupKey; value: string | null }[] = [];
  let previousSafetyRaw: string | null = null;
  try {
    for (const key of BACKUP_KEYS) {
      current.push({ key, value: window.localStorage.getItem(key) });
    }
    previousSafetyRaw = window.localStorage.getItem(PRE_RESTORE_KEY);
  } catch {
    throw new Error('Tandem couldn’t read this browser’s storage.');
  }
  return { current, previousSafetyRaw };
}

export function restorePreviousSafety(previousSafetyRaw: string | null, newSnapshotId?: string): void {
  try {
    if (previousSafetyRaw === null) window.localStorage.removeItem(PRE_RESTORE_KEY);
    else window.localStorage.setItem(PRE_RESTORE_KEY, previousSafetyRaw);
  } catch {
    // Keep the original snapshot if it can still be written back.
  }
  if (newSnapshotId) void deleteSessionSnapshot(newSnapshotId).catch(() => undefined);
}

/** localStorage-only undo used when the browser has no IndexedDB at all. */
function undoLastRestoreLegacy(snapshot: PreRestoreSnapshot): PreRestoreSummary {
  const { current, previousSafetyRaw } = currentLocalState();
  const currentData: Partial<Record<BackupKey, string>> = {};
  for (const { key, value } of current) {
    if (value !== null) currentData[key] = value;
  }
  try {
    window.localStorage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({ version: 1, savedAt: Date.now(), data: currentData }),
    );
  } catch {
    throw new Error(
      'Tandem couldn’t save a copy of your current data, so nothing was undone.',
    );
  }
  try {
    beginRestoreInProgress('undo', previousSafetyRaw);
  } catch (error) {
    restorePreviousSafety(previousSafetyRaw);
    throw error;
  }

  try {
    for (const key of BACKUP_KEYS) {
      const value = snapshot.data[key];
      if (typeof value === 'string') window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    }
  } catch {
    let rollbackOk = true;
    for (const { key, value } of current) {
      try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
      } catch {
        rollbackOk = false;
      }
    }
    if (rollbackOk) {
      clearRestoreInProgress();
      restorePreviousSafety(previousSafetyRaw);
    }
    throw new Error('Tandem couldn’t restore the safety copy. Your current data is unchanged.');
  }
  clearRestoreInProgress();
  for (const key of BACKUP_KEYS) {
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key } }));
  }
  return {
    savedAt: snapshot.savedAt,
    keys: BACKUP_KEYS.filter((key) => snapshot.data[key] !== undefined),
  };
}

/**
 * Puts the pre-restore safety copy back in place, undoing the last restore.
 * The data being replaced is kept as the new safety copy, so the undo can
 * itself be undone without losing work done since the restore.
 */
export async function undoLastRestore(): Promise<PreRestoreSummary> {
  // Without IndexedDB, keep the previous fully synchronous localStorage path.
  // It finishes in one task, so no other tab's JS can interleave with it.
  if (!hasIndexedDb()) {
    const snapshot = readPreRestoreSnapshot();
    if (!snapshot) {
      throw new Error('There is no saved safety copy to restore.');
    }
    return undoLastRestoreLegacy(snapshot);
  }

  // Flush pending sessions before taking the restore lock: store commits take
  // the restore lock in shared mode, so flushing inside would wait on us.
  try {
    await flushSessionHistory();
  } catch {
    // Pending records remain in localStorage and are merged below.
  }

  return withRestoreLock(() => withStoreLock(PROGRESS_KEY, async () => {
    const snapshot = readPreRestoreSnapshot();
    if (!snapshot) {
      throw new Error('There is no saved safety copy to restore.');
    }
    const idbAvailable = await sessionHistoryAvailable();
    if (snapshot.sessionsSnapshotId && !idbAvailable) {
      throw new Error(
        'Tandem can’t reach this browser’s session history, so the safety copy can’t be restored right now.',
      );
    }

    const { current, previousSafetyRaw } = currentLocalState();

    // Target session detail: from the IndexedDB snapshot when present, or
    // from the progress copy itself for older/localStorage-only snapshots.
    let targetSessions: SessionRecord[] | null = null;
    if (idbAvailable) {
      if (snapshot.sessionsSnapshotId) {
        let saved;
        try {
          saved = await readSessionSnapshot(snapshot.sessionsSnapshotId);
        } catch {
          saved = null;
        }
        if (!saved) {
          throw new Error('Tandem couldn’t read the session history saved with this safety copy.');
        }
        targetSessions = saved.sessions;
      } else {
        targetSessions = parseProgressSessions(snapshot.data[PROGRESS_KEY] ?? null);
      }
    }

    const newSafety = await snapshotSafetyCopy(current, idbAvailable);

    try {
      beginRestoreInProgress('undo', previousSafetyRaw);
    } catch (error) {
      restorePreviousSafety(previousSafetyRaw, newSafety.snapshotId);
      throw error;
    }

    const writes: { key: BackupKey; serialized: string | null }[] = [];
    for (const key of BACKUP_KEYS) {
      const value = snapshot.data[key];
      if (typeof value !== 'string') {
        writes.push({ key, serialized: null });
      } else if (key === PROGRESS_KEY && idbAvailable && targetSessions) {
        writes.push({ key, serialized: progressWithoutSessions(value, targetSessions) });
      } else {
        writes.push({ key, serialized: value });
      }
    }

    if (idbAvailable && targetSessions) {
      try {
        await replaceAllSessions(targetSessions);
      } catch {
        clearRestoreInProgress();
        restorePreviousSafety(previousSafetyRaw, newSafety.snapshotId);
        throw new Error('Tandem couldn’t restore the safety copy. Your current data is unchanged.');
      }
    }

    try {
      for (const write of writes) {
        if (write.serialized === null) window.localStorage.removeItem(write.key);
        else window.localStorage.setItem(write.key, write.serialized);
      }
    } catch {
      let rollbackOk = true;
      for (const { key, value } of current) {
        try {
          if (value === null) window.localStorage.removeItem(key);
          else window.localStorage.setItem(key, value);
        } catch {
          rollbackOk = false;
        }
      }
      if (idbAvailable) {
        const localSessions = parseProgressSessions(
          current.find((entry) => entry.key === PROGRESS_KEY)?.value ?? null,
        );
        try {
          await replaceAllSessions(mergeSessionLists(newSafety.sessions, localSessions));
        } catch {
          rollbackOk = false;
        }
      }
      if (rollbackOk) {
        clearRestoreInProgress();
        restorePreviousSafety(previousSafetyRaw, newSafety.snapshotId);
      }
      throw new Error('Tandem couldn’t restore the safety copy. Your current data is unchanged.');
    }

    clearRestoreInProgress();
    // The restored snapshot is now the current data; its old snapshot record
    // is no longer referenced once the new safety copy is in place.
    const oldSnapshotId = snapshot.sessionsSnapshotId;
    if (oldSnapshotId && oldSnapshotId !== newSafety.snapshotId) {
      void deleteSessionSnapshot(oldSnapshotId).catch(() => undefined);
    }
    for (const key of BACKUP_KEYS) {
      window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key } }));
    }
    return {
      savedAt: snapshot.savedAt,
      keys: BACKUP_KEYS.filter((key) => snapshot.data[key] !== undefined),
    };
  }));
}

export function readPreRestoreSnapshotFromRaw(raw: string | null): PreRestoreSnapshot | null {
  if (raw === null) return null;
  try {
    const record = JSON.parse(raw) as Record<string, unknown>;
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    if (typeof record.sessionsSnapshotId === 'string' && record.sessionsSnapshotId !== '') {
      return { savedAt: 0, data: {}, sessionsSnapshotId: record.sessionsSnapshotId };
    }
  } catch {
    // Ignore damaged previous safety metadata.
  }
  return null;
}

export { RECOVERY_SUFFIX };
