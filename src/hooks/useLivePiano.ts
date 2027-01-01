import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { audioEngine } from '../audio/audioEngine';
import type { MidiEvent, MidiInputService } from '../midi';
import { SUSTAIN_CONTROLLER } from '../music/piano';

export interface HeldNote {
  velocity: number;
  channel: number;
  startedAt: number;
}

export interface LastNote {
  note: number;
  velocity: number;
  channel: number;
  timingDelta: number | null;
}

export interface LiveState {
  midiHeld: Record<number, HeldNote>;
  virtualHeld: Record<number, HeldNote>;
  sustained: number[];
  pedalDown: boolean;
  pedalValue: number;
  lastNote: LastNote | null;
  lastOnsetAt: number | null;
  eventCount: number;
}

type Source = 'midi' | 'virtual';

type Action =
  | { type: 'reset' }
  | { type: 'note-on'; source: Source; note: number; velocity: number; channel: number; timestamp: number }
  | { type: 'note-off'; source: Source; note: number }
  | { type: 'pedal'; down: boolean; value: number }
  | { type: 'other-message' };

const INITIAL_STATE: LiveState = {
  midiHeld: {},
  virtualHeld: {},
  sustained: [],
  pedalDown: false,
  pedalValue: 0,
  lastNote: null,
  lastOnsetAt: null,
  eventCount: 0,
};

function heldKeyFor(source: Source): 'midiHeld' | 'virtualHeld' {
  return source === 'midi' ? 'midiHeld' : 'virtualHeld';
}

function omitNote(held: Record<number, HeldNote>, note: number): Record<number, HeldNote> {
  if (!(note in held)) return held;
  const next = { ...held };
  delete next[note];
  return next;
}

function reducer(state: LiveState, action: Action): LiveState {
  switch (action.type) {
    case 'reset':
      return INITIAL_STATE;

    case 'note-on': {
      const heldKey = heldKeyFor(action.source);
      const timingDelta =
        state.lastOnsetAt === null ? null : Math.max(0, action.timestamp - state.lastOnsetAt);
      const held: HeldNote = {
        velocity: action.velocity,
        channel: action.channel,
        startedAt: action.timestamp,
      };
      return {
        ...state,
        [heldKey]: { ...state[heldKey], [action.note]: held },
        sustained: state.sustained.filter((note) => note !== action.note),
        lastNote: {
          note: action.note,
          velocity: action.velocity,
          channel: action.channel,
          timingDelta,
        },
        lastOnsetAt: action.timestamp,
        eventCount: state.eventCount + 1,
      };
    }

    case 'note-off': {
      const heldKey = heldKeyFor(action.source);
      const wasHeld = action.note in state[heldKey];
      // Only a note that was actually sounding gets caught by the pedal. A
      // stray or duplicate Note Off must not invent a ringing note.
      const sustained = state.pedalDown
        ? wasHeld && !state.sustained.includes(action.note)
          ? [...state.sustained, action.note]
          : state.sustained
        : state.sustained.filter((note) => note !== action.note);
      return {
        ...state,
        [heldKey]: omitNote(state[heldKey], action.note),
        sustained,
        eventCount: state.eventCount + 1,
      };
    }

    case 'pedal':
      return {
        ...state,
        pedalDown: action.down,
        pedalValue: action.value,
        sustained: action.down ? state.sustained : [],
        eventCount: state.eventCount + 1,
      };

    case 'other-message':
      return { ...state, eventCount: state.eventCount + 1 };
  }
}

export interface LivePiano {
  state: LiveState;
  /** Currently held notes mapped to their velocity (virtual keys are mixed in). */
  pressed: Record<number, number>;
  /** Sorted notes currently held by any source. */
  heldNotes: number[];
  /** Sorted notes ringing only because the sustain pedal is down. */
  sustainedNotes: number[];
  sustainedSet: ReadonlySet<number>;
  pressVirtualNote(note: number, velocity?: number): void;
  releaseVirtualNote(note: number): void;
}

export interface LivePianoStore {
  getSnapshot(): LivePiano;
  subscribe(listener: () => void): () => void;
  pressVirtualNote(note: number, velocity?: number): void;
  releaseVirtualNote(note: number): void;
  reset(): void;
  handleEvent(action: Action): void;
}

