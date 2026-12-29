import { audioEngine } from '../audio/audioEngine';
import {
  accompanimentAtBeat,
  accompanimentNotes,
  drainDueNotes,
  otherHand,
  rewindCursor,
  tiedDuration,
  type AccompanimentNote,
} from './accompaniment';
import {
  buildRegion,
  noteKey,
  type Exercise,
  type Hand,
  type HandFilter,
  type Region,
} from '../music/exercises';
import { midiToSpelledName } from '../music/pitch';
import { prefersReducedMotion } from '../lib/motion';

/**
 * Two-hand exercise engine.
 *
 * Framework-free on purpose: it owns all timing and scoring, exposes an
 * immutable snapshot for React and a small clock API for the smooth playhead
 * and falling notes. Both MIDI input and the on-screen keyboard feed it
 * through `noteOn`.
 */

/**
 * `wait`: waits for every note. `timed`: count-in then runs on the clock.
 * `step`: no clock and no scoring — walk the slice one group at a time with
 * `step(1)` / `step(-1)`, hearing each group as it becomes current.
 */
export type PracticeMode = 'wait' | 'timed' | 'step';

export interface PracticeConfig {
  mode: PracticeMode;
  hands: HandFilter;
  /** Tempo as a fraction of the exercise's base tempo, 0.4 – 1. */
  tempoScale: number;
  loop: boolean;
  /** Loop range in 0-based bars, inclusive. */
  fromBar: number;
  toBar: number;
  /** Click during the count-in and timed play. The count-in itself always clicks. */
  click: boolean;
  /**
   * Tandem plays the unplayed hand when the player practises one hand:
   * on the score clock in timed mode, and step by step in wait mode.
   * Always off when both hands are selected or during a reading run.
   */
  accompany: boolean;
  /**
   * One-pass reading run: wraps timed mode with no loop, the full piece and
   * count-in, and hides player guidance in the UI.
   */
  reading?: boolean;
  /**
   * Rhythm-tap reading drills: a tap (or any key press) hits the current
   * rhythm group regardless of pitch. Only meaningful in timed reading runs.
   */
  rhythmTap?: boolean;
}

export type EnginePhase = 'idle' | 'countin' | 'playing' | 'settle' | 'complete';
export type TargetStatus = 'pending' | 'hit' | 'missed';
export type Grade = 'perfect' | 'good' | null;

export interface TargetState {
  id: string;
  hand: Hand;
  midi: number;
  name: string;
  beat: number;
  duration: number;
  finger?: number;
  /** Index into region.groups. */
  group: number;
  status: TargetStatus;
  grade: Grade;
  /** 1 for a clean hit, 0.75 for a slightly early/late hit, 0 otherwise. */
  credit: number;
}

export interface BarResult {
  /** 0-based bar number in the exercise. */
  bar: number;
  overall: number;
  expected: number;
  hits: number;
  missed: number;
  strays: number;
  /** Notes left unplayed in this bar, in written order. */
  missedNotes: { hand: Hand; midi: number; name: string }[];
}

export interface PassSummary {
  /** 1-based pass number within the run. */
  pass: number;
  overall: number;
  /** Null when that hand was left out of this pass. */
  left: number | null;
  right: number | null;
  expected: { left: number; right: number };
  hits: { left: number; right: number };
  strays: { left: number; right: number; none: number };
  perfect: number;
  good: number;
  missed: number;
  /** Bar-by-bar breakdown for the post-run review, sorted by bar. */
  bars: BarResult[];
  /** Overall ≥ 90 and every hand played scored ≥ 90. */
  clean: boolean;
}

export interface RunSummary {
  exerciseId: string;
  mode: PracticeMode;
  hands: HandFilter;
  tempoScale: number;
  startedAt: number;
  endedAt: number;
  durationMs: number;
  passes: PassSummary[];
  best: PassSummary;
  cleanPasses: number;
  /** True when every pass in the run was clean. */
  clean: boolean;
  /** True for a one-pass reading run (timed, full piece, no loop). */
  reading: boolean;
}

export interface FeedbackEvent {
  seq: number;
  kind: 'perfect' | 'good' | 'missed' | 'stray';
  hand: Hand | null;
  midi: number;
  name: string;
}

