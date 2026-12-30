import { useMemo } from 'react';
import { handLabel, type Exercise, type Region } from '../music/exercises';
import type { TargetState } from '../practice/engine';
import type { BarHeat } from '../practice/history';
import { StaffSvg } from './score/StaffSvg';
import { useScorePlayhead } from './score/useScorePlayhead';
import {
  BEAT_W,
  HEIGHT,
  RIGHT,
  SINGLE_LINE_HEIGHT,
  SINGLE_LINE_Y,
  STAFF_BOTTOM,
  STAFF_TOP,
  buildEngraving,
  buildRests,
  fingerState,
  layoutFor,
  type ScoreLayer,
} from './score/scoreLayout';

export { HAND_INK, keySignatureLabel, staffY } from './score/scoreLayout';

/**
 * Engraved-feeling staff rendered as plain SVG on cream paper.
 * Guided practise uses the scrolling grand staff with hand inks, active halos
 * and a fixed playhead; reading can use the same engraving in a uniform-ink
 * layer, on a grand staff or a single rhythmic line.
 */

interface ScoreSheetProps {
  exercise: Exercise;
  region: Region;
  targets: readonly TargetState[];
  activeGroup: number;
  /** True while the clock is running (timed mode uses rAF instead of CSS easing). */
  smooth: boolean;
  /** Current beat for static positioning; smooth mode polls getBeat() instead. */
  beat: number;
  getBeat: () => number;
  /** Guided practise colours/statuses or uniform reading ink. */
  layer?: ScoreLayer;
  /** Single rhythmic line for reading rhythm drills. */
  singleLine?: boolean;
  /** Suggested fingers for notes without an authored finger (guided layer only). */
  fingerHints?: ReadonlyMap<string, number> | null;
  /** Recent per-bar scores for the heatmap wash (guided layer only). */
  barHeat?: ReadonlyMap<number, BarHeat> | null;
  /** Click a bar to loop it; omitted while running or in reading. */
  onBarClick?: (bar: number) => void;
  /** Print note names beside noteheads (guided layer only). */
  noteNames?: boolean;
  /** Player finger overrides keyed by noteKey() (guided layer only). */
  fingerOverrides?: Readonly<Record<string, number>>;
  /** Click a finger number to cycle it; omitted while running or in reading. */
  onFingerClick?: (key: string) => void;
}

