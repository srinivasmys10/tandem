import { audioEngine } from '../audio/audioEngine';
import { accompanimentNotes, rewindCursor } from './accompaniment';
import type { TargetState } from './types';
import { buildRunSummary, countInPlan, loopGapMs } from './engineMatching';
import { restsCover } from './engineRests';
import { emptyStrays } from './scoring';
import { playStepGroup } from './playback';
import { COUNT_IN_LEAD_MS, EngineCore, clamp } from './engineCore';

/**
 * Run/transport lifecycle for the exercise engine: count-in and start, step
 * navigation, stop/reset, pause/resume, pass completion and loop transitions.
 * Input handling and frame ticking live in ExerciseEngine.
 */
export abstract class EngineTransport extends EngineCore {
  /**
   * Starts a one-pass reading run: the full piece from bar 1, in timed mode
   * from the count-in, with no loop. The caller is responsible for hiding the
   * guided player layers while the reading flag is set.
   */
  async startReading(): Promise<void> {
    if (this.phase !== 'idle' && this.phase !== 'complete') return;
    const lastBar = Math.max(0, this.exercise.barCount - 1);
    this.setConfig({
      ...this.config,
      reading: true,
      mode: 'timed',
      loop: false,
      fromBar: 0,
      toBar: lastBar,
    });
    await this.start();
  }

  async start(): Promise<void> {
    if (this.phase !== 'idle' && this.phase !== 'complete') return;
    const region = this.buildCurrentRegion();
    if (region.groups.length === 0 || region.total === 0) {
      this.notice =
        'There are no notes to play in this slice. Widen the bar range or choose another hand.';
      this.publish();
      return;
    }
    const config = this.sanitize(this.config);
    const token = ++this.startToken;

    let audioReady = false;
    try {
      audioReady = (await audioEngine.unlock()) !== null;
    } catch {
      audioReady = false;
    }
    if (token !== this.startToken || this.disposed) return;

    const now = performance.now();
    this.config = config;
    this.activeConfig = { ...config };
    this.region = region;
    this.audioReady = audioReady;
    this.paused = false;
    this.pauseStartedAt = null;
    this.notice = null;
    this.runStartedAt = Date.now();
    this.runStartedPerf = now;
    this.minTempoScale = config.tempoScale;
    this.passResults = [];
    this.pass = 1;
    this.run = null;
    this.lastPass = null;
    this.feedback = null;
    this.nextTargets = null;
    this.nextAnchorTime = 0;
    this.anchorBeat = region.fromBeat;
    this.targets = this.freshTargets();
    this.strays = emptyStrays();
    this.strayBars = new Map();
    this.accompNotes = accompanimentNotes(this.exercise, region);
    this.accompCursor = 0;
    if (audioReady) audioEngine.cancelScheduledAccompaniment();

    if (config.mode === 'step') {
      // No clock, count-in or loop: the first group is current and sounds
      // straight away; the player walks the rest with step(±1).
      this.activeGroup = 0;
      this.phase = 'playing';
      this.anchorTime = now;
      this.settleBeat = region.groups[0]?.beat ?? region.fromBeat;
      this.markStepVisited(0);
      this.soundStep();
    } else if (config.mode === 'wait') {
      this.activeGroup = 0;
      this.phase = 'playing';
      this.anchorTime = now;
      this.settleBeat = region.groups[0]?.beat ?? region.fromBeat;
      // A rest shared by every active hand at the start of the slice runs on
      // the clock by itself; the first note waits until the rest is over.
      const firstBeat = region.groups[0]?.beat;
      if (
        firstBeat !== undefined &&
        firstBeat > region.fromBeat + 1e-6 &&
        restsCover(this.exercise, this.activeConfig.hands, region.fromBeat, firstBeat)
      ) {
        const gapMs = Math.max(120, (firstBeat - region.fromBeat) * this.beatMs());
        this.beginRestSettle(now, region.fromBeat, firstBeat, gapMs, 'lead');
      } else {
        this.playWaitAccompaniment(0);
      }
    } else {
      const beatMs = this.beatMs();
      const clickStep = this.clickStep();
      // One denominator beat per click: a bar of 5/8 counts in five clicks
      // spanning 2.5 quarter-note beats, not three rounded quarter beats.
      const plan = countInPlan({
        barBeats: this.exercise.barBeats,
        clickStep,
        beatMs,
        now,
        leadMs: COUNT_IN_LEAD_MS,
      });
      this.countInBeats = plan.countInBeats;
      this.countInBeatShown = -1;
      this.anchorBeat = region.fromBeat;
      this.anchorTime = plan.anchorTime;
      this.nextClickBeat = plan.nextClickBeat;
      this.activeGroup = -1;
      this.phase = 'countin';
    }
    if (config.mode !== 'step') this.ensureLoop();
    this.publish();
  }

