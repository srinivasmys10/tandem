import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { midiInputPreference } from '../src/midi/devicePreference';

interface RankingVector {
  name: string;
  manufacturer: string;
  expected: number;
}

const sharedVectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('./fixtures/midi-input-ranking.json', import.meta.url)), 'utf8'),
) as RankingVector[];

const device = (name: string, manufacturer = '') => ({ name, manufacturer });

describe('MIDI input preference', () => {
  it('matches the shared ranking vectors used by the Swift CoreMIDI plugin', () => {
    for (const vector of sharedVectors) {
      expect(
        midiInputPreference({ name: vector.name, manufacturer: vector.manufacturer }),
        `${vector.manufacturer} / ${vector.name}`,
      ).toBe(vector.expected);
    }
  });

  it('ranks piano names and known digital-piano brands above unknown ports', () => {
    // Representative port names from well-known digital-piano lines.
    expect(midiInputPreference(device('Digital Piano-1', 'Yamaha'))).toBe(2);
    expect(midiInputPreference(device('USB-MIDI', 'Kawai'))).toBe(2);
    expect(midiInputPreference(device('CASIO USB-MIDI'))).toBe(2);
    expect(midiInputPreference(device('FP-30X', 'Roland'))).toBe(1);
    expect(midiInputPreference(device('B2 MIDI', 'KORG'))).toBe(1);
    expect(midiInputPreference(device('Nord Stage 3', 'Clavia'))).toBe(1);
    expect(midiInputPreference(device('Keystation 88'))).toBe(0);
  });

  it('keeps virtual loopback ports below real hardware', () => {
    expect(midiInputPreference(device('IAC Driver Bus 1'))).toBe(-1);
    expect(midiInputPreference(device('loopMIDI Port'))).toBe(-1);

    const withAudioInterface = [
      { ...device('IAC Driver Bus 1'), id: 'virtual', connected: true },
      { ...device('FP-30X', 'Roland'), id: 'piano', connected: true },
      { ...device('Digital Piano-1', 'Yamaha'), id: 'digital-piano', connected: true },
    ];
    const ranked = [...withAudioInterface].sort(
      (a, b) => midiInputPreference(b) - midiInputPreference(a),
    );
    expect(ranked.map((input) => input.id)).toEqual(['digital-piano', 'piano', 'virtual']);

    const unknownModel = [
      { ...device('IAC Driver Bus 1'), id: 'virtual', connected: true },
      { ...device('Keystation 88'), id: 'unknown', connected: true },
    ];
    const picked = [...unknownModel].sort(
      (a, b) => midiInputPreference(b) - midiInputPreference(a),
    )[0];
    expect(picked.id).toBe('unknown');
  });
});
