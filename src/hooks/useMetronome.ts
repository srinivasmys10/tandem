import { useCallback, useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/audioEngine';
import { MetronomeScheduler } from '../audio/metronome';

/**
 * Web Audio lookahead metronome.
 *
 * Clicks are scheduled a fraction of a second ahead on the audio clock while a
 * lightweight timer drives the visual beat. Tempo changes take effect on the
 * next click without restarting the bar; a metre change cancels any clicks
 * already scheduled ahead and restarts on a downbeat of the new bar.
 */
export function useMetronome(bpm: number, beatsPerBar: number) {
  const [running, setRunning] = useState(false);
  const [beat, setBeat] = useState(-1);
  const [pulse, setPulse] = useState(0);

  const bpmRef = useRef(bpm);
  const schedulerRef = useRef<MetronomeScheduler | null>(null);

  useEffect(() => {
    bpmRef.current = bpm;
    schedulerRef.current?.setBpm(bpm);
  }, [bpm]);

  const start = useCallback(async () => {
    const context = await audioEngine.unlock();
    if (!context) return;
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

    const scheduler = new MetronomeScheduler(bpmRef.current, beatsPerBar, (nextBeat, pulseId) => {
      setBeat(nextBeat);
      setPulse(pulseId);
    });
    schedulerRef.current = scheduler;
    const context = audioEngine.ctx;
    scheduler.start(context?.currentTime ?? 0, 0.08);

    return () => {
      scheduler.stop();
      if (schedulerRef.current === scheduler) schedulerRef.current = null;
    };
  }, [running, beatsPerBar]);

  return { running, beat, pulse, start, stop, toggle };
}
