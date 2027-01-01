import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebMidiInputService } from '../src/midi/webMidi';
import { PERCUSSION_CHANNEL, isPercussionChannel } from '../src/midi/types';
import type { MidiEvent } from '../src/midi/types';
import { clearErrorCategoryLog, errorCategoryLog } from '../src/lib/errorLog';

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

class FakeInput {
  id: string;
  name: string;
  manufacturer: string;
  state: 'connected' | 'disconnected';
  connection: 'closed' | 'open' | 'pending' = 'closed';
  onmidimessage: ((event: MIDIMessageEvent) => void) | null = null;
  openCalls = 0;
  openError: Error | null = null;

  constructor(id: string, name: string, manufacturer = '') {
    this.id = id;
    this.name = name;
    this.manufacturer = manufacturer;
    this.state = 'connected';
  }

  async open(): Promise<void> {
    this.openCalls += 1;
    if (this.openError) throw this.openError;
    this.connection = 'open';
  }

  receive(data: number[], timeStamp = 100): void {
    this.onmidimessage?.({
      data: new Uint8Array(data),
      timeStamp,
    } as MIDIMessageEvent);
  }
}

class FakeAccess extends EventTarget {
  inputs = new Map<string, FakeInput>();

  constructor(inputs: FakeInput[] = []) {
    super();
    for (const input of inputs) this.inputs.set(input.id, input);
  }

  stateChange(): void {
    this.dispatchEvent(new Event('statechange'));
  }
}

function installNavigator(value: Record<string, unknown>): void {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    writable: true,
    value,
  });
}

function installMidiAccess(access: FakeAccess): void {
  installNavigator({
    requestMIDIAccess: vi.fn(async () => access),
  });
}

beforeEach(() => {
  clearErrorCategoryLog();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
  else delete (globalThis as { navigator?: unknown }).navigator;
});

describe('percussion channel filter', () => {
  it('identifies channel 10 only as percussion', () => {
    expect(PERCUSSION_CHANNEL).toBe(10);
    expect(isPercussionChannel(10)).toBe(true);
    for (const channel of [1, 2, 9, 11, 16]) expect(isPercussionChannel(channel)).toBe(false);
  });
});

