import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getSessionsPage,
  sessionHistoryAvailable,
  SESSION_PAGE_SIZE,
  type SessionCursor,
} from '../../state/sessionHistory';
import { PROGRESS_KEY, type SessionRecord } from '../../state/progress';
import { RESTORE_EVENT } from '../../state/store';

export interface SessionHistoryState {
  /** Loaded pages merged with any pending localStorage sessions, newest first. */
  sessions: SessionRecord[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  /** False when this browser cannot use IndexedDB; legacy sessions still show. */
  historyAvailable: boolean;
  loadMore: () => void;
  retry: () => void;
}

function mergeSessions(
  pages: readonly SessionRecord[],
  pending: readonly SessionRecord[],
): SessionRecord[] {
  const byId = new Map<string, SessionRecord>();
  for (const session of pages) byId.set(session.id, session);
  for (const session of pending) if (!byId.has(session.id)) byId.set(session.id, session);
  return [...byId.values()].sort(
    (a, b) => b.startedAt - a.startedAt || b.id.localeCompare(a.id),
  );
}

/**
 * Loads focus-session history from IndexedDB in pages. Statistics come from
 * the synchronous localStorage summary; this hook only feeds the session list.
 * `reloadKey` should change when the summary or pending sessions change so
 * cross-tab updates and backup restores refresh the visible page.
 */
export function useSessionHistory(
  pendingSessions: readonly SessionRecord[],
  reloadKey: string,
  enabled: boolean,
): SessionHistoryState {
  const [pages, setPages] = useState<SessionRecord[]>([]);
  const [cursor, setCursor] = useState<SessionCursor | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyAvailable, setHistoryAvailable] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const generation = useRef(0);

  useEffect(() => {
    if (!enabled) return;
    const onRestore = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key === PROGRESS_KEY) setAttempt((value) => value + 1);
    };
    window.addEventListener(RESTORE_EVENT, onRestore);
    return () => window.removeEventListener(RESTORE_EVENT, onRestore);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    const current = ++generation.current;
    let cancelled = false;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    void (async () => {
      try {
        const available = await sessionHistoryAvailable();
        if (cancelled || current !== generation.current) return;
        setHistoryAvailable(available);
        if (!available) {
          setPages([]);
          setCursor(null);
          setHasMore(false);
          return;
        }
        const page = await getSessionsPage(null, SESSION_PAGE_SIZE);
        if (cancelled || current !== generation.current) return;
        setPages(page.sessions);
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch {
        if (cancelled || current !== generation.current) return;
        setError('Tandem couldn’t load focus session history from this browser.');
        setPages([]);
        setCursor(null);
        setHasMore(false);
      } finally {
        if (!cancelled && current === generation.current) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, reloadKey, attempt]);

  const loadMore = useCallback(() => {
    if (!cursor || loadingMore || loading || error) return;
    const current = generation.current;
    setLoadingMore(true);
    setError(null);
    void (async () => {
      try {
        const page = await getSessionsPage(cursor, SESSION_PAGE_SIZE);
        if (current !== generation.current) return;
        setPages((previous) => {
          const seen = new Set(previous.map((session) => session.id));
          return [...previous, ...page.sessions.filter((session) => !seen.has(session.id))];
        });
        setCursor(page.nextCursor);
        setHasMore(page.hasMore);
      } catch {
        if (current !== generation.current) return;
        setError('Tandem couldn’t load older focus sessions from this browser.');
      } finally {
        if (current === generation.current) setLoadingMore(false);
      }
    })();
  }, [cursor, error, loading, loadingMore]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const sessions = useMemo(
    () => mergeSessions(pages, pendingSessions),
    [pages, pendingSessions],
  );

  return {
    sessions,
    loading,
    loadingMore,
    error,
    hasMore,
    historyAvailable,
    loadMore,
    retry,
  };
}
