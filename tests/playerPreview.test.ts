/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { usePlayerPreview } from '../src/components/player/usePlayerPreview';
import { CORE_LIBRARY, buildRegion } from '../src/music/exercises';
import type { ExerciseEngine, PracticeConfig } from '../src/practice/engine';

const audio = vi.hoisted(() => ({
  cancelScheduledAccompaniment: vi.fn(),
  unlock: vi.fn(),
  playScheduled: vi.fn(),
}));

vi.mock('../src/audio/audioEngine', () => ({ audioEngine: audio }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const exercise = CORE_LIBRARY[0];
const config: PracticeConfig = {
  mode: 'wait',
  hands: 'both',
  tempoScale: 0.8,
  loop: false,
  fromBar: 0,
  toBar: 0,
  click: false,
  accompany: false,
  reading: false,
  rhythmTap: false,
};

describe('usePlayerPreview', () => {
  let root: Root | null = null;
  let container: HTMLDivElement;

  beforeEach(() => {
    vi.useFakeTimers();
    audio.cancelScheduledAccompaniment.mockClear();
    audio.unlock.mockReset();
    audio.playScheduled.mockClear();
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
    vi.useRealTimers();
  });

  it('plays a scheduled hand preview and clears it on timeout, stop, running and unmount', async () => {
    let latest: ReturnType<typeof usePlayerPreview> | null = null;
    let phase: string = 'idle';
    let running = false;
    let hands: PracticeConfig['hands'] = 'left';
    const region = buildRegion(exercise, hands, 0, 0);
    const engine = {
      getSnapshot: () => ({ phase, region }),
    } as unknown as ExerciseEngine;
    const engineRef = { current: engine as ExerciseEngine | null };
    function Harness() {
      latest = usePlayerPreview({
        exercise,
        config: { ...config, hands },
        phase,
        running,
        region,
        engineRef,
      });
      return null;
    }
    root = createRoot(container);
    const render = () => act(() => root?.render(createElement(Harness)));
    render();
    const preview = () => latest as ReturnType<typeof usePlayerPreview>;

    // 'other' is unavailable when both hands are selected.
    hands = 'both';
    render();
    audio.unlock.mockResolvedValue({ currentTime: 4 });
    await act(async () => {
      await preview().handlePreview('other');
    });
    expect(audio.unlock).not.toHaveBeenCalled();

    // Active phases are ignored.
    hands = 'left';
    phase = 'playing';
    render();
    await act(async () => {
      await preview().handlePreview('other');
    });
    expect(audio.unlock).not.toHaveBeenCalled();

    phase = 'idle';
    render();
    await act(async () => {
      await preview().handlePreview('other');
    });
    expect(audio.unlock).toHaveBeenCalledTimes(1);
    expect(audio.playScheduled).toHaveBeenCalled();
    expect(preview().previewing).toBe('other');
    const firstTimeoutCount = vi.getTimerCount();
    expect(firstTimeoutCount).toBeGreaterThan(0);

    // Timed preview clears itself.
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(preview().previewing).toBeNull();

    // Starting a run cancels an active preview.
    await act(async () => {
      await preview().handlePreview('other');
    });
    expect(preview().previewing).toBe('other');
    running = true;
    render();
    expect(preview().previewing).toBeNull();
    expect(audio.cancelScheduledAccompaniment).toHaveBeenCalled();

    // Locked audio context means no preview state is shown.
    running = false;
    render();
    audio.unlock.mockResolvedValue(null);
    await act(async () => {
      await preview().handlePreview('other');
    });
    expect(preview().previewing).toBeNull();

    // A phase change while unlock is pending aborts the scheduled notes.
    audio.unlock.mockResolvedValue({ currentTime: 4 });
    await act(async () => {
      await preview().handlePreview('both');
    });
    expect(preview().previewing).toBe('both');
    act(() => preview().stopPreview());
    expect(preview().previewing).toBeNull();
    expect(audio.cancelScheduledAccompaniment).toHaveBeenCalled();

    // Unmount cleanup cancels scheduled audio.
    await act(async () => {
      await preview().handlePreview('both');
    });
    act(() => {
      root?.unmount();
      root = null;
    });
    expect(audio.cancelScheduledAccompaniment).toHaveBeenCalled();
    expect(phase).toBe('idle');
  });
});