export function ScoreSheet({
  exercise,
  region,
  targets,
  activeGroup,
  smooth,
  beat,
  getBeat,
  layer = 'guided',
  singleLine = false,
  fingerHints,
  barHeat,
  onBarClick,
  noteNames = false,
  fingerOverrides,
  onFingerClick,
}: ScoreSheetProps) {
  const layout = useMemo(() => layoutFor(exercise), [exercise]);
  const totalBeats = exercise.totalBeats;
  const trackWidth = layout.left + totalBeats * BEAT_W + RIGHT;
  const engraving = useMemo(
    () => buildEngraving(exercise, layout, { layer, singleLine, targets, activeGroup }),
    [activeGroup, exercise, layer, layout, singleLine, targets],
  );
  const rests = useMemo(
    () => buildRests(exercise, layout, layer, singleLine),
    [exercise, layer, layout, singleLine],
  );

  const activeBeat = useMemo(() => {
    if (layer !== 'guided' || activeGroup < 0) return null;
    return region.groups[activeGroup]?.beat ?? null;
  }, [activeGroup, layer, region]);

  const { scrollRef, trackRef, playheadRef } = useScorePlayhead({
    totalBeats,
    layoutLeft: layout.left,
    trackWidth,
    beat,
    smooth,
    activeGroup,
    targets,
    region,
    getBeat,
  });

  const [numerator, denominator] = exercise.timeSignature;
  const counts = exercise.counts;

  return (
    <div
      className="score-scroll"
      ref={scrollRef}
      data-smooth={smooth ? 'true' : 'false'}
      data-layer={layer}
      data-single-line={singleLine ? 'true' : 'false'}
      role={layer === 'guided' && (onBarClick || onFingerClick) ? 'group' : 'img'}
      aria-label={
        singleLine
          ? `Single-line rhythm staff for ${exercise.title}: ${exercise.barCount} ${exercise.barCount === 1 ? 'bar' : 'bars'}, ${numerator}/${denominator} time.`
          : `Grand staff for ${exercise.title}: ${exercise.barCount} ${exercise.barCount === 1 ? 'bar' : 'bars'} in ${exercise.key}, ${numerator}/${denominator} time. Left hand ${counts.left} notes, right hand ${counts.right} notes.`
      }
    >
      <div
        className="score-track"
        ref={trackRef}
        style={{ width: trackWidth, height: singleLine ? SINGLE_LINE_HEIGHT : HEIGHT }}
      >
        <StaffSvg
          exercise={exercise}
          layout={layout}
          width={trackWidth}
          engraving={engraving}
          rests={rests}
          layer={layer}
          singleLine={singleLine}
          activeBeat={activeBeat}
          showFingers={layer === 'guided'}
          fingerHints={fingerHints ?? undefined}
          barHeat={barHeat ?? undefined}
          noteNames={layer === 'guided' && noteNames}
          fingerOverrides={layer === 'guided' ? fingerOverrides : undefined}
          onFingerClick={layer === 'guided' ? onFingerClick : undefined}
        />
        {layer === 'guided' && onBarClick && (
          <svg
            className="score-hit-layer"
            width={trackWidth}
            height={singleLine ? SINGLE_LINE_HEIGHT : HEIGHT}
            viewBox={`0 0 ${trackWidth} ${singleLine ? SINGLE_LINE_HEIGHT : HEIGHT}`}
            role="group"
            aria-label="Bar loop controls"
          >
            {Array.from({ length: exercise.barCount }, (_, bar) => (
              <rect
                key={`bar-hit-${bar}`}
                x={layout.left + bar * exercise.barBeats * BEAT_W}
                y={(singleLine ? 48 : STAFF_TOP) - 6}
                width={exercise.barBeats * BEAT_W}
                height={(singleLine ? SINGLE_LINE_Y + 40 : STAFF_BOTTOM) - (singleLine ? 48 : STAFF_TOP) + 12}
                className="score-bar-hit"
                data-bar={bar}
                role="button"
                tabIndex={0}
                focusable="true"
                aria-label={`Loop bar ${bar + 1}`}
                onClick={() => onBarClick(bar)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onBarClick(bar);
                  }
                }}
              >
                <title>{`Loop bar ${bar + 1}`}</title>
              </rect>
            ))}
          </svg>
        )}
        {layer === 'guided' && onFingerClick && (
          <svg
            className="score-finger-layer"
            width={trackWidth}
            height={singleLine ? SINGLE_LINE_HEIGHT : HEIGHT}
            viewBox={`0 0 ${trackWidth} ${singleLine ? SINGLE_LINE_HEIGHT : HEIGHT}`}
            role="group"
            aria-label="Finger editing controls"
          >
            {engraving.notes.map((entry) => {
              const { note } = entry;
              const { key, finger } = fingerState(
                note,
                fingerOverrides,
                fingerHints ?? undefined,
              );
              if (finger === undefined) return null;
              const fingerY = note.hand === 'right' ? entry.y - 13.5 : entry.y + 22;
              const label = `Edit fingering for ${handLabel(note.hand)} ${note.name}, finger ${finger}`;
              return (
                <g
                  key={`finger-hit-${entry.noteId}`}
                  className="score-finger-hit"
                  role="button"
                  tabIndex={0}
                  focusable="true"
                  aria-label={label}
                  onClick={() => onFingerClick(key)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      onFingerClick(key);
                    }
                  }}
                >
                  <title>{label}</title>
                  <rect x={entry.x - 11} y={fingerY - 11} width={22} height={22} rx={11} />
                </g>
              );
            })}
          </svg>
        )}
        <div className="score-playhead" ref={playheadRef} aria-hidden="true" />
      </div>
    </div>
  );
}

export interface ReadingStaffProps {
  exercise: Exercise;
  /** Draw a single rhythmic line instead of the grand staff. */
  singleLine?: boolean;
  /** Reading layer is uniform ink; guided keeps hand colours. */
  layer?: ScoreLayer;
}

/**
 * Static staff for sight-reading drills. It shares the engraving rules with
 * the practise sheet (key signatures, bar-aware accidentals, rests, ties,
 * beams and double flags) without the guided halo/playhead.
 */
export function ReadingStaff({ exercise, singleLine = false, layer = 'reading' }: ReadingStaffProps) {
  const layout = useMemo(() => layoutFor(exercise), [exercise]);
  const width = layout.left + exercise.totalBeats * BEAT_W + RIGHT;
  const engraving = useMemo(
    () => buildEngraving(exercise, layout, { layer, singleLine }),
    [exercise, layer, layout, singleLine],
  );
  const rests = useMemo(
    () => buildRests(exercise, layout, layer, singleLine),
    [exercise, layer, layout, singleLine],
  );
  return (
    <div
      className="reading-staff"
      data-layer={layer}
      data-single-line={singleLine ? 'true' : 'false'}
      role="img"
      aria-label={`${singleLine ? 'Single-line rhythm staff' : 'Grand staff'} for ${exercise.title}: ${exercise.barCount} ${exercise.barCount === 1 ? 'bar' : 'bars'} in ${exercise.key}.`}
      style={{ overflowX: 'auto' }}
    >
      <StaffSvg
        exercise={exercise}
        layout={layout}
        width={width}
        engraving={engraving}
        rests={rests}
        layer={layer}
        singleLine={singleLine}
        activeBeat={null}
        showFingers={false}
      />
    </div>
  );
}
