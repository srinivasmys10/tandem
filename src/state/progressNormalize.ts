import { getExercise } from '../music/exercises';
import {
  MAX_RUN_HISTORY,
  REVIEW_INTERVALS_DAYS,
  type ExerciseProgress,
  type ProgressState,
  type RunRecord,
  type SessionBlockRecord,
  type SessionRecord,
  type SessionSummary,
  sessionSummaryFromSessions,
} from './progressModel';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function nullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function percentage(value: unknown): number | null {
  const number = nullableNumber(value);
  return number === null ? null : Math.min(100, Math.max(0, Math.round(number)));
}


function normalizeSessionSummary(raw: unknown): SessionSummary | null {
  if (!isRecord(raw)) return null;
  const count = finiteNumber(raw.count, NaN);
  const totalMs = finiteNumber(raw.totalMs, NaN);
  const cleanPasses = finiteNumber(raw.cleanPasses, NaN);
  if (!Number.isInteger(count) || count < 0) return null;
  if (!Number.isFinite(totalMs) || totalMs < 0) return null;
  if (!Number.isInteger(cleanPasses) || cleanPasses < 0) return null;
  const firstStartedAt = nullableNumber(raw.firstStartedAt);
  const lastStartedAt = nullableNumber(raw.lastStartedAt);
  const lastActualMs = nullableNumber(raw.lastActualMs);
  if (raw.firstStartedAt !== null && raw.firstStartedAt !== undefined && firstStartedAt === null) {
    return null;
  }
  if (raw.lastStartedAt !== null && raw.lastStartedAt !== undefined && lastStartedAt === null) {
    return null;
  }
  if (raw.lastActualMs !== null && raw.lastActualMs !== undefined && lastActualMs === null) {
    return null;
  }
  if (lastActualMs !== null && lastActualMs < 0) return null;
  if (count === 0) {
    if (firstStartedAt !== null || lastStartedAt !== null || lastActualMs !== null) return null;
  } else if (firstStartedAt === null || lastStartedAt === null || lastActualMs === null) {
    return null;
  }
  return {
    count,
    totalMs: Math.max(0, totalMs),
    cleanPasses,
    firstStartedAt,
    lastStartedAt,
    lastActualMs,
  };
}

export function normalizeExerciseProgress(raw: unknown): ExerciseProgress | null {
  if (!isRecord(raw)) return null;
  const reviewStage = Math.min(
    REVIEW_INTERVALS_DAYS.length - 1,
    Math.max(0, Math.round(finiteNumber(raw.reviewStage, 0))),
  );
  return {
    passes: Math.max(0, Math.round(finiteNumber(raw.passes, 0))),
    bestScore: Math.min(100, Math.max(0, Math.round(finiteNumber(raw.bestScore, 0)))),
    bestLeft: percentage(raw.bestLeft),
    bestRight: percentage(raw.bestRight),
    attempts: Math.max(0, Math.round(finiteNumber(raw.attempts, 0))),
    lastPlayedAt: nullableNumber(raw.lastPlayedAt),
    reviewStage,
    reviewDueAt: nullableNumber(raw.reviewDueAt),
    lastCleanAt: nullableNumber(raw.lastCleanAt),
    lastReviewAdvanceAt: nullableNumber(raw.lastReviewAdvanceAt),
  };
}

function normalizeRunRecord(raw: unknown): RunRecord | null {
  if (!isRecord(raw)) return null;
  const at = finiteNumber(raw.at, NaN);
  if (!Number.isFinite(at)) return null;
  if (raw.mode !== 'wait' && raw.mode !== 'timed' && raw.mode !== 'step') return null;
  if (raw.hands !== 'both' && raw.hands !== 'left' && raw.hands !== 'right') return null;
  const tempo = finiteNumber(raw.tempo, NaN);
  if (!Number.isFinite(tempo)) return null;
  const passes = finiteNumber(raw.passes, NaN);
  if (!Number.isFinite(passes) || passes < 1) return null;
  const cleanPasses = finiteNumber(raw.cleanPasses, NaN);
  if (!Number.isFinite(cleanPasses) || cleanPasses < 0) return null;
  if (typeof raw.clean !== 'boolean' || typeof raw.reading !== 'boolean') return null;
  if (!Array.isArray(raw.bars)) return null;
  const bars: [number, number][] = [];
  for (const entry of raw.bars) {
    if (!Array.isArray(entry) || entry.length !== 2) return null;
    const [bar, score] = entry as [unknown, unknown];
    if (typeof bar !== 'number' || !Number.isFinite(bar) || bar < 0) return null;
    const roundedBar = Math.round(bar);
    if (Math.abs(roundedBar - bar) > 1e-6) return null;
    const pct = percentage(score);
    if (pct === null) return null;
    bars.push([roundedBar, pct]);
  }
  const overall = percentage(raw.overall);
  if (overall === null) return null;
  return {
    at,
    mode: raw.mode,
    hands: raw.hands,
    tempo: Math.min(1, Math.max(0.4, Math.round(tempo * 100) / 100)),
    overall,
    clean: raw.clean,
    passes: Math.max(1, Math.round(passes)),
    cleanPasses: Math.max(0, Math.round(cleanPasses)),
    reading: raw.reading,
    bars,
  };
}

