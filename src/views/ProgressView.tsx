import { useEffect, useMemo, useState } from 'react';
import {
  CORE_LIBRARY,
  LIBRARY,
  SONGBOOK_LIBRARY,
  getExercise,
} from '../music/exercises';
import { READING_LIBRARY } from '../music/reading';
import {
  cleanPassesInSessions,
  firstSessionStartedAt,
  formatMinutes,
  getExerciseProgress,
  isMastered,
  masteryLabel,
  pickReviewTarget,
  progressStore,
  sessionCount,
  sessionSummaryOf,
  totalPracticeMs,
  type SessionRecord,
} from '../state/progress';
import { recentRuns } from '../practice/history';
import { useStore } from '../state/store';
import {
  PROGRESS_ANCHORS,
  defaultOpenSections,
  type SectionKey,
} from './progressSections';
import { BackupPanel } from './progress/BackupPanel';
import { StoragePersistenceNotice } from './progress/StoragePersistenceNotice';
import {
  buildReviewRows,
  findNextUp,
  formatDateTime,
  practiseExercise,
  scoreOrDash,
} from './progress/progressModel';
import { formatSpan } from '../focus/plan';
import { ProgressSection } from './progress/ProgressSection';
import { CurriculumTable, ReadingTable } from './progress/ProgressTables';
import { ShortcutsPanel } from './progress/ShortcutsPanel';
import { useSessionHistory } from './progress/useSessionHistory';

export function ProgressView() {
  const state = useStore(progressStore);
  const [now, setNow] = useState(() => Date.now());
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
  const cleanInSessions = cleanPassesInSessions(state);
  const totalSessions = sessionCount(state);
  const summary = sessionSummaryOf(state);
  const pendingSessionKey = state.sessions.map((session) => session.id).join(',');
  const sessionHistory = useSessionHistory(
    state.sessions,
    `${summary.count}:${summary.totalMs}:${summary.cleanPasses}:${summary.firstStartedAt}:${summary.lastStartedAt}:${pendingSessionKey}`,
    openSections.sessions,
  );
  const sessions = sessionHistory.sessions;
  const dueCount = rows.filter((row) => row.tone === 'due').length;
  const recent = useMemo(() => recentRuns(state.runs, 12), [state.runs]);
  const hasBackupData = useMemo(
    () =>
      Object.values(state.exercises).some((progress) => progress.attempts > 0) ||
      totalSessions > 0 ||
      Object.values(state.runs ?? {}).some((records) => records.length > 0),
    [state],
  );
  const firstActivityAt = useMemo(() => {
    const stamps: number[] = [];
    for (const progress of Object.values(state.exercises)) {
      if (progress.attempts > 0 && progress.lastPlayedAt !== null) stamps.push(progress.lastPlayedAt);
    }
    const firstSession = firstSessionStartedAt(state);
    if (firstSession !== null) stamps.push(firstSession);
    for (const records of Object.values(state.runs ?? {})) {
      for (const run of records) stamps.push(run.at);
    }
    return stamps.length > 0 ? Math.min(...stamps) : null;
  }, [state]);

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
          <StoragePersistenceNotice />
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
          aria-label="Practise at a glance"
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
            <span className="stat-value">{totalSessions}</span>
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
            count={`${totalSessions} ${totalSessions === 1 ? 'session' : 'sessions'}`}
            open={openSections.sessions}
            onToggle={toggleSection('sessions')}
          >
            {sessionHistory.loading && sessions.length === 0 ? (
              <p className="progress-empty" role="status">
                Loading focus sessions…
              </p>
            ) : sessionHistory.error && sessions.length === 0 ? (
              <div className="progress-empty" role="alert">
                <p>{sessionHistory.error}</p>
                <button
                  type="button"
                  className="button-ghost button-compact"
                  onClick={sessionHistory.retry}
                >
                  Retry
                </button>
              </div>
            ) : sessions.length === 0 ? (
              !sessionHistory.historyAvailable && totalSessions > 0 ? (
                <p className="progress-hint" role="status">
                  Your full focus history is stored in IndexedDB, which is blocked in this browser
                  right now. Pending sessions saved in basic storage will appear here.
                </p>
              ) : (
                <p className="progress-empty">
                  No focus sessions yet. Head to <a href="#focus">Focus</a> to plan a 10, 20 or 30
                  minute session.
                </p>
              )
            ) : (
              <>
                {!sessionHistory.historyAvailable && (
                  <p className="progress-hint">
                    Showing sessions saved in this browser’s basic storage. Full history needs
                    IndexedDB, which is blocked here.
                  </p>
                )}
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
                {sessionHistory.error && (
                  <div role="alert">
                    <p>{sessionHistory.error}</p>
                    <button
                      type="button"
                      className="button-ghost button-compact"
                      onClick={sessionHistory.retry}
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!sessionHistory.error && sessionHistory.hasMore && (
                  <button
                    type="button"
                    className="button-ghost button-compact"
                    disabled={sessionHistory.loadingMore}
                    onClick={sessionHistory.loadMore}
                  >
                    {sessionHistory.loadingMore ? 'Loading older sessions…' : 'Show older sessions'}
                  </button>
                )}
              </>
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
                No runs yet. Finish a pass in <a href="#practice">Practise</a> and it will appear here.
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

          <ShortcutsPanel
            open={openSections.shortcuts}
            onToggle={toggleSection('shortcuts')}
          />

          <BackupPanel
            open={openSections.backup}
            onToggle={toggleSection('backup')}
            now={now}
            onDataRestored={() => setNow(Date.now())}
            hasData={hasBackupData}
            firstActivityAt={firstActivityAt}
          />
        </div>
      </div>
    </section>
  );
}
