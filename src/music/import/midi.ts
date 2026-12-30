import {
  MAX_MIDI_NOTES,
  MIDI_NOTE_LIMIT_MESSAGE,
  checkImportDeadline,
  type ImportParseOptions,
} from './limits';
import { keyFromFifths } from './musicxml';
import type { ParsedScore, RawImportNote } from './model';

/**
 * A small Standard MIDI File reader: formats 0 and 1, running status,
 * tempo / time-signature / key-signature meta events, note on/off.
 * Percussion (MIDI channel 10, zero-based 9), controllers, sustain pedal,
 * program changes and pitch bends are ignored.
 */

interface MidiEvent {
  tick: number;
  order: number;
  kind: 'noteOn' | 'noteOff' | 'tempo' | 'timeSignature' | 'keySignature' | 'trackName';
  channel?: number;
  note?: number;
  velocity?: number;
  tempo?: number;
  timeSignature?: [number, number];
  keySignature?: { fifths: number; minor: boolean };
  text?: string;
}

function readUint16(bytes: Uint8Array, pos: number): number {
  return (bytes[pos] << 8) | bytes[pos + 1];
}

function readUint32(bytes: Uint8Array, pos: number): number {
  return (
    ((bytes[pos] << 24) | (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3]) >>> 0
  );
}

function readVarLen(
  bytes: Uint8Array,
  start: number,
  end = bytes.length,
): { value: number; next: number } {
  let value = 0;
  let pos = start;
  for (let i = 0; i < 4; i += 1) {
    if (pos >= end) throw new Error('That MIDI file is truncated.');
    const byte = bytes[pos];
    pos += 1;
    value = (value << 7) | (byte & 0x7f);
    if ((byte & 0x80) === 0) return { value, next: pos };
  }
  throw new Error('That MIDI file has a damaged variable-length value.');
}

function decodeText(bytes: Uint8Array, start: number, length: number, end = bytes.length): string {
  let text = '';
  for (let i = 0; i < length && start + i < end; i += 1) {
    text += String.fromCharCode(bytes[start + i]);
  }
  return text.replace(/\0/g, '').trim();
}

