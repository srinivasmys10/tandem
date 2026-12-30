/** @vitest-environment jsdom */
import { act, createElement, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useModalDialog } from '../src/hooks/useModalDialog';
import { usePracticeShortcuts } from '../src/views/practice/usePracticeShortcuts';
import { useRhythmTapShortcut } from '../src/components/player/useRhythmTapShortcut';
import { usePlayerActions } from '../src/components/player/usePlayerActions';
import { usePlayerFingering } from '../src/components/player/usePlayerFingering';
import { CORE_LIBRARY, type Exercise, type HandFilter } from '../src/music/exercises';
import {
  DEFAULT_PRACTICE_SETTINGS,
  practiceSettingsStore,
  type PracticeSettings,
} from '../src/state/practiceSettings';
import { fingeringStore, getFingerOverrides, setFingerOverride } from '../src/state/fingering';
import type { PlayerConfigPatch } from '../src/components/player/playerTypes';
import type { PlayerController } from '../src/components/ExercisePlayer';
import type { EnginePhase, ExerciseEngine, PracticeConfig, PracticeMode } from '../src/practice/engine';
import type { ShortcutAction } from '../src/state/shortcuts';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  localStorage.clear();
  practiceSettingsStore.reload();
  practiceSettingsStore.set(DEFAULT_PRACTICE_SETTINGS);
  fingeringStore.reload();
});

interface Mounted<T> {
  root: Root;
  container: HTMLDivElement;
  latest: () => T;
  unmount: () => void;
}

function renderHook<T>(useHook: () => T): Mounted<T> {
  let latestValue: T | undefined;
  function Harness() {
    latestValue = useHook();
    return null;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(Harness));
  });
  return {
    root,
    container,
    latest: () => latestValue as T,
    unmount: () => {
      act(() => root.unmount());
      container.remove();
    },
  };
}

describe('useModalDialog accessibility behaviour', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('traps focus, makes the background inert, handles Escape and restores focus', () => {
    const previousFocus = document.createElement('button');
    previousFocus.textContent = 'Trigger';
    const wrapper = document.createElement('div');
    const sibling = document.createElement('main');
    const mount = document.createElement('div');
    const backdropRef = createRef<HTMLDivElement>();
    const dialogRef = createRef<HTMLDivElement>();
    const setConfirming = vi.fn();
    const onClose = vi.fn();
    let dirty = false;
    let confirming = false;
    function Harness() {
      useModalDialog({
        backdropRef,
        dialogRef,
        hasUnsavedChanges: dirty,
        confirming,
        setConfirming,
        onClose,
      });
      return createElement(
        'div',
        { ref: backdropRef },
        createElement(
          'div',
          { ref: dialogRef, tabIndex: -1 },
          createElement('input'),
          createElement('button', { id: 'first' }),
          createElement('button', { id: 'last' }),
        ),
      );
    }

    document.body.append(previousFocus, wrapper);
    wrapper.append(sibling, mount);
    previousFocus.focus();
    const root = createRoot(mount);
    act(() => {
      root.render(createElement(Harness));
    });
    const input = mount.querySelector('input') as HTMLInputElement;
    const first = mount.querySelector('#first') as HTMLButtonElement;
    const last = mount.querySelector('#last') as HTMLButtonElement;
    const dialog = mount.querySelector('[tabindex="-1"]') as HTMLElement;
    for (const element of [input, first, last]) {
      Object.defineProperty(element, 'offsetParent', { configurable: true, value: dialog });
    }
    expect(document.activeElement).toBe(input);
    expect(document.body.style.overflow).toBe('hidden');
    expect(sibling.inert).toBe(true);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }));
    });
    expect(document.activeElement).toBe(last);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(input);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    dirty = true;
    act(() => {
      root.render(createElement(Harness));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(setConfirming).toHaveBeenCalledWith(true);

    confirming = true;
    act(() => {
      root.render(createElement(Harness));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(setConfirming).toHaveBeenLastCalledWith(false);

    act(() => {
      root.unmount();
    });
    expect(document.body.style.overflow).toBe('');
    expect(sibling.inert).toBe(false);
    expect(document.activeElement).toBe(previousFocus);
  });

  it('moves focus into an empty dialog on Tab and cycles between visible controls', () => {
    const backdrop = document.createElement('div');
    const dialog = document.createElement('div');
    const a = document.createElement('button');
    const b = document.createElement('button');
    dialog.append(a, b);
    backdrop.append(dialog);
    document.body.append(backdrop);
    const backdropRef = createRef<HTMLDivElement>();
    const dialogRef = createRef<HTMLDivElement>();
    function Harness() {
      useModalDialog({
        backdropRef,
        dialogRef,
        hasUnsavedChanges: false,
        confirming: false,
        setConfirming: vi.fn(),
        onClose: vi.fn(),
      });
      return createElement(
        'div',
        { ref: backdropRef },
        createElement('div', { ref: dialogRef, tabIndex: -1 }, createElement('button', { id: 'a' }), createElement('button', { id: 'b' })),
      );
    }
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => {
      root.render(createElement(Harness));
    });
    const a2 = container.querySelector('#a') as HTMLButtonElement;
    const b2 = container.querySelector('#b') as HTMLButtonElement;
    const dialog2 = container.querySelector('[tabindex="-1"]') as HTMLElement;
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(dialog2);

    Object.defineProperty(a2, 'offsetParent', { configurable: true, value: dialog2 });
    Object.defineProperty(b2, 'offsetParent', { configurable: true, value: dialog2 });
    a2.focus();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }));
    });
    expect(document.activeElement).toBe(b2);
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    });
    expect(document.activeElement).toBe(a2);
    act(() => root.unmount());
    container.remove();
    dialog.remove();
    backdrop.remove();
  });
});

