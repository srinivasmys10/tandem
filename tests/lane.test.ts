import { describe, expect, it } from 'vitest';
import {
  blackKeyLeft,
  buildLaneGeometry,
  lanePosition,
  whiteKeyLeft,
} from '../src/practice/lane';
import { KEY_BY_NOTE, KEY_LAYOUT } from '../src/music/piano';

describe('falling-note lane geometry', () => {
  it('builds a range with one white-key margin on each side', () => {
    const geometry = buildLaneGeometry(60, 72);
    expect(geometry.columns).toBe(geometry.lastWhite - geometry.firstWhite + 1);
    expect(geometry.colW).toBeCloseTo(100 / geometry.columns);
    expect(geometry.whites.length).toBeGreaterThan(geometry.blacks.length);
    expect(geometry.whites.every((key) => key.slot >= geometry.firstWhite && key.slot <= geometry.lastWhite)).toBe(true);
    expect(geometry.blacks.every((key) => key.slot > geometry.firstWhite && key.slot <= geometry.lastWhite)).toBe(true);
  });

  it('clamps to the 88-key keyboard edges', () => {
    const low = buildLaneGeometry(21, 21);
    expect(low.firstWhite).toBe(0);
    const high = buildLaneGeometry(108, 108);
    expect(high.lastWhite).toBe(geometryLastWhite());
  });

  it('positions white and black keys relative to the first column', () => {
    const geometry = buildLaneGeometry(60, 72);
    const c4 = KEY_BY_NOTE.get(60)!;
    const c4Black = KEY_BY_NOTE.get(61)!;
    const white = lanePosition(geometry, 60);
    expect(white.width).toBeCloseTo(geometry.colW);
    expect(white.left).toBeCloseTo((c4.slot - geometry.firstWhite) * geometry.colW);
    const black = lanePosition(geometry, 61);
    expect(black.left).toBeCloseTo((c4Black.slot - geometry.firstWhite - 0.5) * geometry.colW);
    expect(blackKeyLeft(geometry, KEY_LAYOUT[0])).toBeCloseTo(
      (KEY_LAYOUT[0].slot - geometry.firstWhite) * geometry.colW - geometry.colW * 0.31,
    );
    expect(whiteKeyLeft(geometry, KEY_LAYOUT[0])).toBeCloseTo(
      (KEY_LAYOUT[0].slot - geometry.firstWhite) * geometry.colW,
    );
  });

  it('rejects notes outside the keyboard', () => {
    expect(() => buildLaneGeometry(10, 60)).toThrow(/outside the 88 keys/);
    expect(() => buildLaneGeometry(60, 120)).toThrow(/outside the 88 keys/);
    const geometry = buildLaneGeometry(60, 72);
    expect(() => lanePosition(geometry, 10)).toThrow(/not on the keyboard/);
  });
});

function geometryLastWhite(): number {
  const highest = KEY_LAYOUT[KEY_LAYOUT.length - 1];
  return highest.kind === 'white' ? highest.slot : highest.slot - 1;
}
