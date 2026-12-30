/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import { CORE_LIBRARY, SONGBOOK_LIBRARY, UNITS, getExercise } from '../src/music/exercises';
import { READING_LIBRARY } from '../src/music/reading';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import {
  fallbackExercise,
  furthestUnlocked,
  readingDrillForGoal,
  settingsToConfig,
} from '../src/views/practice/practiceSelectors';
import {
  READING_TAB_IDS,
  UNIT_TAB_IDS,
  handleTabKey,
} from '../src/views/practice/tabs';
import {
  buildReviewRows,
  findNextUp,
  formatDateTime,
  practiseExercise,
  scoreOrDash,
} from '../src/views/progress/progressModel';
import {
  DEFAULT_PRACTICE_SETTINGS,
  practiceSettingsStore,
} from '../src/state/practiceSettings';
import type { ProgressState } from '../src/state/progress';
import { EMPTY_EXERCISE_PROGRESS } from '../src/state/progressModel';

function progressState(
  overrides: Record<string, Partial<typeof EMPTY_EXERCISE_PROGRESS>> = {},
): ProgressState {
  const exercises: ProgressState['exercises'] = {};
  for (const [id, patch] of Object.entries(overrides)) {
    exercises[id] = { ...EMPTY_EXERCISE_PROGRESS, ...patch };
  }
  return { version: 1, exercises, sessions: [] };
}

function readingDrill() {
  return READING_LIBRARY.find((drill) => drill.staff === 'single-line') ?? READING_LIBRARY[0];
}

describe('practice config selectors', () => {
  it('maps piece settings into a timed/step/loop config', () => {
    const exercise = CORE_LIBRARY[0];
    const base = { ...DEFAULT_PRACTICE_SETTINGS, exerciseId: exercise.id };
    expect(settingsToConfig(exercise, base)).toMatchObject({
      mode: 'wait',
      hands: 'both',
      loop: false,
      fromBar: 0,
      toBar: exercise.barCount - 1,
      reading: false,
      rhythmTap: false,
    });

    const looping = settingsToConfig(exercise, {
      ...base,
      loop: true,
      fromBar: 1,
      toBar: 1,
      accompany: true,
    });
    expect(looping).toMatchObject({ loop: true, fromBar: 1, toBar: 1, accompany: true });

    const stepping = settingsToConfig(exercise, {
      ...base,
      mode: 'step',
      loop: true,
      fromBar: 1,
      toBar: 1,
    });
    expect(stepping).toMatchObject({ mode: 'step', loop: false, fromBar: 1, toBar: 1 });
  });

  it('forces reading drills into timed, both-hands, no-accompaniment config', () => {
    const drill = readingDrill();
    const config = settingsToConfig(drill.exercise, {
      ...DEFAULT_PRACTICE_SETTINGS,
      mode: 'wait',
      hands: 'right',
      click: false,
      accompany: true,
      readingTap: true,
    });
    expect(config).toMatchObject({
      mode: 'timed',
      hands: 'both',
      loop: false,
      fromBar: 0,
      toBar: drill.exercise.barCount - 1,
      click: false,
      accompany: false,
      reading: true,
      rhythmTap: drill.staff === 'single-line',
    });
  });

  it('picks a reading drill matching a reading goal category, or falls back', () => {
    expect(readingDrillForGoal('theory').category).toBe('keys');
    expect(readingDrillForGoal('rhythm').category).toBe('rhythm');
    expect(readingDrillForGoal(null)).toBe(READING_LIBRARY[0]);
    expect(readingDrillForGoal('pieces' as Parameters<typeof readingDrillForGoal>[0])).toBe(READING_LIBRARY[0]);
  });

  it('finds the furthest unlocked core piece and a fallback exercise', () => {
    const empty = progressState();
    expect(furthestUnlocked(empty)).toBe(CORE_LIBRARY[0].id);
    expect(fallbackExercise(empty).id).toBe(CORE_LIBRARY[0].id);

    const firstMastered = progressState({
      [CORE_LIBRARY[0].id]: { passes: 2, bestScore: 100 },
    });
    expect(furthestUnlocked(firstMastered)).toBe(CORE_LIBRARY[1].id);
    expect(fallbackExercise(firstMastered).id).toBe(CORE_LIBRARY[1].id);
  });
});

