import {
  progressStore,
  recordSession,
  type SessionRecord,
} from './progress';
import { getAllSessions, sessionHistoryAvailable } from './sessionHistory';

/**
 * Draft of a running focus session. Written synchronously to localStorage on
 * every meaningful session change and when the page is hidden or unloaded, so
 * a reload, tab close or OS app kill does not lose finished blocks.
 *
 * On the next startup the draft becomes one session history record. The
 * session ID makes finalisation idempotent: recording it again can never count
 * the same session twice.
 */
export const FOCUS_DRAFT_KEY = 'tandem.focus-draft.v1';

export interface FocusDraft {
  version: 1;
  savedAt: number;
  record: SessionRecord;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validRecord(raw: unknown): raw is SessionRecord {
  if (!isRecord(raw)) return false;
  if (typeof raw.id !== 'string' || raw.id === '') return false;
  if (typeof raw.startedAt !== 'number' || !Number.isFinite(raw.startedAt)) return false;
  if (typeof raw.endedAt !== 'number' || !Number.isFinite(raw.endedAt)) return false;
  if (raw.endedAt < raw.startedAt) return false;
  if (typeof raw.plannedMinutes !== 'number' || raw.plannedMinutes < 1) return false;
  if (typeof raw.plannedMs !== 'number' || raw.plannedMs < 0) return false;
  if (typeof raw.actualMs !== 'number' || raw.actualMs < 0) return false;
  if (typeof raw.completed !== 'boolean') return false;
  if (!Array.isArray(raw.blocks)) return false;
  for (const block of raw.blocks) {
    if (!isRecord(block)) return false;
    if (block.kind !== 'warm-up' && block.kind !== 'main' && block.kind !== 'review' && block.kind !== 'free') {
      return false;
    }
    if (block.exerciseId !== null && typeof block.exerciseId !== 'string') return false;
    if (typeof block.plannedMs !== 'number' || typeof block.actualMs !== 'number') return false;
  }
  return true;
}

export function saveFocusDraft(record: SessionRecord, savedAt: number = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    const draft: FocusDraft = { version: 1, savedAt, record };
    window.localStorage.setItem(FOCUS_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Storage full or blocked: the in-memory session and normal completion path
    // still work; draft recovery is best effort.
  }
}

export function clearFocusDraft(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(FOCUS_DRAFT_KEY);
  } catch {
    // Storage unavailable.
  }
}

export function readFocusDraft(): FocusDraft | null {
  if (typeof window === 'undefined') return null;
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(FOCUS_DRAFT_KEY);
  } catch {
    return null;
  }
  if (raw === null) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || parsed.version !== 1) return null;
    if (typeof parsed.savedAt !== 'number' || !Number.isFinite(parsed.savedAt)) return null;
    if (!validRecord(parsed.record)) return null;
    return { version: 1, savedAt: parsed.savedAt, record: parsed.record };
  } catch {
    return null;
  }
}

/**
 * Turns a saved draft into history. Resolves to the recorded session, or null
 * when there was no valid draft (or an earlier record already exists).
 */
export async function finalizeFocusDraft(): Promise<SessionRecord | null> {
  const draft = readFocusDraft();
  if (!draft) {
    clearFocusDraft();
    return null;
  }
  const record = draft.record;
  const pending = progressStore.get().sessions;
  if (pending.some((session) => session.id === record.id)) {
    // Already recorded in localStorage; remove the draft without adding it again.
    clearFocusDraft();
    return null;
  }
  let archived = false;
  if (await sessionHistoryAvailable()) {
    try {
      const sessions = await getAllSessions();
      archived = sessions.some((session) => session.id === record.id);
    } catch {
      // Can't verify archived IDs right now: keep the draft for a later attempt
      // instead of risking double-counting a session already in IndexedDB.
      return null;
    }
  }
  if (archived) {
    clearFocusDraft();
    return null;
  }
  await recordSession(record);
  clearFocusDraft();
  return record;
}
