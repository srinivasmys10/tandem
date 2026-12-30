import type { FileTransferMethod } from '../../lib/fileTransfer';
import { IMPORTS_KEY, normalizeImports } from '../imports';
import {
  normalizeProgress,
  PROGRESS_KEY,
  type SessionRecord,
  type SessionSummary,
} from '../progress';
import { normalizePracticeSettings, PRACTICE_SETTINGS_KEY } from '../practiceSettings';
import { normalizeShortcuts, SHORTCUT_KEY } from '../shortcuts';
import { FINGERING_KEY, normalizeFingerOverrides } from '../fingering';
import { BACKUP_META_KEY, normalizeBackupMeta } from '../backupMeta';

export const BACKUP_VERSION = 1;

/**
 * Largest backup accepted on restore. Backups mirror localStorage, whose quota
 * is usually 5–10 MB, so this leaves headroom while refusing arbitrary files.
 */
export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export const BACKUP_TOO_LARGE_MESSAGE =
  'That backup file is too large (10 MB maximum). Choose a smaller Tandem backup.';
export const BACKUP_EXPORT_TOO_LARGE_MESSAGE =
  'This backup would be too large to restore (10 MB maximum). Free up space or reduce the stored history before exporting.';

/** Byte length of text encoded as UTF-8, matching download and upload limits. */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** True when a backup file exceeds the byte limit on either side of transfer. */
export function isBackupTooLarge(text: string): boolean {
  // UTF-16 code units never exceed UTF-8 bytes, so this fast check avoids
  // encoding clearly oversized input before the exact byte count.
  return text.length > MAX_BACKUP_BYTES || utf8ByteLength(text) > MAX_BACKUP_BYTES;
}

export const METRONOME_KEY = 'tandem.metronome';
export const SOUND_ENABLED_KEY = 'tandem.sound.enabled';
export const SOUND_VOLUME_KEY = 'tandem.sound.volume';

// Imports come first: progress and practise settings may reference imported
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

export const VALIDATORS: { [K in BackupKey]: (value: unknown) => unknown | null } = {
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

export interface BackupReport {
  file: BackupFile;
  /** Stored sections that were damaged and left out of the exported file. */
  skipped: BackupKey[];
  /** Progress entries left out because they were damaged or unresolved. */
  droppedProgress: number;
}

export type BackupExportMethod = FileTransferMethod;

export interface DownloadBackupResult {
  filename: string;
  skipped: BackupKey[];
  droppedProgress: number;
  method: BackupExportMethod;
}

export interface ImportResult {
  keys: BackupKey[];
  exportedAt: string;
}

export interface PreRestoreSummary {
  savedAt: number;
  keys: BackupKey[];
}

export interface RecoveryInfo {
  /** Keys ending in `.recovery` (damaged stores copied aside before overwrite). */
  recoveryKeys: string[];
  /** Timestamp of the pre-restore safety copy, or null if none/invalid. */
  safetyCopySavedAt: number | null;
}

export interface RecoveryFile {
  app: 'tandem';
  kind: 'recovery';
  version: 1;
  exportedAt: string;
  /** Raw stored text for each `.recovery` key, preserving it exactly. */
  recovery: Record<string, string>;
  /** Raw pre-restore safety snapshot, if one exists. */
  preRestore: string | null;
}

export interface DownloadRecoveryResult {
  filename: string;
  method: BackupExportMethod;
  recoveryKeys: string[];
  hasSafetyCopy: boolean;
}

export interface BackupPreview {
  exportedAt: string;
  keys: BackupKey[];
  /** Friendly descriptions of what the file contains, for the confirm step. */
  details: string[];
}

export interface ValidatedBackup {
  exportedAt: string;
  writes: { key: BackupKey; serialized: string }[];
  /**
   * Full session history from the backup's progress section, or null when the
   * backup carries no progress section (and must leave archived sessions alone).
   */
  progressSessions: SessionRecord[] | null;
  progressSummary: SessionSummary;
}

export function fileDateStamp(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

export function describeKey(key: BackupKey): string {
  switch (key) {
    case PROGRESS_KEY:
      return 'progress and sessions';
    case PRACTICE_SETTINGS_KEY:
      return 'practise settings';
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
