import type { Exercise, Hand, Region } from '../music/exercises';
import { otherHand, tiedDuration } from './accompaniment';

/**
 * Pure scheduler for the short "Hear the other hand" / "Hear both hands"
 * previews. It plays the first couple of bars of the selected range at the
 * current tempo, without the practice engine or any scoring.
 */

export interface PreviewNote {
  midi: number;
  hand: Hand;
  /** Onset in quarter-note beats from the start of the piece. */
  beat: number;
  /** Written length in quarter-note beats, ties merged. */
  duration: number;
}

export type PreviewScope = 'other' | 'both';

export const PREVIEW_BARS = 2;

/** Attack notes for the requested hands across the first `maxBars` bars of the region. */
export function previewNotes(
  exercise: Exercise,
  region: Region,
  scope: PreviewScope,
  maxBars: number = PREVIEW_BARS,
): PreviewNote[] {
  const other = otherHand(region.hands);
  let hands: Hand[];
  if (scope === 'other') {
    if (!other) return [];
    hands = [other];
  } else {
    hands = ['left', 'right'];
  }
  const fromBeat = region.fromBeat;
  const endBeat = Math.min(region.toBeat, fromBeat + Math.max(1, maxBars) * exercise.barBeats);
  return exercise.notes
    .filter(
      (note) =>
        note.attack !== false &&
        hands.includes(note.hand) &&
        note.beat >= fromBeat - 1e-6 &&
        note.beat < endBeat - 1e-6,
    )
    .sort((a, b) => a.beat - b.beat || a.hand.localeCompare(b.hand) || a.midi - b.midi)
    .map((note) => ({
      midi: note.midi,
      hand: note.hand,
      beat: note.beat,
      duration: tiedDuration(exercise, note),
    }));
}

export interface ScheduledPreviewNote extends PreviewNote {
  /** Milliseconds from the start of the preview until this note sounds. */
  atMs: number;
  /** Sounding length in milliseconds at the chosen tempo. */
  durationMs: number;
  velocity: number;
}

/**
 * Preview notes with wall-clock offsets from the first note. The preview is
 * anchored at the start of the chosen bar range so bar loops sound natural.
 */
export function schedulePreview(
  exercise: Exercise,
  region: Region,
  scope: PreviewScope,
  tempoScale: number,
  maxBars: number = PREVIEW_BARS,
): { notes: ScheduledPreviewNote[]; totalMs: number } {
  const notes = previewNotes(exercise, region, scope, maxBars);
  const scale = Math.min(1, Math.max(0.4, tempoScale));
  const beatMs = 60_000 / (exercise.baseBpm * scale);
  const scheduled = notes.map((note) => ({
    ...note,
    atMs: Math.max(0, (note.beat - region.fromBeat) * beatMs),
    durationMs: Math.max(90, note.duration * beatMs),
    velocity: note.hand === 'left' ? 58 : 64,
  }));
  const last = scheduled[scheduled.length - 1];
  const totalMs = last ? last.atMs + last.durationMs : 0;
  return { notes: scheduled, totalMs };
}

/**
 * Guards asynchronous preview start-up. Each new preview and every stop bumps
 * the token so an earlier `unlock()` that resolves late cannot play over the
 * newer preview or leave an orphaned timer behind.
 */
export class PreviewGuard {
  private token = 0;

  /** Start a new preview attempt and return its token. */
  begin(): number {
    this.token += 1;
    return this.token;
  }

  /** Invalidate any pending or active preview. */
  cancel(): void {
    this.token += 1;
  }

  /** True while the attempt that produced `token` is still the current one. */
  isCurrent(token: number): boolean {
    return token === this.token;
  }
}
