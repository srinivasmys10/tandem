/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function mount(onFingerClick: (key: string) => void, onBarClick: (bar: number) => void) {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => {
      root.render(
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
    });
    return {
      container,
      unmount() {
        act(() => root.unmount());
        container.remove();
      },
    };
  }

  it('renders keyboard-focusable finger controls and calls onFingerClick for click and Enter/Space', () => {
    const onFingerClick = vi.fn();
    const onBarClick = vi.fn();
    const mounted = mount(onFingerClick, onBarClick);
    try {
      const layer = mounted.container.querySelector('.score-finger-layer');
      expect(layer).not.toBeNull();
      expect(layer?.getAttribute('aria-label')).toBe('Finger editing controls');
      const buttons = Array.from(layer?.querySelectorAll('[role="button"]') ?? []);
      expect(buttons).toHaveLength(2);
      for (const button of buttons) expect(button.getAttribute('tabindex')).toBe('0');

      const right = mounted.container.querySelector(
        '[aria-label="Edit fingering for Right hand C4, finger 1"]',
      );
      const left = mounted.container.querySelector(
        '[aria-label="Edit fingering for Left hand C3, finger 5"]',
      );
      expect(right).not.toBeNull();
      expect(left).not.toBeNull();

      act(() => {
        right?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      });
      expect(onFingerClick).toHaveBeenCalledTimes(1);

      act(() => {
        right?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        left?.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      });
      expect(onFingerClick).toHaveBeenCalledTimes(3);

      // The decorative staff stays hidden from assistive technology.
      expect(mounted.container.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    } finally {
      mounted.unmount();
    }
  });

  it('activates bar loop controls with click and Enter', () => {
    const onBarClick = vi.fn();
    const mounted = mount(vi.fn(), onBarClick);
    try {
      const hit = mounted.container.querySelector('.score-hit-layer [data-bar="0"]') as
        | SVGElement
        | null;
      expect(hit).not.toBeNull();
      act(() => {
        hit?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        hit?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      });
      expect(onBarClick).toHaveBeenNthCalledWith(1, 0);
      expect(onBarClick).toHaveBeenNthCalledWith(2, 0);
    } finally {
      mounted.unmount();
    }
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