function buildSnapshot(state: LiveState, actions: {
  pressVirtualNote(note: number, velocity?: number): void;
  releaseVirtualNote(note: number): void;
}): LivePiano {
  const pressed: Record<number, number> = {};
  for (const [note, held] of Object.entries(state.virtualHeld)) {
    pressed[Number(note)] = held.velocity;
  }
  for (const [note, held] of Object.entries(state.midiHeld)) {
    const numericNote = Number(note);
    pressed[numericNote] = Math.max(pressed[numericNote] ?? 0, held.velocity);
  }
  const heldNotes = Object.keys(pressed)
    .map(Number)
    .sort((a, b) => a - b);
  const sustainedSet = new Set<number>();
  for (const note of state.sustained) {
    if (!(note in pressed)) sustainedSet.add(note);
  }
  const sustainedNotes = [...sustainedSet].sort((a, b) => a - b);
  return {
    state,
    pressed,
    heldNotes,
    sustainedNotes,
    sustainedSet,
    pressVirtualNote: actions.pressVirtualNote,
    releaseVirtualNote: actions.releaseVirtualNote,
  };
}

/**
 * External store for live MIDI/virtual note state. Keeping the state outside
 * React's root lets only the components that display keys subscribe, instead
 * of re-rendering every view on each incoming MIDI message.
 */
export function createLivePianoStore(): LivePianoStore {
  let state = INITIAL_STATE;
  let snapshot: LivePiano;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  const dispatch = (action: Action) => {
    const next = reducer(state, action);
    if (next === state) return;
    state = next;
    snapshot = buildSnapshot(state, actions);
    notify();
  };

  const actions = {
    pressVirtualNote(note: number, velocity = 88) {
      const timestamp = performance.now();
      dispatch({
        type: 'note-on',
        source: 'virtual',
        note,
        velocity,
        channel: 1,
        timestamp,
      });
      audioEngine.noteOn(note, velocity, 'virtual');
    },
    releaseVirtualNote(note: number) {
      dispatch({ type: 'note-off', source: 'virtual', note });
      audioEngine.noteOff(note, 'virtual');
    },
  };

  snapshot = buildSnapshot(state, actions);

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    pressVirtualNote: actions.pressVirtualNote,
    releaseVirtualNote: actions.releaseVirtualNote,
    reset() {
      dispatch({ type: 'reset' });
      audioEngine.reset();
    },
    handleEvent: dispatch,
  };
}

/** Subscribes to a live piano store; only the calling component re-renders. */
export function useLivePianoStore(midi: MidiInputService, activeInputId: string | null): LivePianoStore {
  const store = useMemo(() => createLivePianoStore(), []);

  // Incoming MIDI
  useEffect(() => {
    return midi.onEvent((event: MidiEvent) => {
      switch (event.type) {
        case 'noteon':
          store.handleEvent({
            type: 'note-on',
            source: 'midi',
            note: event.note,
            velocity: event.velocity,
            channel: event.channel,
            timestamp: event.timestamp,
          });
          audioEngine.noteOn(event.note, event.velocity, 'midi');
          break;
        case 'noteoff':
          store.handleEvent({ type: 'note-off', source: 'midi', note: event.note });
          audioEngine.noteOff(event.note, 'midi');
          break;
        case 'controlchange':
          if (event.controller === SUSTAIN_CONTROLLER) {
            const down = event.value >= 64;
            store.handleEvent({ type: 'pedal', down, value: event.value });
            audioEngine.setSustain(down);
          } else {
            store.handleEvent({ type: 'other-message' });
          }
          break;
      }
    });
  }, [midi, store]);

  // Clear held/sustained notes when the active input changes or disappears.
  useEffect(() => {
    store.reset();
  }, [store, activeInputId]);

  useEffect(() => {
    return () => {
      audioEngine.reset();
    };
  }, []);

  return store;
}

/** Subscribes a component to the live store snapshot. */
export function useLivePianoSnapshot(store: LivePianoStore): LivePiano {
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

export function useLivePiano(midi: MidiInputService, activeInputId: string | null): LivePiano {
  const store = useLivePianoStore(midi, activeInputId);
  return useLivePianoSnapshot(store);
}
