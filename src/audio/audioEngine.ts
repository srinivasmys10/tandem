import { midiToFrequency } from '../music/piano';

type VoiceBus = 'piano' | 'accompany';

interface Voice {
  note: number;
  keyDown: boolean;
  envelope: GainNode;
  filter: BiquadFilterNode;
  oscillators: OscillatorNode[];
  /** Piano = the player's own keys mirrored to speakers; accompany = Tandem's playback. */
  bus: VoiceBus;
  /** Input source that owns a piano voice (null for accompaniment voices). */
  source: string | null;
  /** AudioContext time at which this voice starts. */
  scheduledAt: number;
}

const SILENCE = 0.0001;
const ACCOMPANY_BUS_GAIN = 0.75;

const PARTIALS: ReadonlyArray<{
  ratio: number;
  gain: number;
  type: OscillatorType;
  detune: number;
}> = [
  { ratio: 1, gain: 0.6, type: 'triangle', detune: -2 },
  { ratio: 1, gain: 0.33, type: 'sine', detune: 3 },
  { ratio: 2.002, gain: 0.22, type: 'sine', detune: 0 },
  { ratio: 3.006, gain: 0.09, type: 'sine', detune: 0 },
  { ratio: 4.012, gain: 0.04, type: 'sine', detune: 0 },
];

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Contexts that need a resume gesture, including iOS `interrupted`. */
export function shouldResumeAudioContext(state: string): boolean {
  return state === 'suspended' || state === 'interrupted';
}

type AudioContextConstructor = typeof AudioContext;

function getAudioContextConstructor(): AudioContextConstructor | null {
  if (typeof window === 'undefined') return null;
  const legacy = window as typeof window & { webkitAudioContext?: AudioContextConstructor };
  return window.AudioContext ?? legacy.webkitAudioContext ?? null;
}

/**
 * Small Web Audio synth + click generator.
 *
 * The app piano is off by default so it can sit quietly beside your piano's own
 * sound. Metronome clicks always route through their own bus.
 */
class AudioEngine {
  private context: AudioContext | null = null;
  private pianoBus: GainNode | null = null;
  private accompanimentBus: GainNode | null = null;
  private clickBus: GainNode | null = null;
  private voices: Voice[] = [];
  private clicks: { oscillator: OscillatorNode; gain: GainNode }[] = [];
  private pianoEnabled = false;
  private pianoVolume = 0.7;
  private accompanimentVolume = ACCOMPANY_BUS_GAIN;
  private pedalDown = false;

  get ctx(): AudioContext | null {
    return this.context;
  }

  /** Create the audio graph on demand. Does not resume a suspended context. */
  ensureContext(): AudioContext | null {
    if (this.context) return this.context;
    const Ctor = getAudioContextConstructor();
    if (!Ctor) return null;

    let context: AudioContext;
    try {
      context = new Ctor({ latencyHint: 'interactive' });
    } catch {
      return null;
    }

    const master = context.createGain();
    master.gain.value = 0.82;

    const compressor = context.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.2;

    master.connect(compressor);
    compressor.connect(context.destination);

    const pianoBus = context.createGain();
    pianoBus.gain.value = this.pianoVolume;
    pianoBus.connect(master);

    // Tandem's own playback (the other hand, step-through cues) has its own
    // bus so it plays whether or not the player's keys are mirrored.
    const accompanimentBus = context.createGain();
    accompanimentBus.gain.value = this.accompanimentVolume;
    accompanimentBus.connect(master);

    const clickBus = context.createGain();
    clickBus.gain.value = 0.55;
    clickBus.connect(master);

    this.context = context;
    this.pianoBus = pianoBus;
    this.accompanimentBus = accompanimentBus;
    this.clickBus = clickBus;
    return context;
  }

  /** Must be called from a user gesture before sound can play. */
  async unlock(): Promise<AudioContext | null> {
    const context = this.ensureContext();
    if (!context) return null;
    // iOS interruptions (a phone call, another app taking audio) leave the
    // context in the non-standard `interrupted` state; resume that too.
    if (shouldResumeAudioContext(context.state)) {
      try {
        // If the browser refuses to resume outside a gesture, the promise can
        // stay pending; never let that stall starting a practise run.
        await Promise.race([
          context.resume(),
          new Promise<void>((resolve) => window.setTimeout(resolve, 200)),
        ]);
      } catch {
        // The browser may still refuse until the next gesture.
      }
    }
    return context;
  }

  setPianoEnabled(enabled: boolean): void {
    this.pianoEnabled = enabled;
    if (!enabled) this.releaseAll(0.05, 'piano');
  }

  setPianoVolume(volume: number): void {
    this.pianoVolume = clamp(volume, 0, 1);
    if (this.pianoBus && this.context) {
      this.pianoBus.gain.setTargetAtTime(this.pianoVolume, this.context.currentTime, 0.03);
    }
  }

