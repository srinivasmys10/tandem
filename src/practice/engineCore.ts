import { audioEngine } from '../audio/audioEngine';
import { rewindCursor, type AccompanimentNote } from './accompaniment';
import {
  buildRegion,
  type Exercise,
  type Region,
} from '../music/exercises';
import { prefersReducedMotion } from '../lib/motion';
import type {
  EnginePhase,
  EngineSnapshot,
  FeedbackEvent,
  PassSummary,
  PracticeConfig,
  RunSummary,
  TargetState,
} from './types';
import { clampNumber, emptyStrays, summarizePass } from './scoring';
import { sanitizePracticeConfig } from './config';
import { freshTargets as buildFreshTargets, windowForGroup } from './engineTargets';
import {
  playWaitAccompaniment as playWaitAccompanimentFor,
  scheduleEngineClicks,
  scheduleTimedAccompaniment,
} from './playback';

export const COUNT_IN_LEAD_MS = 140;
export const PASS_TAIL_MS = 140;
export const WAIT_SETTLE_MS = 220;

export const clamp = clampNumber;

/**
 * Shared engine state and non-input concerns: configuration, the transport
 * clock, external-store snapshots, frame-loop scheduling and playback buses.
 * Subclasses add transport lifecycle (engineTransport.ts) and input/scoring
 * (engine.ts).
 */
export abstract class EngineCore {
  protected readonly exercise: Exercise;
  protected config: PracticeConfig;
  protected activeConfig: PracticeConfig;
  protected region: Region;
  protected targets: readonly TargetState[] = [];
  protected strays = emptyStrays();
  /** Stray key presses charged to each 0-based bar during the current pass. */
  protected strayBars = new Map<number, number>();

  protected phase: EnginePhase = 'idle';
  protected pass = 1;
  protected activeGroup = -1;
  protected lastPass: PassSummary | null = null;
  protected run: RunSummary | null = null;
  protected passResults: PassSummary[] = [];
  protected feedback: FeedbackEvent | null = null;
  protected feedbackSeq = 0;
  /** Slowest tempo scale used during the current run. */
  protected minTempoScale = 1;

  // Loop gap in timed mode: the next pass's targets exist early so notes played
  // just before beat one of the new pass can still count. The finished pass
  // stays visible until the gap ends.
  protected nextTargets: TargetState[] | null = null;
  protected nextAnchorTime = 0;

  // Clock: timeForBeat(beat) = anchorTime + (beat - anchorBeat) * beatMs().
  protected anchorBeat = 0;
  protected anchorTime = 0;
  protected countInBeats = 0;
  protected countInBeatShown = -1;
  protected nextClickBeat = 0;
  protected audioReady = false;

  // Accompaniment (Tandem plays the unselected hand).
  protected accompNotes: readonly AccompanimentNote[] = [];
  protected accompCursor = 0;

  // Settle phase (breath between wait-mode groups, an all-hand rest, or
  // between loop passes).
  protected settleKind: 'group' | 'rest' | 'lead' | 'pass' = 'group';
  protected settleUntil = 0;
  protected settleBeat = 0;
  protected settleFromBeat = 0;
  protected settleToBeat = 0;
  protected settleDuration = 0;

  protected runStartedAt = 0;
  protected runStartedPerf = 0;

  protected paused = false;
  protected pauseStartedAt: number | null = null;
  protected notice: string | null = null;

  protected loopId: number | null = null;
  protected loopKind: 'raf' | 'timeout' | null = null;
  protected startToken = 0;
  protected disposed = false;

  protected readonly listeners = new Set<() => void>();
  protected snapshot: EngineSnapshot;

  constructor(exercise: Exercise, config?: Partial<PracticeConfig>) {
    this.exercise = exercise;
    const lastBar = Math.max(0, exercise.barCount - 1);
    this.config = {
      mode: 'wait',
      hands: 'both',
      tempoScale: 0.6,
      loop: false,
      fromBar: 0,
      toBar: lastBar,
      click: true,
      accompany: false,
      reading: false,
      rhythmTap: false,
      ...config,
    };
    this.config = this.sanitize(this.config);
    this.activeConfig = { ...this.config };
    this.region = this.buildCurrentRegion();
    this.targets = this.freshTargets();
    this.snapshot = this.buildSnapshot(this.summarize(1));
  }

  // ── External store ──────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): EngineSnapshot => this.snapshot;

  dispose(): void {
    this.disposed = true;
    this.startToken += 1;
    this.stopLoop();
    this.silenceAccompaniment();
    this.listeners.clear();
  }

  // ── Configuration ───────────────────────────────────────────────────────

