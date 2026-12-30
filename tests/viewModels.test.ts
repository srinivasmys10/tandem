import { describe, expect, it } from 'vitest';
import {
  formatBpm,
  passNote,
  phaseLabelFor,
  snapScale,
  startAriaFor,
  startLabelFor,
} from '../src/components/playerDisplay';
import {
  DENOMINATORS,
  NUMERATORS,
  importSaveError,
  isValidTimeSignature,
  optionsWithCurrent,
} from '../src/components/importDialogModel';
import type { PassSummary } from '../src/practice/types';

function samplePass(overall = 92): PassSummary {
  return {
    pass: 1,
    overall,
    left: 90,
    right: null,
    expected: { left: 1, right: 1 },
    hits: { left: 1, right: 0 },
    strays: { left: 0, right: 0, none: 0 },
    perfect: 1,
    good: 0,
    missed: 1,
    bars: [],
    clean: overall >= 90,
  };
}

describe('player display helpers', () => {
  it('snaps and clamps tempo scale to the supported range', () => {
    expect(snapScale(0.734)).toBe(0.73);
    expect(snapScale(0.1)).toBe(0.4);
    expect(snapScale(3)).toBe(1);
  });

  it('formats bpm and pass notes compactly', () => {
    expect(formatBpm(72)).toBe('72');
    expect(formatBpm(72.04)).toBe('72');
    expect(formatBpm(72.5)).toBe('72.5');
    expect(passNote(samplePass(92))).toBe('Overall 92%, left 90%, right not played');
  });

  it('labels practise phases and pause consistently', () => {
    const base = {
      paused: false,
      running: true,
      phase: 'playing' as const,
      reading: false,
      mode: 'wait' as const,
      activeGroup: 1,
      groupCount: 4,
      pass: 2,
      countInBeat: 1,
      countInBeats: 4,
      lastPass: null,
      runClean: false,
    };
    expect(phaseLabelFor({ ...base, paused: true })).toBe('Paused');
    expect(phaseLabelFor(base)).toBe('Pass 2 · play the highlighted keys');
    expect(phaseLabelFor({ ...base, mode: 'step' })).toBe('Step 2 of 4 · use ← and →');
    expect(phaseLabelFor({ ...base, reading: true })).toBe(
      'One-pass reading · keep with the beat',
    );
    expect(phaseLabelFor({ ...base, phase: 'countin', countInBeat: 2, countInBeats: 4 })).toBe(
      'Count-in · 3 of 4',
    );
    expect(phaseLabelFor({ ...base, phase: 'complete', runClean: true })).toBe(
      'Pass complete · clean',
    );
  });

  it('picks start and aria labels for each mode', () => {
    expect(startLabelFor({ running: true, reading: false, phase: 'playing', mode: 'timed' })).toBe(
      'Stop',
    );
    expect(startLabelFor({ running: false, reading: true, phase: 'complete', mode: 'timed' })).toBe(
      'Read again',
    );
    expect(startLabelFor({ running: false, reading: false, phase: 'idle', mode: 'step' })).toBe(
      'Start step-through',
    );
    expect(startAriaFor({ running: false, reading: false, phase: 'complete', mode: 'wait' })).toBe(
      'Play the exercise again',
    );
  });
});

describe('import dialog model', () => {
  it('keeps a custom current value available in the option list', () => {
    expect(optionsWithCurrent(NUMERATORS, 5)).toEqual(NUMERATORS);
    expect(optionsWithCurrent(NUMERATORS, 13)).toEqual([...NUMERATORS, 13]);
    expect(optionsWithCurrent(DENOMINATORS, 3)).toEqual([2, 3, 4, 8, 16]);
  });

  it('validates time signatures and prioritises the right save error', () => {
    expect(isValidTimeSignature(4, 4)).toBe(true);
    expect(isValidTimeSignature(0, 4)).toBe(false);
    expect(isValidTimeSignature(4, 1.5)).toBe(false);
    expect(importSaveError({
      saveError: 'Disk full',
      titleValid: false,
      keyValid: false,
      tempoValid: false,
      timeSignatureValid: false,
    })).toBe('Disk full');
    expect(importSaveError({
      saveError: '',
      titleValid: true,
      keyValid: true,
      tempoValid: false,
      timeSignatureValid: true,
    })).toBe('Enter a tempo between 30 and 208 BPM.');
    expect(importSaveError({
      saveError: '',
      titleValid: true,
      keyValid: true,
      tempoValid: true,
      timeSignatureValid: true,
    })).toBeNull();
  });
});
