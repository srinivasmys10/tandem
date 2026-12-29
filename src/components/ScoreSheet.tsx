import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { GLYPHS, type GlyphName } from '../music/glyphs';
import {
  handLabel,
  noteKey,
  type Exercise,
  type ExerciseNote,
  type ExerciseRest,
  type Hand,
  type Region,
} from '../music/exercises';
import {
  computeBeamRuns,
  computeTiePairs,
  noteShape,
  restShape,
  stemUpFor,
  type NoteShape,
  type RestShape,
  type TiePair,
} from '../music/engraving';
import { keySignatureLetters, type KeySignature } from '../music/keySignature';
import type { Accidental } from '../music/pitch';
import { usePrefersReducedMotion } from '../lib/motion';
import type { TargetState } from '../practice/engine';
import type { BarHeat } from '../practice/history';

/**
 * Engraved-feeling staff rendered as plain SVG on cream paper.
 * Guided practice uses the scrolling grand staff with hand inks, active halos
 * and a fixed playhead; reading can use the same engraving in a uniform-ink
 * layer, on a grand staff or a single rhythmic line.
 */

const SPACE = 10;
const BEAT_W = 64;
const RIGHT = 48;
const HEIGHT = 236;
const STAFF_TOP = 48;
const STAFF_BOTTOM = 176;
const TREBLE_BOTTOM_LINE = 88; // E4
const BASS_BOTTOM_LINE = 176; // G2
const TREBLE_MIDDLE = 68;
const BASS_MIDDLE = 156;
const GLYPH_SCALE = SPACE / 357;
const PLAYHEAD_ANCHOR = 0.3;
const SINGLE_LINE_Y = 88;
const SINGLE_LINE_HEIGHT = 150;

const STAFF_LINES = [48, 58, 68, 78, 88, 136, 146, 156, 166, 176];

/** Ink colours that hold up on cream paper. */
export const HAND_INK: Record<Hand, string> = {
  left: '#b4532f',
  right: '#1e7c6a',
};
const PAPER_INK = '#161d17';
const PAPER_MISS = '#b03a18';
const HALO = '#f2b84b';
const STAFF_INK = 'rgba(22, 29, 23, 0.38)';
const BAR_INK = 'rgba(22, 29, 23, 0.62)';

export function staffY(note: Pick<ExerciseNote, 'hand' | 'diatonic'>): number {
  return note.hand === 'right'
    ? TREBLE_BOTTOM_LINE - (note.diatonic - 30) * 5
    : BASS_BOTTOM_LINE - (note.diatonic - 18) * 5;
}

interface StaffLayout {
  left: number;
  timeX: number;
  keyLetters: { letter: number; accidental: -1 | 1 }[];
}

function layoutFor(exercise: Exercise): StaffLayout {
  const keyLetters = keySignatureLetters(exercise.keySignature);
  const keyWidth = keyLetters.length * 8;
  return {
    left: 88 + keyWidth,
    timeX: 60 + keyWidth,
    keyLetters,
  };
}

function Glyph({
  name,
  x,
  y,
  fill,
  opacity = 1,
}: {
  name: GlyphName;
  x: number;
  y: number;
  fill: string;
  opacity?: number;
}) {
  // The Gonville glyph data uses VexFlow's path shorthand with absolute
  // coordinates: `m` move-to, `b` 6-argument cubic Bézier and `l` line-to.
  // SVG spells those `M`, `C` and `L`.
  const d = GLYPHS[name].path
    .replace(/m/g, 'M')
    .replace(/b/g, 'C')
    .replace(/l/g, 'L');
  return (
    <g transform={`translate(${x} ${y}) scale(${GLYPH_SCALE} ${-GLYPH_SCALE})`} opacity={opacity}>
      <path d={d} fill={fill} />
    </g>
  );
}

function AccidentalGlyph({
  accidental,
  x,
  y,
  fill,
  opacity = 1,
}: {
  accidental: Accidental;
  x: number;
  y: number;
  fill: string;
  opacity?: number;
}) {
  if (accidental === 0) {
    return (
      <g stroke={fill} strokeWidth={2} strokeLinecap="round" opacity={opacity}>
        <line x1={x - 3} x2={x - 3} y1={y - 10} y2={y + 10} />
        <line x1={x + 3} x2={x + 3} y1={y - 10} y2={y + 10} />
        <line x1={x - 5.5} x2={x + 5.5} y1={y - 3.5} y2={y - 6.5} />
        <line x1={x - 5.5} x2={x + 5.5} y1={y + 6.5} y2={y + 3.5} />
      </g>
    );
  }
  const name: GlyphName = accidental === 1 ? 'accidentalSharp' : 'accidentalFlat';
  return <Glyph name={name} x={x} y={y} fill={fill} opacity={opacity} />;
}

