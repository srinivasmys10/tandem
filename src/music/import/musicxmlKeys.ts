import type { KeySignature } from '../keySignature';
import { attr, firstChildNamed, firstDescendant, textOf } from './musicxmlDom';

export const SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const MAJOR_KEYS: Record<number, string> = {
  '-7': 'Cb major',
  '-6': 'Gb major',
  '-5': 'Db major',
  '-4': 'Ab major',
  '-3': 'Eb major',
  '-2': 'Bb major',
  '-1': 'F major',
  '0': 'C major',
  '1': 'G major',
  '2': 'D major',
  '3': 'A major',
  '4': 'E major',
  '5': 'B major',
  '6': 'F# major',
  '7': 'C# major',
};

const MINOR_KEYS: Record<number, string> = {
  '-7': 'Ab minor',
  '-6': 'Eb minor',
  '-5': 'Bb minor',
  '-4': 'F minor',
  '-3': 'C minor',
  '-2': 'G minor',
  '-1': 'D minor',
  '0': 'A minor',
  '1': 'E minor',
  '2': 'B minor',
  '3': 'F# minor',
  '4': 'C# minor',
  '5': 'G# minor',
  '6': 'D# minor',
  '7': 'A# minor',
};

export function keyFromFifths(fifths: number, minor: boolean): string {
  const clamped = Math.max(-7, Math.min(7, Math.round(fifths)));
  const table = minor ? MINOR_KEYS : MAJOR_KEYS;
  return table[clamped] ?? 'C major';
}

export function hasNavigationJump(words: string): boolean {
  const text = words.replace(/\s+/g, ' ').trim();
  return (
    /^(?:d\.\s*c\.|d\.\s*s\.|da capo|dal segno)(?:\s|\.|$)/i.test(text) ||
    /\bto coda\b/i.test(text) ||
    /^(?:coda|fine)$/i.test(text)
  );
}

export function soundHasJump(sound: Element): boolean {
  for (const name of ['dacapo', 'dalsegno', 'tocoda', 'fine', 'segno', 'coda']) {
    const value = attr(sound, name).trim().toLowerCase();
    if (value !== '' && value !== 'no' && value !== 'false') return true;
  }
  return false;
}

export function parseTimeSignature(timeEl: Element | undefined): [number, number] | undefined {
  if (!timeEl) return undefined;
  const beatsText = textOf(firstChildNamed(timeEl, 'beats'));
  const typeText = textOf(firstChildNamed(timeEl, 'beat-type'));
  const beats = Number.parseInt(beatsText, 10);
  const beatType = Number.parseInt(typeText, 10);
  if (!Number.isInteger(beats) || beats < 1 || beats > 32) return undefined;
  if (!Number.isInteger(beatType) || beatType < 2 || beatType > 32) return undefined;
  return [beats, beatType];
}

export function parseKey(
  keyEl: Element | undefined,
): { key: string; signature: KeySignature } | undefined {
  if (!keyEl) return undefined;
  const fifthsText = textOf(firstChildNamed(keyEl, 'fifths'));
  if (fifthsText === '') return undefined;
  const fifths = Number(fifthsText);
  if (!Number.isFinite(fifths)) return undefined;
  const modeText = textOf(firstChildNamed(keyEl, 'mode')).toLowerCase();
  const mode: KeySignature['mode'] = modeText === 'minor' ? 'minor' : 'major';
  const clamped = Math.max(-7, Math.min(7, Math.round(fifths)));
  return {
    key: keyFromFifths(clamped, mode === 'minor'),
    signature: { fifths: clamped, mode },
  };
}

const BEAT_UNITS: Record<string, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
};

export function tempoFromDirection(direction: Element): number | undefined {
  const sound = firstDescendant(direction, 'sound');
  const soundTempo = Number.parseFloat(attr(sound, 'tempo'));
  if (Number.isFinite(soundTempo) && soundTempo > 0) return soundTempo;

  const metronome = firstDescendant(direction, 'metronome');
  if (!metronome) return undefined;
  const perMinute = Number.parseFloat(textOf(firstChildNamed(metronome, 'per-minute')));
  if (!Number.isFinite(perMinute) || perMinute <= 0) return undefined;
  const unit = textOf(firstChildNamed(metronome, 'beat-unit')).toLowerCase();
  const unitValue = BEAT_UNITS[unit] ?? 1;
  const dotted = firstChildNamed(metronome, 'beat-unit-dot') !== undefined ? 1.5 : 1;
  return perMinute * unitValue * dotted;
}