describe('WebMidiInputService connection lifecycle', () => {
  it('reports unsupported when Web MIDI is missing', async () => {
    installNavigator({});
    const service = new WebMidiInputService();
    await service.connect();
    expect(service.getSnapshot()).toEqual({
      phase: 'unsupported',
      inputs: [],
      activeInputId: null,
      error: null,
    });
  });

  it('reports permission denial and records the midi category', async () => {
    installNavigator({
      requestMIDIAccess: vi.fn(async () => {
        throw new DOMException('Permission denied', 'SecurityError');
      }),
    });
    const service = new WebMidiInputService();
    await service.connect();
    expect(service.getSnapshot()).toMatchObject({
      phase: 'denied',
      inputs: [],
      activeInputId: null,
      error: 'Permission denied',
    });
    expect(errorCategoryLog().map((entry) => entry.category)).toContain('midi');
  });

  it('reports a non-permission failure as phase error', async () => {
    installNavigator({
      requestMIDIAccess: vi.fn(async () => {
        throw new Error('MIDI subsystem unavailable');
      }),
    });
    const service = new WebMidiInputService();
    await service.connect();
    expect(service.getSnapshot()).toMatchObject({
      phase: 'error',
      error: 'MIDI subsystem unavailable',
    });
  });

  it('opens connected ports and prefers a piano-named device', async () => {
    const loopback = new FakeInput('iac', 'IAC Driver Bus 1', 'Apple');
    const generic = new FakeInput('pad', 'Pad Controller');
    const piano = new FakeInput('piano', '  Yamaha   Digital Piano ', 'Yamaha');
    const access = new FakeAccess([loopback, generic, piano]);
    const request = vi.fn(async () => access);
    installNavigator({ requestMIDIAccess: request });

    const service = new WebMidiInputService();
    expect(service.getSnapshot().phase).toBe('requesting');
    const notifications: string[] = [];
    service.subscribe(() => notifications.push(service.getSnapshot().phase));
    await service.connect();

    expect(request).toHaveBeenCalledWith({ sysex: false });
    expect(service.getSnapshot()).toEqual({
      phase: 'connected',
      activeInputId: 'piano',
      error: null,
      inputs: [
        { id: 'iac', name: 'IAC Driver Bus 1', manufacturer: 'Apple', connected: true },
        { id: 'pad', name: 'Pad Controller', manufacturer: '', connected: true },
        { id: 'piano', name: 'Yamaha Digital Piano', manufacturer: 'Yamaha', connected: true },
      ],
    });
    expect(notifications).toEqual(['connected']);
    for (const input of [loopback, generic, piano]) expect(input.openCalls).toBe(1);
    expect(piano.onmidimessage).not.toBeNull();
    expect(generic.onmidimessage).toBeNull();
    expect(loopback.onmidimessage).toBeNull();
  });

  it('handles unplugging, replugging and manual input selection', async () => {
    const piano = new FakeInput('piano', 'Digital Piano');
    const keys = new FakeInput('keys', 'Keys');
    const access = new FakeAccess([piano, keys]);
    installMidiAccess(access);
    const service = new WebMidiInputService();
    await service.connect();
    expect(service.getSnapshot().activeInputId).toBe('piano');

    service.selectInput('keys');
    expect(service.getSnapshot().activeInputId).toBe('keys');
    expect(keys.onmidimessage).not.toBeNull();
    expect(piano.onmidimessage).toBeNull();

    // Unknown or disconnected ids are ignored.
    service.selectInput('missing');
    expect(service.getSnapshot().activeInputId).toBe('keys');

    // Unplugging the manual choice falls back, and replugging restores it.
    keys.state = 'disconnected';
    access.stateChange();
    expect(service.getSnapshot().activeInputId).toBe('piano');
    expect(keys.onmidimessage).toBeNull();
    keys.state = 'connected';
    access.stateChange();
    expect(service.getSnapshot().activeInputId).toBe('keys');

    // Disconnecting everything reports no-device and clears handlers.
    piano.state = 'disconnected';
    keys.state = 'disconnected';
    access.stateChange();
    expect(service.getSnapshot()).toMatchObject({
      phase: 'no-device',
      activeInputId: null,
    });
    expect(piano.onmidimessage).toBeNull();
    expect(keys.onmidimessage).toBeNull();
  });

  it('normalises note, zero-velocity note-on, note-off and control-change messages', async () => {
    const piano = new FakeInput('piano', 'Digital Piano');
    const access = new FakeAccess([piano]);
    installMidiAccess(access);
    const service = new WebMidiInputService();
    const events: MidiEvent[] = [];
    service.onEvent((event) => events.push(event));
    await service.connect();

    piano.receive([0x90, 60, 100], 10);
    piano.receive([0x93, 62, 0], 20);
    piano.receive([0x82, 64, 40], 30);
    piano.receive([0xb0, 64, 127], 40);
    piano.receive([0xf8], 50);
    piano.receive([0x90, 60], 60);
    piano.receive([0x90, 60, 90], Number.NaN);

    expect(events).toHaveLength(5);
    expect(events[0]).toEqual({
      type: 'noteon',
      note: 60,
      velocity: 100,
      channel: 1,
      timestamp: 10,
    });
    expect(events[1]).toEqual({
      type: 'noteoff',
      note: 62,
      velocity: 0,
      channel: 4,
      timestamp: 20,
    });
    expect(events[2]).toEqual({
      type: 'noteoff',
      note: 64,
      velocity: 40,
      channel: 3,
      timestamp: 30,
    });
    expect(events[3]).toEqual({
      type: 'controlchange',
      controller: 64,
      value: 127,
      channel: 1,
      timestamp: 40,
    });
    expect(events[4]).toMatchObject({
      type: 'noteon',
      note: 60,
      velocity: 90,
      channel: 1,
    });
    expect(Number.isFinite(events[4].timestamp)).toBe(true);
  });

  it('isolates event handler failures and records the midi category', async () => {
    const piano = new FakeInput('piano', 'Digital Piano');
    const access = new FakeAccess([piano]);
    installMidiAccess(access);
    const service = new WebMidiInputService();
    const received: number[] = [];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    service.onEvent(() => {
      throw new Error('handler crashed');
    });
    service.onEvent((event) => {
      if (event.type === 'noteon' || event.type === 'noteoff') received.push(event.note);
    });
    await service.connect();

    piano.receive([0x90, 60, 100], 1);
    expect(received).toEqual([60]);
    expect(errorCategoryLog().map((entry) => entry.category)).toContain('midi');
    expect(errorSpy).toHaveBeenCalled();
  });

  it('handles rejected port opens without breaking other ports', async () => {
    const broken = new FakeInput('piano', 'Piano');
    broken.openError = new Error('port busy');
    const keys = new FakeInput('keys', 'Keys');
    const access = new FakeAccess([broken, keys]);
    installMidiAccess(access);
    const service = new WebMidiInputService();
    await service.connect();
    expect(broken.openCalls).toBe(1);
    expect(keys.openCalls).toBe(1);
    expect(service.getSnapshot().activeInputId).toBe('piano');
  });

  it('reuses the in-flight connect promise and rescans on later connect calls', async () => {
    let resolveAccess!: (value: FakeAccess) => void;
    const accessPromise = new Promise<FakeAccess>((resolve) => {
      resolveAccess = resolve;
    });
    const request = vi.fn(() => accessPromise);
    installNavigator({ requestMIDIAccess: request });

    const service = new WebMidiInputService();
    const first = service.connect();
    const second = service.connect();
    expect(request).toHaveBeenCalledTimes(1);
    const piano = new FakeInput('piano', 'Piano');
    const access = new FakeAccess([piano]);
    resolveAccess(access);
    await Promise.all([first, second]);
    expect(service.getSnapshot().phase).toBe('connected');

    await service.connect();
    expect(request).toHaveBeenCalledTimes(1);
    expect(piano.openCalls).toBe(1);
    expect(service.getSnapshot().activeInputId).toBe('piano');
  });
});
