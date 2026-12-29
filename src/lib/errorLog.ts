/**
 * Privacy-preserving failure categories for the local diagnostics export.
 * Only the category and timestamp are kept in memory — never error messages,
 * file names, music, or practise data.
 */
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
}

const MAX_ENTRIES = 20;
const entries: ErrorLogEntry[] = [];

export function recordErrorCategory(category: ErrorCategory, at: number = Date.now()): void {
  entries.push({ category, at });
  if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
}

export function errorCategoryLog(): readonly ErrorLogEntry[] {
  return entries.slice();
}

export function clearErrorCategoryLog(): void {
  entries.length = 0;
}