// Diatonic staff positions for each key-signature accidental on each staff.
// Indexed by letter (C = 0 … B = 6) and then sharp/flat.
const KEY_SIG_DIATONIC: Record<Hand, { sharp: number[]; flat: number[] }> = {
  right: {
    sharp: [35, 36, 37, 38, 39, 33, 34], // C5 D5 E5 F5 G5 A4 B4
    flat: [35, 36, 37, 31, 32, 33, 34], // C5 D5 E5 F4 G4 A4 B4
  },
  left: {
    sharp: [21, 22, 23, 24, 25, 19, 20], // C3 D3 E3 F3 G3 A2 B2
    flat: [21, 22, 23, 24, 18, 19, 20], // C3 D3 E3 F3 G2 A2 B2
  },
};

function keySignatureY(hand: Hand, letter: number, accidental: -1 | 1): number {
  const table = KEY_SIG_DIATONIC[hand];
  const diatonic = (accidental === 1 ? table.sharp : table.flat)[letter] ?? 30;
  return hand === 'right'
    ? TREBLE_BOTTOM_LINE - (diatonic - 30) * 5
    : BASS_BOTTOM_LINE - (diatonic - 18) * 5;
}

function ledgerLines(note: ExerciseNote, y: number): number[] {
  const lines: number[] = [];
  if (note.hand === 'right') {
    for (let ly = STAFF_TOP - SPACE; ly >= y - 1; ly -= SPACE) lines.push(ly);
    for (let ly = TREBLE_BOTTOM_LINE + SPACE; ly <= y + 1; ly += SPACE) lines.push(ly);
  } else {
    for (let ly = 136 - SPACE; ly >= y - 1; ly -= SPACE) lines.push(ly);
    for (let ly = STAFF_BOTTOM + SPACE; ly <= y + 1; ly += SPACE) lines.push(ly);
  }
  return lines;
}

function timeSigGlyphName(digit: string): GlyphName | null {
  const name = `timeSig${digit}` as GlyphName;
  return name in GLYPHS ? name : null;
}

type ScoreLayer = 'guided' | 'reading';

interface NoteGeometry {
  index: number;
  note: ExerciseNote;
  target?: TargetState;
  x: number;
  y: number;
  shape: NoteShape;
  open: boolean;
  stemUp: boolean;
  stemX: number;
  stemEndY: number;
  ledger: number[];
  colour: string;
  opacity: number;
  missed: boolean;
  hit: boolean;
  isActive: boolean;
  beamed: boolean;
  writtenAccidental?: Accidental;
  noteId: string;
}

interface BeamGeometry {
  x1: number;
  x2: number;
  y: number;
  up: boolean;
  secondary: { x1: number; x2: number; y: number }[];
  colour: string;
  opacity: number;
}

interface TieGeometry {
  from: NoteGeometry;
  to: NoteGeometry;
  above: boolean;
}

interface Engraving {
  notes: NoteGeometry[];
  beams: BeamGeometry[];
  ties: TieGeometry[];
}

