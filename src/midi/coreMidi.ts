import { registerPlugin } from '@capacitor/core';
import type {
  MidiDeviceInfo,
  MidiEvent,
  MidiInputService,
  MidiSnapshot,
} from './types';

/**
 * CoreMIDI adapter for the Capacitor iPad wrapper (Stage 5).
 *
 * The native side lives in `ios/App/App/TandemMidiPlugin.swift`. It exposes the
 * same contract as `WebMidiInputService`: a stable snapshot, device changes,
 * and normalised note / control-change events. Nothing above `src/midi`
 * knows which adapter is active.
 */

export interface CoreMidiNativeInput {
  id: string;
  name?: string;
  manufacturer?: string;
  connected?: boolean;
}

export interface CoreMidiDevicesPayload {
  inputs: CoreMidiNativeInput[];
  /** Empty string when no source is active (Capacitor bridges null poorly). */
  activeInputId?: string | null;
  error?: string | null;
}

export interface CoreMidiNativeEvent {
  type: 'noteon' | 'noteoff' | 'controlchange' | string;
  note?: number;
  velocity?: number;
  controller?: number;
  value?: number;
  channel?: number;
  hostTimeMs?: number;
}

export interface CoreMidiHandle {
  remove: () => Promise<void>;
}

export interface CoreMidiNativeBridge {
  start(): Promise<CoreMidiDevicesPayload>;
  stop(): Promise<void>;
  getInputs(): Promise<CoreMidiDevicesPayload>;
  selectInput(options: { id: string }): Promise<CoreMidiDevicesPayload>;
  addListener(
    eventName: 'midiEvent',
    listener: (event: CoreMidiNativeEvent) => void,
  ): Promise<CoreMidiHandle>;
  addListener(
    eventName: 'devicesChanged',
    listener: (payload: CoreMidiDevicesPayload) => void,
  ): Promise<CoreMidiHandle>;
}

/** Offset samples older than this are discarded so clocks can drift/resync. */
export const HOST_CLOCK_OFFSET_WINDOW_MS = 30_000;

const REQUESTING: MidiSnapshot = {
  phase: 'requesting',
  inputs: [],
  activeInputId: null,
  error: null,
};

function isSevenBit(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 127;
}

function isChannel(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 16;
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return 'CoreMIDI could not open the connection.';
}

/** Convert one native payload into the same event shape Web MIDI produces. */
export function normalizeNativeEvent(
  raw: CoreMidiNativeEvent | null | undefined,
  timestamp: number = performance.now(),
): MidiEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  // Malformed wired messages are dropped rather than guessed: a missing
  // velocity on Note On must never silently become Note Off, and a bad channel
  // is not repaired to channel 1.
  if (!isChannel(raw.channel)) return null;
  const channel = raw.channel;

  if (raw.type === 'noteon' || raw.type === 'noteoff') {
    if (!isSevenBit(raw.note) || !isSevenBit(raw.velocity)) return null;
    const velocity = raw.velocity;
    // Note On with velocity 0 is the MIDI Note Off shorthand.
    if (raw.type === 'noteon' && velocity > 0) {
      return { type: 'noteon', note: raw.note, velocity, channel, timestamp };
    }
    return { type: 'noteoff', note: raw.note, velocity: raw.type === 'noteoff' ? velocity : 0, channel, timestamp };
  }

  if (raw.type === 'controlchange') {
    if (!isSevenBit(raw.controller) || !isSevenBit(raw.value)) return null;
    return {
      type: 'controlchange',
      controller: raw.controller,
      value: raw.value,
      channel,
      timestamp,
    };
  }

  // Include the host timestamp in the raw shape validation only.
  return null;
}

export class CoreMidiInputService implements MidiInputService {
  private snapshot: MidiSnapshot = REQUESTING;
  private readonly listeners = new Set<() => void>();
  private readonly eventHandlers = new Set<(event: MidiEvent) => void>();
  private readonly native: CoreMidiNativeBridge;

  private started = false;
  private listeningAttached = false;
  private handles: CoreMidiHandle[] = [];
  private connectPromise: Promise<void> | null = null;
  /**
   * Smallest observed difference between the JS performance clock and the
   * native host clock. Delivery latency makes each sample an upper bound on
   * the true clock offset, so the minimum tracks the offset while preserving
   * the relative timing between packets delivered together.
   */
  private hostClockOffset: number | null = null;
  private hostClockWindowStart: number | null = null;

  constructor(native: CoreMidiNativeBridge = registerPlugin<CoreMidiNativeBridge>('TandemMidi')) {
    this.native = native;
    this.installForegroundReset();
  }

  private resetHostClockOffset = (): void => {
    this.hostClockOffset = null;
    this.hostClockWindowStart = null;
  };