export interface NormalizeProgressOptions {
  /** Overrides the global exercise lookup so the normaliser can run alone. */
  resolveExercise?: (exerciseId: string) => boolean;
  /**
   * Accept locally imported exercise IDs (`import-*`) even when the imports
   * store can't currently resolve them. The live store uses this so one damaged
   * imports payload never discards unrelated progress; backups keep strict
   * all-or-nothing validation for orphan references.
   */
  allowUnresolvedImports?: boolean;
}

function isImportExerciseId(value: string): boolean {
  return value.startsWith('import-');
}

function resolvesExercise(value: string, options: NormalizeProgressOptions): boolean {
  return options.resolveExercise ? options.resolveExercise(value) : getExercise(value) !== undefined;
}

function normaliseExerciseId(
  value: unknown,
  options: NormalizeProgressOptions,
): { ok: true; id: string } | { ok: false } {
  if (typeof value !== 'string' || value.trim() === '') return { ok: false };
  if (resolvesExercise(value, options)) return { ok: true, id: value };
  if (options.allowUnresolvedImports && isImportExerciseId(value)) {
    return { ok: true, id: value };
  }
  return { ok: false };
}

function normalizeBlock(raw: unknown, options: NormalizeProgressOptions): SessionBlockRecord | null {
  if (!isRecord(raw)) return null;
  const kind = raw.kind;
  if (kind !== 'warm-up' && kind !== 'main' && kind !== 'review' && kind !== 'free') return null;
  let exerciseId: string | null = null;
  if (raw.exerciseId !== null && raw.exerciseId !== undefined) {
    const resolved = normaliseExerciseId(raw.exerciseId, options);
    if (!resolved.ok) return null;
    exerciseId = resolved.id;
  } else if (kind !== 'free') {
    return null;
  }
  const plannedMs = finiteNumber(raw.plannedMs, NaN);
  const actualMs = finiteNumber(raw.actualMs, NaN);
  if (!Number.isFinite(plannedMs) || plannedMs < 0) return null;
  if (!Number.isFinite(actualMs) || actualMs < 0 || actualMs > plannedMs) return null;
  return {
    kind,
    exerciseId,
    plannedMs,
    actualMs,
    runs: Math.max(0, Math.round(finiteNumber(raw.runs, 0))),
    cleanPasses: Math.max(0, Math.round(finiteNumber(raw.cleanPasses, 0))),
    bestScore: percentage(raw.bestScore),
    avgLeft: percentage(raw.avgLeft),
    avgRight: percentage(raw.avgRight),
  };
}

function normalizeSession(raw: unknown, options: NormalizeProgressOptions): SessionRecord | null {
  if (!isRecord(raw)) return null;
  const startedAt = finiteNumber(raw.startedAt, NaN);
  const endedAt = finiteNumber(raw.endedAt, NaN);
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt) || endedAt < startedAt) return null;
  const plannedMinutes = finiteNumber(raw.plannedMinutes, NaN);
  if (!Number.isFinite(plannedMinutes) || !Number.isInteger(plannedMinutes) || plannedMinutes < 1) {
    return null;
  }
  const plannedMs = finiteNumber(raw.plannedMs, NaN);
  const actualMs = finiteNumber(raw.actualMs, NaN);
  if (!Number.isFinite(plannedMs) || plannedMs < 0) return null;
  if (!Number.isFinite(actualMs) || actualMs < 0 || actualMs > plannedMs) return null;
  if (!Array.isArray(raw.blocks)) return null;
  const blocks: SessionBlockRecord[] = [];
  for (const entry of raw.blocks) {
    const block = normalizeBlock(entry, options);
    if (!block) return null;
    blocks.push(block);
  }
  return {
    id: typeof raw.id === 'string' && raw.id !== '' ? raw.id : `session-${startedAt}`,
    startedAt,
    endedAt,
    plannedMinutes,
    plannedMs,
    actualMs,
    completed: raw.completed === true,
    blocks,
  };
}

/**
 * Strict normaliser for stored progress and backups: anything damaged is
 * rejected whole. Backups keep strict exercise resolution; the live store
 * uses allowUnresolvedImports so a missing/corrupt imports payload cannot
 * discard unrelated core/Songbook/reading progress.
 */
