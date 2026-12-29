import { afterEach, describe, expect, it, vi } from 'vitest';
import { audioEngine } from '../src/audio/audioEngine';
import { scheduleEngineClicks } from '../src/practice/playback';

interface ScheduledClick {
  time: number;
  accent: boolean;
}

const ms = (clicks: ScheduledClick[]) => clicks.map((click) => Math.round(click.time * 1000));

function runClicks(body: { numerator: number; denominator: number }): ScheduledClick[] {
  const clickStepBeats = 4 / body.denominator;
  const barBeats = (body.numerator * 4) / body.denominator;
  const countInBeats = Math.round(barBeats / clickStepBeats);
  const anchorMs = 1_000;
  const beatMs = 100;
  const timeForBeat = (beat: number) => anchorMs + beat * beatMs;
  const clicks: ScheduledClick[] = [];
  const fakeContext = { currentTime: 0 };
  vi.spyOn(audioEngine, 'ctx', 'get').mockReturnValue(fakeContext as unknown as AudioContext);
  vi.spyOn(audioEngine, 'playClick').mockImplementation((time, accent) => {
    clicks.push({ time, accent });
  });

  let nextClickBeat = -countInBeats;
  for (let now = anchorMs - barBeats * beatMs - 50; now <= anchorMs + barBeats * beatMs - 40; now += 10) {
    fakeContext.currentTime = now / 1000;
    nextClickBeat = scheduleEngineClicks({
      audioReady: true,
      mode: 'timed',
      phase: now < anchorMs ? 'countin' : 'playing',
      click: true,
      countInBeats,
      clickStepBeats,
      nextClickBeat,
      now,
      fromBeat: 0,
      passBeatAt: (at) => (at - anchorMs) / beatMs,
      timeForBeat,
    });
  }
  return clicks;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('re-enabling clicks mid-pass', () => {
  it('keeps the next-click pointer in click units for 2/2 cut time', () => {
    const countInBeats = 2;
    const clickStepBeats = 2; // 2/2: one click every two quarter-note beats
    const anchorMs = 1_000;
    const beatMs = 100;
    const timeForBeat = (beat: number) => anchorMs + beat * beatMs;
    const passBeatAt = (at: number) => (at - anchorMs) / beatMs;
    const clicks: ScheduledClick[] = [];
    const fakeContext = { currentTime: 0 };
    vi.spyOn(audioEngine, 'ctx', 'get').mockReturnValue(fakeContext as unknown as AudioContext);
    vi.spyOn(audioEngine, 'playClick').mockImplementation((time, accent) => {
      clicks.push({ time, accent });
    });

    const schedule = (now: number, click: boolean, nextClickBeat: number) => {
      fakeContext.currentTime = now / 1000;
      return scheduleEngineClicks({
        audioReady: true,
        mode: 'timed',
        phase: 'playing',
        click,
        countInBeats,
        clickStepBeats,
        nextClickBeat,
        now,
        fromBeat: 0,
        passBeatAt,
        timeForBeat,
      });
    };

    // Clicks are off at quarter-note beat 3 (halfway between click 1 and 2).
    let nextClickBeat = schedule(anchorMs + 300, false, 0);
    expect(nextClickBeat).toBe(2);

    // Re-enable just after beat 3: the next click is click 2 at beat 4 (1.4 s),
    // not beat 8 as it was when the pointer advanced in quarter notes.
    expect(schedule(anchorMs + 305, true, nextClickBeat)).toBe(3);
    expect(ms(clicks)).toEqual([1_400]);
    expect(clicks[0]?.accent).toBe(true);
  });
});

describe('engine click grid for odd metres', () => {
  it('counts in one bar of 5/8 with five eighth-note clicks and bar-aligned accents', () => {
    const clicks = runClicks({ numerator: 5, denominator: 8 });
    expect(ms(clicks)).toEqual([
      750, 800, 850, 900, 950, 1_000, 1_050, 1_100, 1_150, 1_200, 1_250, 1_300,
    ]);
    const accents = ms(clicks.filter((click) => click.accent));
    // One accent at the start of the count-in, then every 2.5 quarter beats.
    expect(accents).toEqual([750, 1_000, 1_250]);
  });

  it('counts in one bar of 7/8 with seven eighth-note clicks and bar-aligned accents', () => {
    const clicks = runClicks({ numerator: 7, denominator: 8 });
    const countIn = clicks.filter((click) => click.time < 1);
    expect(countIn).toHaveLength(7);
    expect(ms(countIn)[0]).toBe(650);
    expect(ms(countIn)[6]).toBe(950);
    const accents = ms(clicks.filter((click) => click.accent));
    expect(accents).toEqual([650, 1_000, 1_350]);
  });

  it('counts in one bar of 3/8 with three eighth-note clicks', () => {
    const clicks = runClicks({ numerator: 3, denominator: 8 });
    expect(ms(clicks.filter((click) => click.time < 1))).toEqual([850, 900, 950]);
    expect(ms(clicks.filter((click) => click.accent))).toEqual([
      850, 1_000, 1_150,
    ]);
  });

  it('keeps 4/4 on quarter-note clicks with four count-in clicks', () => {
    const clicks = runClicks({ numerator: 4, denominator: 4 });
    expect(ms(clicks.filter((click) => click.time < 1))).toEqual([600, 700, 800, 900]);
    expect(ms(clicks.filter((click) => click.accent))).toEqual([
      600, 1_000, 1_400,
    ]);
  });
});
