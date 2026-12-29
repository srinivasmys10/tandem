import { audioEngine } from './audioEngine';

const LOOKAHEAD_MS = 25;
const SCHEDULE_WINDOW_SECONDS = 0.12;

type TimerHandle = ReturnType<typeof setTimeout>;
type IntervalHandle = ReturnType<typeof setInterval>;

/**
 * Web Audio lookahead click scheduler.
 *
 * Clicks are scheduled a fraction of a second ahead on the audio clock while a
 * lightweight timer drives the visual beat. Stopping the scheduler clears the
 * interval, visual timers and any clicks already scheduled ahead on the audio
 * clock, so restarting for a new metre always begins cleanly on a downbeat.
 */
export class MetronomeScheduler {
  private bpm: number;
  private readonly beatsPerBar: number;
  private nextClickTime = 0;
  private nextBeat = 0;
  private pulseId = 0;
  private interval: IntervalHandle | null = null;
  private readonly visualTimers = new Set<TimerHandle>();
  private stopped = true;

  constructor(
    bpm: number,
    beatsPerBar: number,
    private readonly onBeat: (beat: number, pulse: number) => void,
  ) {
    this.bpm = Math.max(1, bpm);
    this.beatsPerBar = Math.max(1, Math.round(beatsPerBar));
  }

  setBpm(bpm: number): void {
    this.bpm = Math.max(1, bpm);
  }

  /** Begin scheduling at `now` (audio seconds) with an initial lead-in. */
  start(now: number, leadSeconds = 0.08): void {
    this.stop();
    this.stopped = false;
    this.nextBeat = 0;
    this.nextClickTime = now + leadSeconds;
    this.tick();
    this.interval = setInterval(() => this.tick(), LOOKAHEAD_MS);
  }

  /** Stop scheduling, clear pending visual beats and cancel scheduled clicks. */
  stop(): void {
    this.stopped = true;
    if (this.interval !== null) {
      clearInterval(this.interval);
      this.interval = null;
    }
    for (const timer of this.visualTimers) clearTimeout(timer);
    this.visualTimers.clear();
    audioEngine.cancelScheduledClicks();
  }

  private tick(): void {
    if (this.stopped) return;
    const context = audioEngine.ctx;
    if (!context || context.state === 'closed') return;

    // After a background tab wakes up, skip the clicks that were missed
    // instead of firing a burst of late clicks.
    if (this.nextClickTime < context.currentTime - 0.1) {
      this.nextClickTime = context.currentTime + 0.06;
    }

    while (this.nextClickTime < context.currentTime + SCHEDULE_WINDOW_SECONDS) {
      const beatIndex = this.nextBeat;
      const clickTime = this.nextClickTime;
      const visualBeat = beatIndex % this.beatsPerBar;

      audioEngine.playClick(clickTime, visualBeat === 0);

      const pulseId = ++this.pulseId;
      const delay = Math.max(0, (clickTime - context.currentTime) * 1000);
      const timer = setTimeout(() => {
        this.visualTimers.delete(timer);
        if (this.stopped) return;
        this.onBeat(visualBeat, pulseId);
      }, delay);
      this.visualTimers.add(timer);

      this.nextBeat = (beatIndex + 1) % this.beatsPerBar;
      this.nextClickTime = clickTime + 60 / this.bpm;
    }
  }
}
