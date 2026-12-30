import { recordErrorCategory } from '../lib/errorLog';
import { midiInputPreference } from './devicePreference';
import type {
  MidiDeviceInfo,
  MidiEvent,
  MidiInputService,
  MidiPhase,
  MidiSnapshot,
} from './types';

const REQUESTING: MidiSnapshot = {
  phase: 'requesting',
  inputs: [],
  activeInputId: null,
  error: null,
};

function friendlyName(port: MIDIInput): string {
  const raw = port.name?.trim() || port.manufacturer?.trim() || 'MIDI input';
  return raw.replace(/\s+/g, ' ');
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'Chrome could not open MIDI access.';
}

/**
 * Web MIDI implementation of MidiInputService.
 *
 * - Opens every input port so Chrome surfaces the site permission promptly.
 * - Automatically picks a piano-named or piano-branded input when there is a
 *   choice, keeping virtual loopback ports out of the way.
 * - Listens for MIDIStateChange so unplugging and replugging recovers by itself.
 */
export class WebMidiInputService implements MidiInputService {
  private snapshot: MidiSnapshot = REQUESTING;
  private readonly listeners = new Set<() => void>();
  private readonly eventHandlers = new Set<(event: MidiEvent) => void>();

  private access: MIDIAccess | null = null;
  private connectPromise: Promise<void> | null = null;
  private activeId: string | null = null;
  private manualId: string | null = null;

  getSnapshot = (): MidiSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  onEvent = (handler: (event: MidiEvent) => void): (() => void) => {
    this.eventHandlers.add(handler);
    return () => this.eventHandlers.delete(handler);
  };

  connect = (): Promise<void> => {
    if (this.access) {
      this.syncInputs();
      return Promise.resolve();
    }
    if (this.connectPromise) return this.connectPromise;

    if (typeof navigator === 'undefined' || typeof navigator.requestMIDIAccess !== 'function') {
      this.publish({ phase: 'unsupported', inputs: [], activeInputId: null, error: null });
      return Promise.resolve();
    }

    this.publish({ ...this.snapshot, phase: 'requesting', error: null });

    this.connectPromise = this.requestAccess().finally(() => {
      this.connectPromise = null;
    });
    return this.connectPromise;
  };

  selectInput = (inputId: string): void => {
    if (!this.access) return;
    const inputs = this.collectInputs();
    if (!inputs.some((input) => input.id === inputId && input.connected)) return;
    this.manualId = inputId;
    this.syncInputs();
  };

  private async requestAccess(): Promise<void> {
    try {
      const access = await navigator.requestMIDIAccess({ sysex: false });
      this.access = access;
      access.addEventListener('statechange', this.handleStateChange);
      this.syncInputs();
    } catch (error) {
      recordErrorCategory('midi');
      this.access = null;
      const name = error instanceof DOMException ? error.name : '';
      const message = describeError(error);
      const denied =
        name === 'SecurityError' ||
        name === 'NotAllowedError' ||
        /permission|denied|not allowed/i.test(message);
      this.publish({
        phase: denied ? 'denied' : 'error',
        inputs: [],
        activeInputId: null,
        error: message,
      });
    }
  }

  private handleStateChange = (): void => {
    this.syncInputs();
  };

  private collectInputs(): MidiDeviceInfo[] {
    if (!this.access) return [];
    const devices: MidiDeviceInfo[] = [];
    for (const port of this.access.inputs.values()) {
      devices.push({
        id: port.id,
        name: friendlyName(port),
        manufacturer: port.manufacturer?.trim() ?? '',
        connected: port.state === 'connected',
      });
    }
    return devices;
  }

  private syncInputs(): void {
    const access = this.access;
    if (!access) return;

    const inputs = this.collectInputs();
    const connected = inputs.filter((input) => input.connected);

    let nextActive: string | null = null;
    // A manual choice wins whenever it is present again, even if an automatic
    // fallback took over while it was unplugged.
    if (this.manualId && connected.some((input) => input.id === this.manualId)) {
      nextActive = this.manualId;
    } else if (this.activeId && connected.some((input) => input.id === this.activeId)) {
      nextActive = this.activeId;
    } else if (connected.length > 0) {
      const byPreference = [...connected].sort(
        (a, b) => midiInputPreference(b) - midiInputPreference(a),
      );
      nextActive = byPreference[0].id;
    }

    this.activeId = nextActive;

    for (const port of access.inputs.values()) {
      const connectedPort = port.state === 'connected';
      const shouldListen = port.id === nextActive && connectedPort;
      try {
        // Only the active port forwards messages, but every connected port is
        // opened so Chrome surfaces the MIDI permission and port state promptly.
        port.onmidimessage = shouldListen ? this.handleMidiMessage : null;
        if (connectedPort && port.connection !== 'open') {
          void port.open().catch(() => undefined);
        }
      } catch {
        // A port can disappear between the state change and this loop. The next
        // statechange event will reconcile everything.
      }
    }

    const phase: MidiPhase = nextActive ? 'connected' : 'no-device';
    this.publish({
      phase,
      inputs,
      activeInputId: nextActive,
      error: null,
    });
  }

  private handleMidiMessage = (event: MIDIMessageEvent): void => {
    const data = event.data;
    if (!data || data.length < 2) return;

    const status = data[0];
    const kind = status & 0xf0;
    const channel = (status & 0x0f) + 1;
    const timestamp = Number.isFinite(event.timeStamp) ? event.timeStamp : performance.now();
    let midiEvent: MidiEvent | null = null;

    if (kind === 0x90 && data.length >= 3) {
      const note = data[1];
      const velocity = data[2];
      // Note On with zero velocity is the common Note Off shorthand.
      midiEvent =
        velocity > 0
          ? { type: 'noteon', note, velocity, channel, timestamp }
          : { type: 'noteoff', note, velocity: 0, channel, timestamp };
    } else if (kind === 0x80 && data.length >= 3) {
      midiEvent = {
        type: 'noteoff',
        note: data[1],
        velocity: data[2],
        channel,
        timestamp,
      };
    } else if (kind === 0xb0 && data.length >= 3) {
      midiEvent = {
        type: 'controlchange',
        controller: data[1],
        value: data[2],
        channel,
        timestamp,
      };
    }

    if (!midiEvent) return;

    for (const handler of Array.from(this.eventHandlers)) {
      try {
        handler(midiEvent);
      } catch (error) {
        recordErrorCategory('midi');
        console.error('MIDI event handler failed', error);
      }
    }
  };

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