  /**
   * Step-through mode: move to the next (+1) or previous (-1) group and sound
   * all of its notes. Clamped at both ends. Does nothing outside a running
   * step-through; it never scores, finishes a pass or creates a run.
   */
  step(delta: 1 | -1): void {
    if (this.activeConfig.mode !== 'step' || this.phase !== 'playing' || this.paused) return;
    const groups = this.region.groups;
    if (groups.length === 0 || this.activeGroup < 0) return;
    const next = clamp(this.activeGroup + delta, 0, groups.length - 1);
    if (next === this.activeGroup) return;
    this.activeGroup = next;
    this.settleBeat = groups[next].beat;
    this.markStepVisited(next);
    this.soundStep();
    this.publish();
  }

  /** Earlier groups count as visited (dimmed on the sheet, dropped from the stack). */
  private markStepVisited(index: number): void {
    if (this.activeConfig.mode !== 'step') return;
    this.targets = this.targets.map((target) =>
      target.group < index
        ? { ...target, status: 'hit' as const, grade: 'perfect' as const, credit: 1 }
        : { ...target, status: 'pending' as const, grade: null, credit: 0 },
    );
  }

  /** Sound every note of the current step group on Tandem's playback bus. */
  private soundStep(): void {
    playStepGroup({
      audioReady: this.audioReady,
      exercise: this.exercise,
      region: this.region,
      groupIndex: this.activeGroup,
      beatMs: this.beatMs(),
    });
  }

  /**
   * Stop the run. The pass in progress is saved as a partial pass (so every
   * attempted run appears in history), completed loop passes are kept, and an
   * untouched run — still counting in, or stopped before any note — returns
   * to idle without recording anything.
   */
  stop(): void {
    if (this.phase === 'idle') return;
    if (this.phase === 'complete') {
      this.cancelRun();
      this.resetIdle();
      return;
    }
    // Step-through never scores or records anything: Stop just closes it.
    if (this.activeConfig.mode === 'step') {
      this.cancelRun();
      this.resetIdle();
      return;
    }
    // Collapse the clock at the pause instant so a run stopped while paused
    // does not count the paused gap in its duration or timing.
    const now = this.clockNow();
    this.paused = false;
    this.pauseStartedAt = null;

    if (this.phase === 'settle' && this.settleKind === 'pass') {
      // The finished pass is already recorded; just close the run.
      this.cancelRun();
      this.completeRun(now);
      return;
    }

    if (this.phase === 'countin') {
      this.cancelRun();
      this.resetIdle();
      return;
    }

    const touchedPass = this.targets.some((target) => target.status !== 'pending');
    const strays = this.strays.left + this.strays.right + this.strays.none;
    const currentPassTouched = touchedPass || strays > 0;
    const hasCompletedPasses = this.passResults.length > 0;

    if (currentPassTouched) {
      // finishPass(now, true) marks anything still pending as missed, records the
      // partial pass and completes the run in both wait and timed modes.
      this.finishPass(now, true);
      return;
    }

    if (hasCompletedPasses) {
      // Loop stopped on an untouched next pass: keep the passes already played.
      this.cancelRun();
      this.completeRun(now);
      return;
    }

    this.cancelRun();
    this.resetIdle();
  }

