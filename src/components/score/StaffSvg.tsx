import type { Exercise } from '../../music/exercises';
import type { BarHeat } from '../../practice/history';
import { AccidentalGlyph, Glyph, RestGlyphs } from './ScoreGlyphs';
import {
  BAR_INK,
  BEAT_W,
  HALO,
  HEIGHT,
  PAPER_INK,
  SINGLE_LINE_HEIGHT,
  SINGLE_LINE_Y,
  STAFF_BOTTOM,
  STAFF_INK,
  STAFF_LINES,
  STAFF_TOP,
  fingerState,
  keySignatureY,
  timeSigGlyphName,
  type Engraving,
  type RestGeometry,
  type ScoreLayer,
  type StaffLayout,
} from './scoreLayout';

export interface StaffSvgProps {
  exercise: Exercise;
  layout: StaffLayout;
  width: number;
  engraving: Engraving;
  rests: RestGeometry[];
  layer: ScoreLayer;
  singleLine: boolean;
  activeBeat: number | null;
  showFingers: boolean;
  /** Clean-room suggestions for notes without an authored finger, keyed by noteKey(). */
  fingerHints?: ReadonlyMap<string, number>;
  /** Recent per-bar scores shown as a soft wash behind each bar (guided only). */
  barHeat?: ReadonlyMap<number, BarHeat> | null;
  /** Print note names beside noteheads. */
  noteNames?: boolean;
  /** Player finger overrides keyed by noteKey(). */
  fingerOverrides?: Readonly<Record<string, number>>;
  /** Click a finger number to cycle it (guided, editable score). */
  onFingerClick?: (key: string) => void;
}