  /** Volume of Tandem's playback bus (accompaniment, step cues, previews). */
  setAccompanimentVolume(volume: number): void {
    this.accompanimentVolume = clamp(volume, 0, 1);
    if (this.accompanimentBus && this.context) {
      this.accompanimentBus.gain.setTargetAtTime(
        this.accompanimentVolume,
        this.context.currentTime,
        0.03,
      );
    }
  }

  getAccompanimentVolume(): number {
    return this.accompanimentVolume;
  }

  /** Reset playing state when the MIDI device changes or disappears. */
  reset(): void {
    this.pedalDown = false;
    this.releaseAll(0.05, 'piano');
  }

  noteOn(note: number, velocity: number, source = 'default'): void {
    if (!this.pianoEnabled) return;
    const context = this.context ?? this.ensureContext();
    if (!context || !this.pianoBus) return;
    if (context.state !== 'running') return;
    this.startVoice(note, velocity, context.currentTime, 'piano', undefined, source);
  }

  /**
   * Plays a note on Tandem's own accompaniment bus at a scheduled
   * AudioContext time, whether or not the player's keys are mirrored.
   * `durationSec` shortens the natural decay so accompaniment notes release
   * near their written length; omit it to let the note ring as written.
   */
  playScheduled(note: number, velocity: number, when: number, durationSec?: number): void {
    const context = this.context ?? this.ensureContext();
    if (!context || !this.accompanimentBus) return;
    if (context.state !== 'running') return;
    const startAt = Math.max(when, context.currentTime);
    this.startVoice(note, velocity, startAt, 'accompany', durationSec);
  }

  /** Silences accompaniment voices that start at or after `fromWhen`. */
  cancelScheduledAccompaniment(fromWhen = 0): void {
    const context = this.context;
    if (!context) return;
    const now = context.currentTime;
    for (const voice of Array.from(this.voices)) {
      if (voice.bus !== 'accompany' || voice.scheduledAt < fromWhen - 1e-4) continue;
      this.silenceVoice(voice, now);
    }
  }

  /** Fades every accompaniment voice (used when the feature is switched off). */
  releaseAccompaniment(releaseSeconds = 0.1): void {
    const now = this.context?.currentTime ?? 0;
    for (const voice of Array.from(this.voices)) {
      if (voice.bus === 'accompany') this.releaseVoice(voice, now, releaseSeconds);
    }
  }

  noteOff(note: number, source = 'default'): void {
    for (const voice of this.voices.filter(
      (candidate) =>
        candidate.bus === 'piano' &&
        candidate.note === note &&
        candidate.source === source,
    )) {
      voice.keyDown = false;
      if (!this.pedalDown) this.releaseVoice(voice);
    }
  }

  setSustain(down: boolean): void {
    this.pedalDown = down;
    if (!down) {
      for (const voice of this.voices.filter(
        (candidate) => candidate.bus === 'piano' && !candidate.keyDown,
      )) {
        this.releaseVoice(voice);
      }
    }
  }

  releaseAll(releaseSeconds = 0.12, bus?: VoiceBus): void {
    const context = this.context;
    const now = context?.currentTime ?? 0;
    for (const voice of Array.from(this.voices)) {
      if (bus !== undefined && voice.bus !== bus) continue;
      this.releaseVoice(voice, now, releaseSeconds);
    }
  }

  /**
   * Starts one piano voice at `when` on the chosen bus. Piano-bus voices stay
   * key-held until noteOff/sustain; accompaniment voices decay naturally, or
   * close to `durationSec` when given.
   */
  private startVoice(
    note: number,
    velocity: number,
    when: number,
    bus: VoiceBus,
    durationSec?: number,
    source: string | null = null,
  ): void {
    const context = this.context;
    const targetBus = bus === 'piano' ? this.pianoBus : this.accompanimentBus;
    if (!context || !targetBus) return;
    if (context.state !== 'running') return;

    const startAt = Math.max(when, context.currentTime);

    if (bus === 'piano') {
      // Re-striking a held key ends that source's old voice quickly, even with
      // the pedal down. Voices held by another input source keep sounding.
      for (const voice of this.voices.filter(
        (candidate) =>
          candidate.bus === 'piano' &&
          candidate.note === note &&
          candidate.source === source,
      )) {
        this.releaseVoice(voice, startAt, 0.04);
      }
    }

    const frequency = midiToFrequency(note);
    const velocityNorm = clamp(velocity, 1, 127) / 127;
    const peak = 0.025 + 0.19 * velocityNorm ** 1.3;
    const naturalDecay = clamp(5.2 - (note - 21) * 0.035, 1.8, 5.2);
    const decay =
      durationSec === undefined
        ? naturalDecay
        : clamp(durationSec + 0.35, 0.3, naturalDecay);
    const sustainPoint = Math.min(0.3, decay * 0.5);

    const envelope = context.createGain();
    // Start from the noise floor rather than zero so an early release can always
    // use an exponential fade without ramping up from an invalid zero value.
    envelope.gain.setValueAtTime(SILENCE, startAt);
    envelope.gain.linearRampToValueAtTime(peak, startAt + 0.008);
    envelope.gain.exponentialRampToValueAtTime(
      Math.max(peak * 0.34, SILENCE * 2),
      startAt + sustainPoint,
    );
    envelope.gain.exponentialRampToValueAtTime(SILENCE, startAt + decay);

    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(
      Math.min(9500, 1500 + frequency * 3.2 + velocityNorm * 2600),
      startAt,
    );
    filter.Q.setValueAtTime(0.4, startAt);

    filter.connect(envelope);
    envelope.connect(targetBus);

    const oscillators: OscillatorNode[] = [];
    for (const partial of PARTIALS) {
      const oscillator = context.createOscillator();
      oscillator.type = partial.type;
      oscillator.frequency.setValueAtTime(frequency * partial.ratio, startAt);
      oscillator.detune.setValueAtTime(partial.detune, startAt);

      const partialGain = context.createGain();
      partialGain.gain.setValueAtTime(partial.gain, startAt);

      oscillator.connect(partialGain);
      partialGain.connect(filter);
      oscillator.start(startAt);
      oscillator.stop(startAt + decay + 0.1);
      oscillators.push(oscillator);
    }

    const voice: Voice = {
      note,
      keyDown: bus === 'piano',
      envelope,
      filter,
      oscillators,
      bus,
      source: bus === 'piano' ? source : null,
      scheduledAt: startAt,
    };
    this.voices.push(voice);

    const [firstOscillator] = oscillators;
    firstOscillator.addEventListener(
      'ended',
      () => {
        this.disposeVoice(voice);
      },
      { once: true },
    );
  }

