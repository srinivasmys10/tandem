/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '../src/audio/audioEngine';
import {
  createLivePianoStore,
  useLivePianoSnapshot,
  useLivePianoStore,
  type LivePianoStore,
} from '../src/hooks/useLivePiano';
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

describe('live piano external store', () => {
  beforeEach(() => {
    vi.spyOn(audioEngine, 'noteOn').mockImplementation(() => undefined);
    vi.spyOn(audioEngine, 'noteOff').mockImplementation(() => undefined);
    vi.spyOn(audioEngine, 'reset').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps held, sustained and reset state in one snapshot', () => {
    const store = createLivePianoStore();
    const initial = store.getSnapshot();
    expect(initial.heldNotes).toEqual([]);

    store.handleEvent({ type: 'note-on', source: 'midi', note: 60, velocity: 80, channel: 1, timestamp: 1 });
    store.handleEvent({ type: 'pedal', down: true, value: 127 });
    store.handleEvent({ type: 'note-off', source: 'midi', note: 60 });
    const sustained = store.getSnapshot();
    expect(sustained.heldNotes).toEqual([]);
    expect(sustained.sustainedNotes).toEqual([60]);
    expect(sustained.state.pedalDown).toBe(true);

    store.pressVirtualNote(64, 90);
    expect(store.getSnapshot().pressed[64]).toBe(90);
    store.releaseVirtualNote(64);
    expect(store.getSnapshot().pressed[64]).toBeUndefined();

    store.reset();
    const reset = store.getSnapshot();
    expect(reset.heldNotes).toEqual([]);
    expect(reset.sustainedNotes).toEqual([]);
    expect(reset.state.eventCount).toBe(0);
  });

  it('re-renders only components subscribed to the live snapshot on MIDI and virtual events', () => {
    const midi = fakeMidi();
    const renders = { parent: 0, subscriber: 0, sibling: 0 };
    let store: LivePianoStore | null = null;

    function Subscriber({ source }: { source: LivePianoStore }) {
      renders.subscriber += 1;
      const live = useLivePianoSnapshot(source);
      return createElement(
        'span',
        { 'data-testid': 'held' },
        live.heldNotes.join(','),
      );
    }

    function Sibling() {
      renders.sibling += 1;
      return null;
    }

    function Parent({ service }: { service: MidiInputService }) {
      renders.parent += 1;
      const liveStore = useLivePianoStore(service, 'input-1');
      store = liveStore;
      return createElement(
        'div',
        null,
        createElement(Subscriber, { source: liveStore }),
        createElement(Sibling),
      );
    }

    const container = document.createElement('div');
    document.body.append(container);
    let root: Root | null = createRoot(container);
    act(() => {
      root?.render(createElement(Parent, { service: midi.service }));
    });
    expect(renders).toEqual({ parent: 1, subscriber: 1, sibling: 1 });

    act(() => {
      midi.emit({ type: 'noteon', note: 60, velocity: 90, channel: 1, timestamp: 1 });
    });
    expect(renders).toEqual({ parent: 1, subscriber: 2, sibling: 1 });
    expect(container.textContent).toBe('60');

    act(() => {
      midi.emit({ type: 'controlchange', controller: 64, value: 127, channel: 1, timestamp: 2 });
      midi.emit({ type: 'controlchange', controller: 1, value: 30, channel: 1, timestamp: 3 });
    });
    expect(renders.parent).toBe(1);
    expect(renders.sibling).toBe(1);
    expect(renders.subscriber).toBe(3);

    act(() => {
      store?.pressVirtualNote(64, 80);
    });
    expect(renders).toEqual({ parent: 1, subscriber: 4, sibling: 1 });
    expect(container.textContent).toBe('60,64');

    act(() => root?.unmount());
    root = null;
    container.remove();
  });
});