function buildEngraving(exercise: Exercise, layout: StaffLayout, options: {
  layer: ScoreLayer;
  singleLine: boolean;
  targets?: readonly TargetState[];
  activeGroup?: number;
}): Engraving {
  const { layer, singleLine } = options;
  const targetByNote = new Map<string, TargetState>();
  if (layer === 'guided' && options.targets) {
    for (const target of options.targets) {
      targetByNote.set(`${target.beat}:${target.hand}:${target.midi}`, target);
    }
  }

  const geoms: NoteGeometry[] = exercise.notes.map((note, index) => {
    const target = layer === 'guided' ? targetByNote.get(noteKey(note)) : undefined;
    const x = layout.left + note.beat * BEAT_W;
    const y = singleLine ? SINGLE_LINE_Y : staffY(note);
    const shape = noteShape(note.duration);
    const handColour = HAND_INK[note.hand];
    const isActive = target !== undefined && target.group === options.activeGroup;
    const dimmed = layer === 'guided' && target === undefined && note.attack !== false;
    const missed = layer === 'guided' && target?.status === 'missed';
    const hit = layer === 'guided' && target?.status === 'hit';
    const colour = layer === 'reading' ? PAPER_INK : missed ? PAPER_MISS : hit ? PAPER_INK : handColour;
    const opacity = layer === 'reading' ? 1 : dimmed ? 0.26 : hit ? 0.62 : 1;
    const open = shape.open || missed;
    const stemUp = singleLine ? true : stemUpFor(note.hand, note.diatonic);
    const stemX = stemUp ? x + 5.8 : x - 5.8;
    const stemEndY = stemUp ? y - 32 : y + 32;
    return {
      index,
      note,
      target,
      x,
      y,
      shape,
      open,
      stemUp,
      stemX,
      stemEndY,
      ledger: singleLine ? [] : ledgerLines(note, y),
      colour,
      opacity,
      missed,
      hit,
      isActive,
      beamed: false,
      writtenAccidental: note.writtenAccidental,
      noteId: `${note.hand}-${note.beat}-${note.midi}`,
    };
  });

  // Beam consecutive eighth/sixteenth notes inside each beat group.
  const beamInput = singleLine
    ? exercise.notes.map((note) => ({ ...note, hand: 'right' as const, diatonic: 30 }))
    : exercise.notes;
  const beamRuns = computeBeamRuns(beamInput, exercise.barBeats, exercise.timeSignature);
  const beams: BeamGeometry[] = [];
  for (const run of beamRuns) {
    const entries = run.map((index) => geoms[index]).filter((entry): entry is NoteGeometry => entry !== undefined);
    if (entries.length < 2) continue;
    const up = entries[0].stemUp;
    const y = up
      ? Math.min(...entries.map((entry) => entry.stemEndY))
      : Math.max(...entries.map((entry) => entry.stemEndY));
    for (const entry of entries) {
      entry.beamed = true;
      entry.stemEndY = y;
    }
    const x1 = entries[0].stemX;
    const x2 = entries[entries.length - 1].stemX;
    const secondary: { x1: number; x2: number; y: number }[] = [];
    let startX: number | null = null;
    let lastX: number | null = null;
    const flushSecondary = () => {
      if (startX === null || lastX === null) return;
      const endX = Math.abs(lastX - startX) < 1 ? startX + 6 : lastX;
      secondary.push({ x1: startX, x2: endX, y: y + (up ? 6 : -6) });
      startX = null;
      lastX = null;
    };
    for (const entry of entries) {
      if (entry.shape.flags === 2) {
        if (startX === null) startX = entry.stemX;
        lastX = entry.stemX;
      } else {
        flushSecondary();
      }
    }
    flushSecondary();
    beams.push({
      x1,
      x2,
      y,
      up,
      secondary,
      colour: entries[0].colour,
      opacity: entries[0].opacity,
    });
  }

  const ties: TieGeometry[] = [];
  const pairs: TiePair[] = computeTiePairs(exercise.notes);
  for (const pair of pairs) {
    const from = geoms[pair.from];
    const to = geoms[pair.to];
    if (!from || !to) continue;
    ties.push({
      from,
      to,
      above: singleLine ? true : !from.stemUp,
    });
  }

  return { notes: geoms, beams, ties };
}

interface RestGeometry {
  rest: ExerciseRest;
  x: number;
  middleY: number;
  line4Y: number;
  shape: RestShape;
  colour: string;
  opacity: number;
}

function buildRests(exercise: Exercise, layout: StaffLayout, layer: ScoreLayer, singleLine: boolean): RestGeometry[] {
  const result: RestGeometry[] = [];
  const fullBar = exercise.barBeats;
  for (const rest of exercise.rests) {
    const centred = rest.duration >= fullBar - 1e-6;
    const x = layout.left + rest.beat * BEAT_W + (centred ? fullBar * 0.5 * BEAT_W : 8);
    const shape = restShape(rest.duration);
    const hands: Hand[] = singleLine
      ? ['right']
      : rest.hand === 'both'
        ? ['right', 'left']
        : [rest.hand];
    for (const hand of hands) {
      const middleY = singleLine ? SINGLE_LINE_Y : hand === 'right' ? TREBLE_MIDDLE : BASS_MIDDLE;
      const line4Y = singleLine ? SINGLE_LINE_Y : hand === 'right' ? 58 : 146;
      const colour =
        layer === 'reading' || rest.hand === 'both' ? PAPER_INK : HAND_INK[hand];
      result.push({
        rest,
        x,
        middleY,
        line4Y,
        shape,
        colour,
        opacity: layer === 'reading' ? 0.86 : 0.7,
      });
    }
  }
  return result;
}

