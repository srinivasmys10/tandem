/**
 * WAI-ARIA APG tabs keyboard model: Left/Up and Right/Down move between tabs
 * and wrap at the ends; Home/End jump to the first/last tab. Returns the id of
 * the tab that should become selected, or null when the key is not a tab key.
 */
export function nextTabId<T>(ids: readonly T[], current: T, key: string): T | null {
  if (ids.length === 0) return null;
  const index = ids.indexOf(current);
  if (index < 0) return null;
  if (key === 'ArrowRight' || key === 'ArrowDown') return ids[(index + 1) % ids.length];
  if (key === 'ArrowLeft' || key === 'ArrowUp') return ids[(index - 1 + ids.length) % ids.length];
  if (key === 'Home') return ids[0];
  if (key === 'End') return ids[ids.length - 1];
  return null;
}
