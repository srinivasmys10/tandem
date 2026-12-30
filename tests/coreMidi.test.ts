import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CoreMidiInputService,
  HOST_CLOCK_OFFSET_WINDOW_MS,
  normalizeNativeEvent,
  type CoreMidiDevicesPayload,
  type CoreMidiHandle,
  type CoreMidiNativeBridge,
  type CoreMidiNativeEvent,
} from '../src/midi/coreMidi';
import type { MidiEvent } from '../src/midi/types';

const PIANO = { id: 'piano', name: 'Digital Piano', manufacturer: 'Yamaha', connected: true };
const KEYS = { id: 'keys', name: 'Keys', manufacturer: '', connected: true };
const CONNECTED: CoreMidiDevicesPayload = { inputs: [PIANO], activeInputId: 'piano' };

class FakeBridge implements CoreMidiNativeBridge {
  eventListeners = new Set<(event: CoreMidiNativeEvent) => void>();
  deviceListeners = new Set<(payload: CoreMidiDevicesPayload) => void>();
  removedHandles = 0;
  startCalls = 0;
  selectCalls: string[] = [];
  payload: CoreMidiDevicesPayload = CONNECTED;
  startError: Error | null = null;
  failDevicesListener = false;

  async start(): Promise<CoreMidiDevicesPayload> {
    this.startCalls += 1;
    if (this.startError) throw this.startError;
    return this.payload;
  }

  async stop(): Promise<void> {}

  async getInputs(): Promise<CoreMidiDevicesPayload> {
    return this.payload;
  }

  async selectInput(options: { id: string }): Promise<CoreMidiDevicesPayload> {
    this.selectCalls.push(options.id);
    return { inputs: this.payload.inputs, activeInputId: options.id };
  }

  addListener(
    eventName: 'midiEvent',
    listener: (event: CoreMidiNativeEvent) => void,
  ): Promise<CoreMidiHandle>;
  addListener(
    eventName: 'devicesChanged',
    listener: (payload: CoreMidiDevicesPayload) => void,
  ): Promise<CoreMidiHandle>;
  async addListener(
    eventName: 'midiEvent' | 'devicesChanged',
    listener: ((event: CoreMidiNativeEvent) => void) | ((payload: CoreMidiDevicesPayload) => void),
  ): Promise<CoreMidiHandle> {
    if (eventName === 'midiEvent') {
      const handler = listener as (event: CoreMidiNativeEvent) => void;
      this.eventListeners.add(handler);
      return this.handle(() => this.eventListeners.delete(handler));
    }
    if (this.failDevicesListener) throw new Error('listener failed');
    const handler = listener as (payload: CoreMidiDevicesPayload) => void;
    this.deviceListeners.add(handler);
    return this.handle(() => this.deviceListeners.delete(handler));
  }

  private handle(dispose: () => void): CoreMidiHandle {
    return {
      remove: async () => {
        this.removedHandles += 1;
        dispose();
      },
    };
  }

  emitEvent(event: CoreMidiNativeEvent): void {
    for (const listener of Array.from(this.eventListeners)) listener(event);
  }

  emitDevices(payload: CoreMidiDevicesPayload): void {
    for (const listener of Array.from(this.deviceListeners)) listener(payload);
  }
}

