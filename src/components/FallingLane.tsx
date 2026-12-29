import { useEffect, useMemo, useRef, type CSSProperties } from 'react';
import type { Exercise, Hand } from '../music/exercises';
import { midiNoteName } from '../music/piano';
import type { EnginePhase, PracticeMode, TargetState } from '../practice/engine';
import { usePrefersReducedMotion } from '../lib/motion';
import { buildLaneGeometry, lanePosition } from '../practice/lane';
import { PracticeKeyboard } from './PracticeKeyboard';

export interface FallingClock {
  getAnchor(): { anchorTime: number; anchorBeat: number; beatMs: number };
  leadMs(): number;
}

interface FallingLaneProps {
  exercise: Exercise;
  targets: readonly TargetState[];
  activeGroup: number;
  mode: PracticeMode;
  phase: EnginePhase;
  clock: FallingClock;
  pressed: Record<number, number>;
  /** Show the falling-note lane (the keyboard can still be shown on its own). */
  showLane?: boolean;
  showKeyboard: boolean;
  /** Suggested fingers for notes without an authored finger, keyed by target id. */
  fingerHints?: ReadonlyMap<string, number> | null;
  onNoteOn(note: number): void;
  onNoteOff(note: number): void;
}

interface Block {
  key: string;
  target: TargetState;
  /** Stack level in wait/preview mode (0 = on the hit line). */
  level: number;
  order: number;
}

const STACK_GAP = 58;
const STACK_HEIGHT = 44;
const STACK_DEPTH = 4;

type BlockStyle = CSSProperties;

function blockStyle(leftPct: number, widthPct: number): BlockStyle {
  return {
    left: `calc(${leftPct}% + 2px)`,
    width: `calc(${widthPct}% - 4px)`,
  };
}

/**
 * Falling-note lane for timed play and a stacked "what to play now" lane for
 * wait mode. Timed blocks are moved imperatively each frame from the engine
 * clock; wait blocks are plain stacked elements that shrink as notes are hit.
 */