export function StaffSvg({
  exercise,
  layout,
  width,
  engraving,
  rests,
  layer,
  singleLine,
  activeBeat,
  showFingers,
  fingerHints,
  barHeat,
  noteNames = false,
  fingerOverrides,
  onFingerClick,
}: StaffSvgProps) {
  const height = singleLine ? SINGLE_LINE_HEIGHT : HEIGHT;
  const [numerator, denominator] = exercise.timeSignature;
  const barBeats = exercise.barBeats;
  const topDigit = timeSigGlyphName(String(numerator));
  const bottomDigit = timeSigGlyphName(String(denominator));
  const staffLines = singleLine ? [SINGLE_LINE_Y] : STAFF_LINES;
  const barTop = singleLine ? 48 : STAFF_TOP;
  const barBottom = singleLine ? SINGLE_LINE_Y + 40 : STAFF_BOTTOM;

  return (
    <svg
      className="score-svg"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      {/* Staff lines */}
      {staffLines.map((y) => (
        <line key={y} x1={12} x2={width - 28} y1={y} y2={y} stroke={STAFF_INK} strokeWidth={1} />
      ))}

      {!singleLine && (
        <>
          {/* Brace: a hand-drawn curl tying the two staves together */}
          <path
            d="M 17 44 C 8 46 9 62 12 82 C 14 98 10 108 3 112 C 10 116 14 126 12 142 C 9 162 8 178 17 180"
            fill="none"
            stroke={PAPER_INK}
            strokeWidth={1.9}
            strokeLinecap="round"
            opacity={0.72}
          />

          {/* Clefs */}
          <Glyph name="gClef" x={24} y={78} fill={PAPER_INK} opacity={0.86} />
          <Glyph name="fClef" x={25} y={146} fill={PAPER_INK} opacity={0.86} />

          {/* Key signature */}
          {layout.keyLetters.map((entry, index) => {
            const x = 52 + index * 8;
            return (
              <g key={`key-${index}`}>
                <AccidentalGlyph
                  accidental={entry.accidental}
                  x={x}
                  y={keySignatureY('right', entry.letter, entry.accidental)}
                  fill={PAPER_INK}
                  opacity={0.82}
                />
                <AccidentalGlyph
                  accidental={entry.accidental}
                  x={x}
                  y={keySignatureY('left', entry.letter, entry.accidental)}
                  fill={PAPER_INK}
                  opacity={0.82}
                />
              </g>
            );
          })}

          {/* Time signature: top digit in the upper half, bottom in the lower half */}
          {topDigit && bottomDigit && (
            <g>
              <Glyph name={topDigit} x={layout.timeX} y={58} fill={PAPER_INK} opacity={0.86} />
              <Glyph name={bottomDigit} x={layout.timeX} y={78} fill={PAPER_INK} opacity={0.86} />
              <Glyph name={topDigit} x={layout.timeX} y={146} fill={PAPER_INK} opacity={0.86} />
              <Glyph name={bottomDigit} x={layout.timeX} y={166} fill={PAPER_INK} opacity={0.86} />
            </g>
          )}
        </>
      )}

      {singleLine && topDigit && bottomDigit && (
        <g>
          <Glyph name={topDigit} x={layout.timeX} y={SINGLE_LINE_Y - 12} fill={PAPER_INK} opacity={0.86} />
          <Glyph name={bottomDigit} x={layout.timeX} y={SINGLE_LINE_Y + 10} fill={PAPER_INK} opacity={0.86} />
        </g>
      )}

      {/* Barlines and measure numbers */}
      {Array.from({ length: exercise.barCount + 1 }, (_, barIndex) => {
        const x = layout.left + barIndex * barBeats * BEAT_W;
        const isEnd = barIndex === exercise.barCount;
        return (
          <g key={`bar-${barIndex}`}>
            {!isEnd && (
              <line x1={x} x2={x} y1={barTop} y2={barBottom} stroke={BAR_INK} strokeWidth={1.2} />
            )}
            {isEnd && (
              <>
                <line x1={x} x2={x} y1={barTop} y2={barBottom} stroke={PAPER_INK} strokeWidth={1.3} opacity={0.8} />
                <rect x={x + 4} y={barTop} width={3.8} height={barBottom - barTop} fill={PAPER_INK} opacity={0.8} />
              </>
            )}
            {barIndex < exercise.barCount && (
              <text x={x + 5} y={33} className="score-bar-number">
                {barIndex + 1}
              </text>
            )}
          </g>
        );
      })}

      {/* Bar heatmap wash (guided layer only) */}
      {layer === 'guided' &&
        Array.from({ length: exercise.barCount }, (_, bar) => {
          const heat = barHeat?.get(bar);
          if (!heat) return null;
          const x = layout.left + bar * barBeats * BEAT_W;
          const width = barBeats * BEAT_W;
          return (
            <rect
              key={`bar-heat-${bar}`}
              x={x}
              y={barTop - 6}
              width={width}
              height={barBottom - barTop + 12}
              rx={4}
              className="score-bar-heat"
              data-level={heat.level}
              data-bar={bar}
            >
              <title>{`Bar ${bar + 1}: ${heat.level} (${Math.round(heat.score)}%)`}</title>
            </rect>
          );
        })}

      {/* Soft column behind the group being played */}
      {layer === 'guided' && activeBeat !== null && (
        <rect
          x={layout.left + activeBeat * BEAT_W - 17}
          y={barTop - 9}
          width={34}
          height={barBottom - barTop + 20}
          rx={6}
          fill="rgba(240, 170, 50, 0.16)"
          className="score-active-band"
        />
      )}

      {/* Rests */}
      {rests.map((rest, index) => (
        <RestGlyphs key={`rest-${rest.rest.hand}-${rest.rest.beat}-${index}`} rest={rest} />
      ))}

      {/* Beams */}
      {engraving.beams.map((beam, index) => (
        <g key={`beam-${index}`} opacity={beam.opacity} stroke={beam.colour} strokeLinecap="butt">
          <line x1={beam.x1} x2={beam.x2} y1={beam.y} y2={beam.y} strokeWidth={4.4} />
          {beam.secondary.map((segment, segmentIndex) => (
            <line
              key={segmentIndex}
              x1={segment.x1}
              x2={segment.x2}
              y1={beam.y}
              y2={beam.y}
              strokeWidth={4.4}
            />
          ))}
        </g>
      ))}

      {/* Ties */}
      {engraving.ties.map((tie, index) => {
        const x1 = tie.from.x + 7;
        const x2 = Math.max(x1 + 4, tie.to.x - 7);
        const midX = (x1 + x2) / 2;
        const controlY = tie.from.y + (tie.above ? -15 : 15);
        return (
          <path
            key={`tie-${index}`}
            d={`M ${x1} ${tie.from.y} Q ${midX} ${controlY} ${x2} ${tie.to.y}`}
            fill="none"
            stroke={tie.from.colour}
            strokeWidth={1.8}
            strokeLinecap="round"
            opacity={tie.from.opacity}
          />
        );
      })}

      {/* Notes */}
      {engraving.notes.map((entry) => {
        const { note, x, y, shape, colour, opacity, noteId } = entry;
        const open = entry.open;
        const hasStem = shape.stem;
        const stemYEnd = entry.stemEndY;
        const flags = entry.beamed ? 0 : shape.flags;
        const dot = shape.dots > 0;
        const naturalAccidental = entry.writtenAccidental;
        const { suggestedFinger, finger, fingerSource } = fingerState(
          note,
          fingerOverrides,
          fingerHints,
        );
        return (
          <g key={noteId} data-note-id={noteId} data-status={entry.target?.status ?? 'out'} opacity={opacity}>
            {entry.ledger.map((ly) => (
              <line key={ly} x1={x - 11.5} x2={x + 11.5} y1={ly} y2={ly} stroke={colour} strokeWidth={1.3} />
            ))}

            {entry.isActive && (
              <ellipse
                cx={x}
                cy={y}
                rx={11}
                ry={9}
                transform={`rotate(-20 ${x} ${y})`}
                fill={HALO}
                className="score-halo"
              />
            )}

            {hasStem && (
              <line
                x1={entry.stemX}
                x2={entry.stemX}
                y1={entry.stemUp ? y - 1.4 : y + 1.4}
                y2={stemYEnd}
                stroke={colour}
                strokeWidth={1.6}
                strokeLinecap="round"
              />
            )}

            {hasStem &&
              flags > 0 &&
              Array.from({ length: flags }, (_, flagIndex) => {
                const startY = stemYEnd + (entry.stemUp ? 7 : -7) * flagIndex;
                return (
                  <path
                    key={flagIndex}
                    d={
                      entry.stemUp
                        ? `M ${entry.stemX} ${startY} c 8.5 4.5 9.5 12.5 7 20`
                        : `M ${entry.stemX} ${startY} c 8.5 -4.5 9.5 -12.5 7 -20`
                    }
                    fill="none"
                    stroke={colour}
                    strokeWidth={2}
                    strokeLinecap="round"
                  />
                );
              })}

            {open ? (
              <ellipse
                cx={x}
                cy={y}
                rx={shape.value === 'whole' ? 7.3 : 6.5}
                ry={shape.value === 'whole' ? 5.1 : 4.7}
                transform={`rotate(-20 ${x} ${y})`}
                fill="none"
                stroke={colour}
                strokeWidth={entry.missed ? 2.1 : 1.9}
              />
            ) : (
              <ellipse
                cx={x}
                cy={y}
                rx={6.6}
                ry={4.8}
                transform={`rotate(-20 ${x} ${y})`}
                fill={colour}
              />
            )}

            {dot && <circle cx={x + 11.5} cy={y % 10 === 0 ? y - 5 : y} r={1.9} fill={colour} />}

            {naturalAccidental !== undefined && (
              <AccidentalGlyph
                accidental={naturalAccidental}
                x={x - 15.5}
                y={y}
                fill={colour}
              />
            )}

            {showFingers && finger !== undefined && (
              <text
                x={x}
                y={note.hand === 'right' ? y - 13.5 : y + 22}
                textAnchor="middle"
                className={`score-finger${suggestedFinger !== undefined ? ' score-finger-suggested' : ''}${
                  onFingerClick ? ' score-finger-editable' : ''
                }`}
                data-suggested={suggestedFinger !== undefined ? 'true' : 'false'}
                data-source={fingerSource}
                fill={colour}
              >
                {finger}
              </text>
            )}

            {noteNames && (
              <text
                x={x}
                y={note.hand === 'right' ? y + 17 : y - 10}
                textAnchor="middle"
                className="score-note-name"
                fill={colour}
              >
                {note.name}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}
