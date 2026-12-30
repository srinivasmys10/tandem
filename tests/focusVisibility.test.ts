/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFocusSession } from '../src/views/focus/useFocusSession';
import { progressStore } from '../src/state/progress';
import { DEFAULT_PRACTICE_SETTINGS, practiceSettingsStore } from '../src/state/practiceSettings';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let latest: ReturnType<typeof useFocusSession> | null = null;

function Harness() {
  latest = useFocusSession({
    live: {
      state: {},
      pressed: {},
      heldNotes: [],
      sustainedNotes: [],
      sustainedSet: new Set<number>(),
      pressVirtualNote: () => undefined,
      releaseVirtualNote: () => undefined,
    } as never,
    midiPhase: 'no-device',
    soundEnabled: false,
    soundVolume: 0.7,
    onSoundToggle: () => undefined,
    onSoundVolume: () => undefined,
  });
  return null;
}

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
}

describe('focus session visibility and draft integration', () => {
  let root: HTMLDivElement;
  let ReactRoot: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-30T10:00:00.000Z'));
    localStorage.clear();
    progressStore.reload();
    practiceSettingsStore.reload();
    practiceSettingsStore.set(DEFAULT_PRACTICE_SETTINGS);
    setVisibility('visible');
    root = document.createElement('div');
    document.body.append(root);
    ReactRoot = createRoot(root);
    act(() => {
      ReactRoot.render(createElement('div', null, createElement(Harness)));
    });
  });

  afterEach(() => {
    act(() => ReactRoot.unmount());
    root.remove();
    setVisibility('visible');
    vi.useRealTimers();
  });

  it('pauses on hidden and excludes the sleep gap from recorded practise time', () => {
    act(() => latest?.startSession());
    expect(latest?.stage).toBe('running');

    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    const started = latest?.session;
    expect(started).not.toBeNull();
    expect(localStorage.getItem('tandem.focus-draft.v1')).not.toBeNull();

    act(() => {
      setVisibility('hidden');
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(latest?.session?.segmentStartedAt).toBeNull();

    // Five minutes pass while the device is locked; no practise time accrues.
    act(() => {
      vi.setSystemTime(Date.now() + 5 * 60_000);
    });
    expect(latest?.session?.segmentStartedAt).toBeNull();

    act(() => latest?.endSession());
    const recorded = progressStore.get().sessions.find((session) => session.id === started?.id);
    expect(recorded).toBeDefined();
    expect(recorded?.actualMs).toBe(10_000);
    expect(localStorage.getItem('tandem.focus-draft.v1')).toBeNull();
  });
});
