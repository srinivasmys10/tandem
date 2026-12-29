import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ScoreSheet } from '../src/components/ScoreSheet';
import { buildRegion, parseExercise } from '../src/music/exercises';

const exercise = parseExercise({
  id: 'finger-a11y',
  track: 'core',
  unit: 1,
  order: 1,
  title: 'Finger A11y',
  subtitle: 's',
  key: 'C major',
  timeSignature: [4, 4],
  baseBpm: 90,
  source: 'Original',
  tip: 't',
  notes: [
    { hand: 'right', pitch: 'C4', beat: 0, duration: 1, finger: 1 },
    { hand: 'left', pitch: 'C3', beat: 1, duration: 1, finger: 5 },
  ],
});
const region = buildRegion(exercise, 'both', 0, 0);

function render(onFingerClick?: (key: string) => void, onBarClick?: (bar: number) => void) {
  return renderToStaticMarkup(
    createElement(ScoreSheet, {
      exercise,
      region,
      targets: [],
      activeGroup: -1,
      smooth: false,
      beat: 0,
      getBeat: () => 0,
      onFingerClick,
      onBarClick,
    }),
  );
}

describe('accessible finger editing', () => {
  it('renders keyboard-focusable finger buttons outside the decorative staff SVG', async () => {
    const html = render(() => {});
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('class="score-finger-layer"');
    expect(html).toContain('aria-label="Finger editing controls"');
    expect(html).toContain('role="button"');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('aria-label="Edit fingering for Right hand C4, finger 1"');
    expect(html).toContain('aria-label="Edit fingering for Left hand C3, finger 5"');

    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/components/ScoreSheet.tsx', 'utf8');
    const overlay = source.slice(source.indexOf('className="score-finger-layer"'));
    expect(overlay).toContain("event.key === 'Enter' || event.key === ' '");
    expect(overlay).toContain('onFingerClick(key)');
  });

  it('renders the finger layer above the bar-loop hit layer so clicks reach fingering', () => {
    const html = render(
      () => {},
      () => {},
    );
    const hitLayer = html.indexOf('class="score-hit-layer"');
    const fingerLayer = html.indexOf('class="score-finger-layer"');
    expect(hitLayer).toBeGreaterThan(-1);
    expect(fingerLayer).toBeGreaterThan(-1);
    // Later absolute-positioned siblings paint and receive pointer events first.
    expect(fingerLayer).toBeGreaterThan(hitLayer);
  });

  it('omits finger controls when finger editing is disabled', () => {
    const html = render(undefined);
    expect(html).not.toContain('score-finger-layer');
    expect(html).not.toContain('Finger editing controls');
    // The engraved finger numbers remain visible as decoration.
    expect(html).toContain('class="score-finger');
  });
});