export interface EngineSnapshot {
  phase: EnginePhase;
  config: PracticeConfig;
  region: Region;
  /** 1-based pass number of the current (or last) pass. */
  pass: number;
  /** Group the player should be playing now, or -1. */
  activeGroup: number;
  targets: readonly TargetState[];
  /** Score for the pass in progress (or the just-finished pass). */
  live: PassSummary;
  lastPass: PassSummary | null;
  run: RunSummary | null;
  feedback: FeedbackEvent | null;
  /** Count-in beats shown so far (-1 before it starts). */
  countInBeat: number;
  countInBeats: number;
  /** Friendly explanation when the chosen slice has nothing to play. */
  notice: string | null;
}

export const CLEAN_SCORE = 90;
export const CLEAN_PASSES = 2;

const COUNT_IN_LEAD_MS = 140;
const PASS_TAIL_MS = 140;
const WAIT_SETTLE_MS = 220;
const WAIT_LOOP_GAP_MS = 900;
/** How far ahead accompaniment notes are scheduled, matching the click lookahead. */
const ACCOMP_LOOKAHEAD_MS = 150;
/** Notes whose moment passed longer ago than this are skipped, not replayed. */
const ACCOMP_PAST_MS = 40;
const ACCOMP_VELOCITY = 64;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function pct(ratio: number): number {
  return Math.round(100 * clamp(ratio, 0, 1));
}

function emptyStrays(): { left: number; right: number; none: number } {
  return { left: 0, right: 0, none: 0 };
}

export class ExerciseEngine {
  private readonly exercise: Exercise;
  private config: PracticeConfig;
  private activeConfig: PracticeConfig;
  private region: Region;
  private targets: readonly TargetState[] = [];
  private strays = emptyStrays();
  /** Stray key presses charged to each 0-based bar during the current pass. */
  private strayBars = new Map<number, number>();

  private phase: EnginePhase = 'idle';
  private pass = 1;
  private activeGroup = -1;
  private lastPass: PassSummary | null = null;
  private run: RunSummary | null = null;
  private passResults: PassSummary[] = [];
  private feedback: FeedbackEvent | null = null;
  private feedbackSeq = 0;

  // Clock: timeForBeat(beat) = anchorTime + (beat - anchorBeat) * beatMs().
  private anchorBeat = 0;
  private anchorTime = 0;
  private countInBeats = 0;
  private countInBeatShown = -1;
  private nextClickBeat = 0;
  private audioReady = false;

  // Accompaniment (Tandem plays the unselected hand).
  private accompNotes: readonly AccompanimentNote[] = [];
  private accompCursor = 0;

  // Settle phase (breath between wait-mode groups, an all-hand rest, or
  // between loop passes).
  private settleKind: 'group' | 'rest' | 'lead' | 'pass' = 'group';
  private settleUntil = 0;
  private settleBeat = 0;
  private settleFromBeat = 0;
  private settleToBeat = 0;
  private settleDuration = 0;

  private runStartedAt = 0;
  private runStartedPerf = 0;

  private paused = false;
  private pauseStartedAt: number | null = null;
  private notice: string | null = null;

  private loopId: number | null = null;
  private loopKind: 'raf' | 'timeout' | null = null;
  private startToken = 0;
  private disposed = false;

  private readonly listeners = new Set<() => void>();
  private snapshot: EngineSnapshot;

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

  private sanitize(config: PracticeConfig): PracticeConfig {
    const reading = config.reading === true;
    const mode: PracticeMode = reading ? 'timed' : config.mode;
    const lastBar = Math.max(0, this.exercise.barCount - 1);
    const { fromBar, toBar } = reading
      ? { fromBar: 0, toBar: lastBar }
      : this.clampBars(config.fromBar, config.toBar);
    return {
      ...config,
      mode,
      reading,
      loop: reading || mode === 'step' ? false : config.loop,
      accompany: reading ? false : config.accompany === true && config.hands !== 'both',
      rhythmTap: reading && config.rhythmTap === true,
      fromBar,
      toBar,
      tempoScale: clamp(Math.round(config.tempoScale * 100) / 100, 0.4, 1),
    };
  }

