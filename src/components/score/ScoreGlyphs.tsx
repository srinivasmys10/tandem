import { GLYPHS, type GlyphName } from '../../music/glyphs';
import type { Accidental } from '../../music/pitch';
import { GLYPH_SCALE, type RestGeometry } from './scoreLayout';

export function Glyph({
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

export function AccidentalGlyph({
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

export function RestGlyphs({ rest }: { rest: RestGeometry }) {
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