  private onVisibilityChange = (): void => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      this.resetHostClockOffset();
    }
  };

  private installForegroundReset(): void {
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('focus', this.resetHostClockOffset);
      window.addEventListener('pageshow', this.resetHostClockOffset);
    }
  }

  getSnapshot = (): MidiSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  onEvent = (handler: (event: MidiEvent) => void): (() => void) => {
    this.eventHandlers.add(handler);
    return () => {
      this.eventHandlers.delete(handler);
    };
  };

  connect = (): Promise<void> => {
    if (this.connectPromise) return this.connectPromise;
    this.publish({ ...this.snapshot, phase: 'requesting', error: null });
    this.connectPromise = this.startNative().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  };

  selectInput = (inputId: string): void => {
    if (!this.started) return;
    const exists = this.snapshot.inputs.some((input) => input.id === inputId && input.connected);
    if (!exists) return;
    void this.native
      .selectInput({ id: inputId })
      .then((payload) => this.applyPayload(payload))
      .catch((error: unknown) => {
        this.reportError(describeError(error));
      });
  };

  private reportError(message: string): void {
    const error = message || 'CoreMIDI could not open the connection.';
    this.started = false;
    this.publish({ phase: 'error', inputs: this.snapshot.inputs, activeInputId: null, error });
  }

  private async detachListeners(): Promise<void> {
    const handles = this.handles;
    this.handles = [];
    this.listeningAttached = false;
    for (const handle of handles) {
      try {
        await handle.remove();
      } catch {
        // Already detached by the native side.
      }
    }
  }

  private async startNative(): Promise<void> {
    try {
      if (!this.listeningAttached) {
        let eventHandle: CoreMidiHandle | null = null;
        try {
          eventHandle = await this.native.addListener('midiEvent', (event) => {
            this.handleNativeEvent(event);
          });
          const devicesHandle = await this.native.addListener('devicesChanged', (payload) => {
            this.applyPayload(payload);
          });
          this.handles.push(eventHandle, devicesHandle);
          this.listeningAttached = true;
        } catch (error) {
          // Do not orphan the first listener when attaching the second fails.
          if (eventHandle) {
            try {
              await eventHandle.remove();
            } catch {
              // Ignore cleanup failure; the original error is reported below.
            }
          }
          throw error;
        }
      }

      const payload = await this.native.start();
      if (payload?.error) {
        this.started = false;
        await this.detachListeners();
        this.publish({ phase: 'error', inputs: [], activeInputId: null, error: payload.error });
        return;
      }
      this.started = true;
      this.resetHostClockOffset();
      this.applyPayload(payload);
    } catch (error) {
      this.started = false;
      await this.detachListeners();
      this.publish({ phase: 'error', inputs: [], activeInputId: null, error: describeError(error) });
    }
  }

  private applyPayload(payload: CoreMidiDevicesPayload | null | undefined): void {
    if (payload?.error) {
      this.reportError(payload.error);
      return;
    }
    const rawInputs = Array.isArray(payload?.inputs) ? payload.inputs : [];
    const inputs: MidiDeviceInfo[] = rawInputs
      .filter((input): input is CoreMidiNativeInput => Boolean(input) && typeof input.id === 'string')
      .map((input) => ({
        id: input.id,
        name: typeof input.name === 'string' && input.name.trim() ? input.name.trim() : 'MIDI input',
        manufacturer: typeof input.manufacturer === 'string' ? input.manufacturer : '',
        connected: input.connected !== false,
      }));

    const connected = inputs.filter((input) => input.connected);
    const requested =
      typeof payload?.activeInputId === 'string' && payload.activeInputId ? payload.activeInputId : null;
    const activeInputId =
      requested && connected.some((input) => input.id === requested) ? requested : null;

    this.publish({
      phase: activeInputId ? 'connected' : 'no-device',
      inputs,
      activeInputId,
      error: null,
    });
  }

  private handleNativeEvent(raw: CoreMidiNativeEvent): void {
    if (!this.started) return;
    const arrival = performance.now();
    let timestamp = arrival;
    const host = raw?.hostTimeMs;
    if (typeof host === 'number' && Number.isFinite(host)) {
      const offset = arrival - host;
      if (
        this.hostClockOffset === null ||
        this.hostClockWindowStart === null ||
        arrival < this.hostClockWindowStart ||
        arrival - this.hostClockWindowStart >= HOST_CLOCK_OFFSET_WINDOW_MS
      ) {
        this.hostClockOffset = offset;
        this.hostClockWindowStart = arrival;
      } else if (offset < this.hostClockOffset) {
        this.hostClockOffset = offset;
      }
      // Preserve packet spacing from the native host clock, but never place an
      // event in the future or wildly far in the past if the clock jumps.
      timestamp = Math.min(arrival, Math.max(arrival - 5000, host + this.hostClockOffset));
    }
    const event = normalizeNativeEvent(raw, timestamp);
    if (!event) return;
    for (const handler of Array.from(this.eventHandlers)) {
      try {
        handler(event);
      } catch (error) {
        console.error('MIDI event handler failed', error);
      }
    }
  }

  private publish(next: MidiSnapshot): void {
    if (
      this.snapshot.phase === next.phase &&
      this.snapshot.activeInputId === next.activeInputId &&
      this.snapshot.error === next.error &&
      this.snapshot.inputs.length === next.inputs.length &&
      this.snapshot.inputs.every((input, index) => {
        const candidate = next.inputs[index];
        return (
          candidate !== undefined &&
          input.id === candidate.id &&
          input.name === candidate.name &&
          input.manufacturer === candidate.manufacturer &&
          input.connected === candidate.connected
        );
      })
    ) {
      return;
    }

    this.snapshot = next;
    for (const listener of Array.from(this.listeners)) listener();
  }
}
