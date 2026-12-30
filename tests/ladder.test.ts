import { describe, expect, it } from 'vitest';
import { buildRegion, parseExercise } from '../src/music/exercises';
import { nextLadderTempo, nextRunLadderTempo } from '../src/practice/ladder';
import { PreviewGuard, previewNotes, schedulePreview } from '../src/practice/preview';

describe('nextLadderTempo', () => {
  it('steps one 5% rung up, capped at 100%', () => {
    expect(nextLadderTempo(0.4)).toBe(0.45);
    expect(nextLadderTempo(0.5)).toBe(0.55);
    expect(nextLadderTempo(0.55)).toBe(0.6);
    expect(nextLadderTempo(0.9)).toBe(0.95);
    expect(nextLadderTempo(0.95)).toBe(1);
    expect(nextLadderTempo(0.99)).toBe(1);
  });

  it('returns null once the tempo is already at 100%', () => {
    expect(nextLadderTempo(1)).toBeNull();
    expect(nextLadderTempo(1.05)).toBeNull();
  });

  it('steps up from the current tempo even if the run started slower', () => {
    // A run that started at 50% and finished at 80% records 50% as its slowest
    // tempo, but the ladder must never drop the player back to 55%.
    expect(nextRunLadderTempo(0.5, 0.8)).toBe(0.85);
    expect(nextRunLadderTempo(0.4, 0.95)).toBe(1);
    expect(nextRunLadderTempo(0.6, 0.6)).toBe(0.65);
    expect(nextRunLadderTempo(0.4, 1)).toBeNull();
  });
});

function exerciseFrom(notes: Record<string, unknown>[]) {
  return parseExercise({
    id: 'preview-test',
    track: 'core',
    unit: 1,
    order: 1,
    title: 'Preview Test',
    subtitle: 's',
    key: 'C major',
    timeSignature: [4, 4],
    baseBpm: 120,
    source: 'Original',
    tip: 't',
    notes,
  });
}

// Three bars at 4/4: bar 0 has both hands, bar 1 has only the left hand,
// bar 2 has a right-hand note that should stay outside the two-bar preview.
const piece = exerciseFrom([
  { hand: 'right', pitch: 'C4', beat: 0, duration: 1 },
  { hand: 'left', pitch: 'C3', beat: 0, duration: 2 },
  { hand: 'right', pitch: 'D4', beat: 1, duration: 1 },
  { hand: 'left', pitch: 'G3', beat: 4, duration: 1 },
  { hand: 'right', pitch: 'E4', beat: 8, duration: 1 },
]);

describe('preview scheduler', () => {
  it('selects the other hand for the first two bars of the chosen region', () => {
    const leftRegion = buildRegion(piece, 'left', 0, 2);
    const other = previewNotes(piece, leftRegion, 'other');
    expect(other.map((note) => [note.hand, note.midi, note.beat, note.duration])).toEqual([
      ['right', 60, 0, 1],
      ['right', 62, 1, 1],
    ]);

    const rightRegion = buildRegion(piece, 'right', 0, 2);
    const left = previewNotes(piece, rightRegion, 'other');
    expect(left.map((note) => [note.midi, note.beat, note.duration])).toEqual([
      [48, 0, 2],
      [55, 4, 1],
    ]);
  });

  it('plays both hands together when asked', () => {
    const leftRegion = buildRegion(piece, 'left', 0, 2);
    const both = previewNotes(piece, leftRegion, 'both');
    expect(both).toHaveLength(4);
    expect(new Set(both.map((note) => note.hand))).toEqual(new Set(['left', 'right']));
  });

  it('starts from the selected range and respects bar count and tempo', () => {
    const leftRegion = buildRegion(piece, 'left', 1, 1);
    const other = previewNotes(piece, leftRegion, 'other');
    // Bar 1 only has the G3 left-hand note; the right hand is silent.
    expect(other).toEqual([]);

    const bothFromBarOne = previewNotes(piece, leftRegion, 'both');
    expect(bothFromBarOne.map((note) => note.midi)).toEqual([55]);

    const full = buildRegion(piece, 'left', 0, 2);
    const slow = schedulePreview(piece, full, 'other', 0.5);
    const fast = schedulePreview(piece, full, 'other', 1);
    // 120 BPM at 50% = 60 BPM = 1000 ms per beat.
    expect(slow.notes.map((note) => note.atMs)).toEqual([0, 1000]);
    expect(slow.notes[0].durationMs).toBe(1000);
    expect(fast.notes.map((note) => note.atMs)).toEqual([0, 500]);
    expect(slow.totalMs).toBe(2000);
    expect(fast.totalMs).toBe(1000);
    // Both-hands preview includes the left note in the same window.
    const bothSchedule = schedulePreview(piece, full, 'both', 1, 1);
    expect(bothSchedule.notes.every((note) => note.beat < 4)).toBe(true);
  });

  it('returns an empty preview when both hands are practised', () => {
    const bothRegion = buildRegion(piece, 'both', 0, 2);
    expect(previewNotes(piece, bothRegion, 'other')).toEqual([]);
    const empty = schedulePreview(piece, bothRegion, 'other', 1);
    expect(empty).toEqual({ notes: [], totalMs: 0 });
  });
});

describe('preview start-up guard', () => {
  it('invalidates an older async preview when a new one starts or stops', () => {
    const guard = new PreviewGuard();
    const first = guard.begin();
    expect(guard.isCurrent(first)).toBe(true);

    // A second click starts a new attempt before the first unlock resolves.
    const second = guard.begin();
    expect(guard.isCurrent(first)).toBe(false);
    expect(guard.isCurrent(second)).toBe(true);

    // Stopping cancels even the latest attempt.
    guard.cancel();
    expect(guard.isCurrent(second)).toBe(false);
  });
});
