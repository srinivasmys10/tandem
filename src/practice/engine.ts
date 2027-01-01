import type { Hand } from '../music/exercises';
import { midiToSpelledName } from '../music/pitch';
import type { FeedbackEvent, TargetState } from './types';
import { restsCover } from './engineRests';
import { attributeStrayHand } from './engineStrays';
import { barForBeat } from './scoring';
import { findTimedTarget, findWaitTarget, nearestRhythmGroup } from './engineMatching';
import { EngineTransport } from './engineTransport';
import { PASS_TAIL_MS, WAIT_SETTLE_MS, clamp } from './engineCore';

/**
 * Two-hand exercise engine.
 *
 * Framework-free on purpose: it owns all timing and scoring, exposes an
 * immutable snapshot for React and a small clock API for the smooth playhead
 * and falling notes. Both MIDI input and the on-screen keyboard feed it
 * through `noteOn`.
 *
 * This module handles input and scoring (wait, timed, rhythm-tap and stray
 * notes) plus the frame tick. Shared state, config and clock live in
 * engineCore.ts; run transport lives in engineTransport.ts.
 */

export type {
  BarResult,
  EnginePhase,
  EngineSnapshot,
  FeedbackEvent,
  Grade,
  PassSummary,
  PracticeConfig,
  PracticeMode,
  RunSummary,
  TargetState,
} from './types';
export { CLEAN_PASSES, CLEAN_SCORE, MASTERY_MIN_TEMPO } from './scoring';

export class ExerciseEngine extends EngineTransport {
  // ── Input ───────────────────────────────────────────────────────────────

  /** Feed a played note (MIDI or on-screen) into the run. */
  noteOn(midi: number, at: number = performance.now()): void {
    if (this.paused) return;
    // Step-through is a listening/walking mode: played keys are ignored.
    if (this.activeConfig.mode === 'step') return;
    if (this.activeConfig.mode === 'wait') {
      const accepting =
        this.phase === 'playing' ||
        (this.phase === 'settle' && this.settleKind === 'group');
      if (!accepting) return;
      this.noteOnWait(midi, at);
      return;
    }
    if (!this.acceptsTimedInput()) return;
    if (this.activeConfig.rhythmTap === true) {
      // Rhythm-tap drill: pitch is ignored, the press lands on the current group.
      this.tapTimed(at);
    } else {
      this.noteOnTimed(midi, at);
    }
  }

  /**
   * Timed input is accepted from the count-in onwards, and during the gap
   * between loop passes, so a slightly early first note can still score.
   */
  private acceptsTimedInput(): boolean {
    if (this.activeConfig.mode !== 'timed') return false;
    if (this.phase === 'playing' || this.phase === 'countin') return true;
    return this.phase === 'settle' && this.settleKind === 'pass';
  }

  /** Targets a timed note can land on right now (next pass during the loop gap). */
  private timedTargets(): readonly TargetState[] {
    return this.phase === 'settle' && this.settleKind === 'pass'
      ? (this.nextTargets ?? [])
      : this.targets;
  }

  /** Scheduled wall-clock time of a timed target, including the loop gap. */
  private timedTargetTime(beat: number): number {
    if (this.phase === 'settle' && this.settleKind === 'pass') {
      return this.nextAnchorTime + (beat - this.region.fromBeat) * this.beatMs();
    }
    return this.timeForBeat(beat);
  }

  private setTimedTarget(id: string, patch: Partial<TargetState>): void {
    if (this.phase === 'settle' && this.settleKind === 'pass') {
      this.nextTargets = (this.nextTargets ?? []).map((target) =>
        target.id === id ? { ...target, ...patch } : target,
      );
      return;
    }
    this.setTarget(id, patch);
  }

  /**
   * Rhythm-tap input for reading drills: hits the rhythm group nearest the
   * beat regardless of pitch, or counts a stray when outside its window.
   */
  tap(at: number = performance.now()): void {
    if (this.paused) return;
    if (!this.acceptsTimedInput() || this.activeConfig.rhythmTap !== true) return;
    this.tapTimed(at);
  }