  /** Clear a finished run and return to the start line. */
  reset(): void {
    this.cancelRun();
    this.resetIdle();
  }

  /**
   * Freeze an in-progress run (used by focus sessions). Notes are ignored and
   * the clock stops until resume() shifts the anchors forward by the pause.
   */
  pause(): void {
    if (!this.isActive() || this.paused) return;
    this.paused = true;
    this.pauseStartedAt = performance.now();
    this.stopLoop();
    // Nothing may sound while paused: drop notes scheduled ahead and fade any
    // accompaniment still ringing.
    audioEngine.cancelScheduledAccompaniment();
    audioEngine.releaseAccompaniment(0.05);
    this.publish();
  }

  resume(): void {
    if (!this.paused) return;
    const now = performance.now();
    const started = this.pauseStartedAt ?? now;
    const gap = Math.max(0, now - started);
    this.paused = false;
    this.pauseStartedAt = null;
    this.anchorTime += gap;
    if (this.phase === 'settle') this.settleUntil += gap;
    // The next loop pass was anchored to the pre-pause settle end; move it
    // forward as well so the pass doesn't start already behind the clock.
    if (this.nextTargets) this.nextAnchorTime += gap;
    this.runStartedPerf += gap;
    if (this.activeConfig.accompany && this.activeConfig.mode === 'timed') {
      // Anchors moved forward by the pause; pick accompaniment back up at the
      // first note still ahead of the resumed position.
      this.accompCursor = rewindCursor(this.accompNotes, (beat) => this.timeForBeat(beat), now);
    }
    this.ensureLoop();
    this.publish();
  }

  isPaused(): boolean {
    return this.paused;
  }

  protected cancelRun(): void {
    this.startToken += 1;
    this.stopLoop();
    this.silenceAccompaniment();
  }

  protected resetIdle(): void {
    this.stopLoop();
    this.phase = 'idle';
    this.pass = 1;
    this.activeGroup = -1;
    this.run = null;
    this.lastPass = null;
    this.passResults = [];
    this.feedback = null;
    this.nextTargets = null;
    this.nextAnchorTime = 0;
    this.strays = emptyStrays();
    this.strayBars = new Map();
    this.anchorBeat = this.region.fromBeat;
    this.countInBeatShown = -1;
    this.paused = false;
    this.pauseStartedAt = null;
    this.notice = null;
    this.targets = this.freshTargets();
    this.publish();
  }

  protected advanceAfterSettle(now: number = performance.now()): void {
    if (this.settleKind === 'lead') {
      this.phase = 'playing';
      this.settleBeat = this.region.groups[this.activeGroup]?.beat ?? this.region.fromBeat;
      this.playWaitAccompaniment(this.activeGroup);
      return;
    }
    if (this.settleKind === 'group' || this.settleKind === 'rest') {
      this.activeGroup = Math.min(this.activeGroup + 1, this.region.groups.length - 1);
      this.phase = 'playing';
      this.settleBeat = this.region.groups[this.activeGroup]?.beat ?? this.region.fromBeat;
      this.playWaitAccompaniment(this.activeGroup);
      // The player may have finished the next group during the visual pause.
      const groupComplete =
        this.activeGroup >= 0 &&
        this.targets.every(
          (target) => target.group !== this.activeGroup || target.status !== 'pending',
        );
      if (groupComplete) this.advanceWaitAfterGroup(this.activeGroup, now);
      return;
    }
    // Next loop pass.
    const hadNextPass = this.nextTargets !== null;
    const nextAnchorTime = this.nextAnchorTime;
    this.targets = this.nextTargets ?? this.freshTargets();
    this.nextTargets = null;
    this.nextAnchorTime = 0;
    this.strays = emptyStrays();
    this.strayBars = new Map();
    this.feedback = null;
    this.anchorBeat = this.region.fromBeat;
    this.activeGroup = this.activeConfig.mode === 'wait' ? 0 : -1;
    this.phase = 'playing';
    this.settleBeat = this.region.fromBeat;
    this.nextClickBeat = 0;
    this.accompCursor = 0;
    if (this.activeConfig.mode === 'timed') {
      this.anchorTime = hadNextPass ? nextAnchorTime : now;
    } else {
      this.anchorTime = now;
      this.settleBeat = this.region.groups[0]?.beat ?? this.region.fromBeat;
      this.playWaitAccompaniment(0);
    }
  }

