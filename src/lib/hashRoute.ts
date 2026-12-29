/**
 * Hash routing helpers. Tandem uses the URL hash for top-level views
 * (`#live`, `#practice`, `#focus`, `#progress`), but the same hash also carries
 * in-page anchors such as the skip link (`#main-content`) and Progress section
 * jumps. Only known view ids may change the view; everything else is ignored.
 */
export function parseViewHash<T extends string>(hash: string, views: readonly T[]): T | null {
  const id = hash.replace(/^#\/?/, '').toLowerCase();
  return (views as readonly string[]).includes(id) ? (id as T) : null;
}

/** A hashchange resolves to the requested view, or keeps the current view for in-page anchors. */
export function resolveViewHashChange<T extends string>(
  current: T,
  hash: string,
  views: readonly T[],
): T {
  return parseViewHash(hash, views) ?? current;
}
