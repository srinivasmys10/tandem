import { saveTextFile } from '../../lib/fileTransfer';
import { PROGRESS_KEY, type SessionRecord } from '../progress';
import { isRecoveryKey } from '../store';
import { readSessionSnapshot } from '../sessionHistory';
import {
  fileDateStamp,
  type DownloadRecoveryResult,
  type RecoveryFile,
  type RecoveryInfo,
} from './config';
import { progressWithSessions } from './sessions';
import { PRE_RESTORE_KEY, readPreRestoreSnapshot } from './safety';

/** Lists the recovery copies available on this device. */
export function recoveryInfo(): RecoveryInfo {
  const recoveryKeys: string[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key !== null && isRecoveryKey(key)) recoveryKeys.push(key);
    }
  } catch {
    // Storage unavailable: report nothing rather than breaking the page.
  }
  recoveryKeys.sort();
  const snapshot = readPreRestoreSnapshot();
  return {
    recoveryKeys,
    safetyCopySavedAt: snapshot?.savedAt ?? null,
  };
}

/** Merges archived safety-copy sessions back into the exported preRestore JSON. */
function includeSnapshotSessions(rawSnapshot: string, sessions: readonly SessionRecord[]): string {
  try {
    const parsed: unknown = JSON.parse(rawSnapshot);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return rawSnapshot;
    const record = parsed as Record<string, unknown>;
    const data = record.data as Record<string, unknown> | undefined;
    if (!data || typeof data[PROGRESS_KEY] !== 'string') return rawSnapshot;
    const mergedProgress = progressWithSessions(data[PROGRESS_KEY], sessions);
    return JSON.stringify({ ...record, data: { ...data, [PROGRESS_KEY]: mergedProgress } });
  } catch {
    return rawSnapshot;
  }
}

/** Bundles recovery copies and the safety snapshot for a user download. */
export async function buildRecoveryFile(now: Date = new Date()): Promise<RecoveryFile | null> {
  const recovery: Record<string, string> = {};
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key === null || !isRecoveryKey(key)) continue;
      const value = window.localStorage.getItem(key);
      if (value !== null) recovery[key] = value;
    }
  } catch {
    // Storage unavailable.
  }
  let preRestore: string | null = null;
  try {
    preRestore = window.localStorage.getItem(PRE_RESTORE_KEY);
  } catch {
    preRestore = null;
  }
  if (Object.keys(recovery).length === 0 && preRestore === null) return null;

  if (preRestore !== null) {
    const snapshot = readPreRestoreSnapshot();
    if (snapshot?.sessionsSnapshotId) {
      try {
        const saved = await readSessionSnapshot(snapshot.sessionsSnapshotId);
        if (saved) preRestore = includeSnapshotSessions(preRestore, saved.sessions);
      } catch {
        // Keep the localStorage part of the safety copy if the archive is unreachable.
      }
    }
  }

  return {
    app: 'tandem',
    kind: 'recovery',
    version: 1,
    exportedAt: now.toISOString(),
    recovery,
    preRestore,
  };
}

/** Saves recovery copies and the pre-restore snapshot as one JSON file. */
export async function downloadRecoveryData(
  now: Date = new Date(),
): Promise<DownloadRecoveryResult> {
  const file = await buildRecoveryFile(now);
  if (!file) throw new Error('There are no recovery copies to download.');
  const filename = `tandem-recovery-${fileDateStamp(now)}.json`;
  const method = await saveTextFile(
    filename,
    JSON.stringify(file, null, 2) + '\n',
    'application/json',
  );
  return {
    filename,
    method,
    recoveryKeys: Object.keys(file.recovery),
    hasSafetyCopy: file.preRestore !== null,
  };
}

/** Deletes recovery copies and the pre-restore safety snapshot. */
export function deleteRecoveryData(): number {
  let removed = 0;
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key !== null && isRecoveryKey(key)) keys.push(key);
    }
    for (const key of keys) {
      window.localStorage.removeItem(key);
      removed += 1;
    }
    if (window.localStorage.getItem(PRE_RESTORE_KEY) !== null) {
      window.localStorage.removeItem(PRE_RESTORE_KEY);
      removed += 1;
    }
  } catch {
    // Storage unavailable: nothing can be deleted.
  }
  return removed;
}