export function FallingLane({
  exercise,
  targets,
  activeGroup,
  mode,
  phase,
  clock,
  pressed,
  showLane = true,
  showKeyboard,
  fingerHints,
  onNoteOn,
  onNoteOff,
}: FallingLaneProps) {
  const laneRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const blockRefs = useRef(new Map<string, HTMLDivElement>());
  const reducedMotion = usePrefersReducedMotion();
  const geometry = useMemo(
    () => buildLaneGeometry(exercise.range.min, exercise.range.max),
    [exercise.range.min, exercise.range.max],
  );

  const timedLive = showLane && mode === 'timed' && (phase === 'countin' || phase === 'playing');

  const blocks = useMemo<Block[]>(() => {
    if (timedLive) {
      return targets.map((target, order) => ({
        key: `fall-${order}-${target.hand}-${target.midi}`,
        target,
        level: 0,
        order,
      }));
    }
    const base =
      phase === 'idle' || phase === 'complete' || activeGroup < 0 ? 0 : activeGroup;
    const stack: Block[] = [];
    targets.forEach((target, order) => {
      if (target.status !== 'pending') return;
      const level = target.group - base;
      if (level < 0 || level >= STACK_DEPTH) return;
      stack.push({ key: `stack-${order}-${target.group}`, target, level, order });
    });
    return stack;
  }, [activeGroup, phase, targets, timedLive]);

  const timedBlocks = useMemo(
    () => blocks.map((block) => ({ key: block.key, beat: block.target.beat })),
    [blocks],
  );

  // Timed mode: move blocks from the live clock. With reduced motion the lane
  // steps coarsely instead of animating every frame.
  useEffect(() => {
    if (!timedLive) return;
    let frame = 0;
    let timer = 0;
    const step = () => {
      const lane = laneRef.current;
      if (lane) {
        const laneH = lane.clientHeight;
        const { anchorTime, anchorBeat, beatMs } = clock.getAnchor();
        const lead = clock.leadMs();
        const now = performance.now();
        for (const block of timedBlocks) {
          const element = blockRefs.current.get(block.key);
          if (!element) continue;
          const hitTime = anchorTime + (block.beat - anchorBeat) * beatMs;
          const offset = -((hitTime - now) / lead) * laneH;
          element.style.transform = `translate3d(0, ${offset.toFixed(2)}px, 0)`;
        }
      }
      if (!reducedMotion) frame = requestAnimationFrame(step);
    };
    if (reducedMotion) {
      step();
      timer = window.setInterval(step, 250);
    } else {
      frame = requestAnimationFrame(step);
    }
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
    };
  }, [clock, reducedMotion, timedBlocks, timedLive]);

  const activeNotes = useMemo(() => {
    const map = new Map<number, Hand>();
    if (phase === 'idle' || phase === 'complete' || activeGroup < 0) return map;
    for (const target of targets) {
      if (target.group === activeGroup && target.status === 'pending') {
        if (!map.has(target.midi)) map.set(target.midi, target.hand);
      }
    }
    return map;
  }, [activeGroup, phase, targets]);

  const anchor = clock.getAnchor();
  const leadMs = clock.leadMs();

  let laneNote = '';
  if (mode === 'wait' && (phase === 'idle' || phase === 'complete')) {
    laneNote = 'Wait mode · play the keys that reach the line';
  } else if (mode === 'step' && phase === 'idle') {
    laneNote = 'Step through · use ← and →';
  } else if (mode === 'timed' && phase === 'idle') {
    laneNote = 'With the beat · notes fall towards the line';
  } else if (mode === 'timed' && phase === 'complete') {
    laneNote = 'Pass finished';
  }

  return (
    <div className="falling" data-mode={mode} data-phase={phase}>
      <div className="falling-scroll" ref={scrollerRef}>
      <div
        className="falling-stage"
        style={{ '--lane-cols': geometry.columns } as CSSProperties}
      >
      {showLane && (
      <div
        className="falling-lane"
        ref={laneRef}
        data-timed={timedLive ? 'true' : 'false'}
        style={{ '--cols': geometry.columns } as CSSProperties}
        aria-hidden="true"
      >
        <div className="falling-grid" />
        {blocks.map((block) => {
          const target = block.target;
          const suggestedFinger =
            target.finger === undefined ? fingerHints?.get(target.id) : undefined;
          const finger = target.finger ?? suggestedFinger;
          const pos = lanePosition(geometry, target.midi);
          const style = blockStyle(pos.left, pos.width);
          const durFraction = Math.min(1, Math.max(0.04, (target.duration * anchor.beatMs) / leadMs));
          if (timedLive) {
            return (
              <div
                key={block.key}
                ref={(element) => {
                  if (element) blockRefs.current.set(block.key, element);
                  else blockRefs.current.delete(block.key);
                }}
                className="falling-block"
                data-hand={target.hand}
                data-status={target.status}
                style={{ ...style, height: `max(12px, ${(durFraction * 100).toFixed(2)}%)` }}
              >
                <span className="falling-block-face">
                  {target.status === 'pending' && finger !== undefined && (
                    <span
                      className={
                        suggestedFinger !== undefined
                          ? 'falling-finger falling-finger-suggested'
                          : 'falling-finger'
                      }
                      data-suggested={suggestedFinger !== undefined ? 'true' : 'false'}
                    >
                      {finger}
                    </span>
                  )}
                </span>
              </div>
            );
          }
          return (
            <div
              key={block.key}
              className="falling-block falling-block-stack"
              data-hand={target.hand}
              data-status={target.status}
              data-current={block.level === 0 ? 'true' : 'false'}
              style={{
                ...style,
                height: STACK_HEIGHT,
                bottom: block.level * STACK_GAP,
                transform: 'none',
              }}
            >
              <span className="falling-block-face">
                {block.level === 0 && finger !== undefined && (
                  <span
                    className={
                      suggestedFinger !== undefined
                        ? 'falling-finger falling-finger-suggested'
                        : 'falling-finger'
                    }
                    data-suggested={suggestedFinger !== undefined ? 'true' : 'false'}
                  >
                    {finger}
                  </span>
                )}
              </span>
            </div>
          );
        })}
        <div className="falling-hitline" />
      </div>
      )}

      {showKeyboard && (
        <PracticeKeyboard
          geometry={geometry}
          activeNotes={activeNotes}
          pressed={pressed}
          onNoteOn={onNoteOn}
          onNoteOff={onNoteOff}
          scrollerRef={scrollerRef}
        />
      )}
      </div>
      </div>
      {laneNote && <p className="falling-note">{laneNote}</p>}
      <p className="sr-only" role="note">
        {activeNotes.size > 0
          ? `Now play: ${[...activeNotes.entries()]
              .map(([midi, hand]) => `${midiNoteName(midi)} ${hand}`)
              .join(', ')}`
          : ''}
      </p>
    </div>
  );
}
