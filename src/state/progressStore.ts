import { createPersistentStore, saveRecoveryCopy } from './store';
import {
  PROGRESS_KEY,
  emptyProgress,
  type ProgressState,
} from './progressModel';
import { normalizeProgressLive } from './progressNormalize';

function parseStoredProgress(raw: unknown, rawText: string): ProgressState | null {
  const normalized = normalizeProgressLive(raw);
  if (!normalized) return null;
  if (normalized.dropped > 0) saveRecoveryCopy(PROGRESS_KEY, rawText);
  return normalized.state;
}

export const progressStore = createPersistentStore<ProgressState>(
  PROGRESS_KEY,
  emptyProgress(),
  parseStoredProgress,
  { version: 1 },
);
