import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { usePrefersReducedMotion } from '../../lib/motion';
import type { Region } from '../../music/exercises';
import type { TargetState } from '../../practice/engine';
import { BEAT_W, PLAYHEAD_ANCHOR } from './scoreLayout';

interface ScorePlayheadOptions {
  totalBeats: number;
  layoutLeft: number;
  trackWidth: number;
  beat: number;
  smooth: boolean;
  activeGroup: number;
  targets: readonly TargetState[];
  region: Region;
  getBeat: () => number;
}

export function useScorePlayhead({
  totalBeats,
  layoutLeft,
  trackWidth,
  beat,
  smooth,
  activeGroup,
  targets,
  region,
  getBeat,
}: ScorePlayheadOptions) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLDivElement>(null);
  const beatRef = useRef(beat);
  const smoothRef = useRef(smooth);
  const getBeatRef = useRef(getBeat);
  beatRef.current = beat;
  smoothRef.current = smooth;
  getBeatRef.current = getBeat;
  const reducedMotion = usePrefersReducedMotion();

  const applyPlayhead = useCallback(
    (rawBeat: number) => {
      const scroller = scrollRef.current;
      const track = trackRef.current;
      const head = playheadRef.current;
      if (!scroller || !track || !head) return;
      const clampedBeat = Math.min(totalBeats, Math.max(0, rawBeat));
      const x = layoutLeft + clampedBeat * BEAT_W;
      const viewport = scroller.clientWidth;
      const maxOffset = Math.max(0, trackWidth - viewport);
      const offset = Math.min(maxOffset, Math.max(0, x - viewport * PLAYHEAD_ANCHOR));
      track.style.transform = `translate3d(${-offset}px, 0, 0)`;
      head.style.transform = `translate3d(${x}px, 0, 0)`;
    },
    [layoutLeft, totalBeats, trackWidth],
  );

  // Static / wait-mode positioning with CSS easing handled in the stylesheet.
  useLayoutEffect(() => {
    if (smooth) return;
    applyPlayhead(beat);
  }, [applyPlayhead, beat, smooth, activeGroup, targets, region]);

  // Timed mode: follow the audio-clock playhead every frame. With reduced
  // motion the sheet steps coarsely instead of scrolling continuously.
  useEffect(() => {
    if (!smooth) return;
    applyPlayhead(getBeatRef.current());
    if (reducedMotion) {
      const timer = window.setInterval(() => applyPlayhead(getBeatRef.current()), 300);
      return () => window.clearInterval(timer);
    }
    let frame = 0;
    const loop = () => {
      applyPlayhead(getBeatRef.current());
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [applyPlayhead, reducedMotion, smooth]);

  // Keep the viewport anchored when the sheet resizes or rotates.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const current = smoothRef.current ? getBeatRef.current() : beatRef.current;
      applyPlayhead(current);
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [applyPlayhead]);

  return { scrollRef, trackRef, playheadRef };
}
