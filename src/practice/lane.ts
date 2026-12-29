import { KEY_BY_NOTE, KEY_LAYOUT, WHITE_KEY_COUNT, type KeyLayout } from '../music/piano';

export interface LaneGeometry {
  firstWhite: number;
  lastWhite: number;
  columns: number;
  colW: number;
  whites: KeyLayout[];
  blacks: KeyLayout[];
}

/** White-key columns spanning the exercise range plus one white key each side. */
export function buildLaneGeometry(minMidi: number, maxMidi: number): LaneGeometry {
  const minKey = KEY_BY_NOTE.get(minMidi);
  const maxKey = KEY_BY_NOTE.get(maxMidi);
  if (!minKey || !maxKey) throw new Error(`Notes ${minMidi}–${maxMidi} are outside the 88 keys`);
  const firstWhite = Math.max(0, minKey.slot - 1);
  const lastWhite = Math.min(
    WHITE_KEY_COUNT - 1,
    maxKey.kind === 'white' ? maxKey.slot + 1 : maxKey.slot,
  );
  const columns = lastWhite - firstWhite + 1;
  const colW = 100 / columns;
  const whites = KEY_LAYOUT.filter((key) => key.kind === 'white' && key.slot >= firstWhite && key.slot <= lastWhite);
  const blacks = KEY_LAYOUT.filter((key) => key.kind === 'black' && key.slot > firstWhite && key.slot <= lastWhite);
  return { firstWhite, lastWhite, columns, colW, whites, blacks };
}

export function lanePosition(geometry: LaneGeometry, note: number): { left: number; width: number } {
  const key = KEY_BY_NOTE.get(note);
  if (!key) throw new Error(`Note ${note} is not on the keyboard`);
  const isBlack = key.kind === 'black';
  // White keys centre in their column; black keys straddle the boundary before their slot.
  const left = (key.slot - geometry.firstWhite - (isBlack ? 0.5 : 0)) * geometry.colW;
  return { left, width: geometry.colW };
}

export function whiteKeyLeft(geometry: LaneGeometry, key: KeyLayout): number {
  return (key.slot - geometry.firstWhite) * geometry.colW;
}

export function blackKeyLeft(geometry: LaneGeometry, key: KeyLayout): number {
  return (key.slot - geometry.firstWhite) * geometry.colW - geometry.colW * 0.31;
}