function parseTrack(
  bytes: Uint8Array,
  start: number,
  length: number,
  trackIndex: number,
  noteCounter: { count: number },
  options?: ImportParseOptions,
): MidiEvent[] {
  const end = Math.min(bytes.length, start + length);
  const events: MidiEvent[] = [];
  let pos = start;
  let tick = 0;
  let runningStatus = 0;
  let order = 0;

  while (pos < end) {
    checkImportDeadline(options);
    const delta = readVarLen(bytes, pos, end);
    tick += delta.value;
    pos = delta.next;
    if (pos >= end) break;

    let status = bytes[pos];
    if (status >= 0x80) {
      pos += 1;
      if (status < 0xf0) runningStatus = status;
    } else {
      if (runningStatus === 0) {
        throw new Error('That MIDI file uses running status without a previous status byte.');
      }
      status = runningStatus;
    }

    // Meta events.
    if (status === 0xff) {
      if (pos >= end) throw new Error('That MIDI file is truncated.');
      const type = bytes[pos];
      pos += 1;
      const len = readVarLen(bytes, pos, end);
      const dataStart = len.next;
      if (dataStart + len.value > end) throw new Error('That MIDI file is truncated.');
      pos = dataStart + len.value;

      if (type === 0x51 && len.value >= 3) {
        const micros =
          (bytes[dataStart] << 16) | (bytes[dataStart + 1] << 8) | bytes[dataStart + 2];
        if (micros > 0) events.push({ tick, order: order++, kind: 'tempo', tempo: 60_000_000 / micros });
      } else if (type === 0x58 && len.value >= 2) {
        const numerator = bytes[dataStart];
        const denominatorExponent = bytes[dataStart + 1];
        const denominator = 2 ** denominatorExponent;
        // Keep signatures in the same practical range the preview and exercise
        // model support (1–32 beats over 2–32); odd values fall back to 4/4.
        if (
          numerator >= 1 &&
          numerator <= 32 &&
          denominatorExponent >= 1 &&
          denominatorExponent <= 5
        ) {
          events.push({
            tick,
            order: order++,
            kind: 'timeSignature',
            timeSignature: [numerator, denominator],
          });
        }
      } else if (type === 0x59 && len.value >= 2) {
        const rawFifths = bytes[dataStart];
        const fifths = rawFifths > 127 ? rawFifths - 256 : rawFifths;
        events.push({
          tick,
          order: order++,
          kind: 'keySignature',
          keySignature: { fifths, minor: bytes[dataStart + 1] === 1 },
        });
      } else if (type === 0x03 && trackIndex === 0) {
        const text = decodeText(bytes, dataStart, len.value, end);
        if (text) events.push({ tick, order: order++, kind: 'trackName', text });
      }
      continue;
    }

    // SysEx events: skip payload.
    if (status === 0xf0 || status === 0xf7) {
      const len = readVarLen(bytes, pos, end);
      if (len.next + len.value > end) throw new Error('That MIDI file is truncated.');
      pos = len.next + len.value;
      continue;
    }

    const type = status & 0xf0;
    const channel = status & 0x0f;
    const dataBytes = type === 0xc0 || type === 0xd0 ? 1 : 2;
    if (pos + dataBytes > end) throw new Error('That MIDI file is truncated.');
    const data1 = bytes[pos];
    const data2 = dataBytes === 2 ? bytes[pos + 1] : 0;
    pos += dataBytes;

    if (type === 0x90 && data2 > 0) {
      if (channel !== 9) {
        noteCounter.count += 1;
        if (noteCounter.count > MAX_MIDI_NOTES) throw new Error(MIDI_NOTE_LIMIT_MESSAGE);
      }
      events.push({ tick, order: order++, kind: 'noteOn', channel, note: data1, velocity: data2 });
    } else if (type === 0x80 || (type === 0x90 && data2 === 0)) {
      events.push({ tick, order: order++, kind: 'noteOff', channel, note: data1 });
    }
    // Every other channel message (CC, sustain, program change, aftertouch,
    // pitch bend) is consumed above and deliberately ignored.
  }

  return events;
}

function baseName(fileName: string): string {
  const file = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
  return file || 'Imported MIDI';
}

