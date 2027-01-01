import { recordErrorCategory } from '../lib/errorLog';
import {
  putSessions,
  sessionHistoryAvailable,
} from './sessionHistory';
import {
  addSessionToSummary,
  sessionSummaryFromSessions,
  sessionSummaryOf,
  type SessionRecord,
} from './progressModel';
import { progressStore } from './progressStore';

/**
 * Records a focus session. The lifetime summary and a pending copy of the
 * record are applied immediately to the localStorage-backed progress state,
 * then the detail is flushed to IndexedDB and removed from the localStorage
 * array. Cross-tab writes stay serialised through the progress store's lock.
 * If IndexedDB is unavailable or fails, the pending record stays in
 * localStorage and is retried on the next launch.
 */
let pendingRecordFlush: Promise<void> | null = null;

export function recordSession(session: SessionRecord): Promise<void> {
  progressStore.set((previous) => {
    if (previous.sessions.some((entry) => entry.id === session.id)) return previous;
    const baseUniform = previous.sessionSummary
      ? previous
      : { ...previous, sessionSummary: sessionSummaryFromSessions(previous.sessions) };
    return {
      ...baseUniform,
      sessions: [...previous.sessions, session],
      sessionSummary: addSessionToSummary(sessionSummaryOf(baseUniform), session),
    };
  });
  // Resolve once the localStorage write has committed and the IndexedDB flush
  // has been attempted. Callers that keep a recovery draft await this before
  // deleting their only durable copy.
  const pending = progressStore
    .whenIdle()
    .then(() => flushSessionHistory())
    .then(
      () => undefined,
      () => {
        // The session remains in localStorage for the next retry/flush.
      },
    );
  pendingRecordFlush = pending;
  void pending.finally(() => {
    if (pendingRecordFlush === pending) pendingRecordFlush = null;
  });
  return pending;
}

let flushingHistory: Promise<void> | null = null;
let flushHistoryAgain = false;

/**
 * Moves pending localStorage sessions into IndexedDB. Safe to call at startup
 * (migrates legacy history) and after every recorded session. Resolves once
 * the pending session array is empty or IndexedDB is unavailable/failed.
 */
export function flushSessionHistory(): Promise<void> {
  if (flushingHistory) {
    flushHistoryAgain = true;
    return flushingHistory;
  }
  flushingHistory = (async () => {
    try {
      do {
        flushHistoryAgain = false;
        if (!(await sessionHistoryAvailable())) {
          // A caller arrived while we were checking availability; retry once
          // storage may have become available again.
          if (flushHistoryAgain) continue;
          return;
        }
        await progressStore.transactAsync(async (base) => {
          if (base.sessions.length === 0) return { next: base, result: undefined };
          const pendingSessions = base.sessions;
          await putSessions(pendingSessions);
          const flushedIds = new Set(pendingSessions.map((session) => session.id));
          return {
            next: {
              ...base,
              sessions: base.sessions.filter((session) => !flushedIds.has(session.id)),
              sessionSummary: sessionSummaryOf(base),
            },
            result: undefined,
          };
        });
      } while (flushHistoryAgain);
    } catch (error) {
      recordErrorCategory('storage');
      throw error;
    } finally {
      flushingHistory = null;
    }
  })();
  return flushingHistory;
}

/** Resolves once any queued session-history flush has settled. */
export async function whenSessionHistoryIdle(): Promise<void> {
  for (;;) {
    const pending = pendingRecordFlush;
    if (pending) {
      try {
        await pending;
      } catch {
        // Callers check state; idle only waits for the attempt to settle.
      }
    }
    if (flushingHistory) {
      try {
        await flushingHistory;
      } catch {
        // Callers check state; idle only waits for the attempt to settle.
      }
    }
    if (!pendingRecordFlush && !flushingHistory) return;
  }
}

export function newSessionId(now: number = Date.now()): string {
  const random =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `session-${now.toString(36)}-${random}`;
}