  protected sanitize(config: PracticeConfig): PracticeConfig {
    return sanitizePracticeConfig(this.exercise, config);
  }

  protected buildCurrentRegion(): Region {
    return buildRegion(this.exercise, this.config.hands, this.config.fromBar, this.config.toBar);
  }

  /**
   * Structural changes stop any run and start again from idle. Tempo and click
   * changes stay live, exactly as with setTempoScale() and setClick().
   */
  setConfig(patch: Partial<PracticeConfig>): void {
    const next = this.sanitize({ ...this.config, ...patch });
    const structural =
      next.mode !== this.config.mode ||
      next.hands !== this.config.hands ||
      next.loop !== this.config.loop ||
      next.fromBar !== this.config.fromBar ||
      next.toBar !== this.config.toBar ||
      next.reading !== this.config.reading ||
      (next.rhythmTap === true) !== (this.config.rhythmTap === true);

    if (structural) {
      this.cancelRun();
      this.config = next;
      this.activeConfig = { ...next };
      this.region = this.buildCurrentRegion();
      this.resetIdle();
      return;
    }

    if (Math.abs(next.tempoScale - this.config.tempoScale) > 1e-9) {
      this.setTempoScale(next.tempoScale);
    }
    if (next.click !== this.config.click) {
      this.setClick(next.click);
    }
    if (next.accompany !== this.config.accompany) {
      this.setAccompany(next.accompany);
    }
    this.config = {
      ...this.config,
      tempoScale: next.tempoScale,
      click: next.click,
      accompany: next.accompany,
    };
  }

  /** Tempo can change at any moment, including mid-pass, without losing the run. */
  setTempoScale(scale: number): void {
    const safe = clamp(Math.round(scale * 100) / 100, 0.4, 1);
    if (Math.abs(safe - this.config.tempoScale) < 1e-9) return;
    const now = this.clockNow();
    const beatNow = this.beatNow(now);
    const timedSettle = this.phase === 'settle' && (this.settleKind === 'rest' || this.settleKind === 'lead');
    const settleElapsed = now - (this.settleUntil - this.settleDuration);
    const settleRatio =
      timedSettle && this.settleDuration > 0
        ? clamp(settleElapsed / this.settleDuration, 0, 1)
        : 1;
    const oldTimeForBeat = (beat: number) => this.timeForBeat(beat);
    if (this.phase === 'countin' || this.phase === 'playing' || this.phase === 'settle') {
      this.minTempoScale = Math.min(this.minTempoScale, safe);
    }
    this.config = { ...this.config, tempoScale: safe };
    this.activeConfig = { ...this.activeConfig, tempoScale: safe };
    if (this.phase === 'countin' || this.phase === 'playing') {
      // Keep the musical position continuous; the count-in and play both re-anchor
      // here so the remaining beats run at the new tempo.
      this.anchorBeat = beatNow;
      this.anchorTime = now;
    } else if (timedSettle) {
      // Rest/lead settles run in musical time, so rebase the remaining portion
      // onto the new tempo instead of finishing at the old duration.
      const gap = Math.abs(this.settleToBeat - this.settleFromBeat);
      const duration = Math.max(120, gap * this.beatMs());
      this.settleDuration = duration;
      this.settleUntil = now + duration * (1 - settleRatio);
    }
    if (
      this.activeConfig.accompany &&
      this.activeConfig.mode === 'timed' &&
      (this.phase === 'countin' || this.phase === 'playing')
    ) {
      // Notes fired into the future at the old tempo were cancelled; rewind the
      // cursor to the first of them so the next tick reschedules them at the
      // new tempo. Notes already sounding (or about to within 30 ms) stay put
      // so nothing is struck twice. Unfired notes keep their cursor position.
      let firstCancelled = this.accompCursor;
      for (let index = 0; index < this.accompCursor; index += 1) {
        if (oldTimeForBeat(this.accompNotes[index].beat) >= now + 30) {
          firstCancelled = index;
          break;
        }
      }
      const context = audioEngine.ctx;
      if (context) audioEngine.cancelScheduledAccompaniment(context.currentTime + 0.03);
      this.accompCursor = firstCancelled;
    }
    this.publish();
  }

  setClick(enabled: boolean): void {
    this.config = { ...this.config, click: enabled };
    this.activeConfig = { ...this.activeConfig, click: enabled };
    if (enabled && this.phase === 'playing' && this.activeConfig.mode === 'timed') {
      // Resume clicks from the next beat instead of replaying stale beats.
      const nextBeat = Math.floor(this.passBeatAt(performance.now()) / this.clickStep()) + 1;
      if (this.nextClickBeat < nextBeat || this.nextClickBeat >= 1e8) {
        this.nextClickBeat = nextBeat;
      }
    }
    this.publish();
  }

