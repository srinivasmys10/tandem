/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePracticeController } from '../src/views/practice/usePracticeController';
import type { PlayerController } from '../src/components/ExercisePlayer';
import type { LivePiano } from '../src/hooks/useLivePiano';
import type { MidiPhase } from '../src/midi';
import { CORE_LIBRARY } from '../src/music/exercises';
import { practiceInput } from '../src/practice/input';
import type { EnginePhase, RunSummary } from '../src/practice/engine';
import { progressStore } from '../src/state/progress';
import { EMPTY_EXERCISE_PROGRESS } from '../src/state/progressModel';
import {
  DEFAULT_PRACTICE_SETTINGS,
  practiceSettingsStore,
} from '../src/state/practiceSettings';
import { DEFAULT_SHORTCUTS, type ShortcutAction } from '../src/state/shortcuts';
import { importsStore, saveImportedExercise } from '../src/state/imports';
import type { PracticeController } from '../src/views/practice/usePracticeController';

const importMocks = vi.hoisted(() => ({
  deleteImpl: null as null | ((id: string) => Promise<void>),
}));

vi.mock('../src/state/imports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/imports')>();
  return {
    ...actual,
    deleteImportedExercise: vi.fn((id: string) =>
      importMocks.deleteImpl ? importMocks.deleteImpl(id) : actual.deleteImportedExercise(id),
    ),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function rawImport(id: string, title: string) {
  return {
    id,
    track: 'import' as const,
    unit: 0 as const,
    order: 0 as const,
    title,
    subtitle: 'MIDI import · 1 bar',
    key: 'C major',
    timeSignature: [4, 4] as [number, number],
    baseBpm: 90,
    source: 'Imported MIDI · test.mid',
    tip: 'Take it slowly.',
    notes: [
      { hand: 'left' as const, pitch: 'C3', beat: 0, duration: 2 },
      { hand: 'right' as const, pitch: 'C4', beat: 0, duration: 1 },
    ],
  };
}

function makeRun(exerciseId: string, barCount: number): RunSummary {
  const pass = {
    pass: 1,
    overall: 100,
    left: 100,
    right: 100,
    expected: { left: 1, right: 1 },
    hits: { left: 1, right: 1 },
    strays: { left: 0, right: 0, none: 0 },
    perfect: 2,
    good: 0,
    missed: 0,
    bars: [{ bar: 0, overall: 100, expected: 2, hits: 2, missed: 0, strays: 0, missedNotes: [] }],
    clean: true,
  };
  return {
    exerciseId,
    mode: 'wait',
    hands: 'both',
    tempoScale: 1,
    fromBar: 0,
    toBar: barCount - 1,
    startedAt: 1000,
    endedAt: 2000,
    durationMs: 1000,
    passes: [pass],
    best: pass,
    cleanPasses: 1,
    clean: true,
    reading: false,
  };
}

function renderController() {
  let latest: PracticeController | undefined;
  let registered: { trigger(action: ShortcutAction): boolean } | null = null;
  const registerActions = vi.fn((actions: { trigger(action: ShortcutAction): boolean } | null) => {
    registered = actions;
  });
  const live = {
    pressVirtualNote: vi.fn(),
    releaseVirtualNote: vi.fn(),
  } as unknown as LivePiano;
  let props = {
    live,
    midiPhase: 'connected' as MidiPhase,
    registerActions,
    shortcuts: DEFAULT_SHORTCUTS,
  };
  function Harness() {
    latest = usePracticeController(props);
    return null;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = () => act(() => root.render(createElement(Harness)));
  render();
  return {
    controller: () => latest as PracticeController,
    registerActions,
    actions: () => registered as { trigger(action: ShortcutAction): boolean } | null,
    live,
    rerender(patch: Partial<typeof props>) {
      props = { ...props, ...patch };
      render();
    },
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
  localStorage.clear();
  importMocks.deleteImpl = null;
  importsStore.reload();
  progressStore.reload();
  practiceSettingsStore.reload();
  practiceSettingsStore.set(DEFAULT_PRACTICE_SETTINGS);
  window.requestAnimationFrame = ((callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  }) as typeof window.requestAnimationFrame;
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('usePracticeController', () => {
  it('maps config changes and virtual keys, and wires shortcuts through the player', () => {
    const mounted = renderController();
    const c = mounted.controller();
    expect(c.exercise.id).toBe(CORE_LIBRARY[0].id);
    expect(c.startKeyLabel).toBe('Space');

    act(() =>
      c.handleConfigChange({
        mode: 'timed',
        hands: 'left',
        tempoScale: 0.8,
        loop: true,
        fromBar: 0,
        toBar: 0,
        click: false,
        accompany: true,
        keyboard: false,
        falling: false,
        fingerHints: false,
        tempoLadder: true,
        accompanyVolume: 0.4,
        noteNames: true,
        readingTap: true,
      }),
    );
    const saved = practiceSettingsStore.get();
    expect(saved).toMatchObject({
      mode: 'timed',
      hands: 'left',
      tempoScale: 0.8,
      loop: true,
      click: false,
      accompany: true,
      keyboard: false,
      falling: false,
      fingerHints: false,
      tempoLadder: true,
      accompanyVolume: 0.4,
      noteNames: true,
      readingTap: true,
    });

    const seen: number[] = [];
    const unsubscribe = practiceInput.subscribe((note) => seen.push(note));
    act(() => c.handleVirtualNoteOn(64));
    expect(mounted.live.pressVirtualNote).toHaveBeenCalledWith(64, 88);
    expect(seen).toEqual([64]);
    unsubscribe();

    let phase: EnginePhase = 'idle';
    const player = {
      start: vi.fn(() => {
        phase = 'playing';
      }),
      stop: vi.fn(() => {
        phase = 'idle';
      }),
      step: vi.fn(),
      setTempo: vi.fn(),
      phase: () => phase,
      pause: vi.fn(),
      resume: vi.fn(),
      reset: vi.fn(),
      snapshot: vi.fn(),
    } as unknown as PlayerController;
    act(() => c.handleEngine(player));
    const actions = mounted.actions();
    expect(actions).not.toBeNull();
    expect(actions?.trigger('startStop')).toBe(true);
    expect(player.start).toHaveBeenCalledTimes(1);
    expect(actions?.trigger('startStop')).toBe(true);
    expect(player.stop).toHaveBeenCalledTimes(1);
    mounted.unmount();
    expect(mounted.registerActions).toHaveBeenLastCalledWith(null);
  });

  it('stops an active pass when MIDI disconnects and records run outcomes', () => {
    const mounted = renderController();
    const c = mounted.controller();
    const first = CORE_LIBRARY[0];
    let phase: EnginePhase = 'playing';
    const player = {
      phase: () => phase,
      stop: vi.fn(),
    } as unknown as PlayerController;
    act(() => c.handleEngine(player));

    mounted.rerender({ midiPhase: 'error' });
    expect(player.stop).toHaveBeenCalledTimes(1);

    mounted.rerender({ midiPhase: 'connected' });
    mounted.rerender({ midiPhase: 'no-device' });
    expect(player.stop).toHaveBeenCalledTimes(2);

    phase = 'idle';
    mounted.rerender({ midiPhase: 'connected' });
    mounted.rerender({ midiPhase: 'denied' });
    expect(player.stop).toHaveBeenCalledTimes(2);

    act(() =>
      progressStore.set((previous) => ({
        ...previous,
        exercises: {
          ...previous.exercises,
          [first.id]: { ...EMPTY_EXERCISE_PROGRESS, passes: 1, bestScore: 90 },
        },
      })),
    );
    act(() => mounted.controller().handleRunComplete(makeRun(first.id, first.barCount)));
    const outcome = mounted.controller().outcome;
    expect(outcome).not.toBeNull();
    expect(outcome?.run.exerciseId).toBe(first.id);
    expect(outcome?.becameMastered).toBe(true);
    expect(outcome?.progress.passes).toBe(2);
    expect(outcome?.unlockedId).toBe(CORE_LIBRARY[1].id);
    expect(outcome?.unlockedTitle).toBe(CORE_LIBRARY[1].title);
    mounted.unmount();
  });

  it('handles saved imports and deletion success/error paths', async () => {
    const first = await saveImportedExercise(rawImport('import-one', 'First Tune'), 'midi');
    const second = await saveImportedExercise(rawImport('import-two', 'Second Tune'), 'midi');
    const mounted = renderController();
    const c = mounted.controller();
    expect(c.imported.map((entry) => entry.id)).toEqual(expect.arrayContaining([first.id, second.id]));

    act(() => c.handleImportSaved(first));
    expect(practiceSettingsStore.get().exerciseId).toBe(first.id);
    expect(mounted.controller().unit).toBe('mymusic');
    expect(mounted.controller().notice).toContain('First Tune');

    act(() => mounted.controller().setDeleteConfirmId(first.id));
    importMocks.deleteImpl = async () => {
      throw new Error('Storage blocked');
    };
    await act(async () => {
      await mounted.controller().handleDeleteImport(first);
    });
    expect(mounted.controller().importError).toBe('Storage blocked');
    expect(mounted.controller().deleteConfirmId).toBe(first.id);

    importMocks.deleteImpl = async () => {
      throw 'plain failure';
    };
    await act(async () => {
      await mounted.controller().handleDeleteImport(first);
    });
    expect(mounted.controller().importError).toBe('Tandem couldn’t delete this score.');

    importMocks.deleteImpl = null;
    await act(async () => {
      await mounted.controller().handleDeleteImport(second);
    });
    expect(importsStore.get().imports.map((item) => item.id)).toEqual([first.id]);
    expect(practiceSettingsStore.get().exerciseId).toBe(first.id);
    expect(mounted.controller().notice).toContain('Deleted “Second Tune”');

    act(() => mounted.controller().setDeleteConfirmId(first.id));
    await act(async () => {
      await mounted.controller().handleDeleteImport(first);
    });
    expect(importsStore.get().imports).toEqual([]);
    expect(practiceSettingsStore.get().exerciseId).toBe(CORE_LIBRARY[0].id);
    expect(mounted.controller().notice).toContain('Deleted “First Tune”');
    expect(mounted.controller().deleteConfirmId).toBeNull();
    expect(mounted.controller().outcome).toBeNull();
    mounted.unmount();
  });

  it('forwards the import controller state and actions', () => {
    const mounted = renderController();
    const c = mounted.controller();
    act(() => {
      c.importController.reportImportError('Bad score');
      c.setNotice('Hello');
      c.setDeleteConfirmId('import-x');
    });
    expect(mounted.controller().importError).toBe('Bad score');
    expect(mounted.controller().pendingImport).toBeNull();
    expect(mounted.controller().notice).toBe('Hello');
    expect(mounted.controller().deleteConfirmId).toBe('import-x');
    act(() => {
      mounted.controller().importController.clearImportError();
      mounted.controller().setDeleteConfirmId(null);
    });
    expect(mounted.controller().importError).toBe('');
    expect(mounted.controller().deleteConfirmId).toBeNull();
    mounted.unmount();
  });
});
