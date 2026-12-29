import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { UNITS } from '../../music/exercises';
import { READING_CATEGORIES, type ReadingCategory } from '../../music/strands';
import { nextTabId } from '../../lib/tabKeys';

export type LibraryTab = number | 'mymusic';
export type ReadingTab = 'all' | ReadingCategory;
export type { ReadingCategory };

export const UNIT_TAB_IDS: readonly LibraryTab[] = [...UNITS.map((entry) => entry.id), 'mymusic'];
export const READING_TAB_IDS: readonly ReadingTab[] = [
  'all',
  ...READING_CATEGORIES.map((category) => category.id),
];

/** APG tabs keyboard support: arrows wrap, Home/End jump to the ends. */
export function handleTabKey<T>(
  event: ReactKeyboardEvent<HTMLButtonElement>,
  ids: readonly T[],
  current: T,
  select: (id: T) => void,
): void {
  const next = nextTabId(ids, current, event.key);
  if (next === null) return;
  event.preventDefault();
  const tabs = Array.from(
    event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(':scope > [role="tab"]') ?? [],
  );
  select(next);
  tabs[ids.indexOf(next)]?.focus();
}