  /**
   * Turn "play the other hand" on or off during a run. Turning it on resumes
   * from the current musical position; turning it off fades any accompaniment
   * already sounding (the player's own sound is untouched).
   */
  setAccompany(enabled: boolean): void {
    const safe = enabled === true && this.config.hands !== 'both' && this.config.reading !== true;
    if (safe === this.config.accompany && safe === this.activeConfig.accompany) return;
    this.config = { ...this.config, accompany: safe };
    this.activeConfig = { ...this.activeConfig, accompany: safe };
    if (!safe) {
      audioEngine.releaseAccompaniment(0.08);
    } else if (this.audioReady && !this.paused) {
      if (
        this.activeConfig.mode === 'timed' &&
        (this.phase === 'countin' || this.phase === 'playing')
      ) {
        const now = this.clockNow();
        if (this.phase === 'countin' || this.phase === 'playing') {
          const context = audioEngine.ctx;
          if (context) audioEngine.cancelScheduledAccompaniment(context.currentTime);
          this.accompCursor = rewindCursor(this.accompNotes, (beat) => this.timeForBeat(beat), now);
        }
      } else if (this.activeConfig.mode === 'wait' && this.phase === 'playing' && this.activeGroup >= 0) {
        this.playWaitAccompaniment(this.activeGroup);
      }
    }
    this.publish();
  }

  // ── Clock helpers ───────────────────────────────────────────────────────

  beatMs(): number {
    return 60000 / (this.exercise.baseBpm * this.activeConfig.tempoScale);
  }

  /** Quarter-note beats between clicks: one denominator beat (1 in 4/4, 0.5 in 6/8). */
  protected clickStep(): number {
    return 4 / this.exercise.timeSignature[1];
  }

  /** Display BPM at the current tempo setting. */
  bpm(): number {
    const raw = this.exercise.baseBpm * this.config.tempoScale;
    return Math.abs(raw - Math.round(raw)) < 0.05 ? Math.round(raw) : Math.round(raw * 10) / 10;
  }

  protected timeForBeat(beat: number): number {
    return this.anchorTime + (beat - this.anchorBeat) * this.beatMs();
  }

  /** Wall time collapsed to the pause instant while the engine is paused. */
  protected clockNow(now: number = performance.now()): number {
    return this.paused && this.pauseStartedAt !== null ? this.pauseStartedAt : now;
  }

  /** Current musical position in beats (quarter notes from the start of the piece). */
  beatNow(now: number = performance.now()): number {
    const at = this.clockNow(now);
    const { fromBeat, toBeat, groups } = this.region;
    if (this.phase === 'playing' || this.phase === 'countin') {
      const beat = this.anchorBeat + (at - this.anchorTime) / this.beatMs();
      if (this.phase === 'playing' && this.activeConfig.mode !== 'timed') {
        return groups[this.activeGroup]?.beat ?? toBeat;
      }
      return this.phase === 'countin' ? Math.min(fromBeat, beat) : Math.min(beat, toBeat);
    }
    if (this.phase === 'settle') {
      if (this.settleKind === 'rest' || this.settleKind === 'lead') {
        const elapsed = at - (this.settleUntil - this.settleDuration);
        const ratio = this.settleDuration > 0 ? clamp(elapsed / this.settleDuration, 0, 1) : 1;
        return this.settleFromBeat + (this.settleToBeat - this.settleFromBeat) * ratio;
      }
      return this.settleBeat;
    }
    if (this.phase === 'complete') return toBeat;
    return fromBeat;
  }

  /** Pass-relative beat position (0 at the start of the region), ignoring wait holds. */
  protected passBeatAt(now: number): number {
    const at = this.clockNow(now);
    return (at - this.anchorTime) / this.beatMs() + (this.anchorBeat - this.region.fromBeat);
  }

  /** Fall time for falling notes: three beats, kept within a readable range. */
  leadMs(): number {
    return clamp(3 * this.beatMs(), 1400, 5200);
  }

  /** Live timing values for the falling-note lane. */
  getAnchor(): { anchorTime: number; anchorBeat: number; beatMs: number } {
    // While paused, shift the displayed anchor so consumers using their own
    // performance.now() still see a frozen playhead instead of drift.
    const anchorTime =
      this.paused && this.pauseStartedAt !== null
        ? performance.now() - (this.pauseStartedAt - this.anchorTime)
        : this.anchorTime;
    return { anchorTime, anchorBeat: this.anchorBeat, beatMs: this.beatMs() };
  }

