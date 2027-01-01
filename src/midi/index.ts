import { isNativeIos } from '../platform';
import type { MidiInputService } from './types';
import { CoreMidiInputService } from './coreMidi';
import { WebMidiInputService } from './webMidi';

export type {
  MidiDeviceInfo,
  MidiEvent,
  MidiInputService,
  MidiPhase,
  MidiSnapshot,
} from './types';
export { CoreMidiInputService, normalizeNativeEvent } from './coreMidi';
export { PERCUSSION_CHANNEL, isPercussionChannel } from './types';
export type { CoreMidiDevicesPayload, CoreMidiNativeBridge, CoreMidiNativeEvent } from './coreMidi';
export { WebMidiInputService } from './webMidi';

let sharedService: MidiInputService | null = null;

/**
 * Single place that decides which platform adapter backs MIDI input:
 * CoreMIDI inside the Capacitor iPad wrapper, Web MIDI in every browser.
 * Nothing else in the app knows the difference.
 */
export function getMidiInput(): MidiInputService {
  sharedService ??= isNativeIos() ? new CoreMidiInputService() : new WebMidiInputService();
  return sharedService;
}
