import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '../src/audio/audioEngine';
import { MetronomeScheduler } from '../src/audio/metronome';

interface FakeContext {
  currentTime: number;
  state: 'running' | 'closed';
}

describe('MetronomeScheduler', () => {
  let context: FakeContext;
  let playClick: ReturnType<typeof vi.spyOn>;
  let cancelClicks: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    context = { currentTime: 0, state: 'running' };
    vi.spyOn(audioEngine, 'ctx', 'get').mockReturnValue(context as unknown as AudioContext);
    playClick = vi.spyOn(audioEngine, 'playClick').mockImplementation(() => undefined);
    cancelClicks = vi.spyOn(audioEngine, 'cancelScheduledClicks').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('stops cancelling clicks and visual timers before starting a new metre', () => {
    const beats: number[] = [];
    const fourFour = new MetronomeScheduler(60, 4, (beat) => beats.push(beat));
    fourFour.start(0, 0.08);
    expect(playClick).toHaveBeenCalledTimes(1);
    expect(playClick).toHaveBeenLastCalledWith(0.08, true);

    // A 3/4 replacement created on the metre change must cancel the old
    // lookahead click, clear its pending visual timer, and start on a downbeat.
    cancelClicks.mockClear();
    fourFour.stop();
    expect(cancelClicks).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(beats).toEqual([]);

    context.currentTime = 0.1;
    playClick.mockClear();
    const threeFour = new MetronomeScheduler(60, 3, (beat) => beats.push(beat));
    threeFour.start(context.currentTime, 0.06);
    expect(playClick).toHaveBeenLastCalledWith(0.16, true);

    // Visual beats follow the new 3-beat bar.
    vi.advanceTimersByTime(60);
    expect(beats).toEqual([0]);
    threeFour.stop();
  });

  it('keeps the running metre when only the tempo changes', () => {
    const scheduler = new MetronomeScheduler(60, 4, () => undefined);
    scheduler.start(0, 0.08);
    scheduler.setBpm(120);
    expect(playClick).toHaveBeenLastCalledWith(0.08, true);
    // The already-timed next click still lands at 1.08; the following interval
    // uses the new 120 BPM (0.5s later).
    context.currentTime = 1.0;
    vi.advanceTimersByTime(500);
    expect(playClick).toHaveBeenLastCalledWith(1.08, false);
    context.currentTime = 1.5;
    vi.advanceTimersByTime(500);
    expect(playClick).toHaveBeenLastCalledWith(1.58, false);
    scheduler.stop();
  });

  it('wires metre changes into the scheduler cleanup in the hook', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/hooks/useMetronome.ts', 'utf8');
    expect(source).toContain('}, [running, beatsPerBar]);');
    expect(source).toContain('scheduler.stop()');
  });
});