  private tapTimed(now: number): void {
    const { groupIndex: nearestGroup, distance: nearestDist } = nearestRhythmGroup(
      this.region.groups,
      now,
      (beat) => this.timedTargetTime(beat),
    );
    const targets = this.timedTargets();
    const pending =
      nearestGroup >= 0
        ? targets.filter(
            (target) => target.group === nearestGroup && target.status === 'pending',
          )
        : [];
    const window = nearestGroup >= 0 ? this.windowFor(nearestGroup) : { good: 0, perfect: 0 };
    if (pending.length === 0 || nearestDist > window.good) {
      if (this.phase === 'playing') {
        this.recordStray(60, now);
        this.publish();
      }
      return;
    }
    const grade: 'perfect' | 'good' = nearestDist <= window.perfect ? 'perfect' : 'good';
    const credit = grade === 'perfect' ? 1 : 0.75;
    for (const target of pending) {
      this.setTimedTarget(target.id, { status: 'hit', grade, credit });
    }
    this.pushFeedback(grade, pending[0].hand, pending[0].midi, pending[0].name);
    this.publish();
  }

  private noteOnWait(midi: number, now: number): void {
    const settling = this.phase === 'settle' && this.settleKind === 'group';
    let groupIndex = this.activeGroup;
    if (settling) {
      // Keep the visual pause after a group, but let the next group's notes
      // count straight away instead of ignoring quick playing.
      const nextIndex = groupIndex + 1;
      if (nextIndex >= this.region.groups.length) return;
      groupIndex = nextIndex;
    }
    const found = findWaitTarget(this.region.groups, groupIndex, midi, this.targets);

    if (!found) {
      if (settling) return;
      this.recordStray(midi, now);
      this.publish();
      return;
    }

    this.setTarget(found.id, { status: 'hit', grade: 'perfect', credit: 1 });
    this.pushFeedback('perfect', found.hand, midi, found.name);

    const stillPending = this.targets.some(
      (target) => target.group === groupIndex && target.status === 'pending',
    );
    // During the pause the group completes when the pause ends; playing it
    // completely early must not skip the state transition.
    if (!stillPending && !settling) {
      this.advanceWaitAfterGroup(groupIndex, now);
    }
    this.publish();
  }

  /** Move on after a wait-mode group is complete: rest settle, breath or finish. */
  protected advanceWaitAfterGroup(groupIndex: number, now: number): void {
    const groupNotes = this.region.groups[groupIndex]?.notes ?? [];
    const nextIndex = groupIndex + 1;
    const nextBeat = this.region.groups[nextIndex]?.beat;
    if (nextIndex >= this.region.groups.length) {
      this.finishPass(now);
    } else if (nextBeat !== undefined) {
      // If every active hand rests between this group and the next one,
      // auto-advance across the rest in musical time instead of a fixed breath.
      const groupEnd = Math.max(...groupNotes.map((note) => note.beat + note.duration));
      const gap = nextBeat - groupEnd;
      if (
        gap > 1e-6 &&
        restsCover(this.exercise, this.activeConfig.hands, groupEnd, nextBeat)
      ) {
        const gapMs = Math.max(120, gap * this.beatMs());
        this.beginRestSettle(now, groupEnd, nextBeat, gapMs, 'rest');
      } else {
        this.phase = 'settle';
        this.settleKind = 'group';
        this.settleUntil = now + WAIT_SETTLE_MS;
        this.settleBeat = this.region.groups[groupIndex].beat;
      }
    }
  }

  /** Starts an automatic timed settle that moves the playhead across a rest. */
  protected beginRestSettle(
    now: number,
    fromBeat: number,
    toBeat: number,
    durationMs: number,
    kind: 'rest' | 'lead',
  ): void {
    this.phase = 'settle';
    this.settleKind = kind;
    this.settleFromBeat = fromBeat;
    this.settleToBeat = toBeat;
    this.settleBeat = fromBeat;
    this.settleDuration = durationMs;
    this.settleUntil = now + durationMs;
  }

  private noteOnTimed(midi: number, now: number): void {
    const targets = this.timedTargets();
    const match = findTimedTarget(
      targets,
      midi,
      now,
      (beat) => this.timedTargetTime(beat),
      (group) => this.windowFor(group),
    );

    if (!match) {
      if (this.phase !== 'playing') return;
      // A key outside every open window is a stray, even if a future target
      // needs that pitch later; pending targets become misses when their
      // window closes.
      this.recordStray(midi, now);
      this.publish();
      return;
    }

    const grade: 'perfect' | 'good' = match.absDelta <= match.window.perfect ? 'perfect' : 'good';
    const credit = grade === 'perfect' ? 1 : 0.75;
    this.setTimedTarget(match.target.id, { status: 'hit', grade, credit });
    this.pushFeedback(grade, match.target.hand, midi, match.target.name);
    this.publish();
  }

