import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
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
  importBackup,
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

interface CurriculumTableProps {
  exercises: readonly Exercise[];
  state: ProgressState;
  now: number;
}

function CurriculumTable({ exercises, state, now }: CurriculumTableProps) {
  return (
    <div className="curriculum-scroll">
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
          {exercises.map((exercise) => {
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
                <td>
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
                <td>
                  <span className="clean-pips" aria-label={`${Math.min(progress.passes, 2)} of 2 clean passes`}>
                    <span className="clean-pip" data-filled={progress.passes >= 1 ? 'true' : 'false'} />
                    <span className="clean-pip" data-filled={progress.passes >= 2 ? 'true' : 'false'} />
                  </span>
                </td>
                <td className="curriculum-score">{progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}</td>
                <td className="curriculum-score">{scoreOrDash(progress.bestLeft)}</td>
                <td className="curriculum-score">{scoreOrDash(progress.bestRight)}</td>
                <td className="curriculum-review">
                  {mastered ? formatReviewDue(progress.reviewDueAt, now) : unlocked ? 'After 2 clean passes' : '—'}
                </td>
                <td>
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
  );
}

interface ReadingTableProps {
  drills: readonly ReadingDrill[];
  state: ProgressState;
}

function ReadingTable({ drills, state }: ReadingTableProps) {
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
                <td>
                  <span
                    className="exercise-state"
                    data-tone={mastered ? 'mastered' : progress.passes > 0 ? 'progress' : 'open'}
                  >
                    {mastered ? 'Mastered' : progress.passes > 0 ? 'In progress' : 'Open'}
                  </span>
                </td>
                <td>
                  <span className="clean-pips" aria-label={`${Math.min(progress.passes, 2)} of 2 clean reads`}>
                    <span className="clean-pip" data-filled={progress.passes >= 1 ? 'true' : 'false'} />
                    <span className="clean-pip" data-filled={progress.passes >= 2 ? 'true' : 'false'} />
                  </span>
                </td>
                <td className="curriculum-score">{progress.bestScore > 0 ? `${progress.bestScore}%` : '—'}</td>
                <td className="curriculum-score">{scoreOrDash(progress.bestLeft)}</td>
                <td className="curriculum-score">{scoreOrDash(progress.bestRight)}</td>
                <td>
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

export function ProgressView() {
  const state = useStore(progressStore);
  const shortcuts = useStore(shortcutsStore);
  const backupMeta = useStore(backupMetaStore);
  const [now, setNow] = useState(() => Date.now());
  const [capturing, setCapturing] = useState<ShortcutAction | null>(null);
  const [captureNote, setCaptureNote] = useState('');
  const [shortcutNote, setShortcutNote] = useState('');
  const [backupNote, setBackupNote] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Refresh relative review labels every minute.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const rows = useMemo(() => buildReviewRows(state, now), [state, now]);
  const nextPick = useMemo(() => pickReviewTarget(state, now), [state, now]);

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

  // Keep the backup nudge's day count fresh while the view stays open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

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

  const handleExport = () => {
    try {
      const { filename, skipped } = downloadBackup();
      if (skipped.length > 0) {
        const labels = skipped.map(describeBackupKey).join(', ');
        setBackupNote({
          tone: 'error',
          text: `Exported ${filename}, but these damaged sections were left out: ${labels}.`,
        });
      } else {
        setBackupNote({ tone: 'ok', text: `Exported ${filename} to your downloads.` });
      }
    } catch {
      setBackupNote({ tone: 'error', text: 'Tandem couldn’t create the backup file on this device.' });
    }
  };

  const handleImportFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const result = importBackup(text);
      setBackupNote({
        tone: 'ok',
        text: `Imported ${result.keys.length} ${result.keys.length === 1 ? 'section' : 'sections'} from a backup exported ${result.exportedAt}. Progress and settings below are up to date.`,
      });
      setNow(Date.now());
    } catch (error) {
      const message = error instanceof Error ? error.message : 'That backup could not be imported.';
      setBackupNote({ tone: 'error', text: message });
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

        <section className="progress-stats" aria-label="Practice at a glance">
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
          <section className="progress-card progress-curriculum" aria-labelledby="curriculum-title">
            <div className="progress-card-head">
              <div>
                <h2 id="curriculum-title">Core curriculum</h2>
                <p>Twelve pieces in three units. Each opens the next after two clean passes.</p>
              </div>
            </div>
            <CurriculumTable exercises={CORE_LIBRARY} state={state} now={now} />
          </section>

          <section className="progress-card progress-songbook" aria-labelledby="songbook-title">
            <div className="progress-card-head">
              <div>
                <h2 id="songbook-title">Songbook</h2>
                <p>
                  Twenty-five tunes in three collections, all open from the start. Two clean passes
                  master a piece.
                </p>
              </div>
            </div>
            <CurriculumTable exercises={SONGBOOK_LIBRARY} state={state} now={now} />
          </section>

          <section className="progress-card progress-reading" aria-labelledby="reading-progress-title">
            <div className="progress-card-head">
              <div>
                <h2 id="reading-progress-title">Reading drills</h2>
                <p>
                  Twelve one-pass sight-reading drills, always open. Reading is a parallel track:
                  it never gates a piece and pieces never gate a drill.
                </p>
              </div>
            </div>
            <ReadingTable drills={READING_LIBRARY} state={state} />
          </section>

          <section className="progress-card progress-review" aria-labelledby="review-title">
            <div className="progress-card-head">
              <div>
                <h2 id="review-title">Review rotation</h2>
                <p>Core curriculum spaced repetition: 1, 3, 7, 14, then 30 days after each clean pass.</p>
              </div>
            </div>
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
          </section>

          <section className="progress-card progress-sessions" aria-labelledby="sessions-title">
            <div className="progress-card-head">
              <div>
                <h2 id="sessions-title">Focus sessions</h2>
                <p>Every finished or ended focus session, newest first.</p>
              </div>
            </div>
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
          </section>

          <section className="progress-card progress-runs" aria-labelledby="runs-title">
            <div className="progress-card-head">
              <div>
                <h2 id="runs-title">Recent runs</h2>
                <p>Your latest passes, newest first. Their bar scores paint the heatmap on each score.</p>
              </div>
            </div>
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
          </section>

          <section className="progress-card progress-shortcuts" aria-labelledby="shortcuts-title">
            <div className="progress-card-head">
              <div>
                <h2 id="shortcuts-title">Keyboard controls</h2>
                <p>Active in Practice. Choose Change, then press the key you want.</p>
              </div>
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
          </section>

          <section className="progress-card progress-backup" aria-labelledby="backup-title">
            <div className="progress-card-head">
              <div>
                <h2 id="backup-title">Backup &amp; restore</h2>
                <p>
                  Export progress, reading records, sessions, practice settings, imported scores,
                  fingering choices, shortcuts, metronome and sound as one JSON file. Import it on
                  another device, or after clearing this one.
                </p>
              </div>
            </div>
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
                    onClick={handleExport}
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
              <button type="button" className="button-primary button-compact" onClick={handleExport}>
                Export backup
              </button>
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
            {backupNote && (
              <p className="backup-note" data-tone={backupNote.tone} role={backupNote.tone === 'error' ? 'alert' : 'status'}>
                {backupNote.text}
              </p>
            )}
            <p className="progress-hint">
              Scheduled file: <code>{backupFilename()}</code>. Nothing in a backup leaves your device
              until you choose to move the file yourself.
            </p>
          </section>
        </div>
      </div>
    </section>
  );
}
