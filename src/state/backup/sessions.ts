import {
  normalizeProgressLive,
  sessionSummaryFromSessions,
  type ProgressState,
  type SessionRecord,
} from '../progress';

export function mergeSessionLists(
  ...lists: readonly (readonly SessionRecord[])[]
): SessionRecord[] {
  const byId = new Map<string, SessionRecord>();
  for (const list of lists) {
    for (const session of list) byId.set(session.id, session);
  }
  return [...byId.values()].sort(
    (a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id),
  );
}

export function parseProgressSessions(raw: string | null): SessionRecord[] {
  if (raw === null) return [];
  try {
    const normalized = normalizeProgressLive(JSON.parse(raw) as unknown);
    return normalized?.state.sessions ?? [];
  } catch {
    return [];
  }
}

/** Replaces the progress key's session array with `sessions` and recalculates totals. */
export function progressWithSessions(raw: string, sessions: readonly SessionRecord[]): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeProgressLive(parsed);
    if (!normalized || normalized.dropped > 0) return raw;
    return JSON.stringify({
      ...normalized.state,
      sessions,
      sessionSummary: sessionSummaryFromSessions(sessions),
    });
  } catch {
    return raw;
  }
}

/**
 * Strips session detail from the progress snapshot when it is stored
 * separately in IndexedDB. Unreadable data is kept verbatim for recovery.
 */
export function progressWithoutSessions(raw: string, sessions: readonly SessionRecord[]): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    const normalized = normalizeProgressLive(parsed);
    if (!normalized || normalized.dropped > 0) return raw;
    return JSON.stringify({
      ...normalized.state,
      sessions: [],
      sessionSummary: sessionSummaryFromSessions(sessions),
    });
  } catch {
    return raw;
  }
}

export type BackupProgressState = ProgressState;
