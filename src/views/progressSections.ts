export type SectionKey =
  | 'core'
  | 'songbook'
  | 'reading'
  | 'review'
  | 'sessions'
  | 'runs'
  | 'shortcuts'
  | 'backup';

/** Order of the in-page jump strip on Progress. Ids match the section ids below. */
export const PROGRESS_ANCHORS = [
  { id: 'progress-overview', label: 'At a glance' },
  { id: 'progress-core', label: 'Core' },
  { id: 'progress-songbook', label: 'Songbook' },
  { id: 'progress-reading', label: 'Reading' },
  { id: 'progress-review', label: 'Review' },
  { id: 'progress-sessions', label: 'Sessions' },
  { id: 'progress-backup', label: 'Backup' },
] as const;

/**
 * Default `<details>` state for the Progress cards. Wide two-column screens
 * have room for everything; phones and single-column tablets start the long
 * tables and history folded so the page stays short. Core, Review and Backup
 * are always open because they are the primary planning content.
 */
export function defaultOpenSections(wide: boolean): Record<SectionKey, boolean> {
  return {
    core: true,
    songbook: wide,
    reading: wide,
    review: true,
    sessions: wide,
    runs: wide,
    shortcuts: wide,
    backup: true,
  };
}