function setup() {
  const bridge = new FakeBridge();
  return { bridge, service: new CoreMidiInputService(bridge) };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('normalizeNativeEvent', () => {
  it('converts valid note and control-change payloads', () => {
    expect(normalizeNativeEvent({ type: 'noteon', note: 60, velocity: 80, channel: 1 }, 12.5)).toEqual({
      type: 'noteon',
      note: 60,
      velocity: 80,
      channel: 1,
      timestamp: 12.5,
    });
    expect(normalizeNativeEvent({ type: 'noteoff', note: 60, velocity: 64, channel: 2 }, 7)).toEqual({
      type: 'noteoff',
      note: 60,
      velocity: 64,
      channel: 2,
      timestamp: 7,
    });
    expect(
      normalizeNativeEvent({ type: 'controlchange', controller: 64, value: 127, channel: 16 }, 3),
    ).toEqual({ type: 'controlchange', controller: 64, value: 127, channel: 16, timestamp: 3 });
  });

  it('treats Note On with velocity 0 as Note Off', () => {
    expect(normalizeNativeEvent({ type: 'noteon', note: 64, velocity: 0, channel: 1 }, 5)).toEqual({
      type: 'noteoff',
      note: 64,
      velocity: 0,
      channel: 1,
      timestamp: 5,
    });
  });

  it('drops malformed payloads instead of guessing', () => {
    const malformed: CoreMidiNativeEvent[] = [
      { type: 'noteon', note: 60, velocity: 80 }, // missing channel
      { type: 'noteon', note: 60, velocity: 80, channel: 0 },
      { type: 'noteon', note: 60, velocity: 80, channel: 17 },
      { type: 'noteon', note: 60, velocity: 80, channel: 1.5 },
      { type: 'noteon', note: 60, velocity: 128, channel: 1 },
      { type: 'noteon', note: 60, channel: 1 }, // missing velocity
      { type: 'noteon', note: 60.5, velocity: 64, channel: 1 },
      { type: 'noteoff', note: -1, velocity: 64, channel: 1 },
      { type: 'controlchange', controller: 64, channel: 1 }, // missing value
      { type: 'controlchange', controller: 128, value: 0, channel: 1 },
      { type: 'pitchbend', channel: 1 },
    ];
    for (const raw of malformed) {
      expect(normalizeNativeEvent(raw, 1), JSON.stringify(raw)).toBeNull();
    }
    expect(normalizeNativeEvent(null, 1)).toBeNull();
    expect(normalizeNativeEvent(undefined, 1)).toBeNull();
  });
});

describe('CoreMidiInputService', () => {
  it('connects, attaches both native listeners and publishes the active input', async () => {
    const { service, bridge } = setup();
    await service.connect();

    expect(bridge.startCalls).toBe(1);
    expect(bridge.eventListeners.size).toBe(1);
    expect(bridge.deviceListeners.size).toBe(1);
    expect(service.getSnapshot()).toEqual({
      phase: 'connected',
      inputs: [PIANO],
      activeInputId: 'piano',
      error: null,
    });
  });

  it('reports a native start failure and removes attached listeners', async () => {
    const { service, bridge } = setup();
    bridge.startError = new Error('No MIDI access');
    await service.connect();

    expect(service.getSnapshot()).toMatchObject({
      phase: 'error',
      inputs: [],
      activeInputId: null,
      error: 'No MIDI access',
    });
    expect(bridge.eventListeners.size).toBe(0);
    expect(bridge.deviceListeners.size).toBe(0);
    expect(bridge.removedHandles).toBe(2);
  });

  it('reports an error carried by the start payload', async () => {
    const { service, bridge } = setup();
    bridge.payload = { inputs: [], activeInputId: null, error: 'CoreMIDI unavailable' };
    await service.connect();

    expect(service.getSnapshot()).toMatchObject({ phase: 'error', error: 'CoreMIDI unavailable' });
    expect(bridge.eventListeners.size).toBe(0);
    expect(bridge.deviceListeners.size).toBe(0);
  });

  it('does not orphan the event listener when the device listener fails to attach', async () => {
    const { service, bridge } = setup();
    bridge.failDevicesListener = true;
    await service.connect();

    expect(service.getSnapshot()).toMatchObject({ phase: 'error', error: 'listener failed' });
    expect(bridge.eventListeners.size).toBe(0);
    expect(bridge.removedHandles).toBe(1);
  });

  it('can retry after a failed connection', async () => {
    const { service, bridge } = setup();
    bridge.startError = new Error('temporarily busy');
    await service.connect();
    expect(service.getSnapshot().phase).toBe('error');

    bridge.startError = null;
    await service.connect();
    expect(service.getSnapshot()).toMatchObject({ phase: 'connected', activeInputId: 'piano' });
    expect(bridge.eventListeners.size).toBe(1);
  });

  it('forwards normalised events only after connecting and isolates failing handlers', async () => {
    const { service, bridge } = setup();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const received: MidiEvent[] = [];
    const unsubscribe = service.onEvent((event) => received.push(event));
    service.onEvent(() => {
      throw new Error('boom');
    });

    bridge.emitEvent({ type: 'noteon', note: 60, velocity: 90, channel: 1 });
    expect(received).toHaveLength(0);

    await service.connect();
    bridge.emitEvent({ type: 'noteon', note: 60, velocity: 90, channel: 1 });
    bridge.emitEvent({ type: 'noteon', note: 200, velocity: 90, channel: 1 }); // malformed: dropped
    bridge.emitEvent({ type: 'noteon', note: 64, velocity: 0, channel: 1 });
    bridge.emitEvent({ type: 'controlchange', controller: 64, value: 127, channel: 1 });

    expect(received.map((event) => [event.type, event.channel])).toEqual([
      ['noteon', 1],
      ['noteoff', 1],
      ['controlchange', 1],
    ]);
    expect(received[0]).toMatchObject({ note: 60, velocity: 90 });
    expect(received[1]).toMatchObject({ note: 64, velocity: 0 });
    expect(received[2]).toMatchObject({ controller: 64, value: 127 });
    expect(typeof received[0].timestamp).toBe('number');
    expect(errorSpy).toHaveBeenCalled();

    unsubscribe();
    bridge.emitEvent({ type: 'noteon', note: 62, velocity: 80, channel: 1 });
    expect(received).toHaveLength(3);
  });

  it('updates the snapshot from device change notifications', async () => {
    const { service, bridge } = setup();
    const listener = vi.fn();
    service.subscribe(listener);
    await service.connect();

    bridge.emitDevices({ inputs: [PIANO, KEYS], activeInputId: 'keys' });
    expect(service.getSnapshot()).toMatchObject({ phase: 'connected', activeInputId: 'keys' });
    expect(service.getSnapshot().inputs).toHaveLength(2);

    // An active id that is not connected falls back to automatic selection.
    bridge.emitDevices({ inputs: [PIANO, KEYS], activeInputId: 'ghost' });
    expect(service.getSnapshot()).toMatchObject({ phase: 'no-device', activeInputId: null });

    // Disconnected inputs are hidden from the connected choice.
    bridge.emitDevices({ inputs: [{ ...PIANO, connected: false }], activeInputId: 'piano' });
    expect(service.getSnapshot()).toMatchObject({ phase: 'no-device', activeInputId: null });

    expect(listener).toHaveBeenCalled();
  });

  it('stops forwarding events after a device error and reports it', async () => {
    const { service, bridge } = setup();
    const received: MidiEvent[] = [];
    service.onEvent((event) => received.push(event));
    await service.connect();

    bridge.emitDevices({ inputs: [], activeInputId: null, error: 'Device lost' });
    expect(service.getSnapshot()).toMatchObject({ phase: 'error', error: 'Device lost' });

    bridge.emitEvent({ type: 'noteon', note: 60, velocity: 90, channel: 1 });
    expect(received).toHaveLength(0);
  });

  it('selects only connected inputs and ignores unknown ids or calls before connecting', async () => {
    const { service, bridge } = setup();
    service.selectInput('piano');
    expect(bridge.selectCalls).toEqual([]);

    bridge.payload = { inputs: [PIANO, { ...KEYS, connected: false }], activeInputId: 'piano' };
    await service.connect();

    service.selectInput('ghost');
    service.selectInput('keys'); // disconnected
    expect(bridge.selectCalls).toEqual([]);

    service.selectInput('piano');
    await Promise.resolve();
    await Promise.resolve();
    expect(bridge.selectCalls).toEqual(['piano']);
  });

  it('re-measures the host clock offset in a sliding window as clocks drift', async () => {
    const { service, bridge } = setup();
    const now = vi.spyOn(performance, 'now');
    const timestamps: number[] = [];
    service.onEvent((event) => timestamps.push(event.timestamp));
    await service.connect();

    now.mockReturnValueOnce(1000);
    bridge.emitEvent({ type: 'noteon', note: 60, velocity: 80, channel: 1, hostTimeMs: 500 });
    // A new window forgets the old minimum, so a shifted host clock is not
    // pulled backwards by a stale offset sample.
    now.mockReturnValueOnce(1000 + HOST_CLOCK_OFFSET_WINDOW_MS);
    bridge.emitEvent({
      type: 'noteon',
      note: 62,
      velocity: 80,
      channel: 1,
      hostTimeMs: 1000 + HOST_CLOCK_OFFSET_WINDOW_MS - 600,
    });
    // Within the new window, the minimum still preserves packet spacing.
    now.mockReturnValueOnce(1000 + HOST_CLOCK_OFFSET_WINDOW_MS + 500);
    bridge.emitEvent({
      type: 'noteon',
      note: 64,
      velocity: 80,
      channel: 1,
      hostTimeMs: 1000 + HOST_CLOCK_OFFSET_WINDOW_MS + 500 - 610,
    });

    expect(timestamps[0]).toBe(1000);
    expect(timestamps[1]).toBe(1000 + HOST_CLOCK_OFFSET_WINDOW_MS);
    expect(timestamps[2]).toBe(1000 + HOST_CLOCK_OFFSET_WINDOW_MS + 490);
  });

  it('resets the host clock offset when the app returns to the foreground', async () => {
    const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const listeners = new Map<string, () => void>();
    let visibilityState: DocumentVisibilityState = 'hidden';
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: {
        get visibilityState() {
          return visibilityState;
        },
        addEventListener(type: string, listener: () => void) {
          listeners.set(type, listener);
        },
      },
    });
    try {
      const { service, bridge } = setup();
      const now = vi.spyOn(performance, 'now');
      const timestamps: number[] = [];
      service.onEvent((event) => timestamps.push(event.timestamp));
      await service.connect();

      now.mockReturnValueOnce(1000);
      bridge.emitEvent({ type: 'noteon', note: 60, velocity: 80, channel: 1, hostTimeMs: 500 });
      visibilityState = 'visible';
      listeners.get('visibilitychange')?.();
      now.mockReturnValueOnce(1010);
      bridge.emitEvent({ type: 'noteon', note: 62, velocity: 80, channel: 1, hostTimeMs: 310 });

      expect(timestamps).toEqual([1000, 1010]);
    } finally {
      if (documentDescriptor) {
        Object.defineProperty(globalThis, 'document', documentDescriptor);
      } else {
        delete (globalThis as { document?: unknown }).document;
      }
    }
  });

  it('maps host-clock timestamps while preserving spacing and clamping jumps', async () => {
    const { service, bridge } = setup();
    const now = vi.spyOn(performance, 'now');
    const timestamps: number[] = [];
    service.onEvent((event) => timestamps.push(event.timestamp));
    await service.connect();

    now.mockReturnValueOnce(1000);
    bridge.emitEvent({ type: 'noteon', note: 60, velocity: 80, channel: 1, hostTimeMs: 500 });
    now.mockReturnValueOnce(1012);
    bridge.emitEvent({ type: 'noteon', note: 62, velocity: 80, channel: 1, hostTimeMs: 510 });
    // Host clock jumps far into the past: clamped to at most 5 seconds back.
    now.mockReturnValueOnce(1015);
    bridge.emitEvent({ type: 'noteon', note: 64, velocity: 80, channel: 1, hostTimeMs: 100 });
    // Host clock runs ahead: never placed in the future of arrival.
    now.mockReturnValueOnce(1016);
    bridge.emitEvent({ type: 'noteon', note: 65, velocity: 80, channel: 1, hostTimeMs: 5000 });

    expect(timestamps).toEqual([1000, 1010, 600, 1016]);
  });
});