  goodWindowMs(groupIndex: number): number {
    return this.windowFor(groupIndex).good;
  }

  protected windowFor(groupIndex: number): { good: number; perfect: number } {
    return windowForGroup(this.region, this.beatMs(), groupIndex);
  }

  // ── Fixups supplied by subclasses ───────────────────────────────────────

  protected abstract cancelRun(): void;
  protected abstract resetIdle(): void;

  // ── Frame loop ──────────────────────────────────────────────────────────

  protected ensureLoop(): void {
    if (this.loopId !== null || this.disposed || this.paused) return;
    if (this.activeConfig.mode === 'step') return;
    const step = () => {
      this.loopId = null;
      this.loopKind = null;
      this.tick(performance.now());
      if (this.isActive() && !this.paused) this.scheduleLoopStep(step);
    };
    this.scheduleLoopStep(step);
  }

  private scheduleLoopStep(step: () => void): void {
    if (prefersReducedMotion()) {
      // Reduced motion: keep timing/scoring alive without a continuous frame
      // loop. A coarse timer is enough for misses and scheduled clicks.
      this.loopKind = 'timeout';
      this.loopId = window.setTimeout(step, 64);
    } else {
      this.loopKind = 'raf';
      this.loopId = requestAnimationFrame(step);
    }
  }

  protected stopLoop(): void {
    if (this.loopId === null) return;
    if (this.loopKind === 'timeout') window.clearTimeout(this.loopId);
    else cancelAnimationFrame(this.loopId);
    this.loopId = null;
    this.loopKind = null;
  }

  protected isActive(): boolean {
    return this.phase === 'countin' || this.phase === 'playing' || this.phase === 'settle';
  }

  abstract tick(now?: number): void;

  // ── Summaries ───────────────────────────────────────────────────────────

  protected freshTargets(): TargetState[] {
    return buildFreshTargets(this.region);
  }

  protected summarize(passNumber: number): PassSummary {
    return summarizePass(
      this.targets,
      this.strays,
      this.strayBars,
      passNumber,
      this.exercise.timeSignature[0],
    );
  }

  protected buildSnapshot(live: PassSummary): EngineSnapshot {
    return {
      phase: this.phase,
      config: this.config,
      region: this.region,
      pass: this.pass,
      activeGroup: this.activeGroup,
      targets: this.targets,
      live,
      lastPass: this.lastPass,
      run: this.run,
      feedback: this.feedback,
      countInBeat: this.phase === 'countin' ? this.countInBeatShown : -1,
      countInBeats: this.countInBeats,
      notice: this.notice,
    };
  }

  protected publish(): void {
    if (this.disposed) return;
    this.snapshot = this.buildSnapshot(this.summarize(this.pass));
    for (const listener of Array.from(this.listeners)) listener();
  }

  // ── Accompaniment: Tandem plays the unselected hand ─────────────────────

  /** Timed play: schedule the other hand's notes against the score clock. */
  protected scheduleAccompaniment(now: number): void {
    this.accompCursor = scheduleTimedAccompaniment({
      audioReady: this.audioReady,
      accompany: this.activeConfig.accompany,
      mode: this.activeConfig.mode,
      phase: this.phase,
      notes: this.accompNotes,
      cursor: this.accompCursor,
      now,
      beatMs: this.beatMs(),
      timeForBeat: (beat) => this.timeForBeat(beat),
    });
  }

  protected playWaitAccompaniment(groupIndex: number): void {
    playWaitAccompanimentFor({
      audioReady: this.audioReady,
      accompany: this.activeConfig.accompany,
      mode: this.activeConfig.mode,
      phase: this.phase,
      hands: this.activeConfig.hands,
      exercise: this.exercise,
      region: this.region,
      groupIndex,
      beatMs: this.beatMs(),
    });
  }

  // ── Metronome clicks for count-in and timed play ────────────────────────

  protected scheduleClicks(now: number): void {
    this.nextClickBeat = scheduleEngineClicks({
      audioReady: this.audioReady,
      mode: this.activeConfig.mode,
      phase: this.phase,
      click: this.activeConfig.click,
      countInBeats: this.countInBeats,
      clickStepBeats: this.clickStep(),
      nextClickBeat: this.nextClickBeat,
      now,
      fromBeat: this.region.fromBeat,
      passBeatAt: (at) => this.passBeatAt(at),
      timeForBeat: (beat) => this.timeForBeat(beat),
    });
  }

  /** Stop any accompaniment that is sounding or scheduled to sound. */
  protected silenceAccompaniment(): void {
    audioEngine.cancelScheduledAccompaniment();
    audioEngine.releaseAccompaniment(0.06);
  }
}
