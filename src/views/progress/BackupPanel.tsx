import { useRef, useState, type ChangeEvent } from 'react';
import { buildDiagnosticReport, diagnosticFilename } from '../../lib/diagnostics';
import { recordErrorCategory } from '../../lib/errorLog';
import {
  BACKUP_TOO_LARGE_MESSAGE,
  MAX_BACKUP_BYTES,
  backupFilename,
  describeKey as describeBackupKey,
  deleteRecoveryData,
  downloadBackup,
  downloadRecoveryData,
  importBackup,
  preRestoreSummary,
  previewBackup,
  recoveryInfo,
  saveTextFile,
  undoLastRestore,
  type BackupPreview,
} from '../../state/backup';
import { backupMetaStore, backupNudge, snoozeBackupNudge } from '../../state/backupMeta';
import { useStore } from '../../state/store';
import { formatDateTime } from './progressModel';
import { ProgressSection } from './ProgressSection';

export interface BackupPanelProps {
  open: boolean;
  onToggle: (open: boolean) => void;
  now: number;
  onDataRestored: () => void;
  hasData: boolean;
  firstActivityAt: number | null;
}

export function BackupPanel({
  open,
  onToggle,
  now,
  onDataRestored,
  hasData,
  firstActivityAt,
}: BackupPanelProps) {
  const backupMeta = useStore(backupMetaStore);
  const [backupNote, setBackupNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{ text: string; preview: BackupPreview } | null>(
    null,
  );
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── Backup ─────────────────────────────────────────────────────────────

  const handleExport = async () => {
    try {
      const { filename, skipped, droppedProgress, method } = await downloadBackup();
      if (method === 'cancelled') {
        setBackupNote({ tone: 'ok', text: 'Export cancelled — no backup was recorded.' });
        return;
      }
      const shared = method === 'web-share' || method === 'native-share';
      const omissions: string[] = [];
      if (skipped.length > 0) {
        const labels = skipped.map(describeBackupKey).join(', ');
        omissions.push(`these damaged sections were left out: ${labels}`);
      }
      if (droppedProgress > 0) {
        omissions.push(
          `${droppedProgress} damaged or unrecognised progress ${
            droppedProgress === 1 ? 'entry was' : 'entries were'
          } left out`,
        );
      }
      if (omissions.length > 0) {
        setBackupNote({
          tone: 'error',
          text: `${shared ? 'Shared' : 'Exported'} ${filename}, but ${omissions.join('; ')}.`,
        });
      } else {
        setBackupNote({
          tone: 'ok',
          text: shared
            ? `Shared ${filename} using the share sheet.`
            : `Exported ${filename} to your downloads.`,
        });
      }
    } catch (error) {
      recordErrorCategory('backup');
      setBackupNote({
        tone: 'error',
        text:
          error instanceof Error
            ? error.message
            : 'Tandem couldn’t create the backup file on this device.',
      });
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error(BACKUP_TOO_LARGE_MESSAGE);
      const text = await file.text();
      // Validate and show what will be replaced; nothing is written until confirmed.
      const preview = previewBackup(text);
      setPendingBackup({ text, preview });
      setConfirmingUndo(false);
      setBackupNote(null);
    } catch (error) {
      recordErrorCategory('backup');
      setPendingBackup(null);
      const message = error instanceof Error ? error.message : 'That backup could not be imported.';
      setBackupNote({ tone: 'error', text: message });
    }
  };

  const confirmImportBackup = async () => {
    if (!pendingBackup || restoreBusy) return;
    setRestoreBusy(true);
    try {
      const result = await importBackup(pendingBackup.text);
      setPendingBackup(null);
      setConfirmingUndo(false);
      setBackupNote({
        tone: 'ok',
        text: `Restored ${result.keys.length} ${result.keys.length === 1 ? 'section' : 'sections'} from a backup exported ${result.exportedAt}. A safety copy of your previous data was kept on this device.`,
      });
      onDataRestored();
    } catch (error) {
      recordErrorCategory('backup');
      const message = error instanceof Error ? error.message : 'That backup could not be imported.';
      setBackupNote({ tone: 'error', text: message });
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleUndoLastRestore = async () => {
    if (!safetyCopy || restoreBusy) return;
    setRestoreBusy(true);
    try {
      const result = await undoLastRestore();
      setPendingBackup(null);
      setConfirmingUndo(false);
      setBackupNote({
        tone: 'ok',
        text: `Restored the safety copy from ${formatDateTime(result.savedAt)}. Your data from just before this undo is kept as a new safety copy.`,
      });
      onDataRestored();
    } catch (error) {
      recordErrorCategory('backup');
      setConfirmingUndo(false);
      setBackupNote({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Tandem couldn’t undo the last restore.',
      });
    } finally {
      setRestoreBusy(false);
    }
  };

  const handleDownloadRecovery = async () => {
    try {
      const result = await downloadRecoveryData();
      if (result.method === 'cancelled') {
        setBackupNote({ tone: 'ok', text: 'Recovery download cancelled.' });
        return;
      }
      const shared = result.method === 'web-share' || result.method === 'native-share';
      const count = result.recoveryKeys.length;
      const parts = [
        count > 0 ? `${count} recovery ${count === 1 ? 'copy' : 'copies'}` : '',
        result.hasSafetyCopy ? 'safety copy' : '',
      ].filter(Boolean);
      setBackupNote({
        tone: 'ok',
        text: `${shared ? 'Shared' : 'Downloaded'} ${result.filename} with ${parts.join(' and ')}.`,
      });
    } catch (error) {
      recordErrorCategory('backup');
      setBackupNote({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Tandem couldn’t download recovery data.',
      });
    }
  };

  const handleDownloadAndDeleteRecovery = async () => {
    try {
      const result = await downloadRecoveryData();
      if (result.method === 'cancelled') {
        setBackupNote({ tone: 'ok', text: 'Recovery download cancelled; nothing was deleted.' });
        return;
      }
      const removed = deleteRecoveryData();
      setBackupNote({
        tone: 'ok',
        text: `Downloaded ${result.filename} and deleted ${removed} recovery ${removed === 1 ? 'item' : 'items'} from this device.`,
      });
    } catch (error) {
      recordErrorCategory('backup');
      setBackupNote({
        tone: 'error',
        text:
          error instanceof Error
            ? error.message
            : 'Tandem couldn’t download and delete recovery data.',
      });
    }
  };

  const handleDownloadDiagnostics = async () => {
    try {
      const report = await buildDiagnosticReport();
      const method = await saveTextFile(
        diagnosticFilename(),
        JSON.stringify(report, null, 2) + '\n',
        'application/json',
      );
      if (method === 'cancelled') {
        setBackupNote({ tone: 'ok', text: 'Diagnostics download cancelled.' });
        return;
      }
      setBackupNote({
        tone: 'ok',
        text: 'Diagnostics saved. The file contains app and device details, not your practise data or imported music.',
      });
    } catch (error) {
      recordErrorCategory('backup');
      setBackupNote({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Tandem couldn’t save diagnostics.',
      });
    }
  };


  const nudge = backupNudge(backupMeta, now, { hasData, firstActivityAt });
  const safetyCopy = preRestoreSummary();
  const recovery = recoveryInfo();

  return (
    <ProgressSection
      id="progress-backup"
      className="progress-backup"
      titleId="backup-title"
      title="Backup & restore"
      description="Export progress, reading records, sessions, practise settings, imported scores, fingering choices, shortcuts, metronome and sound as one JSON file."
      open={open}
      onToggle={onToggle}
    >
            {nudge && (
              <div className="backup-nudge" data-level={nudge.level} role="status">
                <div className="backup-nudge-copy">
                  <strong>
                    {nudge.level === 'strong'
                      ? 'Your progress hasn’t been backed up in a while.'
                      : 'Time for a backup?'}
                  </strong>
                  <p>
                    {nudge.everExported
                      ? `Your last export was ${nudge.days} days ago. Export a fresh copy so this device’s progress is safe.`
                      : `You’ve been practising for ${nudge.days} days without exporting a backup. Export a copy so your progress isn’t lost if this browser is cleared.`}
                  </p>
                </div>
                <div className="backup-nudge-actions">
                  <button
                    type="button"
                    className="button-primary button-compact"
                    onClick={() => void handleExport()}
                  >
                    Export backup
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    onClick={() => snoozeBackupNudge()}
                  >
                    Not now
                  </button>
                </div>
              </div>
            )}
            <div className="backup-actions">
              {!nudge && (
                <button type="button" className="button-primary button-compact" onClick={() => void handleExport()}>
                  Export backup
                </button>
              )}
              <button
                type="button"
                className="button-ghost button-compact"
                onClick={() => fileInputRef.current?.click()}
              >
                Import backup
              </button>
              <button
                type="button"
                className="button-ghost button-compact"
                title="App version, browser, MIDI, storage, audio and service-worker status — no practise data or imported music."
                onClick={() => void handleDownloadDiagnostics()}
              >
                Download diagnostics
              </button>
              <input
                ref={fileInputRef}
                id="backup-import"
                className="sr-only"
                type="file"
                accept="application/json,.json"
                aria-label="Import backup file"
                tabIndex={-1}
                onChange={(event) => void handleImportFile(event)}
              />
            </div>
            {(safetyCopy || recovery.recoveryKeys.length > 0) && (
              <div className="backup-recovery" role="group" aria-label="Recovery copies">
                {safetyCopy && (
                  <p>
                    <strong>
                      Safety copy from {formatDateTime(safetyCopy.savedAt)} is saved on this device.
                    </strong>{' '}
                    Restore this safety copy to put that data back; your current data is kept as a new safety copy first.
                  </p>
                )}
                {recovery.recoveryKeys.length > 0 && (
                  <p>
                    {recovery.recoveryKeys.length}{' '}
                    {recovery.recoveryKeys.length === 1 ? 'recovery copy was' : 'recovery copies were'} kept
                    when stored data couldn’t be read completely.
                  </p>
                )}
                <div className="backup-actions">
                  {safetyCopy && (
                    <button
                      type="button"
                      className="button-ghost button-compact"
                      onClick={() => {
                        setPendingBackup(null);
                        setConfirmingUndo(true);
                      }}
                    >
                      Undo last restore
                    </button>
                  )}
                  {(recovery.recoveryKeys.length > 0 || recovery.safetyCopySavedAt !== null) && (
                    <>
                      <button
                        type="button"
                        className="button-ghost button-compact"
                        onClick={() => void handleDownloadRecovery()}
                      >
                        Download recovery data
                      </button>
                      <button
                        type="button"
                        className="button-ghost button-compact"
                        onClick={() => void handleDownloadAndDeleteRecovery()}
                      >
                        Download and delete recovery data
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
            {confirmingUndo && safetyCopy && (
              <div className="backup-confirm" role="group" aria-label="Confirm undo restore">
                <p>
                  <strong>
                    Replace your current data with the safety copy from{' '}
                    {formatDateTime(safetyCopy.savedAt)}?
                  </strong>
                </p>
                <p>
                  Everything changed on this device since that restore — practise, imports and
                  settings — will be replaced by the older data.
                </p>
                <p>
                  Your current data is kept as a new safety copy, so you can switch back or
                  download it from recovery data.
                </p>
                <div className="backup-confirm-actions">
                  <button
                    type="button"
                    className="button-primary button-compact"
                    disabled={restoreBusy}
                    onClick={() => void handleUndoLastRestore()}
                  >
                    {restoreBusy ? 'Restoring…' : 'Restore safety copy'}
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    disabled={restoreBusy}
                    onClick={() => setConfirmingUndo(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {pendingBackup && (
              <div className="backup-confirm" role="group" aria-label="Confirm backup restore">
                <p>
                  <strong>
                    Restore backup from {formatDateTime(Date.parse(pendingBackup.preview.exportedAt))}?
                  </strong>
                </p>
                <p>
                  This replaces your current progress and settings on this device. The backup
                  contains: {pendingBackup.preview.details.join(', ')}.
                </p>
                <p>A copy of your current data is saved on this device before restoring.</p>
                <div className="backup-confirm-actions">
                  <button
                    type="button"
                    className="button-primary button-compact"
                    disabled={restoreBusy}
                    onClick={() => void confirmImportBackup()}
                  >
                    {restoreBusy ? 'Restoring…' : 'Restore backup'}
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    disabled={restoreBusy}
                    onClick={() => setPendingBackup(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {backupNote && (
              <p className="backup-note" data-tone={backupNote.tone} role={backupNote.tone === 'error' ? 'alert' : 'status'}>
                {backupNote.text}
              </p>
            )}
            <p className="progress-hint">
              Scheduled file: <code>{backupFilename()}</code>. Nothing in a backup leaves your device
              until you choose to move the file yourself.
            </p>
    </ProgressSection>
  );
}