  /** Stops a voice immediately (a scheduled note that must not sound). */
  private silenceVoice(voice: Voice, now: number): void {
    const gain = voice.envelope.gain;
    try {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(SILENCE, now);
    } catch {
      // Already finished.
    }
    for (const oscillator of voice.oscillators) {
      try {
        oscillator.stop(now);
      } catch {
        // Already stopped.
      }
    }
    this.voices = this.voices.filter((candidate) => candidate !== voice);
    this.disposeVoice(voice);
  }

  /** Short, dry click. High accent on beat one. */
  playClick(time: number, accent: boolean): void {
    const context = this.context ?? this.ensureContext();
    const clickBus = this.clickBus;
    if (!context || !clickBus) return;

    const oscillator = context.createOscillator();
    oscillator.type = 'triangle';
    oscillator.frequency.setValueAtTime(accent ? 1568 : 1046, time);

    const gain = context.createGain();
    gain.gain.setValueAtTime(SILENCE, time);
    gain.gain.exponentialRampToValueAtTime(accent ? 0.8 : 0.48, time + 0.002);
    gain.gain.exponentialRampToValueAtTime(SILENCE, time + (accent ? 0.055 : 0.045));

    oscillator.connect(gain);
    gain.connect(clickBus);
    const entry = { oscillator, gain };
    this.clicks.push(entry);
    oscillator.onended = () => {
      this.clicks = this.clicks.filter((candidate) => candidate !== entry);
      try {
        gain.disconnect();
      } catch {
        // Already disconnected.
      }
    };
    oscillator.start(time);
    oscillator.stop(time + 0.08);
  }

  /** Silences every metronome click that was scheduled ahead of time. */
  cancelScheduledClicks(): void {
    const now = this.context?.currentTime ?? 0;
    for (const click of this.clicks) {
      try {
        click.gain.gain.cancelScheduledValues(now);
        click.gain.gain.setValueAtTime(SILENCE, now);
        click.oscillator.stop(now);
      } catch {
        // Already stopped or finished.
      }
    }
    this.clicks = [];
  }

  private releaseVoice(voice: Voice, at?: number, releaseSeconds = 0.24): void {
    const context = this.context;
    if (!context) return;
    const now = at ?? context.currentTime;
    const gain = voice.envelope.gain;

    if (typeof gain.cancelAndHoldAtTime === 'function') {
      gain.cancelAndHoldAtTime(now);
    } else {
      gain.cancelScheduledValues(now);
      gain.setValueAtTime(Math.max(gain.value, SILENCE), now);
    }
    gain.exponentialRampToValueAtTime(SILENCE, now + releaseSeconds);

    const stopAt = now + releaseSeconds + 0.04;
    for (const oscillator of voice.oscillators) {
      try {
        oscillator.stop(stopAt);
      } catch {
        // Already stopped.
      }
    }

    this.voices = this.voices.filter((candidate) => candidate !== voice);
  }

  private disposeVoice(voice: Voice): void {
    this.voices = this.voices.filter((candidate) => candidate !== voice);
    for (const oscillator of voice.oscillators) {
      try {
        oscillator.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    try {
      voice.filter.disconnect();
      voice.envelope.disconnect();
    } catch {
      // Already disconnected.
    }
  }
}

export const audioEngine = new AudioEngine();
