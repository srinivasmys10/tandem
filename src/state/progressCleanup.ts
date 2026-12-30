import { recordErrorCategory } from '../lib/errorLog';
import {
  countExerciseBlocksInSessions,
  detachExerciseFromSessions,
  sessionHistoryAvailable,
} from './sessionHistory';
import { sessionSummaryOf, type SessionSummary } from './progressModel';
import { progressStore } from './progressStore';

/**
 * Removes progress for an exercise and detaches it from recorded focus
 * sessions. Legacy sessions in localStorage are updated immediately; archived
 * sessions in IndexedDB are updated best-effort in the same call. Cleanup
 * failures never fail the import operation that triggered it.
 */
export async function clearExerciseProgress(exerciseId: string): Promise<void> {
  try {
    await clearExerciseProgressStrict(exerciseId);
  } catch {
    // The import operation already committed; a failed cleanup (for example a
    // full localStorage quota) was reported by the store and must not surface
    // as an import failure.
  }
}

async function clearExerciseProgressStrict(exerciseId: string): Promise<void> {
  // Let earlier queued progress writes land before reading storage for the
  // transaction, so the cached view cannot be overwritten by a stale write.
  await progressStore.whenIdle();
  let archivedBlocks = 0;
  let archivedCleanPasses = 0;
  if (await sessionHistoryAvailable()) {
    try {
      const archived = await countExerciseBlocksInSessions(exerciseId);
      archivedBlocks = archived.blocks;
      archivedCleanPasses = archived.cleanPasses;
    } catch {
      // Cleanup after an import commit is best effort; stale blocks are
      // ignored once the imported exercise itself no longer exists.
      recordErrorCategory('storage');
    }
  }

  await progressStore.transact((previous) => {
    const legacyBlocks = previous.sessions.flatMap((session) =>
      session.blocks.filter((block) => block.exerciseId === exerciseId),
    );
    const legacyCleanPasses = legacyBlocks.reduce((sum, block) => sum + block.cleanPasses, 0);
    const hasExercise = exerciseId in previous.exercises;
    const hasLegacyBlocks = legacyBlocks.length > 0;
    const hasRuns = exerciseId in (previous.runs ?? {});

    const removedCleanPasses = legacyCleanPasses + archivedCleanPasses;
    if (!hasExercise && !hasLegacyBlocks && !hasRuns && removedCleanPasses === 0) {
      return { next: previous, result: undefined };
    }

    const exercises = { ...previous.exercises };
    delete exercises[exerciseId];
    const sessions = hasLegacyBlocks
      ? previous.sessions.map((session) =>
          session.blocks.some((block) => block.exerciseId === exerciseId)
            ? {
                ...session,
                blocks: session.blocks.filter((block) => block.exerciseId !== exerciseId),
              }
            : session,
        )
      : previous.sessions;
    let runs = previous.runs;
    if (hasRuns && runs) {
      runs = { ...runs };
      delete runs[exerciseId];
    }
    const currentSummary = sessionSummaryOf(previous);
    const sessionSummary: SessionSummary = {
      ...currentSummary,
      cleanPasses: Math.max(0, currentSummary.cleanPasses - removedCleanPasses),
    };
    return {
      next: { ...previous, exercises, sessions, sessionSummary, ...(runs ? { runs } : {}) },
      result: undefined,
    };
  });

  // Only detach archived blocks after the progress transaction committed, so
  // a failed localStorage write leaves IndexedDB untouched for a retry.
  if (archivedBlocks > 0) {
    try {
      await detachExerciseFromSessions(exerciseId);
    } catch {
      recordErrorCategory('storage');
    }
  }
}