export function normalizeProgress(
  raw: unknown,
  options: NormalizeProgressOptions = {},
): ProgressState | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (!isRecord(raw.exercises)) return null;
  if (raw.sessions !== undefined && !Array.isArray(raw.sessions)) return null;
  if (raw.sessionSummary !== undefined && normalizeSessionSummary(raw.sessionSummary) === null) {
    return null;
  }
  if (raw.runs !== undefined && !isRecord(raw.runs)) return null;
  const exercises: Record<string, ExerciseProgress> = {};
  for (const [id, value] of Object.entries(raw.exercises)) {
    if (id.trim() === '') return null;
    if (!resolvesExercise(id, options) && !(options.allowUnresolvedImports && isImportExerciseId(id))) {
      return null;
    }
    const parsed = normalizeExerciseProgress(value);
    if (!parsed) return null;
    exercises[id] = parsed;
  }
  const sessions: SessionRecord[] = [];
  if (Array.isArray(raw.sessions)) {
    for (const entry of raw.sessions) {
      const session = normalizeSession(entry, options);
      if (!session) return null;
      sessions.push(session);
    }
  }
  sessions.sort((a, b) => a.startedAt - b.startedAt);
  const sessionSummary =
    raw.sessionSummary !== undefined
      ? (normalizeSessionSummary(raw.sessionSummary) as SessionSummary)
      : sessionSummaryFromSessions(sessions);
  const runs: Record<string, RunRecord[]> = {};
  if (isRecord(raw.runs)) {
    for (const [id, value] of Object.entries(raw.runs)) {
      const resolved = normaliseExerciseId(id, options);
      if (!resolved.ok) return null;
      if (!Array.isArray(value)) return null;
      const records: RunRecord[] = [];
      for (const entry of value) {
        const record = normalizeRunRecord(entry);
        if (!record) return null;
        records.push(record);
      }
      if (records.length > 0) runs[id] = records.slice(-MAX_RUN_HISTORY);
    }
  }
  return { version: 1, exercises, sessions, sessionSummary, runs };
}

export interface LiveProgressResult {
  state: ProgressState;
  /** Number of entries skipped because they were damaged or unrecognised. */
  dropped: number;
}

/**
 * Lenient normaliser for the live store: keeps every valid exercise, session
 * and run record while skipping bad entries, so one unrecognised piece or
 * damaged record never discards the rest of the user's progress.
 */
export function normalizeProgressLive(
  raw: unknown,
  options: NormalizeProgressOptions = { allowUnresolvedImports: true },
): LiveProgressResult | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (!isRecord(raw.exercises)) return null;
  let dropped = 0;
  const exercises: Record<string, ExerciseProgress> = {};
  for (const [id, value] of Object.entries(raw.exercises)) {
    if (id.trim() === '' || !normaliseExerciseId(id, options).ok) {
      dropped += 1;
      continue;
    }
    const parsed = normalizeExerciseProgress(value);
    if (!parsed) {
      dropped += 1;
      continue;
    }
    exercises[id] = parsed;
  }

  let sessionEntries: unknown[] = [];
  if (raw.sessions !== undefined) {
    if (Array.isArray(raw.sessions)) sessionEntries = raw.sessions;
    else dropped += 1;
  }
  const sessions: SessionRecord[] = [];
  for (const entry of sessionEntries) {
    const session = normalizeSession(entry, options);
    if (!session) {
      dropped += 1;
      continue;
    }
    sessions.push(session);
  }
  sessions.sort((a, b) => a.startedAt - b.startedAt);

  let sessionSummary: SessionSummary | null = null;
  if (raw.sessionSummary !== undefined) {
    sessionSummary = normalizeSessionSummary(raw.sessionSummary);
    if (sessionSummary === null) dropped += 1;
  }
  if (sessionSummary === null) sessionSummary = sessionSummaryFromSessions(sessions);

  const runs: Record<string, RunRecord[]> = {};
  if (raw.runs !== undefined) {
    if (!isRecord(raw.runs)) {
      dropped += 1;
    } else {
      for (const [id, value] of Object.entries(raw.runs)) {
        const resolved = normaliseExerciseId(id, options);
        if (!resolved.ok) {
          dropped += 1;
          continue;
        }
        if (!Array.isArray(value)) {
          dropped += 1;
          continue;
        }
        const records: RunRecord[] = [];
        for (const entry of value) {
          const record = normalizeRunRecord(entry);
          if (!record) {
            dropped += 1;
            continue;
          }
          records.push(record);
        }
        if (records.length > 0) runs[id] = records.slice(-MAX_RUN_HISTORY);
      }
    }
  }
  return { state: { version: 1, exercises, sessions, sessionSummary, runs }, dropped };
}

