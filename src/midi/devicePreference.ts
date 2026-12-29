import type { MidiDeviceInfo } from './types';

/**
 * Ranks a MIDI input for automatic selection when several are connected.
 *
 * Digital-piano brands and piano/keyboard names rank highest, virtual loopback
 * ports rank lowest, and everything else is equal (enumeration order breaks
 * ties). This is only a default: the MIDI input picker still lets the player
 * choose any connected port, including one that reports only a model name.
 */

const PIANO_KEYWORDS = /\b(piano|keyboard|keys|usb[-\s]?midi|klavier|clavier)\b/i;
const PIANO_BRANDS =
  /\b(yamaha|roland|kawai|casio|korg|nord|clavia|dexibell|kurzweil|alesis|studiologic|numa|donner|gewa|dynatone|medeli|ringway|williams)\b/i;
const VIRTUAL_PORTS =
  /\b(iac\s+driver|iac\s+bus|loopmidi|loopbe|midi\s+through|microsoft\s+gs|wavetable|virtual)\b/i;

export function midiInputPreference(
  device: Pick<MidiDeviceInfo, 'name' | 'manufacturer'>,
): number {
  const text = `${device.manufacturer} ${device.name}`;
  if (VIRTUAL_PORTS.test(text)) return -1;
  if (PIANO_KEYWORDS.test(text)) return 2;
  if (PIANO_BRANDS.test(text)) return 1;
  return 0;
}