  protected finishPass(now: number, forceComplete = false): void {
    const hadPending = this.targets.some((target) => target.status === 'pending');
    // Anything still pending at the end of a timed pass was missed.
    if (hadPending) {
      const missed = new Map<string, Partial<TargetState>>();
      for (const target of this.targets) {
        if (target.status === 'pending') {
          missed.set(target.id, { status: 'missed', grade: null, credit: 0 });
        }
      }
      this.applyTargetPatches(missed);
    }

    const summary = this.summarize(this.pass);
    // An interrupted pass is recorded for history but never earns a clean pass,
    // even if the notes already played were enough to stay above 90%.
    if (forceComplete && hadPending) summary.clean = false;
    this.passResults.push(summary);
    this.lastPass = summary;

    if (this.activeConfig.loop && !forceComplete) {
      this.pass += 1;
      this.phase = 'settle';
      this.settleKind = 'pass';
      this.activeGroup = -1;
      if (this.activeConfig.mode === 'timed') {
        this.settleBeat = this.region.fromBeat;
        this.settleUntil = now + loopGapMs('timed', this.beatMs());
        // Build the next pass's targets now so notes played just before beat
        // one of the new pass fall within its timing window.
        this.nextTargets = this.freshTargets();
        this.nextAnchorTime = this.settleUntil;
      } else {
        this.settleBeat = this.region.groups[this.region.groups.length - 1]?.beat ?? this.region.toBeat;
        this.settleUntil = now + loopGapMs('wait', this.beatMs());
      }
      this.publish();
      return;
    }

    this.completeRun(now);
  }

  protected completeRun(now: number): void {
    this.stopLoop();
    this.paused = false;
    this.pauseStartedAt = null;
    this.nextTargets = null;
    this.nextAnchorTime = 0;
    this.phase = 'complete';
    this.activeGroup = -1;
    this.settleBeat = this.region.toBeat;
    // The snapshot's pass number must match the last recorded pass (a stop
    // during loop settle used to leave it one ahead of run.passes).
    this.pass = Math.max(1, this.passResults.length);
    this.run = buildRunSummary({
      exerciseId: this.exercise.id,
      mode: this.activeConfig.mode,
      hands: this.activeConfig.hands,
      tempoScale: this.minTempoScale,
      fromBar: this.activeConfig.fromBar,
      toBar: this.activeConfig.toBar,
      startedAt: this.runStartedAt,
      endedAt: Date.now(),
      durationMs: Math.max(0, now - this.runStartedPerf),
      passes: this.passResults,
      reading: this.activeConfig.reading === true,
    });
    // Let the closing chord ring out rather than cutting it short.
    audioEngine.releaseAccompaniment(0.12);
    this.publish();
  }

  /** Applies a batch of target updates; subclasses may override to batch notifications. */
  protected applyTargetPatches(patches: ReadonlyMap<string, Partial<TargetState>>): void {
    for (const [id, patch] of patches) this.setTarget(id, patch);
  }

  protected abstract setTarget(id: string, patch: Partial<TargetState>): void;
  protected abstract advanceWaitAfterGroup(groupIndex: number, now: number): void;
  protected abstract beginRestSettle(
    now: number,
    fromBeat: number,
    toBeat: number,
    durationMs: number,
    kind: 'rest' | 'lead',
  ): void;
}
