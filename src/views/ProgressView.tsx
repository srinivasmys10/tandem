import { useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import {
  CORE_LIBRARY,
  LIBRARY,
  SONGBOOK_LIBRARY,
  exerciseNumber,
  getExercise,
  type Exercise,
} from '../music/exercises';
import { READING_LIBRARY, type ReadingDrill } from '../music/reading';
import { readingCategoryLabel } from '../music/strands';
import {
  backupFilename,
  describeKey as describeBackupKey,
  downloadBackup,
  downloadRecoveryData,
  importBackup,
  preRestoreSummary,
  previewBackup,
  recoveryInfo,
  undoLastRestore,
  type BackupPreview,
} from '../state/backup';
import {
  formatMinutes,
  formatReviewDue,
  getExerciseProgress,
  isMastered,
  isUnlocked,
  masteryLabel,
  overdueReviews,
  pickReviewTarget,
  progressStore,
  totalPracticeMs,
  type ExerciseProgress,
  type ProgressState,
  type SessionRecord,
} from '../state/progress';
import { updatePracticeSettings } from '../state/practiceSettings';
import {
  backupMetaStore,
  backupNudge,
  snoozeBackupNudge,
} from '../state/backupMeta';
import { recentRuns } from '../practice/history';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFS,
  remapShortcut,
  shortcutFromEvent,
  shortcutLabel,
  shortcutsStore,
  type ShortcutAction,
} from '../state/shortcuts';
import { useStore } from '../state/store';
import {
  PROGRESS_ANCHORS,
  defaultOpenSections,
  type SectionKey,
} from './progressSections';

function formatDateTime(ts: number): string {
  const date = new Date(ts);
  const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return `${day} · ${time}`;
}

function formatSpan(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  if (mins === 0) return `${secs} s`;
  if (secs === 0) return `${mins} min`;
  return `${mins} min ${secs} s`;
}

