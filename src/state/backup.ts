import { getExercise, withExerciseOverlay } from '../music/exercises';
import {
  IMPORTS_KEY,
  exercisesFromStoredImports,
  normalizeImports,
  type StoredImports,
} from './imports';
import {
  normalizeProgress,
  normalizeProgressLive,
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
import { RECOVERY_SUFFIX, RESTORE_EVENT } from './store';
import { shareBackupNatively } from '../nativeBackup';
import { isNativeIos } from '../platform';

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

interface ProgressForBackup {
  state: ProgressState | null;
  /** Progress entries skipped because they were damaged or unresolved. */
  dropped: number;
}

/**
 * Progress for an exported backup. Lenient parsing keeps every valid exercise,
 * session and run record while skipping damaged entries; unresolved imports
 * are then filtered out (for example when the imports key is damaged). The
 * result is strictly validated again so the file stays re-importable. The
 * number of dropped entries is reported so the export never claims success in
 * full when part of the stored progress was left behind.
 */
function progressForBackup(
  raw: unknown,
  resolves: (id: string) => boolean,
): ProgressForBackup {
  const live = normalizeProgressLive(raw);
  if (!live) return { state: null, dropped: 0 };
  let dropped = live.dropped;
  const exercises: ProgressState['exercises'] = {};
  for (const [id, value] of Object.entries(live.state.exercises)) {
    if (resolves(id)) exercises[id] = value;
    else dropped += 1;
  }
  const sessions = live.state.sessions.map((session) => ({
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
    state: normalizeProgress({ ...live.state, exercises, sessions, runs }),
    dropped,
  };
}

export interface BackupReport {
  file: BackupFile;
  /** Stored sections that were damaged and left out of the exported file. */
  skipped: BackupKey[];
  /** Progress entries left out because they were damaged or unresolved. */
  droppedProgress: number;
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
  let droppedProgress = 0;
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
        let valid: unknown;
        if (key === PROGRESS_KEY) {
          const progress = progressForBackup(raw, resolves);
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

export function buildBackup(now: Date = new Date()): BackupFile {
  return buildBackupReport(now).file;
}

function fileDateStamp(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

export function backupFilename(now: Date = new Date()): string {
  return `tandem-backup-${fileDateStamp(now)}.json`;
}

export type BackupExportMethod = 'download' | 'web-share' | 'native-share' | 'cancelled';

export interface DownloadBackupResult {
  filename: string;
  skipped: BackupKey[];
  droppedProgress: number;
  method: BackupExportMethod;
}

function isIosBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent ?? '';
  if (/iPad|iPhone|iPod/.test(ua)) return true;
  // iPadOS 13+ reports a Mac desktop user agent but exposes touch points.
  return /Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1;
}

/** Returns true when shared, false when the user cancelled, null if unsupported. */
async function shareWithWebShare(
  filename: string,
  content: string,
  mimeType: string,
): Promise<boolean | null> {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return null;
  const { share, canShare } = navigator as Navigator & {
    share?: (data: ShareData) => Promise<void>;
    canShare?: (data: ShareData) => boolean;
  };
  if (typeof share !== 'function' || typeof canShare !== 'function') return null;
  const file = new File([content], filename, { type: mimeType });
  try {
    if (!canShare.call(navigator, { files: [file] })) return null;
  } catch {
    return null;
  }
  try {
    await share.call(navigator, { files: [file], title: filename });
    return true;
  } catch (error) {
    if (typeof DOMException !== 'undefined' && error instanceof DOMException && error.name === 'AbortError') {
      return false;
    }
    // NotAllowedError and similar mean this browser refused Web Share; the
    // caller can still fall back to a download.
    return null;
  }
}

function downloadInBrowser(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Saves a text file: native share sheet in the iPad wrapper, Web Share on iOS
 * browsers, or a normal browser download elsewhere.
 */
async function saveTextFile(
  filename: string,
  content: string,
  mimeType: string,
): Promise<BackupExportMethod> {
  const native = await shareBackupNatively(filename, content);
  if (native === true) return 'native-share';
  if (native === false) return 'cancelled';

  if (isIosBrowser()) {
    const webShare = await shareWithWebShare(filename, content, mimeType);
    if (webShare === true) return 'web-share';
    if (webShare === false) return 'cancelled';
  }

  if (isNativeIos()) {
    // Never claim an anchor download worked inside the iPad web view.
    throw new Error('Tandem couldn’t open the share sheet. Update the app, then try again.');
  }

  downloadInBrowser(filename, content, mimeType);
  return 'download';
}

/**
 * Exports the current backup. On the iPad wrapper this opens the native share
 * sheet; iOS browsers use Web Share when available. Only a completed export is
 * recorded so cancelling the sheet does not count as a backup.
 */
export async function downloadBackup(): Promise<DownloadBackupResult> {
  const { file, skipped, droppedProgress } = buildBackupReport();
  const filename = backupFilename();
  const content = JSON.stringify(file, null, 2) + '\n';
  const method = await saveTextFile(filename, content, 'application/json');
  if (method !== 'cancelled') stampBackupExported();
  return { filename, skipped, droppedProgress, method };
}

export interface ImportResult {
  keys: BackupKey[];
  exportedAt: string;
}

/** Safety snapshot of the live data taken just before a backup restore. */
export const PRE_RESTORE_KEY = 'tandem.pre-restore.v1';

interface PreRestoreSnapshot {
  savedAt: number;
  data: Partial<Record<BackupKey, string>>;
}

function readPreRestoreSnapshot(): PreRestoreSnapshot | null {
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
    return { savedAt: record.savedAt, data };
  } catch {
    return null;
  }
}

export interface PreRestoreSummary {
  savedAt: number;
  keys: BackupKey[];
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

/**
 * Puts the pre-restore safety copy back in place, undoing the last restore.
 * The data being replaced is kept as the new safety copy, so the undo can
 * itself be undone without losing work done since the restore.
 */
export function undoLastRestore(): PreRestoreSummary {
  const snapshot = readPreRestoreSnapshot();
  if (!snapshot) {
    throw new Error('There is no saved safety copy to restore.');
  }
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

  // Keep the data being replaced as the new safety copy, so undoing a restore
  // (or switching back) never destroys work done since the restore.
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
    for (const key of BACKUP_KEYS) {
      const value = snapshot.data[key];
      if (typeof value === 'string') window.localStorage.setItem(key, value);
      else window.localStorage.removeItem(key);
    }
  } catch {
    for (const { key, value } of current) {
      try {
        if (value === null) window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
      } catch {
        // Best effort rollback of the undo itself.
      }
    }
    try {
      if (previousSafetyRaw === null) window.localStorage.removeItem(PRE_RESTORE_KEY);
      else window.localStorage.setItem(PRE_RESTORE_KEY, previousSafetyRaw);
    } catch {
      // Keep the original snapshot if it can still be written back.
    }
    throw new Error('Tandem couldn’t restore the safety copy. Your current data is unchanged.');
  }
  for (const key of BACKUP_KEYS) {
    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key } }));
  }
  return {
    savedAt: snapshot.savedAt,
    keys: BACKUP_KEYS.filter((key) => snapshot.data[key] !== undefined),
  };
}

export interface RecoveryInfo {
  /** Keys ending in `.recovery` (damaged stores copied aside before overwrite). */
  recoveryKeys: string[];
  /** Timestamp of the pre-restore safety copy, or null if none/invalid. */
  safetyCopySavedAt: number | null;
}

/** Lists the recovery copies available on this device. */
export function recoveryInfo(): RecoveryInfo {
  const recoveryKeys: string[] = [];
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key !== null && key.endsWith(RECOVERY_SUFFIX)) recoveryKeys.push(key);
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

/** Bundles recovery copies and the safety snapshot for a user download. */
export function buildRecoveryFile(now: Date = new Date()): RecoveryFile | null {
  const recovery: Record<string, string> = {};
  try {
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key === null || !key.endsWith(RECOVERY_SUFFIX)) continue;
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
  return {
    app: 'tandem',
    kind: 'recovery',
    version: 1,
    exportedAt: now.toISOString(),
    recovery,
    preRestore,
  };
}

export interface DownloadRecoveryResult {
  filename: string;
  method: BackupExportMethod;
  recoveryKeys: string[];
  hasSafetyCopy: boolean;
}

/** Saves recovery copies and the pre-restore snapshot as one JSON file. */
export async function downloadRecoveryData(
  now: Date = new Date(),
): Promise<DownloadRecoveryResult> {
  const file = buildRecoveryFile(now);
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

interface ValidatedBackup {
  exportedAt: string;
  writes: { key: BackupKey; serialized: string }[];
}

function validateBackup(text: string): ValidatedBackup {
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
  return { exportedAt: record.exportedAt, writes };
}

export interface BackupPreview {
  exportedAt: string;
  keys: BackupKey[];
  /** Friendly descriptions of what the file contains, for the confirm step. */
  details: string[];
}

/** Validates a backup and describes its contents without writing anything. */
export function previewBackup(text: string): BackupPreview {
  const { exportedAt, writes } = validateBackup(text);
  const details = writes.map((write) => {
    if (write.key === PROGRESS_KEY) {
      const progress = JSON.parse(write.serialized) as ProgressState;
      const pieces = Object.keys(progress.exercises).length;
      const sessions = progress.sessions.length;
      return `progress and sessions (${pieces} ${pieces === 1 ? 'piece' : 'pieces'}, ${sessions} ${sessions === 1 ? 'session' : 'sessions'})`;
    }
    if (write.key === IMPORTS_KEY) {
      const imported = JSON.parse(write.serialized) as StoredImports;
      const count = imported.imports.length;
      return `imported scores (${count})`;
    }
    return describeKey(write.key);
  });
  return { exportedAt, keys: writes.map((write) => write.key), details };
}

function savePreRestoreCopy(data: Partial<Record<BackupKey, string>>): void {
  try {
    window.localStorage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({ version: 1, savedAt: Date.now(), data }),
    );
  } catch {
    throw new Error(
      'Tandem couldn’t save a safety copy of your current data, so nothing was imported.',
    );
  }
}

/** Validates a backup file and writes its contents to localStorage. */
export function importBackup(text: string): ImportResult {
  const { exportedAt, writes } = validateBackup(text);

  // Snapshot what is on this device before touching anything, including the
  // previous safety copy, so a failed import can put both back exactly as-is.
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
  const safetyData: Partial<Record<BackupKey, string>> = {};
  for (const entry of current) {
    if (entry.value !== null) safetyData[entry.key] = entry.value;
  }

  // Keep an exact copy of what is on this device before replacing it.
  savePreRestoreCopy(safetyData);

  const previous: { key: BackupKey; value: string | null }[] = writes.map((write) => ({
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
    for (const write of written) {
      const before = previous.find((entry) => entry.key === write.key)?.value ?? null;
      try {
        if (before === null) window.localStorage.removeItem(write.key);
        else window.localStorage.setItem(write.key, before);
      } catch {
        // Best effort: nothing more can be done if storage is failing.
      }
    }
    try {
      if (previousSafetyRaw === null) window.localStorage.removeItem(PRE_RESTORE_KEY);
      else window.localStorage.setItem(PRE_RESTORE_KEY, previousSafetyRaw);
    } catch {
      // Best effort: keep the old snapshot if it can still be written back.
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
    exportedAt,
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