function RestGlyphs({ rest }: { rest: RestGeometry }) {
  const { shape, x, middleY, line4Y, colour, opacity } = rest;
  const dot = shape.dots > 0;
  if (shape.value === 'whole') {
    return (
      <g fill={colour} opacity={opacity}>
        <rect x={x - 7} y={line4Y + 1} width={14} height={4.2} rx={1} />
        {dot && <circle cx={x + 12} cy={line4Y - 3} r={1.9} />}
      </g>
    );
  }
  if (shape.value === 'half') {
    return (
      <g fill={colour} opacity={opacity}>
        <rect x={x - 7} y={middleY - 5.2} width={14} height={4.2} rx={1} />
        {dot && <circle cx={x + 12} cy={middleY - 5} r={1.9} />}
      </g>
    );
  }
  if (shape.value === 'quarter') {
    return (
      <g fill={colour} stroke={colour} opacity={opacity}>
        <path
          d={`M ${x - 3} ${middleY - 13} L ${x + 2.5} ${middleY - 5} L ${x - 2.5} ${middleY + 1} L ${x + 3} ${middleY + 8} L ${x - 2} ${middleY + 14}`}
          fill="none"
          strokeWidth={2.8}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {dot && <circle cx={x + 12} cy={middleY - 5} r={1.9} stroke="none" />}
      </g>
    );
  }
  const flags = shape.value === 'sixteenth' ? 2 : 1;
  return (
    <g fill={colour} stroke={colour} opacity={opacity}>
      <line x1={x + 2.5} y1={middleY - 12} x2={x - 2.5} y2={middleY + 10} strokeWidth={1.8} strokeLinecap="round" />
      {Array.from({ length: flags }, (_, index) => (
        <circle key={index} cx={x - 1.5 - index * 0.5} cy={middleY - 4 + index * 7} r={2.9} stroke="none" />
      ))}
      {dot && <circle cx={x + 12} cy={middleY - 5} r={1.9} stroke="none" />}
    </g>
  );
}

function fingerState(
  note: ExerciseNote,
  fingerOverrides: Readonly<Record<string, number>> | undefined,
  fingerHints: ReadonlyMap<string, number> | undefined,
) {
  const key = noteKey(note);
  const override = fingerOverrides?.[key];
  const suggestedFinger =
    override === undefined && note.finger === undefined ? fingerHints?.get(key) : undefined;
  const finger = override ?? note.finger ?? suggestedFinger;
  const fingerSource =
    override !== undefined ? 'override' : note.finger !== undefined ? 'authored' : 'suggested';
  return { key, override, suggestedFinger, finger, fingerSource };
}

interface StaffSvgProps {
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

function StaffSvg({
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
              y1={segment.y}
              y2={segment.y}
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
  /** Guided practice colours/statuses or uniform reading ink. */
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

  const applyPlayhead = useCallback(
    (rawBeat: number) => {
      const scroller = scrollRef.current;
      const track = trackRef.current;
      const head = playheadRef.current;
      if (!scroller || !track || !head) return;
      const clampedBeat = Math.min(totalBeats, Math.max(0, rawBeat));
      const x = layout.left + clampedBeat * BEAT_W;
      const viewport = scroller.clientWidth;
      const maxOffset = Math.max(0, trackWidth - viewport);
      const offset = Math.min(maxOffset, Math.max(0, x - viewport * PLAYHEAD_ANCHOR));
      track.style.transform = `translate3d(${-offset}px, 0, 0)`;
      head.style.transform = `translate3d(${x}px, 0, 0)`;
    },
    [layout.left, totalBeats, trackWidth],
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
 * the practice sheet (key signatures, bar-aware accidentals, rests, ties,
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

export function keySignatureLabel(signature: KeySignature): string {
  return signature.fifths === 0
    ? signature.mode === 'minor'
      ? 'A minor'
      : 'C major'
    : `${Math.abs(signature.fifths)} ${signature.fifths > 0 ? 'sharp' : 'flat'}${Math.abs(signature.fifths) === 1 ? '' : 's'} (${signature.mode})`;
}