function scoreOrDash(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

function practiseExercise(id: string): void {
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

interface ReviewRow {
  id: string;
  title: string;
  progress: ExerciseProgress;
  status: string;
  tone: 'due' | 'soon' | 'early';
}

function buildReviewRows(state: ProgressState, now: number): ReviewRow[] {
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

interface NextUp {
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
function findNextUp(state: ProgressState, now: number): NextUp | null {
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

interface CurriculumTableProps {
  exercises: readonly Exercise[];
  state: ProgressState;
  now: number;
  /** Core pieces hide locked rows behind a disclosure until this is true. */
  collapsibleLocked?: boolean;
}

function CurriculumTable({ exercises, state, now, collapsibleLocked = false }: CurriculumTableProps) {
  const [showLocked, setShowLocked] = useState(false);
  const lockedCount = collapsibleLocked
    ? exercises.filter((exercise) => !isUnlocked(state, exercise.id)).length
    : 0;
  const visibleExercises =
    collapsibleLocked && !showLocked
      ? exercises.filter((exercise) => isUnlocked(state, exercise.id))
      : exercises;

  return (
    <>
      <div className="curriculum-scroll" id={collapsibleLocked ? 'core-curriculum-table' : undefined}>
        <table className="curriculum-table">
          <thead>
            <tr>
              <th scope="col">Piece</th>
              <th scope="col">Status</th>
              <th scope="col">Clean</th>
              <th scope="col">Best</th>
              <th scope="col">Left</th>
              <th scope="col">Right</th>
              <th scope="col">Review</th>
              <th scope="col">
                <span className="sr-only">Practise</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {visibleExercises.map((exercise) => {
              const progress = getExerciseProgress(state, exercise.id);
              const unlocked = isUnlocked(state, exercise.id);
              const mastered = isMastered(progress);
              const due = mastered && progress.reviewDueAt !== null && progress.reviewDueAt <= now;
              return (
                <tr
                  key={exercise.id}
                  data-exercise-id={exercise.id}
                  data-locked={unlocked ? 'false' : 'true'}
                  data-mastered={mastered ? 'true' : 'false'}
                >
                  <th scope="row">
                    <span className="curriculum-no">{exerciseNumber(exercise)}</span>
                    <span className="curriculum-title">
                      <strong>{exercise.title}</strong>
                      <span>
                        {exercise.key} · {exercise.timeSignature[0]}/{exercise.timeSignature[1]} ·{' '}
                        {exercise.baseBpm} BPM
                      </span>
                    </span>
                  </th>
                  <td data-label="Status">
                    <span
                      className="exercise-state"
                      data-tone={
                        !unlocked ? 'locked' : mastered ? 'mastered' : progress.passes > 0 ? 'progress' : 'open'
                      }
                    >
                      {!unlocked
                        ? 'Locked'
                        : mastered
                          ? due
                            ? 'Review due'
                            : 'Mastered'
                          : progress.passes > 0
                            ? 'In progress'
                            : 'Open'}
                    </span>
                  </td>
                  <td data-label="Clean">
                    <span
                      className="clean-pips"
                      role="img"
                      aria-label={`${Math.min(progress.passes, 2)} of 2 clean passes`}
                    >
                      <span className="clean-pip" data-filled={progress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                      <span className="clean-pip" data-filled={progress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                    </span>
                  </td>
                  <td className="curriculum-score" data-label="Best">{progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}</td>
                  <td className="curriculum-score" data-label="Left">{scoreOrDash(progress.bestLeft)}</td>
                  <td className="curriculum-score" data-label="Right">{scoreOrDash(progress.bestRight)}</td>
                  <td className="curriculum-review" data-label="Review">
                    {mastered ? formatReviewDue(progress.reviewDueAt, now) : unlocked ? 'After 2 clean passes' : '—'}
                  </td>
                  <td className="curriculum-action" data-label="">
                    <button
                      type="button"
                      className="row-action"
                      disabled={!unlocked}
                      onClick={() => practiseExercise(exercise.id)}
                      aria-label={unlocked ? `Practise ${exercise.title}` : `${exercise.title} is locked`}
                    >
                      {unlocked ? 'Practise' : 'Locked'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {collapsibleLocked && lockedCount > 0 && (
        <div className="curriculum-toggle-row">
          <button
            type="button"
            className="disclosure-button"
            aria-expanded={showLocked}
            aria-controls={collapsibleLocked ? 'core-curriculum-table' : undefined}
            onClick={() => setShowLocked((value) => !value)}
          >
            {showLocked ? 'Hide locked pieces' : `Show locked (${lockedCount})`}
          </button>
        </div>
      )}
    </>
  );
}

interface ReadingTableProps {
  drills: readonly ReadingDrill[];
  state: ProgressState;
  now: number;
}

function ReadingTable({ drills, state, now }: ReadingTableProps) {
  return (
    <div className="curriculum-scroll">
      <table className="curriculum-table reading-table">
        <thead>
          <tr>
            <th scope="col">Drill</th>
            <th scope="col">Status</th>
            <th scope="col">Clean reads</th>
            <th scope="col">Best</th>
            <th scope="col">Left</th>
            <th scope="col">Right</th>
            <th scope="col">Review</th>
            <th scope="col">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {drills.map((drill) => {
            const exercise = drill.exercise;
            const progress = getExerciseProgress(state, exercise.id);
            const mastered = isMastered(progress);
            return (
              <tr
                key={exercise.id}
                data-exercise-id={exercise.id}
                data-mastered={mastered ? 'true' : 'false'}
              >
                <th scope="row">
                  <span className="curriculum-no">L{drill.level}</span>
                  <span className="curriculum-title">
                    <strong>{exercise.title}</strong>
                    <span>
                      {readingCategoryLabel(drill.category)} ·{' '}
                      {drill.staff === 'single-line' ? 'Rhythm line' : 'Grand staff'} · {exercise.key} ·{' '}
                      {exercise.timeSignature[0]}/{exercise.timeSignature[1]}
                    </span>
                  </span>
                </th>
                <td data-label="Status">
                  <span
                    className="exercise-state"
                    data-tone={mastered ? 'mastered' : progress.passes > 0 ? 'progress' : 'open'}
                  >
                    {mastered ? 'Mastered' : progress.passes > 0 ? 'In progress' : 'Open'}
                  </span>
                </td>
                <td data-label="Clean">
                  <span
                    className="clean-pips"
                    role="img"
                    aria-label={`${Math.min(progress.passes, 2)} of 2 clean reads`}
                  >
                    <span className="clean-pip" data-filled={progress.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                    <span className="clean-pip" data-filled={progress.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                  </span>
                </td>
                <td className="curriculum-score" data-label="Best">{progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}</td>
                <td className="curriculum-score" data-label="Left">{scoreOrDash(progress.bestLeft)}</td>
                <td className="curriculum-score" data-label="Right">{scoreOrDash(progress.bestRight)}</td>
                <td className="curriculum-review" data-label="Review">
                  {mastered ? formatReviewDue(progress.reviewDueAt, now) : 'After 2 clean reads'}
                </td>
                <td className="curriculum-action" data-label="">
                  <button
                    type="button"
                    className="row-action"
                    onClick={() => practiseExercise(exercise.id)}
                    aria-label={`Read ${exercise.title}`}
                  >
                    Read
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface ProgressSectionProps {
  id?: string;
  className: string;
  titleId: string;
  title: string;
  description: string;
  count?: string;
  open: boolean;
  onToggle(open: boolean): void;
  children: ReactNode;
}

function ProgressSection({
  id,
  className,
  titleId,
  title,
  description,
  count,
  open,
  onToggle,
  children,
}: ProgressSectionProps) {
  return (
    <details
      id={id}
      className={`progress-card progress-section ${className}`}
      open={open}
      onToggle={(event) => onToggle(event.currentTarget.open)}
    >
      <summary className="progress-card-head progress-summary">
        <h2 id={titleId}>{title}</h2>
        <span className="progress-count">{count ?? ''}</span>
        <span className="progress-summary-desc">{description}</span>
      </summary>
      <div className="progress-card-body">{children}</div>
    </details>
  );
}

export function ProgressView() {
  const state = useStore(progressStore);
  const shortcuts = useStore(shortcutsStore);
  const backupMeta = useStore(backupMetaStore);
  const [now, setNow] = useState(() => Date.now());
  const [capturing, setCapturing] = useState<ShortcutAction | null>(null);
  const [captureNote, setCaptureNote] = useState('');
  const [shortcutNote, setShortcutNote] = useState('');
  const [backupNote, setBackupNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pendingBackup, setPendingBackup] = useState<{ text: string; preview: BackupPreview } | null>(
    null,
  );
  const [confirmingUndo, setConfirmingUndo] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // On phones and single-column tablets the long tables and history start folded;
  // wide two-column screens see everything.
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>(() => {
    const wide = typeof window !== 'undefined' && window.matchMedia('(min-width: 1081px)').matches;
    return defaultOpenSections(wide);
  });
  const toggleSection = (key: SectionKey) => (open: boolean) =>
    setOpenSections((previous) => (previous[key] === open ? previous : { ...previous, [key]: open }));

  // In-page jump links: open a folded section, scroll to it and move focus there
  // without touching the hash (the hash is the app's view router).
  const jumpToSection = (id: string) => {
    const target = document.getElementById(id);
    if (!target) return;
    if (target instanceof HTMLDetailsElement && !target.open) {
      target.open = true;
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    const focusTarget: HTMLElement = target.querySelector<HTMLElement>('summary, h2') ?? target;
    if (focusTarget.tagName !== 'SUMMARY' && !focusTarget.hasAttribute('tabindex')) {
      focusTarget.tabIndex = -1;
    }
    focusTarget.focus({ preventScroll: true });
  };

  // Refresh relative review labels every minute.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const rows = useMemo(() => buildReviewRows(state, now), [state, now]);
  const nextPick = useMemo(() => pickReviewTarget(state, now), [state, now]);
  const nextUp = useMemo(() => findNextUp(state, now), [state, now]);

  const masteredCount = CORE_LIBRARY.filter((exercise) =>
    isMastered(getExerciseProgress(state, exercise.id)),
  ).length;
  const inProgressCount = CORE_LIBRARY.filter((exercise) => {
    const progress = getExerciseProgress(state, exercise.id);
    return progress.passes >= 1 && !isMastered(progress);
  }).length;
  const songbookMasteredCount = SONGBOOK_LIBRARY.filter((exercise) =>
    isMastered(getExerciseProgress(state, exercise.id)),
  ).length;
  const songbookInProgressCount = SONGBOOK_LIBRARY.filter((exercise) => {
    const progress = getExerciseProgress(state, exercise.id);
    return progress.passes >= 1 && !isMastered(progress);
  }).length;
  const totalPasses = LIBRARY.reduce(
    (sum, exercise) => sum + getExerciseProgress(state, exercise.id).passes,
    0,
  );
  const readingStartedCount = READING_LIBRARY.filter((drill) => {
    const progress = getExerciseProgress(state, drill.exercise.id);
    return progress.passes >= 1 || progress.attempts > 0;
  }).length;
  const readingMasteredCount = READING_LIBRARY.filter((drill) =>
    isMastered(getExerciseProgress(state, drill.exercise.id)),
  ).length;
  const readingAttempts = READING_LIBRARY.reduce(
    (sum, drill) => sum + getExerciseProgress(state, drill.exercise.id).attempts,
    0,
  );
  const cleanInSessions = state.sessions.reduce(
    (sum, session) => sum + session.blocks.reduce((acc, block) => acc + block.cleanPasses, 0),
    0,
  );
  const sessions = useMemo(
    () => [...state.sessions].sort((a, b) => b.startedAt - a.startedAt),
    [state.sessions],
  );
  const dueCount = rows.filter((row) => row.tone === 'due').length;
  const recent = useMemo(() => recentRuns(state.runs, 12), [state.runs]);
  const hasBackupData = useMemo(
    () =>
      Object.values(state.exercises).some((progress) => progress.attempts > 0) ||
      state.sessions.length > 0 ||
      Object.values(state.runs ?? {}).some((records) => records.length > 0),
    [state],
  );
  const firstActivityAt = useMemo(() => {
    const stamps: number[] = [];
    for (const progress of Object.values(state.exercises)) {
      if (progress.attempts > 0 && progress.lastPlayedAt !== null) stamps.push(progress.lastPlayedAt);
    }
    for (const session of state.sessions) stamps.push(session.startedAt);
    for (const records of Object.values(state.runs ?? {})) {
      for (const run of records) stamps.push(run.at);
    }
    return stamps.length > 0 ? Math.min(...stamps) : null;
  }, [state]);
  const nudge = backupNudge(backupMeta, now, {
    hasData: hasBackupData,
    firstActivityAt,
  });
  const safetyCopy = preRestoreSummary();
  const recovery = recoveryInfo();

  // ── Shortcut capture ───────────────────────────────────────────────────

  useEffect(() => {
    if (!capturing) return;
    const def = SHORTCUT_DEFS.find((entry) => entry.id === capturing);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setCapturing(null);
        setShortcutNote(`Cancelled — “${def?.label}” keeps ${shortcutLabel(shortcutsStore.get()[capturing]) ?? 'its key'}.`);
        return;
      }
      if (event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const code = shortcutFromEvent(event);
      if (!code) {
        setCaptureNote('That key can’t be used here. Try a letter, number, Space, Enter or an arrow.');
        return;
      }
      const map = shortcutsStore.get();
      const conflict = SHORTCUT_DEFS.find((entry) => entry.id !== capturing && map[entry.id] === code);
      shortcutsStore.set(remapShortcut(map, capturing, code));
      const label = shortcutLabel(code) ?? code;
      setShortcutNote(
        conflict
          ? `${label} was assigned to “${conflict.label}” — the two keys swapped.`
          : `“${def?.label}” is now ${label}.`,
      );
      setCaptureNote('');
      setCapturing(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturing]);

  const startCapture = (action: ShortcutAction) => {
    setCaptureNote(`Listening for a new key for “${SHORTCUT_DEFS.find((entry) => entry.id === action)?.label}”. Escape cancels.`);
    setShortcutNote('');
    setCapturing(action);
  };

  const resetShortcuts = () => {
    setCapturing(null);
    shortcutsStore.set({ ...DEFAULT_SHORTCUTS });
    setCaptureNote('');
    setShortcutNote('Shortcuts reset to the defaults.');
  };

  // ── Backup ─────────────────────────────────────────────────────────────

  const handleExport = async () => {
    try {
      const { filename, skipped, droppedProgress, method } = await downloadBackup();
      if (method === 'cancelled') {
        setBackupNote({ tone: 'ok', text: 'Export cancelled — no backup was recorded.' });
        return;
      }
      const shared = method === 'web-share' || method === 'native-share';
      const omissions: string[] = [];
      if (skipped.length > 0) {
        const labels = skipped.map(describeBackupKey).join(', ');
        omissions.push(`these damaged sections were left out: ${labels}`);
      }
      if (droppedProgress > 0) {
        omissions.push(
          `${droppedProgress} damaged or unrecognised progress ${
            droppedProgress === 1 ? 'entry was' : 'entries were'
          } left out`,
        );
      }
      if (omissions.length > 0) {
        setBackupNote({
          tone: 'error',
          text: `${shared ? 'Shared' : 'Exported'} ${filename}, but ${omissions.join('; ')}.`,
        });
      } else {
        setBackupNote({
          tone: 'ok',
          text: shared
            ? `Shared ${filename} using the share sheet.`
            : `Exported ${filename} to your downloads.`,
        });
      }
    } catch (error) {
      setBackupNote({
        tone: 'error',
        text:
          error instanceof Error
            ? error.message
            : 'Tandem couldn’t create the backup file on this device.',
      });
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      // Validate and show what will be replaced; nothing is written until confirmed.
      const preview = previewBackup(text);
      setPendingBackup({ text, preview });
      setConfirmingUndo(false);
      setBackupNote(null);
    } catch (error) {
      setPendingBackup(null);
      const message = error instanceof Error ? error.message : 'That backup could not be imported.';
      setBackupNote({ tone: 'error', text: message });
    }
  };

  const confirmImportBackup = () => {
    if (!pendingBackup) return;
    try {
      const result = importBackup(pendingBackup.text);
      setPendingBackup(null);
      setConfirmingUndo(false);
      setBackupNote({
        tone: 'ok',
        text: `Restored ${result.keys.length} ${result.keys.length === 1 ? 'section' : 'sections'} from a backup exported ${result.exportedAt}. A safety copy of your previous data was kept on this device.`,
      });
      setNow(Date.now());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'That backup could not be imported.';
      setBackupNote({ tone: 'error', text: message });
    }
  };

  const handleUndoLastRestore = () => {
    if (!safetyCopy) return;
    try {
      const result = undoLastRestore();
      setPendingBackup(null);
      setConfirmingUndo(false);
      setBackupNote({
        tone: 'ok',
        text: `Restored the safety copy from ${formatDateTime(result.savedAt)}. Your data from just before this undo is kept as a new safety copy.`,
      });
      setNow(Date.now());
    } catch (error) {
      setConfirmingUndo(false);
      setBackupNote({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Tandem couldn’t undo the last restore.',
      });
    }
  };

  const handleDownloadRecovery = async () => {
    try {
      const result = await downloadRecoveryData();
      if (result.method === 'cancelled') {
        setBackupNote({ tone: 'ok', text: 'Recovery download cancelled.' });
        return;
      }
      const shared = result.method === 'web-share' || result.method === 'native-share';
      const count = result.recoveryKeys.length;
      const parts = [
        count > 0 ? `${count} recovery ${count === 1 ? 'copy' : 'copies'}` : '',
        result.hasSafetyCopy ? 'safety copy' : '',
      ].filter(Boolean);
      setBackupNote({
        tone: 'ok',
        text: `${shared ? 'Shared' : 'Downloaded'} ${result.filename} with ${parts.join(' and ')}.`,
      });
    } catch (error) {
      setBackupNote({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Tandem couldn’t download recovery data.',
      });
    }
  };

  return (
    <section className="view progress-view" aria-labelledby="progress-title">
      <div className="shell">
        <header className="view-head">
          <p className="eyebrow">Progress</p>
          <h1 id="progress-title">
            What you’ve built, kept locally
            <span className="title-stop" aria-hidden="true" />
          </h1>
          <p className="lede">
            Clean passes, review dates, focus sessions, keyboard controls and a backup file you own.
            Everything lives on this device — there is no account and nothing is uploaded.
          </p>
        </header>

        {nextUp ? (
          <section className="progress-next" aria-labelledby="progress-next-title">
            <div className="progress-next-copy">
              <p className="eyebrow">Up next</p>
              <h2 id="progress-next-title">{nextUp.title}</h2>
              <p className="progress-next-meta">{nextUp.meta}</p>
              <p className="progress-next-reason" data-tone={nextUp.tone}>
                {nextUp.reason}
              </p>
              <p className="progress-next-stats">
                <span
                  className="clean-pips"
                  role="img"
                  aria-label={`${Math.min(nextUp.passes, 2)} of 2 clean ${nextUp.action === 'Read' ? 'reads' : 'passes'}`}
                >
                  <span className="clean-pip" data-filled={nextUp.passes >= 1 ? 'true' : 'false'} aria-hidden="true" />
                  <span className="clean-pip" data-filled={nextUp.passes >= 2 ? 'true' : 'false'} aria-hidden="true" />
                </span>
                {Math.min(nextUp.passes, 2)} of 2 clean {nextUp.action === 'Read' ? 'reads' : 'passes'}
                <span aria-hidden="true"> · </span>
                {nextUp.best > 0 ? `Best ${nextUp.best}%` : 'No score yet'}
              </p>
            </div>
            <button
              type="button"
              className="button-primary progress-next-action"
              onClick={() => practiseExercise(nextUp.id)}
              aria-label={nextUp.action === 'Read' ? `Read ${nextUp.title}` : `Practise ${nextUp.title}`}
            >
              {nextUp.action === 'Read' ? 'Read' : 'Practise'}
            </button>
          </section>
        ) : (
          <section className="progress-next progress-next-done" aria-labelledby="progress-next-title">
            <div className="progress-next-copy">
              <p className="eyebrow">Up next</p>
              <h2 id="progress-next-title">Everything is mastered</h2>
              <p className="progress-next-meta">Revisit any piece below to keep it fresh in review.</p>
            </div>
          </section>
        )}

        <nav className="progress-anchors" aria-label="On this page">
          {PROGRESS_ANCHORS.map(({ id, label }) => (
            <button key={id} type="button" onClick={() => jumpToSection(id)}>
              {label}
            </button>
          ))}
        </nav>

        <section
          id="progress-overview"
          className="progress-stats"
          aria-label="Practice at a glance"
          tabIndex={-1}
        >
          <div className="stat-card stat-card-lead">
            <span className="stat-label">Core pieces mastered</span>
            <span className="stat-value">
              {masteredCount}
              <span className="stat-of"> / {CORE_LIBRARY.length}</span>
            </span>
            <span className="stat-sub">
              {inProgressCount > 0 ? `${inProgressCount} more in progress` : 'Two clean passes each'}
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Songbook mastered</span>
            <span className="stat-value">
              {songbookMasteredCount}
              <span className="stat-of"> / {SONGBOOK_LIBRARY.length}</span>
            </span>
            <span className="stat-sub">
              {songbookInProgressCount > 0
                ? `${songbookInProgressCount} more in progress`
                : 'Always open, any order'}
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Reading drills</span>
            <span className="stat-value">
              {readingStartedCount}
              <span className="stat-of"> / {READING_LIBRARY.length}</span>
            </span>
            <span className="stat-sub">
              {readingMasteredCount} mastered · {readingAttempts}{' '}
              {readingAttempts === 1 ? 'read' : 'reads'} · parallel track
            </span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Clean passes</span>
            <span className="stat-value">{totalPasses}</span>
            <span className="stat-sub">{cleanInSessions} inside focus blocks</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Focus sessions</span>
            <span className="stat-value">{state.sessions.length}</span>
            <span className="stat-sub">{formatMinutes(totalPracticeMs(state))} of focused play</span>
          </div>
          <div className="stat-card">
            <span className="stat-label">Reviews due</span>
            <span className="stat-value">{dueCount}</span>
            <span className="stat-sub">
              {nextPick
                ? `Next pick: ${getExercise(nextPick.exerciseId)?.title ?? '—'}`
                : 'Nothing waiting yet'}
            </span>
          </div>
        </section>

        <div className="progress-grid">
          <ProgressSection
            id="progress-core"
            className="progress-curriculum"
            titleId="curriculum-title"
            title="Core curriculum"
            description="Twelve pieces in three units. Each opens the next after two clean passes."
            count={`${masteredCount} of ${CORE_LIBRARY.length} mastered`}
            open={openSections.core}
            onToggle={toggleSection('core')}
          >
            <CurriculumTable exercises={CORE_LIBRARY} state={state} now={now} collapsibleLocked />
          </ProgressSection>

          <ProgressSection
            id="progress-songbook"
            className="progress-songbook"
            titleId="songbook-title"
            title="Songbook"
            description="Twenty-five tunes in three collections, all open from the start. Two clean passes master a piece."
            count={`${songbookMasteredCount} of ${SONGBOOK_LIBRARY.length} mastered`}
            open={openSections.songbook}
            onToggle={toggleSection('songbook')}
          >
            <CurriculumTable exercises={SONGBOOK_LIBRARY} state={state} now={now} />
          </ProgressSection>

          <ProgressSection
            id="progress-reading"
            className="progress-reading"
            titleId="reading-progress-title"
            title="Reading drills"
            description="Twelve one-pass sight-reading drills, always open. Reading is a parallel track: it never gates a piece and pieces never gate a drill."
            count={`${readingStartedCount} started · ${readingMasteredCount} mastered`}
            open={openSections.reading}
            onToggle={toggleSection('reading')}
          >
            <ReadingTable drills={READING_LIBRARY} state={state} now={now} />
          </ProgressSection>

          <ProgressSection
            id="progress-review"
            className="progress-review"
            titleId="review-title"
            title="Review rotation"
            description="Core curriculum spaced repetition: 1, 3, 7, 14, then 30 days after each clean pass."
            count={`${dueCount} due`}
            open={openSections.review}
            onToggle={toggleSection('review')}
          >
            {rows.length === 0 ? (
              <p className="progress-empty">
                Nothing to review yet. Earn two clean passes on your first piece and it will appear
                here, due for a refresh the next day.
              </p>
            ) : (
              <ol className="review-list">
                {rows.map((row) => (
                  <li key={row.id} className="review-row" data-tone={row.tone}>
                    <span className="review-main">
                      <strong>{row.title}</strong>
                      <span className="review-status">{row.status}</span>
                    </span>
                    <span className="review-meta">
                      <span>
                        L {scoreOrDash(row.progress.bestLeft)} · R {scoreOrDash(row.progress.bestRight)}
                      </span>
                      <button
                        type="button"
                        className="row-action"
                        onClick={() => practiseExercise(row.id)}
                        aria-label={`Practise ${row.title}`}
                      >
                        Practise
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            <p className="progress-hint">
              Focus sessions pick the most overdue core review first. A clean review moves the piece
              to the next interval; a rough one brings it back tomorrow.
            </p>
          </ProgressSection>

          <ProgressSection
            id="progress-sessions"
            className="progress-sessions"
            titleId="sessions-title"
            title="Focus sessions"
            description="Every finished or ended focus session, newest first."
            count={`${sessions.length} ${sessions.length === 1 ? 'session' : 'sessions'}`}
            open={openSections.sessions}
            onToggle={toggleSection('sessions')}
          >
            {sessions.length === 0 ? (
              <p className="progress-empty">
                No focus sessions yet. Head to <a href="#focus">Focus</a> to plan a 10, 20 or 30
                minute session.
              </p>
            ) : (
              <ol className="session-list">
                {sessions.map((session: SessionRecord) => (
                  <li key={session.id} className="session-row" data-completed={session.completed ? 'true' : 'false'}>
                    <div className="session-row-head">
                      <span className="session-row-date">{formatDateTime(session.startedAt)}</span>
                      <span className="session-row-stamp" data-tone={session.completed ? 'clean' : 'open'}>
                        {session.completed ? 'Complete' : 'Ended early'}
                      </span>
                      <span className="session-row-total">
                        {formatSpan(session.actualMs)} of {session.plannedMinutes} min
                      </span>
                    </div>
                    <ul className="session-row-blocks">
                      {session.blocks.map((block, index) => (
                        <li key={`${block.kind}-${index}`}>
                          <span className="session-block-kind">{masteryLabel(block.kind)}</span>
                          <span className="session-block-name">
                            {block.exerciseId ? getExercise(block.exerciseId)?.title ?? block.exerciseId : 'Free play'}
                          </span>
                          <span className="session-block-time">
                            {formatSpan(block.actualMs)}
                            {block.runs > 0
                              ? ` · ${block.runs} ${block.runs === 1 ? 'run' : 'runs'} · best ${
                                  block.bestScore === null ? '—' : `${block.bestScore}%`
                                }`
                              : ''}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            )}
          </ProgressSection>

          <ProgressSection
            id="progress-runs"
            className="progress-runs"
            titleId="runs-title"
            title="Recent runs"
            description="Your latest passes, newest first. Their bar scores paint the heatmap on each score."
            count={`${recent.length} recent`}
            open={openSections.runs}
            onToggle={toggleSection('runs')}
          >
            {recent.length === 0 ? (
              <p className="progress-empty">
                No runs yet. Finish a pass in <a href="#practice">Practice</a> and it will appear here.
              </p>
            ) : (
              <ol className="run-history-list">
                {recent.map(({ exerciseId, run }, index) => {
                  const exercise = getExercise(exerciseId);
                  const title = exercise?.title ?? exerciseId;
                  const modeLabel = run.reading
                    ? 'Reading'
                    : run.mode === 'wait'
                      ? 'Wait'
                      : run.mode === 'timed'
                        ? 'Timed'
                        : 'Step';
                  const handsLabel =
                    run.hands === 'both'
                      ? 'Both hands'
                      : run.hands === 'left'
                        ? 'Left hand'
                        : 'Right hand';
                  return (
                    <li
                      key={`${exerciseId}-${run.at}-${index}`}
                      className="run-history-row"
                      data-clean={run.clean ? 'true' : 'false'}
                    >
                      <span className="run-history-main">
                        <strong>{title}</strong>
                        <span>
                          {formatDateTime(run.at)} · {modeLabel} · {handsLabel} ·{' '}
                          {Math.round(run.tempo * 100)}% tempo · {run.passes}{' '}
                          {run.passes === 1 ? 'pass' : 'passes'}
                        </span>
                      </span>
                      <span className="run-history-meta">
                        <span className="run-history-score">{run.overall}%</span>
                        <span className="run-history-stamp" data-tone={run.clean ? 'clean' : 'open'}>
                          {run.clean ? (run.reading ? 'Clean read' : 'Clean') : 'Not clean'}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </ProgressSection>

          <ProgressSection
            id="progress-shortcuts"
            className="progress-shortcuts"
            titleId="shortcuts-title"
            title="Keyboard controls"
            description="Active in Practice. Choose Change, then press the key you want."
            open={openSections.shortcuts}
            onToggle={toggleSection('shortcuts')}
          >
            <div className="progress-card-toolbar">
              <button type="button" className="row-action" onClick={resetShortcuts}>
                Reset defaults
              </button>
            </div>
            <ul className="shortcut-list">
              {SHORTCUT_DEFS.map((def) => {
                const code = shortcuts[def.id];
                const label = shortcutLabel(code) ?? code;
                const isCapturing = capturing === def.id;
                return (
                  <li key={def.id} className="shortcut-row" data-action={def.id}>
                    <span className="shortcut-text">
                      <strong>{def.label}</strong>
                      <span>{def.hint}</span>
                    </span>
                    <kbd className="shortcut-key" data-capturing={isCapturing ? 'true' : 'false'}>
                      {isCapturing ? 'Press a key…' : label}
                    </kbd>
                    <button
                      type="button"
                      className="row-action"
                      data-capturing={isCapturing ? 'true' : 'false'}
                      aria-label={`Change shortcut for ${def.label}`}
                      onClick={() => (isCapturing ? setCapturing(null) : startCapture(def.id))}
                    >
                      {isCapturing ? 'Cancel' : 'Change'}
                    </button>
                  </li>
                );
              })}
            </ul>
            {captureNote && capturing && (
              <p className="shortcut-capture-note" role="status" aria-live="assertive">
                {captureNote}
              </p>
            )}
            {shortcutNote && (
              <p className="shortcut-note" role="status" aria-live="polite">
                {shortcutNote}
              </p>
            )}
          </ProgressSection>

          <ProgressSection
            id="progress-backup"
            className="progress-backup"
            titleId="backup-title"
            title="Backup & restore"
            description="Export progress, reading records, sessions, practice settings, imported scores, fingering choices, shortcuts, metronome and sound as one JSON file."
            open={openSections.backup}
            onToggle={toggleSection('backup')}
          >
            {nudge && (
              <div className="backup-nudge" data-level={nudge.level} role="status">
                <div className="backup-nudge-copy">
                  <strong>
                    {nudge.level === 'strong'
                      ? 'Your progress hasn’t been backed up in a while.'
                      : 'Time for a backup?'}
                  </strong>
                  <p>
                    {nudge.everExported
                      ? `Your last export was ${nudge.days} days ago. Export a fresh copy so this device’s progress is safe.`
                      : `You’ve been practising for ${nudge.days} days without exporting a backup. Export a copy so your progress isn’t lost if this browser is cleared.`}
                  </p>
                </div>
                <div className="backup-nudge-actions">
                  <button
                    type="button"
                    className="button-primary button-compact"
                    onClick={() => void handleExport()}
                  >
                    Export backup
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    onClick={() => snoozeBackupNudge()}
                  >
                    Not now
                  </button>
                </div>
              </div>
            )}
            <div className="backup-actions">
              {!nudge && (
                <button type="button" className="button-primary button-compact" onClick={() => void handleExport()}>
                  Export backup
                </button>
              )}
              <button
                type="button"
                className="button-ghost button-compact"
                onClick={() => fileInputRef.current?.click()}
              >
                Import backup
              </button>
              <input
                ref={fileInputRef}
                id="backup-import"
                className="sr-only"
                type="file"
                accept="application/json,.json"
                aria-label="Import backup file"
                tabIndex={-1}
                onChange={(event) => void handleImportFile(event)}
              />
            </div>
            {(safetyCopy || recovery.recoveryKeys.length > 0) && (
              <div className="backup-recovery" role="group" aria-label="Recovery copies">
                {safetyCopy && (
                  <p>
                    <strong>
                      Safety copy from {formatDateTime(safetyCopy.savedAt)} is saved on this device.
                    </strong>{' '}
                    Restore this safety copy to put that data back; your current data is kept as a new safety copy first.
                  </p>
                )}
                {recovery.recoveryKeys.length > 0 && (
                  <p>
                    {recovery.recoveryKeys.length}{' '}
                    {recovery.recoveryKeys.length === 1 ? 'recovery copy was' : 'recovery copies were'} kept
                    when stored data couldn’t be read completely.
                  </p>
                )}
                <div className="backup-actions">
                  {safetyCopy && (
                    <button
                      type="button"
                      className="button-ghost button-compact"
                      onClick={() => {
                        setPendingBackup(null);
                        setConfirmingUndo(true);
                      }}
                    >
                      Undo last restore
                    </button>
                  )}
                  {(recovery.recoveryKeys.length > 0 || recovery.safetyCopySavedAt !== null) && (
                    <button
                      type="button"
                      className="button-ghost button-compact"
                      onClick={() => void handleDownloadRecovery()}
                    >
                      Download recovery data
                    </button>
                  )}
                </div>
              </div>
            )}
            {confirmingUndo && safetyCopy && (
              <div className="backup-confirm" role="group" aria-label="Confirm undo restore">
                <p>
                  <strong>
                    Replace your current data with the safety copy from{' '}
                    {formatDateTime(safetyCopy.savedAt)}?
                  </strong>
                </p>
                <p>
                  Everything changed on this device since that restore — practice, imports and
                  settings — will be replaced by the older data.
                </p>
                <p>
                  Your current data is kept as a new safety copy, so you can switch back or
                  download it from recovery data.
                </p>
                <div className="backup-confirm-actions">
                  <button
                    type="button"
                    className="button-primary button-compact"
                    onClick={handleUndoLastRestore}
                  >
                    Restore safety copy
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    onClick={() => setConfirmingUndo(false)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {pendingBackup && (
              <div className="backup-confirm" role="group" aria-label="Confirm backup restore">
                <p>
                  <strong>
                    Restore backup from {formatDateTime(Date.parse(pendingBackup.preview.exportedAt))}?
                  </strong>
                </p>
                <p>
                  This replaces your current progress and settings on this device. The backup
                  contains: {pendingBackup.preview.details.join(', ')}.
                </p>
                <p>A copy of your current data is saved on this device before restoring.</p>
                <div className="backup-confirm-actions">
                  <button
                    type="button"
                    className="button-primary button-compact"
                    onClick={confirmImportBackup}
                  >
                    Restore backup
                  </button>
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    onClick={() => setPendingBackup(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            {backupNote && (
              <p className="backup-note" data-tone={backupNote.tone} role={backupNote.tone === 'error' ? 'alert' : 'status'}>
                {backupNote.text}
              </p>
            )}
            <p className="progress-hint">
              Scheduled file: <code>{backupFilename()}</code>. Nothing in a backup leaves your device
              until you choose to move the file yourself.
            </p>
          </ProgressSection>
        </div>
      </div>
    </section>
  );
}
