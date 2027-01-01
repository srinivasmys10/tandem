/**
 * Privacy-preserving failure categories for the local diagnostics export.
 * Only the category and timestamp are kept — never error messages, file names,
 * music, or practise data. The bounded log is persisted to localStorage so a
 * user can export diagnostics after a reload or restart.
 */
import { appBuildVersion } from './appVersion';

export type ErrorCategory =
  | 'midi'
  | 'audio'
  | 'storage'
  | 'backup'
  | 'import'
  | 'render'
  | 'chunk'
  | 'service-worker'
  | 'unknown';

export interface ErrorLogEntry {
  category: ErrorCategory;
  at: number;
  /** App build version when the failure was recorded (absent on legacy entries). */
  build?: string;
}

export const ERROR_LOG_STORAGE_KEY = 'tandem.error-log.v1';
const MAX_ENTRIES = 20;
const CATEGORIES: readonly ErrorCategory[] = [
  'midi',
  'audio',
  'storage',
  'backup',
  'import',
  'render',
  'chunk',
  'service-worker',
  'unknown',
];

const entries: ErrorLogEntry[] = [];
let loaded = false;

function storage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    // Storage may be blocked entirely (privacy mode); keep the in-memory log.
  }
  return null;
}

function isEntry(value: unknown): value is ErrorLogEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as { category?: unknown; at?: unknown };
  return (
    typeof entry.category === 'string' &&
    (CATEGORIES as readonly string[]).includes(entry.category) &&
    typeof entry.at === 'number' &&
    Number.isFinite(entry.at)
  );
}

function load(): void {
  if (loaded) return;
  loaded = true;
  try {
    const raw = storage()?.getItem(ERROR_LOG_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const valid = parsed.filter(isEntry).map((entry) =>
      typeof entry.build === 'string'
        ? { category: entry.category, at: entry.at, build: entry.build }
        : { category: entry.category, at: entry.at },
    );
    entries.push(...valid.slice(-MAX_ENTRIES));
  } catch {
    // Corrupt or inaccessible storage: start with the in-memory log only.
  }
}

function persist(): void {
  try {
    storage()?.setItem(ERROR_LOG_STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Never recurse into recording a storage error while recording an error.
  }
}

export function recordErrorCategory(category: ErrorCategory, at: number = Date.now()): void {
  load();
  entries.push({ category, at, build: appBuildVersion() });
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
  persist();
}

export function errorCategoryLog(): readonly ErrorLogEntry[] {
  load();
  return entries.slice();
}

export function clearErrorCategoryLog(): void {
  loaded = true;
  entries.length = 0;
  try {
    storage()?.removeItem(ERROR_LOG_STORAGE_KEY);
  } catch {
    // Ignore blocked storage; the in-memory log is still cleared.
  }
}
