/**
 * Platform-neutral MIDI input contract.
 *
 * The browser adapter uses Web MIDI. A future iPad adapter can implement this
 * same interface on top of CoreMIDI without touching React components or app state.
 * Timestamps are high-resolution milliseconds on the performance.now() clock.
 */

export type MidiEvent =
  | {
      type: 'noteon';
      note: number;
      velocity: number;
      channel: number;
      timestamp: number;
    }
  | {
      type: 'noteoff';
      note: number;
      velocity: number;
      channel: number;
      timestamp: number;
    }
  | {
      type: 'controlchange';
      controller: number;
      value: number;
      channel: number;
      timestamp: number;
    };

export interface MidiDeviceInfo {
  id: string;
  name: string;
  manufacturer: string;
  connected: boolean;
}

export type MidiPhase =
  | 'requesting'
  | 'connected'
  | 'no-device'
  | 'denied'
  | 'error'
  | 'unsupported';

export interface MidiSnapshot {
  phase: MidiPhase;
  inputs: readonly MidiDeviceInfo[];
  activeInputId: string | null;
  error: string | null;
}

export interface MidiInputService {
  /** Stable snapshot for useSyncExternalStore. */
  getSnapshot(): MidiSnapshot;
  subscribe(listener: () => void): () => void;
  /** Subscribe to normalised note and control-change events from the active input. */
  onEvent(handler: (event: MidiEvent) => void): () => void;
  /** Request access, enumerate inputs and connect. Safe to call again to retry or rescan. */
  connect(): Promise<void>;
  /** Prefer a specific connected input. Automatic selection resumes if it disappears. */
  selectInput(inputId: string): void;
}

/** General MIDI channel 10 (zero-based index 9) is reserved for percussion. */
export const PERCUSSION_CHANNEL = 10;

/** True for drum/percussion channel messages that must not drive practice. */
export function isPercussionChannel(channel: number): boolean {
  return channel === PERCUSSION_CHANNEL;
}
