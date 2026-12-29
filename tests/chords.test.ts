import { describe, expect, it } from 'vitest';
import { chordName, identifyChord } from '../src/music/chords';

describe('identifyChord', () => {
  it('names triads in root position and all inversions', () => {
    expect(chordName([60, 64, 67])).toBe('C');
    expect(chordName([64, 67, 72])).toBe('C/E');
    expect(chordName([67, 72, 76])).toBe('C/G');
    expect(chordName([57, 60, 64])).toBe('Am');
    expect(chordName([60, 64, 69])).toBe('Am/C');
    expect(chordName([62, 66, 69])).toBe('D');
    expect(chordName([63, 67, 70])).toBe('E♭');
  });

  it('names common seventh, sixth and altered chords', () => {
    expect(chordName([60, 64, 67, 71])).toBe('Cmaj7');
    expect(chordName([62, 65, 69, 72])).toBe('Dm7');
    expect(chordName([60, 64, 67, 70])).toBe('C7');
    expect(chordName([60, 63, 67, 70])).toBe('Cm7');
    expect(chordName([60, 64, 67, 69])).toBe('C6');
    expect(chordName([57, 60, 64, 67])).toBe('Am7');
    expect(chordName([59, 62, 65, 69])).toBe('Bm7♭5');
    expect(chordName([60, 63, 66, 69])).toBe('Cdim7');
    expect(chordName([60, 64, 68])).toBe('Caug');
    expect(chordName([60, 62, 67])).toBe('Csus2');
    expect(chordName([60, 65, 67])).toBe('Csus4');
    expect(chordName([60, 62, 64, 67])).toBe('Cadd9');
    expect(chordName([60, 62, 64, 67, 70])).toBe('C9');
    expect(chordName([60, 65, 67, 70])).toBe('C7sus4');
  });

  it('collapses duplicate octaves and picks the bass for ambiguous sets', () => {
    expect(chordName([48, 60, 64, 67, 72])).toBe('C');
    expect(chordName([60, 64, 67, 69])).toBe('C6');
    expect(chordName([57, 60, 64, 67])).toBe('Am7');
    const match = identifyChord([52, 60, 64, 67]);
    expect(match).toMatchObject({ root: 0, quality: '', bass: 4, pitchClasses: [0, 4, 7] });
    expect(match?.pitchClasses).toEqual([0, 4, 7]);
  });

  it('handles two-note sets, power chords and non-chords', () => {
    expect(chordName([60, 67])).toBe('C5');
    expect(chordName([60, 64])).toBe('C–E M3');
    expect(chordName([60, 61])).toBe('C–D♭ m2');
    expect(chordName([60, 66])).toBeNull();
    expect(chordName([60])).toBeNull();
    expect(chordName([60, 72])).toBeNull();
    expect(chordName([])).toBeNull();
    expect(chordName([60, 61, 62])).toBeNull();
  });
});
