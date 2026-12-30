/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '../src/audio/audioEngine';

interface FakeParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
  setTargetAtTime: ReturnType<typeof vi.fn>;
  cancelScheduledValues: ReturnType<typeof vi.fn>;
  cancelAndHoldAtTime: ReturnType<typeof vi.fn>;
}

interface FakeNode {
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
}

function fakeParam(value = 0): FakeParam {
  return {
    value,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
    cancelAndHoldAtTime: vi.fn(),
  };
}

function fakeGain() {
  return { gain: fakeParam(1), connect: vi.fn(), disconnect: vi.fn() } satisfies FakeNode & {
    gain: FakeParam;
  };
}

const originalAudioContext = Object.getOwnPropertyDescriptor(window, 'AudioContext');

let oscillators: Array<{
  type: string;
  frequency: FakeParam;
  detune: FakeParam;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
  addEventListener: ReturnType<typeof vi.fn>;
}> = [];
let context: {
  state: string;
  currentTime: number;
  destination: object;
  createGain: ReturnType<typeof vi.fn>;
  createDynamicsCompressor: ReturnType<typeof vi.fn>;
  createBiquadFilter: ReturnType<typeof vi.fn>;
  createOscillator: ReturnType<typeof vi.fn>;
  resume: ReturnType<typeof vi.fn>;
};

beforeEach(() => {
  oscillators = [];
  const compressor = {
    threshold: fakeParam(),
    knee: fakeParam(),
    ratio: fakeParam(),
    attack: fakeParam(),
    release: fakeParam(),
    connect: vi.fn(),
    disconnect: vi.fn(),
  };
  context = {
    state: 'suspended',
    currentTime: 2,
    destination: {},
    createGain: vi.fn(() => fakeGain()),
    createDynamicsCompressor: vi.fn(() => compressor),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: fakeParam(),
      Q: fakeParam(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createOscillator: vi.fn(() => {
      const oscillator = {
        type: 'sine',
        frequency: fakeParam(),
        detune: fakeParam(),
        connect: vi.fn(),
        disconnect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
        addEventListener: vi.fn(),
      };
      oscillators.push(oscillator);
      return oscillator;
    }),
    resume: vi.fn(async () => {
      context.state = 'running';
    }),
  };
  const FakeAudioContext = vi.fn(function FakeAudioContext() {
    return context;
  });
  Object.defineProperty(window, 'AudioContext', {
    configurable: true,
    writable: true,
    value: FakeAudioContext,
  });
  const internal = audioEngine as unknown as Record<string, unknown>;
  internal.context = null;
  internal.pianoBus = null;
  internal.accompanimentBus = null;
  internal.clickBus = null;
  internal.voices = [];
  internal.clicks = [];
  internal.pianoEnabled = false;
  internal.pianoVolume = 0.7;
  internal.accompanimentVolume = 0.75;
  internal.pedalDown = false;
});

afterEach(() => {
  if (originalAudioContext) {
    Object.defineProperty(window, 'AudioContext', originalAudioContext);
  } else {
    delete (window as { AudioContext?: unknown }).AudioContext;
  }
});

describe('Web Audio engine', () => {
  it('creates and unlocks the audio graph, and clamps bus volumes', async () => {
    expect(audioEngine.ensureContext()).toBe(context);
    expect(audioEngine.ctx).toBe(context);
    expect(context.resume).not.toHaveBeenCalled();
    await audioEngine.unlock();
    expect(context.resume).toHaveBeenCalledTimes(1);

    audioEngine.setPianoVolume(2);
    audioEngine.setAccompanimentVolume(-1);
    expect(audioEngine.getAccompanimentVolume()).toBe(0);
    audioEngine.setAccompanimentVolume(0.4);
    expect(audioEngine.getAccompanimentVolume()).toBe(0.4);

    audioEngine.setPianoEnabled(true);
    audioEngine.noteOn(60, 90);
    expect(context.createOscillator).toHaveBeenCalled();
    expect(oscillators.length).toBeGreaterThan(0);
    const first = oscillators[0];
    expect(first.start).toHaveBeenCalled();
    expect(first.stop).toHaveBeenCalled();

    // Piano voices stay held until note-off, and sustain defers the release.
    const voicesAfterNote = (audioEngine as unknown as { voices: unknown[] }).voices.length;
    expect(voicesAfterNote).toBeGreaterThan(0);
    audioEngine.setSustain(true);
    audioEngine.noteOff(60);
    expect((audioEngine as unknown as { voices: unknown[] }).voices.length).toBe(voicesAfterNote);
    audioEngine.setSustain(false);
    expect((audioEngine as unknown as { voices: unknown[] }).voices.length).toBe(0);

    // Accompaniment notes schedule independently of the piano toggle.
    audioEngine.setPianoEnabled(false);
    audioEngine.playScheduled(64, 80, 1, 0.5);
    expect((audioEngine as unknown as { voices: unknown[] }).voices.length).toBe(1);
    audioEngine.cancelScheduledAccompaniment(0);
    expect((audioEngine as unknown as { voices: unknown[] }).voices.length).toBe(0);
    audioEngine.playClick(1, true);
    expect((audioEngine as unknown as { clicks: unknown[] }).clicks.length).toBe(1);
    audioEngine.cancelScheduledClicks();
    expect((audioEngine as unknown as { clicks: unknown[] }).clicks.length).toBe(0);
    audioEngine.reset();
  });

  it('cancels scheduled voices and handles a missing AudioContext', async () => {
    const internal = audioEngine as unknown as Record<string, unknown>;
    internal.context = null;
    delete (window as { AudioContext?: unknown }).AudioContext;
    expect(audioEngine.ensureContext()).toBeNull();
    await expect(audioEngine.unlock()).resolves.toBeNull();

    // Exercise cancellation/release methods when no context exists yet.
    audioEngine.cancelScheduledAccompaniment();
    audioEngine.releaseAccompaniment();
    audioEngine.releaseAll();
    audioEngine.cancelScheduledClicks();
    audioEngine.noteOn(60, 80);
    audioEngine.playScheduled(60, 80, 0);
    audioEngine.noteOff(60);
    expect(audioEngine.ctx).toBeNull();
  });
});
