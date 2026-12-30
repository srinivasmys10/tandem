/** @vitest-environment jsdom */
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePracticeNavigation } from '../src/views/practice/usePracticeNavigation';
import { CORE_LIBRARY } from '../src/music/exercises';
import { READING_LIBRARY } from '../src/music/reading';
import {
  DEFAULT_PRACTICE_SETTINGS,
  practiceSettingsStore,
  updatePracticeSettings,
} from '../src/state/practiceSettings';
import { progressStore } from '../src/state/progress';
import { EMPTY_EXERCISE_PROGRESS } from '../src/state/progressModel';
import { useStore } from '../src/state/store';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest: ReturnType<typeof usePracticeNavigation> | null = null;

function Harness() {
  const settings = useStore(practiceSettingsStore);
  const progressState = useStore(progressStore);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  latest = usePracticeNavigation({ settings, settingsRef, progressState });
  return null;
}

describe('usePracticeNavigation', () => {
  let root: HTMLDivElement;
  let tree: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
    localStorage.clear();
    progressStore.reload();
    practiceSettingsStore.reload();
    practiceSettingsStore.set(DEFAULT_PRACTICE_SETTINGS);
    window.location.hash = '#practice';
    window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
      callback(0);
      return 1;
    }) as typeof window.requestAnimationFrame;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('reduce'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    root = document.createElement('div');
    document.body.append(root);
    tree = createRoot(root);
    act(() => {
      tree.render(createElement(Harness));
    });
  });

  afterEach(() => {
    act(() => tree.unmount());
    root.remove();
    vi.useRealTimers();
  });

  it('resolves the selected exercise, unit, metadata and review state', () => {
    expect(latest?.exercise.id).toBe(CORE_LIBRARY[0].id);
    expect(latest?.unit).toBe(CORE_LIBRARY[0].unit);
    expect(latest?.isReading).toBe(false);
    expect(latest?.unitExercises.length).toBeGreaterThan(0);
    expect(latest?.pieceEyebrow).toContain('Piece');
    expect(latest?.nextExercise).toBeNull();
    expect(latest?.activeGoal).toBeNull();
    expect(latest?.filteredReading).toBe(READING_LIBRARY);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(latest?.now).toBe(Date.now());
  });

  it('selects unlocked pieces, scrolls the player into view and ignores unknown ids', () => {
    const unlock = (id: string) =>
      progressStore.set((previous) => ({
        ...previous,
        exercises: {
          ...previous.exercises,
          [id]: { ...EMPTY_EXERCISE_PROGRESS, passes: 2, bestScore: 100 },
        },
      }));
    act(() => unlock(CORE_LIBRARY[0].id));
    expect(latest?.nextExercise?.id).toBe(CORE_LIBRARY[1].id);
    const scrollIntoView = vi.fn();
    const focus = vi.fn();
    latest!.playerRef.current = {
      scrollIntoView,
      focus,
    } as unknown as HTMLElement;
    const second = CORE_LIBRARY[1];
    act(() => latest!.selectExercise(second.id));
    expect(practiceSettingsStore.get().exerciseId).toBe(second.id);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'auto', block: 'start' });
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(latest?.outcome).toBeNull();
    expect(latest?.notice).toBe('');

    act(() => latest!.selectExercise('missing-exercise'));
    expect(practiceSettingsStore.get().exerciseId).toBe(second.id);
  });

  it('switches strands, applies reading goal filters and chooses a goal', () => {
    act(() => latest!.handleSelectGoal('theory'));
    expect(practiceSettingsStore.get().goal).toBe('theory');
    expect(latest?.activeGoal?.id).toBe('theory');

    act(() => latest!.selectStrand('reading'));
    expect(practiceSettingsStore.get().strand).toBe('reading');
    expect(practiceSettingsStore.get().exerciseId).toContain('reading');
    expect(latest?.isReading).toBe(true);
    expect(latest?.readingFilter).toBe('keys');
    expect(latest?.pieceEyebrow).toContain('Reading · Level');
    expect(latest?.filteredReading.every((drill) => drill.category === 'keys')).toBe(true);

    act(() => latest!.setReadingFilter('all'));
    expect(latest?.filteredReading).toBe(READING_LIBRARY);
    act(() => latest!.setUnit('mymusic'));
    expect(latest?.unit).toBe('mymusic');

    act(() => latest!.handleSelectGoal(''));
    expect(practiceSettingsStore.get().goal).toBeNull();

    act(() => latest!.selectStrand('pieces'));
    expect(practiceSettingsStore.get().strand).toBe('pieces');
    expect(latest?.isReading).toBe(false);
    expect(latest?.unit).not.toBe('mymusic');
  });

  it('redirects settings pointing at a locked piece to the furthest unlocked one', () => {
    const third = CORE_LIBRARY[2];
    act(() => {
      updatePracticeSettings({
        exerciseId: third.id,
        fromBar: 0,
        toBar: third.barCount - 1,
      });
    });
    expect(latest?.exercise.id).toBe(CORE_LIBRARY[0].id);
    expect(latest?.unit).toBe(CORE_LIBRARY[0].unit);
  });
});