describe('usePracticeShortcuts actions', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('dispatches player, settings and step actions with phase guards', () => {
    const settingsRef: { current: PracticeSettings } = {
      current: {
        ...DEFAULT_PRACTICE_SETTINGS,
        exerciseId: CORE_LIBRARY[0].id,
        mode: 'wait',
        hands: 'both',
        tempoScale: 0.6,
        loop: false,
        click: true,
        keyboard: true,
        falling: true,
        strand: 'pieces',
      },
    };
    let phase: EnginePhase = 'idle';
    const controller = {
      start: vi.fn(() => {
        phase = 'playing';
      }),
      stop: vi.fn(() => {
        phase = 'idle';
      }),
      step: vi.fn(),
      setTempo: vi.fn(),
      phase: () => phase,
    } as unknown as PlayerController;
    const controllerRef: { current: PlayerController | null } = { current: controller };
    let actions: { trigger(action: ShortcutAction): boolean } | null = null;
    const registerActions = vi.fn((value: { trigger(action: ShortcutAction): boolean } | null) => {
      actions = value;
    });
    const mounted = renderHook(() =>
      usePracticeShortcuts({ settingsRef, controllerRef, registerActions }),
    );
    expect(registerActions).toHaveBeenCalled();
    expect(actions).not.toBeNull();
    const trigger = (action: ShortcutAction) => actions!.trigger(action);
    const current = () => practiceSettingsStore.get();

    expect(trigger('startStop')).toBe(true);
    expect(controller.start).toHaveBeenCalledTimes(1);
    phase = 'playing';
    expect(trigger('toggleWait')).toBe(false);
    expect(trigger('toggleLoop')).toBe(false);
    expect(trigger('cycleHands')).toBe(false);
    expect(trigger('startStop')).toBe(true);
    expect(controller.stop).toHaveBeenCalledTimes(1);

    phase = 'idle';
    settingsRef.current = current();
    expect(trigger('toggleWait')).toBe(true);
    expect(current().mode).toBe('timed');
    settingsRef.current = current();
    expect(trigger('toggleLoop')).toBe(true);
    expect(current().loop).toBe(true);
    settingsRef.current = current();
    expect(trigger('toggleMetronome')).toBe(true);
    expect(current().click).toBe(false);
    settingsRef.current = current();
    expect(trigger('tempoUp')).toBe(true);
    expect(controller.setTempo).toHaveBeenCalled();
    expect(current().tempoScale).toBeGreaterThan(0.6);
    settingsRef.current = current();
    expect(trigger('tempoDown')).toBe(true);
    settingsRef.current = current();
    expect(trigger('cycleHands')).toBe(true);
    expect(current().hands).not.toBe('both');
    settingsRef.current = current();
    expect(trigger('toggleKeyboard')).toBe(true);
    expect(current().keyboard).toBe(false);
    settingsRef.current = current();
    expect(trigger('toggleFalling')).toBe(true);
    expect(current().falling).toBe(false);

    settingsRef.current = current();
    controllerRef.current = null;
    expect(trigger('startStop')).toBe(false);
    controllerRef.current = controller;
    settingsRef.current = current();
    expect(trigger('stepForward')).toBe(false);
    settingsRef.current = { ...current(), mode: 'step' };
    expect(trigger('stepForward')).toBe(true);
    expect(controller.step).toHaveBeenCalledWith(1);
    expect(trigger('stepBack')).toBe(true);
    expect(controller.step).toHaveBeenCalledWith(-1);

    settingsRef.current = { ...current(), strand: 'reading' };
    expect(trigger('toggleWait')).toBe(false);
    expect(trigger('toggleKeyboard')).toBe(true);
    expect(trigger('stepForward')).toBe(false);

    mounted.unmount();
    expect(registerActions).toHaveBeenLastCalledWith(null);
  });
});