  private clampBars(fromBar: number, toBar: number): { fromBar: number; toBar: number } {
    const last = Math.max(0, this.exercise.barCount - 1);
    const a = clamp(Math.round(fromBar), 0, last);
    const b = clamp(Math.round(toBar), 0, last);
    return a <= b ? { fromBar: a, toBar: b } : { fromBar: b, toBar: a };
  }

  private buildCurrentRegion(): Region {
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
      const nextBeat = Math.floor(this.passBeatAt(performance.now())) + 1;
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

  // ── Transport ───────────────────────────────────────────────────────────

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
    this.passResults = [];
    this.pass = 1;
    this.run = null;
    this.lastPass = null;
    this.feedback = null;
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
        this.restsCover(region.fromBeat, firstBeat)
      ) {
        const gapMs = Math.max(120, (firstBeat - region.fromBeat) * this.beatMs());
        this.beginRestSettle(now, region.fromBeat, firstBeat, gapMs, 'lead');
      } else {
        this.playWaitAccompaniment(0);
      }
    } else {
      const beatMs = this.beatMs();
      this.countInBeats = Math.max(1, Math.round(this.exercise.barBeats));
      this.countInBeatShown = -1;
      this.anchorBeat = region.fromBeat;
      this.anchorTime = now + COUNT_IN_LEAD_MS + this.countInBeats * beatMs;
      this.nextClickBeat = -this.countInBeats;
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
    if (!this.audioReady) return;
    const context = audioEngine.ctx;
    if (!context) return;
    const group = this.region.groups[this.activeGroup];
    if (!group) return;
    // Fade the previous step before striking the next one.
    audioEngine.releaseAccompaniment(0.05);
    const at = context.currentTime + 0.005;
    for (const note of group.notes) {
      if (note.attack === false) continue;
      const durationSec = (tiedDuration(this.exercise, note) * this.beatMs()) / 1000;
      audioEngine.playScheduled(note.midi, ACCOMP_VELOCITY, at, durationSec);
    }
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

  private cancelRun(): void {
    this.startToken += 1;
    this.stopLoop();
    this.silenceAccompaniment();
  }

  /** Stop any accompaniment that is sounding or scheduled to sound. */
  private silenceAccompaniment(): void {
    audioEngine.cancelScheduledAccompaniment();
    audioEngine.releaseAccompaniment(0.06);
  }

  private resetIdle(): void {
    this.stopLoop();
    this.phase = 'idle';
    this.pass = 1;
    this.activeGroup = -1;
    this.run = null;
    this.lastPass = null;
    this.passResults = [];
    this.feedback = null;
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

  // ── Clock helpers ───────────────────────────────────────────────────────

  beatMs(): number {
    return 60000 / (this.exercise.baseBpm * this.activeConfig.tempoScale);
  }

  /** Display BPM at the current tempo setting. */
  bpm(): number {
    const raw = this.exercise.baseBpm * this.config.tempoScale;
    return Math.abs(raw - Math.round(raw)) < 0.05 ? Math.round(raw) : Math.round(raw * 10) / 10;
  }

  private timeForBeat(beat: number): number {
    return this.anchorTime + (beat - this.anchorBeat) * this.beatMs();
  }

  /** Wall time collapsed to the pause instant while the engine is paused. */
  private clockNow(now: number = performance.now()): number {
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
  private passBeatAt(now: number): number {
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

  private windowFor(groupIndex: number): { good: number; perfect: number } {
    const groups = this.region.groups;
    const beat = groups[groupIndex]?.beat ?? 0;
    const prev = groups[groupIndex - 1]?.beat;
    const next = groups[groupIndex + 1]?.beat;
    let gap = Infinity;
    if (prev !== undefined) gap = Math.min(gap, beat - prev);
    if (next !== undefined) gap = Math.min(gap, next - beat);
    if (!Number.isFinite(gap)) gap = 1;
    const good = clamp(gap * this.beatMs() * 0.5, 110, 320);
    return { good, perfect: Math.round(good * 0.55) };
  }

  // ── Input ───────────────────────────────────────────────────────────────

  /** Feed a played note (MIDI or on-screen) into the run. */
  noteOn(midi: number, at: number = performance.now()): void {
    if (this.phase !== 'playing' || this.paused) return;
    // Step-through is a listening/walking mode: played keys are ignored.
    if (this.activeConfig.mode === 'step') return;
    if (this.activeConfig.mode === 'wait') {
      this.noteOnWait(midi, at);
    } else if (this.activeConfig.rhythmTap === true) {
      // Rhythm-tap drill: pitch is ignored, the press lands on the current group.
      this.tapTimed(at);
    } else {
      this.noteOnTimed(midi, at);
    }
  }

  /**
   * Rhythm-tap input for reading drills: hits the rhythm group nearest the
   * beat regardless of pitch, or counts a stray when outside its window.
   */
  tap(at: number = performance.now()): void {
    if (this.phase !== 'playing' || this.paused) return;
    if (this.activeConfig.mode !== 'timed' || this.activeConfig.rhythmTap !== true) return;
    this.tapTimed(at);
  }

  private tapTimed(now: number): void {
    let nearestGroup = -1;
    let nearestDist = Infinity;
    for (let groupIndex = 0; groupIndex < this.region.groups.length; groupIndex += 1) {
      const beat = this.region.groups[groupIndex].beat;
      const distance = Math.abs(this.timeForBeat(beat) - now);
      if (distance < nearestDist) {
        nearestDist = distance;
        nearestGroup = groupIndex;
      }
    }
    const pending =
      nearestGroup >= 0
        ? this.targets.filter(
            (target) => target.group === nearestGroup && target.status === 'pending',
          )
        : [];
    const window = nearestGroup >= 0 ? this.windowFor(nearestGroup) : { good: 0, perfect: 0 };
    if (pending.length === 0 || nearestDist > window.good) {
      this.recordStray(60, now);
      this.publish();
      return;
    }
    const grade: Grade = nearestDist <= window.perfect ? 'perfect' : 'good';
    const credit = grade === 'perfect' ? 1 : 0.75;
    for (const target of pending) {
      this.setTarget(target.id, { status: 'hit', grade, credit });
    }
    this.pushFeedback(grade, pending[0].hand, pending[0].midi, pending[0].name);
    this.publish();
  }

  private noteOnWait(midi: number, now: number): void {
    const groupIndex = this.activeGroup;
    const groupNotes = this.region.groups[groupIndex]?.notes ?? [];
    let found: TargetState | undefined;
    for (const note of groupNotes) {
      if (note.midi !== midi) continue;
      const target = this.targets.find(
        (candidate) => candidate.id === noteKey(note) && candidate.status === 'pending',
      );
      if (target) {
        found = target;
        break;
      }
    }

    if (!found) {
      this.recordStray(midi, now);
      this.publish();
      return;
    }

    this.setTarget(found.id, { status: 'hit', grade: 'perfect', credit: 1 });
    this.pushFeedback('perfect', found.hand, midi, found.name);

    const stillPending = this.targets.some(
      (target) => target.group === groupIndex && target.status === 'pending',
    );
    if (!stillPending) {
      const nextIndex = groupIndex + 1;
      const nextBeat = this.region.groups[nextIndex]?.beat;
      if (nextIndex >= this.region.groups.length) {
        this.finishPass(now);
      } else if (nextBeat !== undefined) {
        // If every active hand rests between this group and the next one,
        // auto-advance across the rest in musical time instead of a fixed breath.
        const groupEnd = Math.max(...groupNotes.map((note) => note.beat + note.duration));
        const gap = nextBeat - groupEnd;
        if (gap > 1e-6 && this.restsCover(groupEnd, nextBeat)) {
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
    this.publish();
  }

  /** Starts an automatic timed settle that moves the playhead across a rest. */
  private beginRestSettle(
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

  /** True when every selected hand has written rests covering [from, to]. */
  private restsCover(from: number, to: number): boolean {
    if (to <= from + 1e-6) return false;
    const hands: Hand[] =
      this.activeConfig.hands === 'both'
        ? ['left', 'right']
        : [this.activeConfig.hands as Hand];
    for (const hand of hands) {
      const intervals = this.exercise.rests
        .filter((rest) => rest.hand === hand || rest.hand === 'both')
        .map((rest) => ({
          start: Math.max(from, rest.beat),
          end: Math.min(to, rest.beat + rest.duration),
        }))
        .filter((interval) => interval.end > interval.start + 1e-6)
        .sort((a, b) => a.start - b.start);
      let cursor = from;
      for (const interval of intervals) {
        if (interval.start > cursor + 1e-4) break;
        cursor = Math.max(cursor, interval.end);
        if (cursor >= to - 1e-4) break;
      }
      if (cursor < to - 1e-4) return false;
    }
    return true;
  }

  private noteOnTimed(midi: number, now: number): void {
    let best: TargetState | null = null;
    let bestAbs = Infinity;
    let bestWindow = { good: 0, perfect: 0 };

    for (const target of this.targets) {
      if (target.status !== 'pending' || target.midi !== midi) continue;
      const targetTime = this.timeForBeat(target.beat);
      const delta = now - targetTime;
      const window = this.windowFor(target.group);
      if (Math.abs(delta) > window.good) continue;
      if (Math.abs(delta) < bestAbs) {
        best = target;
        bestAbs = Math.abs(delta);
        bestWindow = window;
      }
    }

    if (!best) {
      // A key outside every open window is a stray, even if a future target
      // needs that pitch later; pending targets become misses when their
      // window closes.
      this.recordStray(midi, now);
      this.publish();
      return;
    }

    const grade: Grade = bestAbs <= bestWindow.perfect ? 'perfect' : 'good';
    const credit = grade === 'perfect' ? 1 : 0.75;
    this.setTarget(best.id, { status: 'hit', grade, credit });
    this.pushFeedback(grade, best.hand, midi, best.name);
    this.publish();
  }

  private recordStray(midi: number, now: number): void {
    let candidates: TargetState[] = [];
    if (this.activeConfig.mode === 'wait') {
      candidates = this.targets.filter(
        (target) => target.group === this.activeGroup && target.status === 'pending',
      );
    } else {
      const nowBeat = this.anchorBeat + (now - this.anchorTime) / this.beatMs();
      let bestDist = Infinity;
      for (const target of this.targets) {
        if (target.status !== 'pending') continue;
        const distance = Math.abs(target.beat - nowBeat);
        if (distance < bestDist - 1e-6) {
          bestDist = distance;
          candidates = [target];
        } else if (Math.abs(distance - bestDist) <= 1e-6) {
          candidates.push(target);
        }
      }
      if (bestDist > 1.25) candidates = [];
    }

    let hand: Hand | null = null;
    if (candidates.length > 0) {
      const handsPresent = new Set(candidates.map((target) => target.hand));
      if (handsPresent.size > 1) {
        // Both hands have notes waiting: charge the hand whose note is closest
        // in pitch, and treat a tie as unattributed.
        const left = candidates.filter((target) => target.hand === 'left');
        const right = candidates.filter((target) => target.hand === 'right');
        const distanceTo = (list: TargetState[]) =>
          Math.min(...list.map((target) => Math.abs(target.midi - midi)));
        const dl = distanceTo(left);
        const dr = distanceTo(right);
        hand = dl < dr ? 'left' : dr < dl ? 'right' : null;
      } else {
        // Only one hand has notes in this step. Compare against the other
        // hand's pending notes so a wrong-hand note is charged to its own
        // hand rather than unfairly dragging down the active hand.
        const only = candidates[0].hand;
        const other: Hand = only === 'left' ? 'right' : 'left';
        const otherPending = this.targets.filter(
          (target) => target.status === 'pending' && target.hand === other,
        );
        if (otherPending.length === 0) {
          // There is nothing pending for the other hand to compare against;
          // leave the stray unattributed rather than penalising this hand's
          // score for a note that may have come from the other hand.
          hand = null;
        } else {
          const distanceTo = (list: TargetState[]) =>
            Math.min(...list.map((target) => Math.abs(target.midi - midi)));
          const dOnly = distanceTo(candidates);
          const dOther = distanceTo(otherPending);
          hand = dOther < dOnly ? other : dOnly < dOther ? only : null;
        }
      }
    }

    this.strays[hand ?? 'none'] += 1;
    const bar = this.strayBarAt(now);
    this.strayBars.set(bar, (this.strayBars.get(bar) ?? 0) + 1);
    this.pushFeedback('stray', hand, midi);
  }

  /** 0-based bar holding a beat, clamped to the current slice. */
  private barForBeat(beat: number): number {
    const last = Math.max(this.region.fromBeat, this.region.toBeat - 1e-6);
    const clamped = clamp(beat, this.region.fromBeat, last);
    return Math.floor(clamped / this.exercise.barBeats + 1e-6);
  }

  /** Where a stray landed: the current wait step or the clock position. */
  private strayBarAt(now: number): number {
    if (this.activeConfig.mode !== 'timed') {
      const beat = this.region.groups[this.activeGroup]?.beat ?? this.region.fromBeat;
      return this.barForBeat(beat);
    }
    const at = this.clockNow(now);
    const beat = this.anchorBeat + (at - this.anchorTime) / this.beatMs();
    return this.barForBeat(beat);
  }

  private setTarget(id: string, patch: Partial<TargetState>): void {
    this.targets = this.targets.map((target) =>
      target.id === id ? { ...target, ...patch } : target,
    );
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

  private ensureLoop(): void {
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

  private stopLoop(): void {
    if (this.loopId === null) return;
    if (this.loopKind === 'timeout') window.clearTimeout(this.loopId);
    else cancelAnimationFrame(this.loopId);
    this.loopId = null;
    this.loopKind = null;
  }

  private isActive(): boolean {
    return this.phase === 'countin' || this.phase === 'playing' || this.phase === 'settle';
  }

  tick(now: number = performance.now()): void {
    if (this.phase === 'idle' || this.phase === 'complete' || this.paused) return;
    this.scheduleClicks(now);
    this.scheduleAccompaniment(now);
    let changed = false;

    if (this.phase === 'countin') {
      const beat = this.anchorBeat + (now - this.anchorTime) / this.beatMs();
      const shown = clamp(
        Math.floor(beat - (this.region.fromBeat - this.countInBeats)),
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
      for (let index = 0; index < this.targets.length; index += 1) {
        const target = this.targets[index];
        if (target.status !== 'pending') continue;
        const targetTime = this.timeForBeat(target.beat);
        const window = this.windowFor(target.group);
        if (now > targetTime + window.good) {
          this.setTarget(target.id, { status: 'missed', grade: null, credit: 0 });
          this.pushFeedback('missed', target.hand, target.midi);
          changed = true;
        }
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
      this.advanceAfterSettle();
      changed = false;
      this.publish();
      return;
    }

    if (changed) this.publish();
  }

  private advanceAfterSettle(): void {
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
      return;
    }
    // Next loop pass.
    const now = performance.now();
    this.targets = this.freshTargets();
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
      this.anchorTime = now;
    } else {
      this.anchorTime = now;
      this.settleBeat = this.region.groups[0]?.beat ?? this.region.fromBeat;
      this.playWaitAccompaniment(0);
    }
  }

  private finishPass(now: number, forceComplete = false): void {
    const hadPending = this.targets.some((target) => target.status === 'pending');
    // Anything still pending at the end of a timed pass was missed.
    for (const target of this.targets) {
      if (target.status === 'pending') {
        this.setTarget(target.id, { status: 'missed', grade: null, credit: 0 });
      }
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
        this.settleUntil = now + clamp(2 * this.beatMs(), 700, 1600);
      } else {
        this.settleBeat = this.region.groups[this.region.groups.length - 1]?.beat ?? this.region.toBeat;
        this.settleUntil = now + WAIT_LOOP_GAP_MS;
      }
      this.publish();
      return;
    }

    this.completeRun(now);
  }

  private completeRun(now: number): void {
    this.stopLoop();
    this.paused = false;
    this.pauseStartedAt = null;
    this.phase = 'complete';
    this.activeGroup = -1;
    this.settleBeat = this.region.toBeat;
    // The snapshot's pass number must match the last recorded pass (a stop
    // during loop settle used to leave it one ahead of run.passes).
    this.pass = Math.max(1, this.passResults.length);
    const best = this.passResults.reduce((winner, candidate) =>
      candidate.overall >= winner.overall ? candidate : winner,
    );
    const cleanPasses = this.passResults.filter((entry) => entry.clean).length;
    this.run = {
      exerciseId: this.exercise.id,
      mode: this.activeConfig.mode,
      hands: this.activeConfig.hands,
      tempoScale: this.activeConfig.tempoScale,
      startedAt: this.runStartedAt,
      endedAt: Date.now(),
      durationMs: Math.max(0, now - this.runStartedPerf),
      passes: [...this.passResults],
      best,
      cleanPasses,
      clean: this.passResults.length > 0 && cleanPasses === this.passResults.length,
      reading: this.activeConfig.reading === true,
    };
    // Let the closing chord ring out rather than cutting it short.
    audioEngine.releaseAccompaniment(0.12);
    this.publish();
  }

  // ── Summaries ───────────────────────────────────────────────────────────

  private freshTargets(): TargetState[] {
    const targets: TargetState[] = [];
    this.region.groups.forEach((group, groupIndex) => {
      for (const note of group.notes) {
        targets.push({
          id: noteKey(note),
          hand: note.hand,
          midi: note.midi,
          name: note.name,
          beat: note.beat,
          duration: note.duration,
          finger: note.finger,
          group: groupIndex,
          status: 'pending',
          grade: null,
          credit: 0,
        });
      }
    });
    return targets;
  }

  private summarize(passNumber: number): PassSummary {
    const expected = { left: 0, right: 0 };
    const hits = { left: 0, right: 0 };
    const credits = { left: 0, right: 0 };
    let perfect = 0;
    let good = 0;
    let missed = 0;

    for (const target of this.targets) {
      expected[target.hand] += 1;
      if (target.status === 'hit') {
        hits[target.hand] += 1;
        credits[target.hand] += target.credit;
        if (target.grade === 'perfect') perfect += 1;
        else good += 1;
      } else if (target.status === 'missed') {
        missed += 1;
      }
    }

    const scoreFor = (hand: Hand): number | null => {
      if (expected[hand] === 0) return null;
      return pct((credits[hand] - this.strays[hand]) / expected[hand]);
    };
    const left = scoreFor('left');
    const right = scoreFor('right');
    const totalExpected = expected.left + expected.right;
    const totalCredit =
      credits.left + credits.right - this.strays.left - this.strays.right - this.strays.none;
    const overall = totalExpected === 0 ? 0 : pct(totalCredit / totalExpected);
    const clean =
      totalExpected > 0 &&
      overall >= CLEAN_SCORE &&
      (left === null || left >= CLEAN_SCORE) &&
      (right === null || right >= CLEAN_SCORE);

    return {
      pass: passNumber,
      overall,
      left,
      right,
      expected,
      hits,
      strays: { ...this.strays },
      perfect,
      good,
      missed,
      bars: this.summarizeBars(),
      clean,
    };
  }

  /** Per-bar credit, misses and strays for the current pass state. */
  private summarizeBars(): BarResult[] {
    interface Accumulator {
      expected: number;
      hits: number;
      credit: number;
      missed: number;
      strays: number;
      missedNotes: BarResult['missedNotes'];
    }
    const bars = new Map<number, Accumulator>();
    const entryFor = (bar: number): Accumulator => {
      let entry = bars.get(bar);
      if (!entry) {
        entry = { expected: 0, hits: 0, credit: 0, missed: 0, strays: 0, missedNotes: [] };
        bars.set(bar, entry);
      }
      return entry;
    };
    for (const target of this.targets) {
      const entry = entryFor(this.barForBeat(target.beat));
      entry.expected += 1;
      if (target.status === 'hit') {
        entry.hits += 1;
        entry.credit += target.credit;
      } else if (target.status === 'missed') {
        entry.missed += 1;
        entry.missedNotes.push({ hand: target.hand, midi: target.midi, name: target.name });
      }
    }
    for (const [bar, count] of this.strayBars) {
      entryFor(bar).strays += count;
    }
    return [...bars.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([bar, entry]) => ({
        bar,
        overall: entry.expected === 0 ? 0 : pct((entry.credit - entry.strays) / entry.expected),
        expected: entry.expected,
        hits: entry.hits,
        missed: entry.missed,
        strays: entry.strays,
        missedNotes: entry.missedNotes,
      }));
  }

  private buildSnapshot(live: PassSummary): EngineSnapshot {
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

  private publish(): void {
    if (this.disposed) return;
    this.snapshot = this.buildSnapshot(this.summarize(this.pass));
    for (const listener of [...this.listeners]) listener();
  }

  // ── Accompaniment: Tandem plays the unselected hand ─────────────────────

  /** Timed play: schedule the other hand's notes against the score clock. */
  private scheduleAccompaniment(now: number): void {
    if (!this.audioReady || !this.activeConfig.accompany) return;
    if (this.activeConfig.mode !== 'timed') return;
    if (this.phase !== 'countin' && this.phase !== 'playing') return;
    const context = audioEngine.ctx;
    if (!context) return;
    const { due, cursor } = drainDueNotes(
      this.accompNotes,
      this.accompCursor,
      (beat) => this.timeForBeat(beat),
      now,
      ACCOMP_LOOKAHEAD_MS,
      ACCOMP_PAST_MS,
    );
    this.accompCursor = cursor;
    for (const { note, at } of due) {
      const audioTime = context.currentTime + Math.max(0, (at - now) / 1000);
      const durationSec = (note.duration * this.beatMs()) / 1000;
      audioEngine.playScheduled(note.midi, ACCOMP_VELOCITY, audioTime, durationSec);
    }
  }

  /**
   * Wait mode has no clock: whenever a step becomes current, sound any
   * other-hand notes written on that same beat so the player hears the full
   * texture before playing their side.
   */
  private playWaitAccompaniment(groupIndex: number): void {
    if (!this.audioReady || !this.activeConfig.accompany) return;
    if (this.activeConfig.mode !== 'wait' || this.phase !== 'playing') return;
    const hand = otherHand(this.activeConfig.hands);
    const group = this.region.groups[groupIndex];
    if (!hand || !group) return;
    const context = audioEngine.ctx;
    if (!context) return;
    for (const note of accompanimentAtBeat(this.exercise, group.beat, hand)) {
      const durationSec = (note.duration * this.beatMs()) / 1000;
      audioEngine.playScheduled(note.midi, ACCOMP_VELOCITY, context.currentTime, durationSec);
    }
  }

  // ── Metronome clicks for count-in and timed play ────────────────────────

  private scheduleClicks(now: number): void {
    if (!this.audioReady) return;
    const context = audioEngine.ctx;
    if (!context) return;
    const timed = this.activeConfig.mode === 'timed';
    if (!timed) return;
    if (this.phase !== 'countin' && this.phase !== 'playing') return;

    for (let guard = 0; guard < 16; guard += 1) {
      const beatIndex = this.nextClickBeat;
      if (beatIndex >= 1e8) return;
      if (beatIndex < -this.countInBeats) {
        this.nextClickBeat = -this.countInBeats;
        continue;
      }
      // Count-in beats (-countInBeats … -1) always click; music beats follow the toggle.
      if (beatIndex >= 0 && !this.activeConfig.click) {
        // Keep the next beat pointer near the playhead so re-enabling clicks
        // mid-pass resumes on the next beat instead of replaying the past.
        const next = Math.max(beatIndex, Math.floor(this.passBeatAt(now)) + 1);
        this.nextClickBeat = next;
        return;
      }
      if (beatIndex < 0 && this.phase === 'playing') {
        this.nextClickBeat = 0;
        continue;
      }
      // Clicks are laid out on the pass-relative beat grid, so a tempo change
      // that leaves a fractional anchorBeat still lands on the right beats.
      const at = this.timeForBeat(this.region.fromBeat + beatIndex);
      if (at > now + 130) return;
      if (at >= now - 30) {
        const relative = beatIndex + this.countInBeats;
        const accent = relative % Math.max(1, this.countInBeats) === 0;
        const audioTime = context.currentTime + Math.max(0, (at - now) / 1000);
        audioEngine.playClick(audioTime, accent);
      }
      this.nextClickBeat = beatIndex + 1;
    }
  }
}
