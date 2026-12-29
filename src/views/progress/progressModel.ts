import {
  CORE_LIBRARY,
  SONGBOOK_LIBRARY,
  getExercise,
  type Exercise,
} from '../../music/exercises';
import { READING_LIBRARY } from '../../music/reading';
import { readingCategoryLabel } from '../../music/strands';
import {
  formatReviewDue,
  getExerciseProgress,
  isMastered,
  isUnlocked,
  overdueReviews,
  pickReviewTarget,
  type ExerciseProgress,
  type ProgressState,
} from '../../state/progress';
import { updatePracticeSettings } from '../../state/practiceSettings';

export function formatDateTime(ts: number): string {
  const date = new Date(ts);
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${time}`;
}

export function formatSpan(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs} s`;
  if (secs === 0) return `${mins} min`;
  return `${mins} min ${secs} s`;
}

export function scoreOrDash(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

export function practiseExercise(id: string): void {
  const exercise = getExercise(id);
  if (!exercise) return;
  updatePracticeSettings({
    exerciseId: id,
    strand: exercise.track === 'reading' ? 'reading' : 'pieces',
    fromBar: 0,
    toBar: exercise.barCount - 1,
  });
  window.location.hash = '#practice';
}

export interface ReviewRow {
  id: string;
  title: string;
  progress: ExerciseProgress;
  status: string;
  tone: 'due' | 'soon' | 'early';
}

export function buildReviewRows(state: ProgressState, now: number): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const due = overdueReviews(state, now);
  const dueIds = new Set(due.map((entry) => entry.exerciseId));
  const pick = pickReviewTarget(state, now);

  for (const entry of due) {
    const exercise = getExercise(entry.exerciseId);
    if (!exercise) continue;
    rows.push({
      id: entry.exerciseId,
      title: exercise.title,
      progress: entry.progress,
      status: formatReviewDue(entry.progress.reviewDueAt, now),
      tone: 'due',
    });
  }

  for (const exercise of CORE_LIBRARY) {
    if (dueIds.has(exercise.id)) continue;
    const progress = getExerciseProgress(state, exercise.id);
    if (isMastered(progress)) {
      rows.push({
        id: exercise.id,
        title: exercise.title,
        progress,
        status: formatReviewDue(progress.reviewDueAt, now),
        tone: 'soon',
      });
    } else if (progress.passes >= 1) {
      rows.push({
        id: exercise.id,
        title: exercise.title,
        progress,
        status: `${progress.passes} clean pass so far — one more to master`,
        tone: 'early',
      });
    }
  }

  // Surface the piece the next focus session will actually pick.
  if (pick) {
    rows.sort((a, b) => {
      if (a.id === pick.exerciseId) return -1;
      if (b.id === pick.exerciseId) return 1;
      const rank = { due: 0, soon: 1, early: 2 } as const;
      return rank[a.tone] - rank[b.tone];
    });
  }
  return rows;
}

export interface NextUp {
  id: string;
  title: string;
  meta: string;
  reason: string;
  action: 'Practise' | 'Read';
  passes: number;
  best: number;
  tone: 'due' | 'progress' | 'new';
}

/** The single best next step: overdue review, then in-progress work, then the next unlocked piece. */
export function findNextUp(state: ProgressState, now: number): NextUp | null {
  const describe = (exercise: Exercise): string =>
    `${exercise.key} · ${exercise.timeSignature[0]}/${exercise.timeSignature[1]} · ${exercise.baseBpm} BPM`;
  const due = pickReviewTarget(state, now);
  if (due) {
    const exercise = getExercise(due.exerciseId);
    if (exercise) {
      return {
        id: exercise.id,
        title: exercise.title,
        meta: describe(exercise),
        reason: `Review due — ${formatReviewDue(due.progress.reviewDueAt, now).toLowerCase()}`,
        action: 'Practise',
        passes: due.progress.passes,
        best: due.progress.bestScore,
        tone: 'due',
      };
    }
  }
  const coreUnlocked = CORE_LIBRARY.filter((exercise) => isUnlocked(state, exercise.id));
  const coreInProgress = coreUnlocked.find((exercise) => {
    const progress = getExerciseProgress(state, exercise.id);
    return progress.passes >= 1 && !isMastered(progress);
  });
  const coreNext =
    coreInProgress ?? coreUnlocked.find((exercise) => getExerciseProgress(state, exercise.id).passes === 0);
  if (coreNext) {
    const progress = getExerciseProgress(state, coreNext.id);
    return {
      id: coreNext.id,
      title: coreNext.title,
      meta: describe(coreNext),
      reason:
        progress.passes >= 1 ? 'One more clean pass to master it' : 'Next unlocked Core piece',
      action: 'Practise',
      passes: progress.passes,
      best: progress.bestScore,
      tone: progress.passes >= 1 ? 'progress' : 'new',
    };
  }
  const songbookInProgress = SONGBOOK_LIBRARY.find((exercise) => {
    const progress = getExerciseProgress(state, exercise.id);
    return progress.passes >= 1 && !isMastered(progress);
  });
  const songbookNext =
    songbookInProgress ??
    SONGBOOK_LIBRARY.find((exercise) => getExerciseProgress(state, exercise.id).passes === 0);
  if (songbookNext) {
    const progress = getExerciseProgress(state, songbookNext.id);
    return {
      id: songbookNext.id,
      title: songbookNext.title,
      meta: describe(songbookNext),
      reason: progress.passes >= 1 ? 'One more clean pass to master it' : 'Songbook tune — always open',
      action: 'Practise',
      passes: progress.passes,
      best: progress.bestScore,
      tone: progress.passes >= 1 ? 'progress' : 'new',
    };
  }
  const readingNext =
    READING_LIBRARY.find((drill) => {
      const progress = getExerciseProgress(state, drill.exercise.id);
      return progress.passes >= 1 && !isMastered(progress);
    }) ?? READING_LIBRARY.find((drill) => getExerciseProgress(state, drill.exercise.id).passes === 0);
  if (readingNext) {
    const exercise = readingNext.exercise;
    const progress = getExerciseProgress(state, exercise.id);
    return {
      id: exercise.id,
      title: exercise.title,
      meta: `Level ${readingNext.level} · ${readingCategoryLabel(readingNext.category)} · ${exercise.key}`,
      reason: progress.passes >= 1 ? 'One more clean read to master it' : 'Reading drill — always open',
      action: 'Read',
      passes: progress.passes,
      best: progress.bestScore,
      tone: progress.passes >= 1 ? 'progress' : 'new',
    };
  }
  return null;
}

