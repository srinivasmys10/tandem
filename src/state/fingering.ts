import { getExercise } from '../music/exercises';
import { createPersistentStore, saveRecoveryCopy } from './store';

/**
 * The player's own fingering choices. A printed (authored) finger still wins
 * over the model suggestion, but an override stored here wins over both.
 * Overrides live separately from exercise data so imports and authored scores
 * are never rewritten.
 */

export const FINGERING_KEY = 'tandem.fingering.v1';
export const MAX_FINGER_OVERRIDES = 400;

export interface FingerOverridesState {
  version: 1;
  /** exerciseId → noteKey → finger 1..5. */
  overrides: Record<string, Record<string, number>>;
}

const EMPTY_OVERRIDES: FingerOverridesState = { version: 1, overrides: {} };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface NormalizeFingerOverridesOptions {
  /** Overrides the global exercise lookup so the normaliser can be used alone. */
  resolveExercise?: (exerciseId: string) => boolean;
}

export interface FingerOverridesNormalizeResult {
  state: FingerOverridesState;
  /** Orphaned or malformed entries that were skipped. */
  dropped: number;
}

function normalizeFingerOverridesResult(
  raw: unknown,
  options: NormalizeFingerOverridesOptions = {},
): FingerOverridesNormalizeResult | null {
  if (!isRecord(raw) || raw.version !== 1 || !isRecord(raw.overrides)) return null;
  const resolves = options.resolveExercise ?? ((id: string) => getExercise(id) !== undefined);
  const overrides: Record<string, Record<string, number>> = {};
  let count = 0;
  let dropped = 0;
  for (const [exerciseId, value] of Object.entries(raw.overrides)) {
    if (exerciseId.trim() === '' || !resolves(exerciseId)) {
      dropped += 1;
      continue;
    }
    if (!isRecord(value)) {
      dropped += 1;
      continue;
    }
    const entries: Record<string, number> = {};
    for (const [key, finger] of Object.entries(value)) {
      if (key.trim() === '') {
        dropped += 1;
        continue;
      }
      if (
        typeof finger !== 'number' ||
        !Number.isInteger(finger) ||
        finger < 1 ||
        finger > 5
      ) {
        dropped += 1;
        continue;
      }
      if (count >= MAX_FINGER_OVERRIDES) {
        dropped += 1;
        continue;
      }
      entries[key] = finger;
      count += 1;
    }
    if (Object.keys(entries).length > 0) overrides[exerciseId] = entries;
  }
  return { state: { version: 1, overrides }, dropped };
}

/**
 * Tolerant normaliser for storage and backups: skips orphaned or malformed
 * entries instead of discarding every other piece's fingering.
 */
export function normalizeFingerOverrides(
  raw: unknown,
  options: NormalizeFingerOverridesOptions = {},
): FingerOverridesState | null {
  return normalizeFingerOverridesResult(raw, options)?.state ?? null;
}

function parseStoredFingerOverrides(
  raw: unknown,
  rawText: string,
): FingerOverridesState | null {
  const normalized = normalizeFingerOverridesResult(raw);
  if (!normalized) return null;
  if (normalized.dropped > 0) {
    saveRecoveryCopy(FINGERING_KEY, rawText);
    // Persist the cleaned view so an orphan left by an older deletion does not
    // linger in storage; the recovery copy above keeps the original raw text.
    try {
      window.localStorage.setItem(FINGERING_KEY, JSON.stringify(normalized.state));
    } catch {
      // Storage unavailable/full: the in-memory cleaned state still works.
    }
  }
  return normalized.state;
}

export const fingeringStore = createPersistentStore<FingerOverridesState>(
  FINGERING_KEY,
  EMPTY_OVERRIDES,
  parseStoredFingerOverrides,
  { version: 1 },
);

export function getFingerOverrides(state: FingerOverridesState, exerciseId: string): Record<string, number> {
  return state.overrides[exerciseId] ?? {};
}

export function setFingerOverride(exerciseId: string, noteKey: string, finger: number | null): void {
  fingeringStore.set((previous) => {
    const current = { ...previous.overrides[exerciseId] };
    if (finger === null) {
      if (!(noteKey in current)) return previous;
      delete current[noteKey];
    } else {
      const safe = Math.round(finger);
      if (safe < 1 || safe > 5) return previous;
      if (current[noteKey] === safe) return previous;
      if (!(noteKey in current)) {
        // Never write more entries than normalizeFingerOverrides (and the
        // backup validator) accepts, or the next read would reject the whole
        // payload as damaged and fall back to an empty state.
        let total = 0;
        for (const entries of Object.values(previous.overrides)) total += Object.keys(entries).length;
        if (total >= MAX_FINGER_OVERRIDES) return previous;
      }
      current[noteKey] = safe;
    }
    const overrides = { ...previous.overrides };
    if (Object.keys(current).length === 0) delete overrides[exerciseId];
    else overrides[exerciseId] = current;
    return { version: 1, overrides };
  });
}

export function clearFingerOverride(exerciseId: string, noteKey: string): void {
  setFingerOverride(exerciseId, noteKey, null);
}

/** Removes every override for one exercise (reset button and import replace/delete). */
export function clearExerciseFingerOverrides(exerciseId: string): void {
  fingeringStore.set((previous) => {
    if (!(exerciseId in previous.overrides)) return previous;
    const overrides = { ...previous.overrides };
    delete overrides[exerciseId];
    return { version: 1, overrides };
  });
}

/** Click cycle for a printed finger number: auto → 1 → 2 → 3 → 4 → 5 → auto. */
export function nextFingerValue(current: number | undefined): number | null {
  if (current === undefined) return 1;
  if (current >= 5) return null;
  return current + 1;
}
