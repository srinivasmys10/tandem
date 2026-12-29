import { useCallback, useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/audioEngine';

const LOOKAHEAD_MS = 25;
const SCHEDULE_WINDOW_SECONDS = 0.12;

/**
 * Web Audio lookahead metronome.
 *
 * Clicks are scheduled a fraction of a second ahead on the audio clock while a
 * lightweight timer drives the visual beat. Tempo changes take effect on the
 * next click without restarting the bar.
 */
export function useMetronome(bpm: number, beatsPerBar: number) {
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [pulse, setPulse] = useState(0);

  const bpmRef = useRef(bpm);
  const beatsRef = useRef(beatsPerBar);
  const nextClickTimeRef = useRef(0);
  const nextBeatRef = useRef(0);
  const pulseRef = useRef(0);

  useEffect(() => {
    bpmRef.current = bpm;
  }, [bpm]);

  useEffect(() => {
    beatsRef.current = beatsPerBar;
    if (running) {
      // Start the new metre on a downbeat rather than finishing the old bar.
      const context = audioEngine.ctx;
      if (context) nextClickTimeRef.current = context.currentTime + 0.06;
      nextBeatRef.current = 0;
      setBeat(-1);
    }
  }, [beatsPerBar, running]);

  const start = useCallback(async () => {
    const context = await audioEngine.unlock();
    if (!context) return;
    nextBeatRef.current = 0;
    nextClickTimeRef.current = context.currentTime + 0.08;
    setBeat(-1);
    setRunning(true);
  }, []);

  const stop = useCallback(() => {
    audioEngine.cancelScheduledClicks();
    setRunning(false);
    setBeat(-1);
  }, []);

  const toggle = useCallback(() => {
    if (running) {
      stop();
    } else {
      void start();
    }
  }, [running, start, stop]);

  useEffect(() => {
    if (!running) return;

    let cancelled = false;
    const visualTimers = new Set<number>();

    const schedule = () => {
      const context = audioEngine.ctx;
      if (!context || context.state === 'closed') return;

      // After a background tab wakes up, skip the clicks that were missed
      // instead of firing a burst of late clicks.
      if (nextClickTimeRef.current < context.currentTime - 0.1) {
        nextClickTimeRef.current = context.currentTime + 0.06;
      }

      while (nextClickTimeRef.current < context.currentTime + SCHEDULE_WINDOW_SECONDS) {
        const beatIndex = nextBeatRef.current;
        const clickTime = nextClickTimeRef.current;
        const beatsNow = Math.max(1, beatsRef.current);
        const visualBeat = beatIndex % beatsNow;

        audioEngine.playClick(clickTime, visualBeat === 0);

        const pulseId = ++pulseRef.current;
        const delay = Math.max(0, (clickTime - context.currentTime) * 1000);
        const timer = window.setTimeout(() => {
          visualTimers.delete(timer);
          if (cancelled) return;
          setBeat(visualBeat);
          setPulse(pulseId);
        }, delay);
        visualTimers.add(timer);

        nextBeatRef.current = (beatIndex + 1) % beatsNow;
        nextClickTimeRef.current = clickTime + 60 / Math.max(1, bpmRef.current);
      }
    };

    schedule();
    const interval = window.setInterval(schedule, LOOKAHEAD_MS);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      for (const timer of visualTimers) window.clearTimeout(timer);
      visualTimers.clear();
      // Clicks may have been scheduled up to the lookahead window ahead; drop them.
      audioEngine.cancelScheduledClicks();
    };
  }, [running]);

  return { running, beat, pulse, start, stop, toggle };
}
