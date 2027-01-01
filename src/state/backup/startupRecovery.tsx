import { useState } from 'react';
import { saveTextFile } from '../../lib/fileTransfer';
import { recordErrorCategory } from '../../lib/errorLog';
import { getAllSessions, sessionHistoryAvailable } from '../sessionHistory';
import { fileDateStamp } from './config';
import {
  clearRestoreInProgress,
  readRestoreInProgress,
  recoverInterruptedRestore,
} from './safety';

export interface CurrentDataFile {
  app: 'tandem';
  kind: 'current-data';
  version: 1;
  exportedAt: string;
  /** Raw local data captured before any recovery action. */
  data: Record<string, string>;
  sessions: unknown[];
}

/** Captures the on-device data as-is so it can be downloaded before recovery. */
export async function buildCurrentDataFile(now: Date = new Date()): Promise<CurrentDataFile> {
  const data: Record<string, string> = {};
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key === null || !key.startsWith('tandem.')) continue;
      const value = window.localStorage.getItem(key);
      if (value !== null) data[key] = value;
    }
  } catch {
    // Storage blocked: still return a file with whatever was collected.
  }
  let sessions: unknown[] = [];
  try {
    if (await sessionHistoryAvailable()) sessions = await getAllSessions();
  } catch {
    sessions = [];
  }
  return {
    app: 'tandem',
    kind: 'current-data',
    version: 1,
    exportedAt: now.toISOString(),
    data,
    sessions,
  };
}

export async function downloadCurrentData(now: Date = new Date()): Promise<string> {
  const file = await buildCurrentDataFile(now);
  const filename = `tandem-current-data-${fileDateStamp(now)}.json`;
  await saveTextFile(filename, JSON.stringify(file, null, 2) + '\n', 'application/json');
  return filename;
}

export interface StartupRecoveryScreenProps {
  error: unknown;
  onRecovered: () => void;
}

/**
 * Blocking screen shown when an interrupted restore could not be rolled back
 * at startup. The app stays unmounted so no store can overwrite data while the
 * recovery marker is still present. Every exit is an explicit user choice.
 */
export function StartupRecoveryScreen({ error, onRecovered }: StartupRecoveryScreenProps) {
  const [message, setMessage] = useState(
    error instanceof Error && error.message
      ? error.message
      : 'Tandem couldn’t finish repairing the interrupted restore.',
  );
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  const retry = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      await recoverInterruptedRestore();
      onRecovered();
    } catch (retryError) {
      recordErrorCategory('backup');
      setMessage(
        retryError instanceof Error && retryError.message
          ? retryError.message
          : 'Tandem still couldn’t finish repairing the interrupted restore.',
      );
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (busy) return;
    setBusy(true);
    setNote(null);
    try {
      const filename = await downloadCurrentData();
      setNote(`Saved your current data to ${filename}.`);
    } catch (downloadError) {
      recordErrorCategory('backup');
      setNote(
        downloadError instanceof Error
          ? downloadError.message
          : 'Tandem couldn’t save your current data.',
      );
    } finally {
      setBusy(false);
    }
  };

  const keepCurrent = () => {
    if (busy) return;
    // Explicit choice: stop trying to roll back the interrupted restore. The
    // safety copy stays on the device so it can still be downloaded later.
    clearRestoreInProgress();
    onRecovered();
  };

  const marker = readRestoreInProgress();
  return (
    <div className="shell startup-recovery">
      <main id="main-content" className="view" aria-labelledby="startup-recovery-title">
        <header className="view-head">
          <p className="eyebrow">Recovery</p>
          <h1 id="startup-recovery-title">Tandem needs your help to finish a restore</h1>
          <p className="lede">
            A restore or undo was interrupted, and Tandem couldn’t repair it automatically just now.
            Your live data hasn’t been opened for editing, so nothing can overwrite it while this
            screen is showing.
          </p>
        </header>
        <section className="panel" aria-live="polite">
          <p role="alert">
            <strong>{message}</strong>
          </p>
          {marker && (
            <p className="progress-hint">
              Interrupted {marker.kind === 'undo' ? 'undo' : 'restore'} started{' '}
              {new Date(marker.startedAt).toLocaleString()}.
            </p>
          )}
          <p>
            Retry the repair, download your current data first, or explicitly keep the data as it is
            now. Keeping the current data discards the interrupted restore and leaves any existing
            safety copy available to download later from Progress.
          </p>
          <div className="backup-actions">
            <button
              type="button"
              className="button-primary button-compact"
              disabled={busy}
              onClick={() => void retry()}
            >
              {busy ? 'Working…' : 'Retry recovery'}
            </button>
            <button
              type="button"
              className="button-ghost button-compact"
              disabled={busy}
              onClick={() => void download()}
            >
              Download current data
            </button>
            <button
              type="button"
              className="button-ghost button-compact"
              disabled={busy}
              onClick={keepCurrent}
            >
              Keep current data
            </button>
          </div>
          {note && (
            <p className="backup-note" role="status">
              {note}
            </p>
          )}
        </section>
      </main>
    </div>
  );
}