describe('library tab keyboard handling', () => {
  it('includes every unit plus My music and every reading category', () => {
    expect(UNIT_TAB_IDS).toEqual([...UNITS.map((unit) => unit.id), 'mymusic']);
    expect(READING_TAB_IDS[0]).toBe('all');
    expect(READING_TAB_IDS.length).toBeGreaterThan(1);
  });

  it('wraps focus and selection with arrow, Home and End keys', () => {
    const container = document.createElement('div');
    const tabButtons = ['one', 'two', 'three'].map((id) => {
      const button = document.createElement('button');
      button.setAttribute('role', 'tab');
      button.dataset.id = id;
      container.append(button);
      return button;
    });
    document.body.append(container);
    const selected: string[] = [];
    const select = (id: string) => selected.push(id);
    const ids = ['one', 'two', 'three'] as const;

    const keyEvent = (key: string, target: HTMLButtonElement) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      Object.defineProperty(event, 'currentTarget', { value: target });
      return event;
    };
    tabButtons[0].focus();
    const event = keyEvent('ArrowRight', tabButtons[0]);
    handleTabKey(event as unknown as ReactKeyboardEvent<HTMLButtonElement>, ids, 'one', select);
    expect(event.defaultPrevented).toBe(true);
    expect(selected).toEqual(['two']);
    expect(document.activeElement).toBe(tabButtons[1]);

    const end = keyEvent('End', tabButtons[1]);
    handleTabKey(end as unknown as ReactKeyboardEvent<HTMLButtonElement>, ids, 'one', select);
    expect(selected).toEqual(['two', 'three']);
    expect(document.activeElement).toBe(tabButtons[2]);

    const ignored = keyEvent('x', tabButtons[0]);
    handleTabKey(ignored as unknown as ReactKeyboardEvent<HTMLButtonElement>, ids, 'one', select);
    expect(selected).toEqual(['two', 'three']);
    expect(ignored.defaultPrevented).toBe(false);
    container.remove();
  });
});

describe('progress view model', () => {
  it('formats dates and scores', () => {
    expect(formatDateTime(new Date('2026-12-30T10:00:00Z').getTime())).toMatch(/2026/);
    expect(scoreOrDash(null)).toBe('—');
    expect(scoreOrDash(87)).toBe('87%');
  });

  it('selects an exercise and navigates to practice settings', () => {
    localStorage.clear();
    window.location.hash = '#progress';
    practiseExercise('missing-id');
    expect(window.location.hash).toBe('#progress');
    const target = CORE_LIBRARY[1];
    practiseExercise(target.id);
    expect(window.location.hash).toBe('#practice');
    practiceSettingsStore.reload();
    expect(practiceSettingsStore.get().exerciseId).toBe(target.id);
    expect(practiceSettingsStore.get().fromBar).toBe(0);
    expect(practiceSettingsStore.get().toBar).toBe(target.barCount - 1);
  });

  it('builds review rows with due, mastered and early items', () => {
    const now = Date.now();
    const state = progressState({
      [CORE_LIBRARY[0].id]: {
        passes: 2,
        bestScore: 98,
        reviewDueAt: now - 86_400_000 * 2,
      },
      [CORE_LIBRARY[1].id]: {
        passes: 2,
        bestScore: 95,
        reviewDueAt: now + 86_400_000 * 3,
      },
      [CORE_LIBRARY[2].id]: { passes: 1, bestScore: 91 },
    });
    const rows = buildReviewRows(state, now);
    expect(rows[0]).toMatchObject({ id: CORE_LIBRARY[0].id, tone: 'due' });
    expect(rows.find((row) => row.id === CORE_LIBRARY[1].id)?.tone).toBe('soon');
    expect(rows.find((row) => row.id === CORE_LIBRARY[2].id)).toMatchObject({
      tone: 'early',
      status: '1 clean pass so far — one more to master',
    });
  });

  it('finds the next step from due review through in-progress and new pieces', () => {
    const now = Date.now();
    const fresh = progressState();
    expect(findNextUp(fresh, now)).toMatchObject({
      id: CORE_LIBRARY[0].id,
      tone: 'new',
      action: 'Practise',
    });

    const dueState = progressState({
      [CORE_LIBRARY[0].id]: { passes: 2, bestScore: 99, reviewDueAt: now - 86_400_000 },
    });
    expect(findNextUp(dueState, now)).toMatchObject({
      id: CORE_LIBRARY[0].id,
      tone: 'due',
    });

    const inProgress = progressState({
      [CORE_LIBRARY[0].id]: { passes: 1, bestScore: 92 },
    });
    expect(findNextUp(inProgress, now)).toMatchObject({
      id: CORE_LIBRARY[0].id,
      tone: 'progress',
      reason: 'One more clean pass to master it',
    });
  });

  it('falls through to songbook and reading when core is mastered', () => {
    const now = Date.now();
    const allCore = Object.fromEntries(
      CORE_LIBRARY.map((exercise) => [
        exercise.id,
        { passes: 2, bestScore: 100, reviewDueAt: now + 86_400_000 * 30 },
      ]),
    );
    const songbookState = progressState(allCore);
    expect(findNextUp(songbookState, now)).toMatchObject({
      id: SONGBOOK_LIBRARY[0].id,
      action: 'Practise',
    });

    const allSongbook = Object.fromEntries(
      SONGBOOK_LIBRARY.map((exercise) => [
        exercise.id,
        { passes: 2, bestScore: 100, reviewDueAt: now + 86_400_000 * 30 },
      ]),
    );
    const readingState = progressState({ ...allCore, ...allSongbook });
    expect(findNextUp(readingState, now)).toMatchObject({
      id: READING_LIBRARY[0].exercise.id,
      action: 'Read',
    });
    expect(getExercise(READING_LIBRARY[0].exercise.id)).toBeDefined();
  });
});
