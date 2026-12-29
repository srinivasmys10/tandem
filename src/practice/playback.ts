import { audioEngine } from '../audio/audioEngine';
import type { Exercise, HandFilter, Region } from '../music/exercises';
import { tiedDuration } from './accompaniment';
import {
  accompanimentAtBeat,
  drainDueNotes,
  otherHand,
  type AccompanimentNote,
} from './accompaniment';
import type { EnginePhase, PracticeMode } from './types';

/**
 * Audio side effects for a run: the other hand in wait/timed mode and the
 * metronome during count-in and timed play. Kept out of the engine class so
 * timing/scoring logic stays readable and these rules can be tested directly.
 */

/** Velocity for Tandem's own playback (accompaniment and step-through). */
export const ACCOMP_VELOCITY = 64;

const ACCOMP_LOOKAHEAD_MS = 150;
const ACCOMP_PAST_MS = 40;
const CLICK_LOOKAHEAD_MS = 130;
const CLICK_PAST_MS = 30;

export interface TimedAccompanimentInput {
  audioReady: boolean;
  accompany: boolean;
  mode: PracticeMode;
  phase: EnginePhase;
  notes: readonly AccompanimentNote[];
  cursor: number;
  now: number;
  beatMs: number;
  timeForBeat: (beat: number) => number;
}

/**
 * Timed play: schedule the other hand's notes against the score clock and
 * return the advanced cursor.
 */
export function scheduleTimedAccompaniment(options: TimedAccompanimentInput): number {
  const { audioReady, accompany, mode, phase, notes, cursor, now, beatMs, timeForBeat } = options;
  if (!audioReady || !accompany || mode !== 'timed') return cursor;
  if (phase !== 'countin' && phase !== 'playing') return cursor;
  const context = audioEngine.ctx;
  if (!context) return cursor;
  const { due, cursor: nextCursor } = drainDueNotes(
    notes,
    cursor,
    timeForBeat,
    now,
    ACCOMP_LOOKAHEAD_MS,
    ACCOMP_PAST_MS,
  );
  for (const { note, at } of due) {
    const audioTime = context.currentTime + Math.max(0, (at - now) / 1000);
    const durationSec = (note.duration * beatMs) / 1000;
    audioEngine.playScheduled(note.midi, ACCOMP_VELOCITY, audioTime, durationSec);
  }
  return nextCursor;
}

/** Step-through: fade the previous group and play every attack in the current one. */
export function playStepGroup(options: {
  audioReady: boolean;
  exercise: Exercise;
  region: Region;
  groupIndex: number;
  beatMs: number;
}): void {
  const { audioReady, exercise, region, groupIndex, beatMs } = options;
  if (!audioReady) return;
  const context = audioEngine.ctx;
  if (!context) return;
  const group = region.groups[groupIndex];
  if (!group) return;
  audioEngine.releaseAccompaniment(0.05);
  const at = context.currentTime + 0.005;
  for (const note of group.notes) {
    if (note.attack === false) continue;
    const durationSec = (tiedDuration(exercise, note) * beatMs) / 1000;
    audioEngine.playScheduled(note.midi, ACCOMP_VELOCITY, at, durationSec);
  }
}

export interface WaitAccompanimentInput {
  audioReady: boolean;
  accompany: boolean;
  mode: PracticeMode;
  phase: EnginePhase;
  hands: HandFilter;
  exercise: Exercise;
  region: Region;
  groupIndex: number;
  beatMs: number;
}

/**
 * Wait mode has no clock: whenever a step becomes current, sound any
 * other-hand notes written on that same beat so the player hears the full
 * texture before playing their side.
 */
export function playWaitAccompaniment(options: WaitAccompanimentInput): void {
  const { audioReady, accompany, mode, phase, hands, exercise, region, groupIndex, beatMs } =
    options;
  if (!audioReady || !accompany || mode !== 'wait' || phase !== 'playing') return;
  const hand = otherHand(hands);
  const group = region.groups[groupIndex];
  if (!hand || !group) return;
  const context = audioEngine.ctx;
  if (!context) return;
  for (const note of accompanimentAtBeat(exercise, group.beat, hand)) {
    const durationSec = (note.duration * beatMs) / 1000;
    audioEngine.playScheduled(note.midi, ACCOMP_VELOCITY, context.currentTime, durationSec);
  }
}

export interface ClickScheduleInput {
  audioReady: boolean;
  mode: PracticeMode;
  phase: EnginePhase;
  click: boolean;
  /** Number of clicks in one bar (the meter's numerator). */
  countInBeats: number;
  /** Quarter-note beats between clicks: 1 in 4/4, 0.5 in 6/8. */
  clickStepBeats: number;
  nextClickBeat: number;
  now: number;
  fromBeat: number;
  passBeatAt: (now: number) => number;
  timeForBeat: (beat: number) => number;
}

/**
 * Schedule metronome clicks for the count-in and timed play. Returns the
 * updated next-click pointer so re-enabling clicks mid-pass resumes on the
 * next beat instead of replaying the past.
 */
export function scheduleEngineClicks(options: ClickScheduleInput): number {
  const {
    audioReady,
    mode,
    phase,
    click,
    countInBeats,
    clickStepBeats,
    now,
    fromBeat,
    passBeatAt,
    timeForBeat,
  } = options;
  let nextClickBeat = options.nextClickBeat;
  if (!audioReady || mode !== 'timed') return nextClickBeat;
  const context = audioEngine.ctx;
  if (!context) return nextClickBeat;
  if (phase !== 'countin' && phase !== 'playing') return nextClickBeat;

  for (let guard = 0; guard < 16; guard += 1) {
    const beatIndex = nextClickBeat;
    if (beatIndex >= 1e8) return nextClickBeat;
    if (beatIndex < -countInBeats) {
      nextClickBeat = -countInBeats;
      continue;
    }
    // Count-in beats (-countInBeats … -1) always click; music beats follow the toggle.
    if (beatIndex >= 0 && !click) {
      // Keep the next click pointer near the playhead so re-enabling clicks
      // mid-pass resumes on the next click beat instead of replaying the past.
      // passBeatAt is in quarter notes; convert it to click units first.
      const next = Math.max(beatIndex, Math.floor(passBeatAt(now) / clickStepBeats) + 1);
      return next;
    }
    if (beatIndex < 0 && phase === 'playing') {
      nextClickBeat = 0;
      continue;
    }
    // Clicks are laid out on the pass-relative beat grid at the meter's
    // denominator beat, so odd meters stay aligned with real bar boundaries.
    const at = timeForBeat(fromBeat + beatIndex * clickStepBeats);
    if (at > now + CLICK_LOOKAHEAD_MS) return nextClickBeat;
    if (at >= now - CLICK_PAST_MS) {
      const relative = beatIndex + countInBeats;
      const accent = relative % Math.max(1, countInBeats) === 0;
      const audioTime = context.currentTime + Math.max(0, (at - now) / 1000);
      audioEngine.playClick(audioTime, accent);
    }
    nextClickBeat = beatIndex + 1;
  }
  return nextClickBeat;
}
