/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({ accompanyVolumes: [] as number[] }));

vi.mock('../src/components/ExercisePlayer', () => ({
  ExercisePlayer: (props: { accompanyVolume: number }) => {
    captured.accompanyVolumes.push(props.accompanyVolume);
    return null;
  },
}));

const { FocusView } = await import('../src/views/FocusView');
const { progressStore } = await import('../src/state/progress');
const { DEFAULT_PRACTICE_SETTINGS, practiceSettingsStore } = await import(
  '../src/state/practiceSettings'
);

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const live = {
  state: {
    midiHeld: {},
    virtualHeld: {},
    sustained: [],
    pedalDown: false,
    pedalValue: 0,
    lastNote: null,
    lastOnsetAt: null,
    eventCount: 0,
  },
  pressed: {},
  heldNotes: [],
  sustainedNotes: [],
  sustainedSet: new Set<number>(),
  pressVirtualNote: () => undefined,
  releaseVirtualNote: () => undefined,
};

describe('Focus block accompaniment volume', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    captured.accompanyVolumes.length = 0;
    localStorage.clear();
    progressStore.reload();
    practiceSettingsStore.reload();
    practiceSettingsStore.set({ ...DEFAULT_PRACTICE_SETTINGS, accompanyVolume: 0.42 });
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('passes the saved accompany volume from settings through to the focus player', () => {
    act(() => {
      root.render(
        createElement(FocusView, {
          live: live as never,
          midiPhase: 'no-device',
          soundEnabled: false,
          soundVolume: 0.7,
          onSoundToggle: () => undefined,
          onSoundVolume: () => undefined,
        }),
      );
    });
    const start = Array.from(container.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'Start focus session',
    );
    expect(start).toBeDefined();
    act(() => start?.click());
    expect(container.querySelector('.session-bar')).not.toBeNull();
    expect(captured.accompanyVolumes.at(-1)).toBe(0.42);
  });
});