describe('useRhythmTapShortcut', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('captures Space for accepting rhythm passes without firing on repeats', () => {
    const tap = vi.fn();
    let phase: EnginePhase = 'playing';
    let pass = 1;
    const engine = {
      getSnapshot: () => ({ phase, pass }),
      tap,
    } as unknown as ExerciseEngine;
    const engineRef: { current: ExerciseEngine | null } = { current: engine };
    const mounted = renderHook(() => useRhythmTapShortcut(true, engineRef));

    const space = new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true });
    window.dispatchEvent(space);
    expect(space.defaultPrevented).toBe(true);
    expect(tap).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', repeat: true, cancelable: true }));
    expect(tap).toHaveBeenCalledTimes(1);
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', cancelable: true }));
    expect(tap).toHaveBeenCalledTimes(1);

    phase = 'settle';
    pass = 1;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true }));
    expect(tap).toHaveBeenCalledTimes(1);
    pass = 2;
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true }));
    expect(tap).toHaveBeenCalledTimes(2);

    phase = 'complete';
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true }));
    expect(tap).toHaveBeenCalledTimes(2);
    engineRef.current = null as unknown as ExerciseEngine;
    phase = 'playing';
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', cancelable: true }));
    expect(tap).toHaveBeenCalledTimes(2);
    mounted.unmount();
  });
});

