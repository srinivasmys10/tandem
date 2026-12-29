import type { Hand, Region } from '../music/exercises';
import type { PracticeMode, TargetState } from './types';

export interface StrayHandInput {
  mode: PracticeMode;
  targets: readonly TargetState[];
  activeGroup: number;
  anchorBeat: number;
  anchorTime: number;
  beatMs: number;
  now: number;
  midi: number;
}

/**
 * Decide which hand a stray key press is charged to. Wait mode compares the
 * current step's pending notes; timed mode compares the pending notes nearest
 * the clock position. Ties and ambiguous matches stay unattributed (null).
 */
export function attributeStrayHand(input: StrayHandInput): Hand | null {
  const { mode, targets, activeGroup, anchorBeat, anchorTime, beatMs, now, midi } = input;
  let candidates: readonly TargetState[] = [];
  if (mode === 'wait') {
    candidates = targets.filter(
      (target) => target.group === activeGroup && target.status === 'pending',
    );
  } else {
    const nowBeat = anchorBeat + (now - anchorTime) / beatMs;
    let bestDist = Infinity;
    const nearest: TargetState[] = [];
    for (const target of targets) {
      if (target.status !== 'pending') continue;
      const distance = Math.abs(target.beat - nowBeat);
      if (distance < bestDist - 1e-6) {
        bestDist = distance;
        nearest.length = 0;
        nearest.push(target);
      } else if (Math.abs(distance - bestDist) <= 1e-6) {
        nearest.push(target);
      }
    }
    candidates = bestDist > 1.25 ? [] : nearest;
  }

  if (candidates.length === 0) return null;
  const handsPresent = new Set(candidates.map((target) => target.hand));
  if (handsPresent.size > 1) {
    // Both hands have notes waiting: charge the hand whose note is closest
    // in pitch, and treat a tie as unattributed.
    const left = candidates.filter((target) => target.hand === 'left');
    const right = candidates.filter((target) => target.hand === 'right');
    const distanceTo = (list: readonly TargetState[]) =>
      Math.min(...list.map((target) => Math.abs(target.midi - midi)));
    const dl = distanceTo(left);
    const dr = distanceTo(right);
    return dl < dr ? 'left' : dr < dl ? 'right' : null;
  }

  // Only one hand has notes in this step. Compare against the other hand's
  // pending notes so a wrong-hand note is charged to its own hand rather than
  // unfairly dragging down the active hand.
  const only = candidates[0].hand;
  const other: Hand = only === 'left' ? 'right' : 'left';
  const otherPending = targets.filter(
    (target) => target.status === 'pending' && target.hand === other,
  );
  if (otherPending.length === 0) {
    // There is nothing pending for the other hand to compare against; leave
    // the stray unattributed rather than penalising this hand's score for a
    // note that may have come from the other hand.
    return null;
  }
  const distanceTo = (list: readonly TargetState[]) =>
    Math.min(...list.map((target) => Math.abs(target.midi - midi)));
  const dOnly = distanceTo(candidates);
  const dOther = distanceTo(otherPending);
  return dOther < dOnly ? other : dOnly < dOther ? only : null;
}

/** 0-based bar holding a beat, clamped to the current slice. */
export function barForBeat(
  beat: number,
  region: Pick<Region, 'fromBeat' | 'toBeat'>,
  barBeats: number,
): number {
  const last = Math.max(region.fromBeat, region.toBeat - 1e-6);
  const clamped = Math.min(last, Math.max(region.fromBeat, beat));
  return Math.floor(clamped / barBeats + 1e-6);
}
