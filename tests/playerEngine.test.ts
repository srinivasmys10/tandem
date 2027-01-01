// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerEngine } from '../src/components/player/usePlayerEngine';
import type { PlayerConfigPatch } from '../src/components/player/playerTypes';
import { parseExercise } from '../src/music/exercises';
import type { EngineSnapshot, PracticeConfig, RunSummary } from '../src/practice/engine';

const engineLog = vi.hoisted(() => ({ instances: [] as unknown[] }));

vi.mock('../src/practice/engine', () => {
  class FakeExerciseEngine {
    snapshot: EngineSnapshot;
    listeners = new Set<() => void>();
    disposed = false;
    stopCalls = 0;
    pauseCalls = 0;
    startCalls = 0;
    tempoChanges: number[] = [];

    constructor(_exercise: unknown, config: PracticeConfig) {
      this.snapshot = {
        phase: 'playing',
        config: { ...config },
        run: null,
      } as unknown as EngineSnapshot;
      engineLog.instances.push(this);
    }

    subscribe = (listener: () => void) => {
      this.listeners.add(listener);
      return () => {
        this.listeners.delete(listener);
      };
    };

    getSnapshot = () => this.snapshot;

    setTempoScale = (scale: number) => {
      this.tempoChanges.push(scale);
      this.snapshot = {
        ...this.snapshot,
        config: { ...this.snapshot.config, tempoScale: scale },
      };
    };

    // Mirrors the real engine: stop() on a touched pass completes the run and
    // synchronously notifies subscribers before returning.
    stop = () => {
      this.stopCalls += 1;
      const pass = {
        pass: 1,
        left: 100,
        right: 100,
        overall: 100,
        clean: true,
      };
      const run = {
        exerciseId: 'unmount-ladder-test',
        mode: 'wait',
        hands: 'right',
        tempoScale: this.snapshot.config.tempoScale,
        fromBar: 0,
        toBar: 0,
        startedAt: 0,
        endedAt: 1,
        durationMs: 1,
        passes: [pass],
        best: pass,
        cleanPasses: 1,
        clean: true,
        reading: false,
      } as unknown as RunSummary;
      this.snapshot = { ...this.snapshot, phase: 'complete', run };
      for (const listener of Array.from(this.listeners)) listener();
    };

    dispose = () => {
      this.disposed = true;
      this.listeners.clear();
    };

    start = async () => {
      this.startCalls += 1;
    };
    pause = () => {
      this.pauseCalls += 1;
    };
    emit = () => {
      for (const listener of Array.from(this.listeners)) listener();
    };
    resume = () => undefined;
    reset = () => undefined;
    step = () => undefined;
    setConfig = () => undefined;
    setClick = () => undefined;
    setAccompany = () => undefined;
    startReading = async () => undefined;
  }

  return { ExerciseEngine: FakeExerciseEngine };
});

const exercise = parseExercise({
  id: 'unmount-ladder-test',
  track: 'core',
  unit: 1,
  order: 1,
  title: 'Unmount ladder test',
  subtitle: 'One note',
  key: 'C major',
  timeSignature: [4, 4],
  baseBpm: 80,
  source: 'test',
  tip: 'Unmount during completion.',
  notes: [{ hand: 'right', pitch: 'C4', beat: 0, duration: 1 }],
});

const config: PracticeConfig = {
  mode: 'wait',
  hands: 'right',
  tempoScale: 0.8,
  loop: false,
  fromBar: 0,
  toBar: 0,
  click: false,
  accompany: false,
  reading: false,
  rhythmTap: false,
};

interface HarnessProps {
  onRunComplete: (run: RunSummary) => void;
  onConfigChange: (patch: PlayerConfigPatch) => void;
  exercise?: typeof exercise;
  onSnapshot?: (snapshot: EngineSnapshot) => void;
}

function Harness({
  onRunComplete,
  onConfigChange,
  exercise: activeExercise = exercise,
  onSnapshot,
}: HarnessProps) {
  const engine = usePlayerEngine({
    exercise: activeExercise,
    config,
    paused: false,
    autoStart: false,
    tempoLadder: true,
    focusMode: false,
    onRunComplete,
    onConfigChange,
  });
  onSnapshot?.(engine.snapshot);
  return null;
}

