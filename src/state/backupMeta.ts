import { createPersistentStore } from './store';

/**
 * Small record of when the user last exported or imported a backup, used only
 * to show a friendly reminder when local progress has gone unbacked-up.
 */

export const BACKUP_META_KEY = 'tandem.backup.v1';
export const BACKUP_NUDGE_AFTER_DAYS = 14;
export const BACKUP_STRONG_AFTER_DAYS = 30;
export const BACKUP_SNOOZE_DAYS = 7;
export const BACKUP_NUDGE_DAYS_MS = 86_400_000;

export interface BackupMeta {
  lastExportedAt: number | null;
  lastImportedAt: number | null;
  snoozedUntil: number | null;
}

export const EMPTY_BACKUP_META: BackupMeta = {
  lastExportedAt: null,
  lastImportedAt: null,
  snoozedUntil: null,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function timestampOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/** Tolerant normaliser: old or partial payloads fall back to null fields. */
export function normalizeBackupMeta(raw: unknown): BackupMeta | null {
  if (!isRecord(raw)) return null;
  return {
    lastExportedAt: timestampOrNull(raw.lastExportedAt),
    lastImportedAt: timestampOrNull(raw.lastImportedAt),
    snoozedUntil: timestampOrNull(raw.snoozedUntil),
  };
}

export const backupMetaStore = createPersistentStore<BackupMeta>(
  BACKUP_META_KEY,
  EMPTY_BACKUP_META,
  normalizeBackupMeta,
);

export function stampBackupExported(at: number = Date.now()): void {
  backupMetaStore.set((previous) => ({
    ...previous,
    lastExportedAt: at,
    snoozedUntil: previous.snoozedUntil !== null && previous.snoozedUntil > at ? previous.snoozedUntil : null,
  }));
}

export function stampBackupImported(at: number = Date.now()): void {
  backupMetaStore.set((previous) => ({
    ...previous,
    lastImportedAt: at,
    snoozedUntil: previous.snoozedUntil !== null && previous.snoozedUntil > at ? previous.snoozedUntil : null,
  }));
}

/** Hide the backup reminder for seven days. */
export function snoozeBackupNudge(now: number = Date.now()): void {
  backupMetaStore.set((previous) => ({
    ...previous,
    snoozedUntil: now + BACKUP_SNOOZE_DAYS * BACKUP_NUDGE_DAYS_MS,
  }));
}

export type BackupNudgeLevel = 'gentle' | 'strong';

export interface BackupNudge {
  level: BackupNudgeLevel;
  /** Whole days since the last export (or since first save when never exported). */
  days: number;
  everExported: boolean;
}

/**
 * Pure reminder decision:
 * - nothing to lose → no nudge;
 * - snoozed → no nudge;
 * - exported within 14 days → no nudge;
 * - 14–29 days (or never exported and active ≥ 14 days) → gentle;
 * - 30+ days → strong.
 * `firstActivityAt` anchors the clock only when the user has never exported.
 */
export function backupNudge(
  meta: BackupMeta,
  now: number,
  options: { hasData: boolean; firstActivityAt: number | null },
): BackupNudge | null {
  if (!options.hasData) return null;
  if (meta.snoozedUntil !== null && meta.snoozedUntil > now) return null;
  const everExported = meta.lastExportedAt !== null;
  const anchor = meta.lastExportedAt ?? options.firstActivityAt ?? meta.lastImportedAt;
  if (anchor === null) return null;
  const elapsed = now - anchor;
  if (elapsed < BACKUP_NUDGE_AFTER_DAYS * BACKUP_NUDGE_DAYS_MS) return null;
  const days = Math.floor(elapsed / BACKUP_NUDGE_DAYS_MS);
  return {
    level: days >= BACKUP_STRONG_AFTER_DAYS ? 'strong' : 'gentle',
    days,
    everExported,
  };
}