  private recordStray(midi: number, now: number): void {
    const hand = attributeStrayHand({
      mode: this.activeConfig.mode,
      targets: this.targets,
      activeGroup: this.activeGroup,
      anchorBeat: this.anchorBeat,
      anchorTime: this.anchorTime,
      beatMs: this.beatMs(),
      now,
      midi,
    });
    this.strays[hand ?? 'none'] += 1;
    const bar = this.strayBarAt(now);
    this.strayBars.set(bar, (this.strayBars.get(bar) ?? 0) + 1);
    this.pushFeedback('stray', hand, midi);
  }

  /** Where a stray landed: the current wait step or the clock position. */
  private strayBarAt(now: number): number {
    if (this.activeConfig.mode !== 'timed') {
      const beat = this.region.groups[this.activeGroup]?.beat ?? this.region.fromBeat;
      return barForBeat(beat, this.exercise.barBeats, this.region);
    }
    const at = this.clockNow(now);
    const beat = this.anchorBeat + (at - this.anchorTime) / this.beatMs();
    return barForBeat(beat, this.exercise.barBeats, this.region);
  }

  protected setTarget(id: string, patch: Partial<TargetState>): void {
    this.applyTargetPatches(new Map([[id, patch]]));
  }

  /** Apply many target updates in one pass instead of rescanning per note. */
  protected applyTargetPatches(patches: ReadonlyMap<string, Partial<TargetState>>): void {
    if (patches.size === 0) return;
    this.targets = this.targets.map((target) => {
      const patch = patches.get(target.id);
      return patch ? { ...target, ...patch } : target;
    });
  }

  private pushFeedback(
    kind: FeedbackEvent['kind'],
    hand: Hand | null,
    midi: number,
    name?: string,
  ): void {
    this.feedbackSeq += 1;
    this.feedback = {
      seq: this.feedbackSeq,
      kind,
      hand,
      midi,
      name: name ?? midiToSpelledName(midi),
    };
  }

  // ── Frame tick ──────────────────────────────────────────────────────────

  tick(now: number = performance.now()): void {
    if (this.phase === 'idle' || this.phase === 'complete' || this.paused) return;
    this.scheduleClicks(now);
    this.scheduleAccompaniment(now);
    let changed = false;

    if (this.phase === 'countin') {
      const clickStep = this.clickStep();
      const beat = this.anchorBeat + (now - this.anchorTime) / this.beatMs();
      const countInSpan = this.countInBeats * clickStep;
      const shown = clamp(
        Math.floor((beat - (this.region.fromBeat - countInSpan)) / clickStep + 1e-6),
        0,
        this.countInBeats - 1,
      );
      if (shown !== this.countInBeatShown) {
        this.countInBeatShown = shown;
        changed = true;
      }
      if (now >= this.timeForBeat(this.region.fromBeat)) {
        this.phase = 'playing';
        this.activeGroup = -1;
        changed = true;
      }
    }

    if (this.phase === 'playing' && this.activeConfig.mode === 'timed') {
      let nearest = -1;
      let nearestDist = Infinity;
      const missed = new Map<string, Partial<TargetState>>();
      for (let index = 0; index < this.targets.length; index += 1) {
        const target = this.targets[index];
        if (target.status !== 'pending') continue;
        const targetTime = this.timeForBeat(target.beat);
        const window = this.windowFor(target.group);
        if (now > targetTime + window.good) {
          missed.set(target.id, { status: 'missed', grade: null, credit: 0 });
          this.pushFeedback('missed', target.hand, target.midi);
        }
      }
      if (missed.size > 0) {
        this.applyTargetPatches(missed);
        changed = true;
      }
      for (let groupIndex = 0; groupIndex < this.region.groups.length; groupIndex += 1) {
        const beat = this.region.groups[groupIndex].beat;
        const distance = Math.abs(this.timeForBeat(beat) - now);
        if (distance < nearestDist) {
          nearestDist = distance;
          nearest = groupIndex;
        }
      }
      const active =
        nearest >= 0 && nearestDist <= this.goodWindowMs(nearest) * 1.15 ? nearest : -1;
      if (active !== this.activeGroup) {
        this.activeGroup = active;
        changed = true;
      }
      if (now >= this.timeForBeat(this.region.toBeat) + PASS_TAIL_MS) {
        this.finishPass(now);
        changed = false; // finishPass publishes if needed; see below
      }
    }

    if (this.phase === 'settle' && now >= this.settleUntil) {
      this.advanceAfterSettle(now);
      changed = false;
      this.publish();
      return;
    }

    if (changed) this.publish();
  }
}