/** Parses a Standard MIDI File into the shared raw score model. */
export function parseMidi(
  bytes: Uint8Array,
  fileName = 'score.mid',
  options?: ImportParseOptions,
): ParsedScore {
  checkImportDeadline(options);
  if (bytes.length < 14) throw new Error('That file is too small to be a MIDI file.');
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'MThd') throw new Error('That file isn’t a Standard MIDI File.');

  const headerLength = readUint32(bytes, 4);
  if (headerLength < 6 || 8 + headerLength > bytes.length) {
    throw new Error('That MIDI file has a damaged header.');
  }
  const format = readUint16(bytes, 8);
  const trackCount = readUint16(bytes, 10);
  const division = readUint16(bytes, 12);
  if (format !== 0 && format !== 1) {
    throw new Error('Only MIDI format 0 and format 1 files are supported.');
  }
  if (division & 0x8000) {
    throw new Error('SMPTE-timed MIDI files aren’t supported.');
  }
  if (division === 0) throw new Error('That MIDI file has no ticks-per-beat resolution.');
  const ticksPerBeat = division;

  const trackEvents: MidiEvent[][] = [];
  const noteCounter = { count: 0 };
  let pos = 8 + headerLength;
  while (pos + 8 <= bytes.length && trackEvents.length < trackCount) {
    checkImportDeadline(options);
    const chunkType = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const chunkLength = readUint32(bytes, pos + 4);
    const dataStart = pos + 8;
    if (dataStart + chunkLength > bytes.length) {
      throw new Error('That MIDI file is truncated in the middle of a track.');
    }
    if (chunkType === 'MTrk') {
      trackEvents.push(
        parseTrack(bytes, dataStart, chunkLength, trackEvents.length, noteCounter, options),
      );
    }
    pos = dataStart + chunkLength;
  }
  if (trackEvents.length === 0) throw new Error('That MIDI file has no tracks.');

  const allEvents = trackEvents.flat().sort((a, b) => a.tick - b.tick || a.order - b.order);

  const tempoEvent = allEvents.find((event) => event.kind === 'tempo');
  const timeEvent = allEvents.find((event) => event.kind === 'timeSignature');
  const keyEvent = allEvents.find((event) => event.kind === 'keySignature');
  const nameEvent = allEvents.find((event) => event.kind === 'trackName');

  const notes: RawImportNote[] = [];
  let ignoredPercussion = 0;
  // Each queue has a head index instead of shift() so overlapping notes are
  // matched in O(1) per event rather than re-indexing the whole queue.
  const open = new Map<string, { starts: number[]; head: number }>();

  const closeNote = (channel: number, note: number, tick: number) => {
    if (channel === 9) return; // MIDI channel 10: percussion.
    const key = `${channel}:${note}`;
    const queue = open.get(key);
    if (!queue || queue.head >= queue.starts.length) return;
    const startTick = queue.starts[queue.head];
    queue.head += 1;
    if (queue.head >= queue.starts.length) open.delete(key);
    if (tick <= startTick) return;
    notes.push({
      midi: note,
      beat: startTick / ticksPerBeat,
      duration: (tick - startTick) / ticksPerBeat,
      staff: 1,
    });
  };

  let maxTick = 0;
  for (const event of allEvents) {
    checkImportDeadline(options);
    if (event.tick > maxTick) maxTick = event.tick;
    if (event.kind === 'noteOn' && event.channel !== undefined && event.note !== undefined) {
      if (event.channel === 9) {
        ignoredPercussion += 1;
        continue;
      }
      const key = `${event.channel}:${event.note}`;
      const queue = open.get(key);
      if (queue) queue.starts.push(event.tick);
      else open.set(key, { starts: [event.tick], head: 0 });
    } else if (event.kind === 'noteOff' && event.channel !== undefined && event.note !== undefined) {
      closeNote(event.channel, event.note, event.tick);
    }
  }
  // Notes left hanging at the end of the file stop at the last event.
  for (const [key, queue] of open) {
    const note = Number(key.split(':')[1]);
    for (let index = queue.head; index < queue.starts.length; index += 1) {
      const startTick = queue.starts[index];
      if (maxTick > startTick) {
        notes.push({
          midi: note,
          beat: startTick / ticksPerBeat,
          duration: (maxTick - startTick) / ticksPerBeat,
          staff: 1,
        });
      }
    }
    open.delete(key);
  }

  if (notes.length === 0) {
    throw new Error('This MIDI file doesn’t contain any playable notes.');
  }

  notes.sort((a, b) => a.beat - b.beat || a.midi - b.midi);

  const warnings: string[] = [];
  if (ignoredPercussion > 0) {
    warnings.push('Percussion (MIDI channel 10) was ignored.');
  }

  const keySignature = keyEvent?.keySignature
    ? {
        fifths: Math.max(-7, Math.min(7, Math.round(keyEvent.keySignature.fifths))),
        mode: (keyEvent.keySignature.minor ? 'minor' : 'major') as 'major' | 'minor',
      }
    : { fifths: 0, mode: 'major' as const };
  return {
    format: 'midi',
    title: nameEvent?.text || baseName(fileName),
    key: keyFromFifths(keySignature.fifths, keySignature.mode === 'minor'),
    keySignature,
    timeSignature: timeEvent?.timeSignature ?? [4, 4],
    tempo: tempoEvent?.tempo ?? 80,
    parts: [
      {
        id: 'P1',
        name: 'Piano',
        notes,
        staffCount: 1,
      },
    ],
    suggestedPartIndex: 0,
    warnings,
  };
}