interface FakeEngineHandle {
  snapshot: EngineSnapshot;
  stopCalls: number;
  pauseCalls: number;
  startCalls: number;
  tempoChanges: number[];
  stop: () => void;
  emit: () => void;
}

describe('usePlayerEngine unmount lifecycle', () => {
  let root: Root | null = null;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    engineLog.instances.length = 0;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    if (root) {
      const mounted = root;
      root = null;
      act(() => mounted.unmount());
    }
    container.remove();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('discards the ladder timer created when stop() completes the run on unmount', async () => {
    const onRunComplete = vi.fn();
    const onConfigChange = vi.fn();
    root = createRoot(container);

    await act(async () => {
      root?.render(createElement(Harness, { onRunComplete, onConfigChange }));
    });
    const engine = engineLog.instances[0] as FakeEngineHandle;
    expect(engine.snapshot.phase).toBe('playing');

    await act(async () => {
      root?.unmount();
      root = null;
    });

    // The interrupted pass is still recorded, but the subscriber's follow-up
    // +5% tempo restart must not survive the unmount.
    expect(engine.stopCalls).toBe(1);
    expect(onRunComplete).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(1300);
    });
    expect(onConfigChange).not.toHaveBeenCalled();
    expect(engine.tempoChanges).toEqual([]);
    expect(engine.startCalls).toBe(0);
  });

  it('still advances the tempo ladder after a normal completion', async () => {
    const onRunComplete = vi.fn();
    const onConfigChange = vi.fn();
    root = createRoot(container);

    await act(async () => {
      root?.render(createElement(Harness, { onRunComplete, onConfigChange }));
    });
    const engine = engineLog.instances[0] as FakeEngineHandle;

    await act(async () => {
      engine.stop();
    });
    expect(onRunComplete).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(1);

    await act(async () => {
      vi.advanceTimersByTime(1300);
    });
    expect(engine.tempoChanges).toEqual([0.85]);
    expect(onConfigChange).toHaveBeenCalledWith({ tempoScale: 0.85 });
    expect(engine.startCalls).toBe(1);
  });

  it('re-subscribes external-store snapshots when the exercise swaps in a new engine', async () => {
    const onRunComplete = vi.fn();
    const onConfigChange = vi.fn();
    const snapshots: EngineSnapshot[] = [];
    const onSnapshot = (snapshot: EngineSnapshot) => snapshots.push(snapshot);
    root = createRoot(container);

    await act(async () => {
      root?.render(createElement(Harness, { onRunComplete, onConfigChange, onSnapshot }));
    });
    const first = engineLog.instances[0] as FakeEngineHandle;
    expect(snapshots.at(-1)).toBe(first.snapshot);

    await act(async () => {
      first.snapshot = { ...first.snapshot, phase: 'countin' };
      first.emit();
    });
    expect(snapshots.at(-1)?.phase).toBe('countin');

    const replacement = { ...exercise, title: 'Replacement exercise' };
    await act(async () => {
      root?.render(
        createElement(Harness, {
          onRunComplete,
          onConfigChange,
          onSnapshot,
          exercise: replacement,
        }),
      );
    });
    const second = engineLog.instances[1] as FakeEngineHandle;
    expect(engineLog.instances).toHaveLength(2);
    expect(snapshots.at(-1)).toBe(second.snapshot);

    await act(async () => {
      second.snapshot = { ...second.snapshot, phase: 'settle' };
      second.emit();
    });
    expect(snapshots.at(-1)?.phase).toBe('settle');
  });

  it('pauses an active timed run when the page is hidden', async () => {
    const onRunComplete = vi.fn();
    const onConfigChange = vi.fn();
    root = createRoot(container);
    await act(async () => {
      root?.render(createElement(Harness, { onRunComplete, onConfigChange }));
    });
    const engine = engineLog.instances[0] as FakeEngineHandle;
    const setVisibility = (state: 'visible' | 'hidden') => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    };

    setVisibility('visible');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(engine.pauseCalls).toBe(0);

    setVisibility('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(engine.pauseCalls).toBe(1);
    setVisibility('visible');
  });
});
