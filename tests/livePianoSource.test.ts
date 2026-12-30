/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '../src/audio/audioEngine';
import { useLivePiano, type LivePiano } from '../src/hooks/useLivePiano';
import type { MidiEvent, MidiInputService, MidiSnapshot } from '../src/midi';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function fakeMidi() {
  let handler: ((event: MidiEvent) => void) | null = null;
  const snapshot: MidiSnapshot = {
    phase: 'connected',
    inputs: [],
    activeInputId: 'input-1',
    error: null,
  };
  const service: MidiInputService = {
    getSnapshot: () => snapshot,
    subscribe: () => () => undefined,
    onEvent: (next) => {
      handler = next;
      return () => {
        if (handler === next) handler = null;
      };
    },
    connect: async () => undefined,
    selectInput: () => undefined,
  };
  return { service, emit: (event: MidiEvent) => handler?.(event) };
}

describe('useLivePiano audio source wiring', () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    vi.restoreAllMocks();
  });

  it('passes the MIDI or virtual source to audioEngine note on and off', () => {
    const noteOn = vi.spyOn(audioEngine, 'noteOn').mockImplementation(() => undefined);
    const noteOff = vi.spyOn(audioEngine, 'noteOff').mockImplementation(() => undefined);
    const midi = fakeMidi();
    const latest: { current: LivePiano | null } = { current: null };

    function Harness({ service }: { service: MidiInputService }) {
      latest.current = useLivePiano(service, 'input-1');
      return null;
    }

    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root?.render(createElement(Harness, { service: midi.service }));
    });

    act(() => {
      midi.emit({ type: 'noteon', note: 60, velocity: 90, channel: 1, timestamp: 1 });
    });
    expect(noteOn).toHaveBeenLastCalledWith(60, 90, 'midi');
    act(() => {
      midi.emit({ type: 'noteoff', note: 60, velocity: 0, channel: 1, timestamp: 2 });
    });
    expect(noteOff).toHaveBeenLastCalledWith(60, 'midi');

    act(() => {
      latest.current?.pressVirtualNote(64, 80);
    });
    expect(noteOn).toHaveBeenLastCalledWith(64, 80, 'virtual');
    act(() => {
      latest.current?.releaseVirtualNote(64);
    });
    expect(noteOff).toHaveBeenLastCalledWith(64, 'virtual');

    // Releasing MIDI still leaves the virtual source holding the same pitch.
    act(() => {
      midi.emit({ type: 'noteon', note: 60, velocity: 90, channel: 1, timestamp: 3 });
      latest.current?.pressVirtualNote(60, 80);
      midi.emit({ type: 'noteoff', note: 60, velocity: 0, channel: 1, timestamp: 4 });
    });
    expect(latest.current?.pressed[60]).toBe(80);
  });
});