describe('usePlayerActions', () => {
  const exercise = CORE_LIBRARY[0];
  const baseConfig: PracticeConfig = {
    mode: 'wait',
    hands: 'both',
    tempoScale: 0.8,
    loop: false,
    fromBar: 0,
    toBar: 1,
    click: false,
    accompany: false,
    reading: false,
    rhythmTap: false,
  };

  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('handles transport, tempo, config guards and score bar interactions', () => {
    let snapshotPhase: EnginePhase = 'idle';
    const setConfig = vi.fn();
    const engine = {
      getSnapshot: () => ({ phase: snapshotPhase }),
      stop: vi.fn(),
      setTempoScale: vi.fn(),
      setAccompany: vi.fn(),
      setConfig,
      setClick: vi.fn(),
    } as unknown as ExerciseEngine;
    const engineRef: { current: ExerciseEngine | null } = { current: engine };
    const stopPreview = vi.fn();
    const clearLadderTimer = vi.fn();
    const setLadderNotice = vi.fn();
    const startFromTop = vi.fn();
    const onConfigChange = vi.fn((_patch: PlayerConfigPatch) => undefined);
    let config = { ...baseConfig };
    let mode: PracticeMode = 'wait';
    let running = false;
    let reading = false;
    let focusMode = false;
    let phase: EnginePhase = 'idle';
    let hands: HandFilter = 'both';
    let fingerOverrides: Record<string, number> = {};

    const mounted = renderHook(() =>
      usePlayerActions({
        exercise,
        config,
        mode,
        reading,
        focusMode,
        running,
        hands,
        phase,
        fingerOverrides,
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    const actions = mounted.latest();

    snapshotPhase = 'idle';
    actions.handleStartStop();
    expect(stopPreview).toHaveBeenCalled();
    expect(clearLadderTimer).toHaveBeenCalled();
    expect(setLadderNotice).toHaveBeenCalledWith(null);
    expect(startFromTop).toHaveBeenCalledWith(engine);

    snapshotPhase = 'playing';
    actions.handleStartStop();
    expect(engine.stop).toHaveBeenCalled();

    actions.handleTempo(1.4);
    expect(engine.setTempoScale).toHaveBeenCalledWith(1);
    expect(onConfigChange).toHaveBeenLastCalledWith({ tempoScale: 1 });

    actions.handleTryFaster();
    expect(engine.setTempoScale).toHaveBeenCalledWith(0.85);
    expect(startFromTop).toHaveBeenCalledTimes(2);
    config = { ...config, tempoScale: 1 };
    mounted.unmount();

    const maxed = renderHook(() =>
      usePlayerActions({
        exercise,
        config: { ...baseConfig, tempoScale: 1 },
        mode,
        reading,
        focusMode,
        running,
        hands,
        phase,
        fingerOverrides,
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    const maxActions = maxed.latest();
    snapshotPhase = 'idle';
    startFromTop.mockClear();
    maxActions.handleTryFaster();
    expect(startFromTop).not.toHaveBeenCalled();
    maxActions.handleFingerClick('C4:right');
    expect(getFingerOverrides(fingeringStore.get(), exercise.id)).not.toEqual({});
    maxed.unmount();

    // Restore a clean override state for the remaining guard checks.
    localStorage.clear();
    fingeringStore.reload();
    const guard = renderHook(() =>
      usePlayerActions({
        exercise,
        config: baseConfig,
        mode: 'wait',
        reading: true,
        focusMode: true,
        running: false,
        hands: 'both',
        phase: 'idle',
        fingerOverrides: {},
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    const guarded = guard.latest();
    onConfigChange.mockClear();
    setConfig.mockClear();
    guarded.handleFingerClick('C4:right');
    expect(getFingerOverrides(fingeringStore.get(), exercise.id)).toEqual({});
    guarded.handleBarClick(0);
    expect(setConfig).not.toHaveBeenCalled();
    expect(onConfigChange).not.toHaveBeenCalled();
    guarded.handleMode('timed');
    guarded.handleHands('left');
    guarded.handleLoop(true);
    guarded.handleLoopBars(0, 1);
    expect(onConfigChange).toHaveBeenCalled();
    guard.unmount();

    onConfigChange.mockClear();
    snapshotPhase = 'idle';
    const interactive = renderHook(() =>
      usePlayerActions({
        exercise,
        config: baseConfig,
        mode: 'wait',
        reading: false,
        focusMode: false,
        running: false,
        hands: 'both',
        phase: 'idle',
        fingerOverrides: {},
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    const a = interactive.latest();
    a.handleMode('timed');
    a.handleMode('wait');
    a.handleHands('left');
    a.handleHands('both');
    a.handleLoop(true);
    a.handleAccompany(true);
    expect(engine.setAccompany).toHaveBeenCalledWith(true);
    a.handleFromBar(2);
    a.handleToBar(0);
    a.handleClicks(true);
    expect(engine.setClick).toHaveBeenCalledWith(true);
    a.handleBarClick(1);
    expect(setConfig).toHaveBeenCalledWith({ loop: true, fromBar: 1, toBar: 1 });
    expect(startFromTop).toHaveBeenCalled();
    a.handleLoopBars(0, 1);
    expect(setConfig).toHaveBeenCalledWith({ loop: true, fromBar: 0, toBar: 1 });
    interactive.unmount();

    running = true;
    const runningRoot = renderHook(() =>
      usePlayerActions({
        exercise,
        config: baseConfig,
        mode: 'wait',
        reading: false,
        focusMode: false,
        running,
        hands: 'both',
        phase: 'playing',
        fingerOverrides: {},
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    const r = runningRoot.latest();
    onConfigChange.mockClear();
    r.handleMode('timed');
    r.handleHands('left');
    r.handleLoop(true);
    expect(onConfigChange).not.toHaveBeenCalled();
    runningRoot.unmount();

    mode = 'step';
    const stepRoot = renderHook(() =>
      usePlayerActions({
        exercise,
        config: baseConfig,
        mode,
        reading: false,
        focusMode: false,
        running: false,
        hands: 'both',
        phase: 'idle',
        fingerOverrides: {},
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    onConfigChange.mockClear();
    startFromTop.mockClear();
    stepRoot.latest().handleBarClick(1);
    expect(setConfig).toHaveBeenCalledWith({ fromBar: 1, toBar: 1 });
    expect(startFromTop).not.toHaveBeenCalled();
    stepRoot.unmount();

    engineRef.current = null;
    const noEngineRoot = renderHook(() =>
      usePlayerActions({
        exercise,
        config: baseConfig,
        mode: 'wait',
        reading: false,
        focusMode: false,
        running: false,
        hands: 'both',
        phase: 'idle',
        fingerOverrides: {},
        engineRef,
        stopPreview,
        clearLadderTimer,
        setLadderNotice,
        startFromTop,
        onConfigChange,
      }),
    );
    noEngineRoot.latest().handleStartStop();
    expect(startFromTop).not.toHaveBeenCalled();
    noEngineRoot.unmount();
    expect(r).toBeDefined();
    expect(reading).toBe(false);
    expect(focusMode).toBe(false);
    expect(phase).toBe('idle');
    expect(hands).toBe('both');
    expect(fingerOverrides).toEqual({});
    expect(mode).toBe('step');
  });
});

describe('usePlayerFingering', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('exposes overrides and suggestions only when hints are shown for pieces', () => {
    const exercise: Exercise = CORE_LIBRARY[0];
    const hidden = renderHook(() => usePlayerFingering(exercise, false, false));
    expect(hidden.latest().fingerHints).toBeNull();
    expect(hidden.latest().hasFingerOverrides).toBe(false);
    hidden.unmount();

    setFingerOverride(exercise.id, 'C4:right', 3);
    const shown = renderHook(() => usePlayerFingering(exercise, true, false));
    expect(shown.latest().hasFingerOverrides).toBe(true);
    expect(shown.latest().fingerOverrides).not.toEqual({});
    expect(shown.latest().fingerHints).not.toBeNull();
    shown.unmount();

    const reading = renderHook(() => usePlayerFingering(exercise, true, true));
    expect(reading.latest().fingerHints).toBeNull();
    reading.unmount();
  });
});
