import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RunResult } from '../src/components/RunResult';
import { ViewErrorBoundary } from '../src/components/ViewErrorBoundary';
import { shouldResumeAudioContext } from '../src/audio/audioEngine';
import { parseViewHash, resolveViewHashChange } from '../src/lib/hashRoute';
import { nextTabId } from '../src/lib/tabKeys';
import {
  OCTAVES,
  clampOctave,
  octaveLabel,
  octaveLayout,
} from '../src/music/octaveKeyboard';
import { isImportFormDirty, type ImportFormSnapshot } from '../src/music/import/formState';
import {
  PROGRESS_ANCHORS,
  defaultOpenSections,
  type SectionKey,
} from '../src/views/progressSections';

const VIEWS = ['live', 'practice', 'focus', 'progress'] as const;

describe('hash routing ignores in-page anchors', () => {
  it('recognises view hashes, including a leading slash and mixed case', () => {
    expect(parseViewHash('#practice', VIEWS)).toBe('practice');
    expect(parseViewHash('#/Focus', VIEWS)).toBe('focus');
    expect(parseViewHash('#progress', VIEWS)).toBe('progress');
  });

  it('returns null for the skip link, section jumps and unrelated hashes', () => {
    expect(parseViewHash('#main-content', VIEWS)).toBeNull();
    expect(parseViewHash('#progress-core', VIEWS)).toBeNull();
    expect(parseViewHash('#practice-piece', VIEWS)).toBeNull();
    expect(parseViewHash('', VIEWS)).toBeNull();
  });

  it('keeps the current view when an in-page anchor changes the hash', () => {
    expect(resolveViewHashChange('progress', '#progress-review', VIEWS)).toBe('progress');
    expect(resolveViewHashChange('practice', '#main-content', VIEWS)).toBe('practice');
    expect(resolveViewHashChange('live', '#focus', VIEWS)).toBe('focus');
  });
});

describe('APG tabs keyboard model', () => {
  const tabs = ['core', 'songbook', 'reading'] as const;

  it('moves right/down and left/up with wrapping', () => {
    expect(nextTabId(tabs, 'core', 'ArrowRight')).toBe('songbook');
    expect(nextTabId(tabs, 'songbook', 'ArrowDown')).toBe('reading');
    expect(nextTabId(tabs, 'reading', 'ArrowRight')).toBe('core');
    expect(nextTabId(tabs, 'core', 'ArrowLeft')).toBe('reading');
    expect(nextTabId(tabs, 'reading', 'ArrowUp')).toBe('songbook');
  });

  it('jumps to the first and last tab with Home and End', () => {
    expect(nextTabId(tabs, 'songbook', 'Home')).toBe('core');
    expect(nextTabId(tabs, 'core', 'End')).toBe('reading');
  });

  it('ignores unrelated keys, empty lists and unknown current tabs', () => {
    expect(nextTabId(tabs, 'core', 'Enter')).toBeNull();
    expect(nextTabId(tabs, 'core', 'Tab')).toBeNull();
    expect(nextTabId([], 'core', 'ArrowRight')).toBeNull();
    expect(nextTabId(tabs, 'missing' as (typeof tabs)[number], 'ArrowRight')).toBeNull();
  });
});

describe('touch octave keyboard range', () => {
  it('offers scientific octaves 0 through 8 with no empty option', () => {
    expect(OCTAVES).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(OCTAVES.map((octave) => octaveLabel(octave))).toEqual([
      'A0–B0',
      'C1–B1',
      'C2–B2',
      'C3–B3',
      'C4–B4',
      'C5–B5',
      'C6–B6',
      'C7–B7',
      'C8',
    ]);
    for (const octave of OCTAVES) {
      expect(octaveLayout(octave).keys.length).toBeGreaterThan(0);
    }
  });

  it('starts octave 4 at middle C (MIDI 60) and ends on B4, with 7 whites and 5 blacks', () => {
    const layout = octaveLayout(4);
    expect(layout.whiteCount).toBe(7);
    expect(layout.keys[0]).toMatchObject({ note: 60, name: 'C4', kind: 'white' });
    expect(layout.keys[layout.keys.length - 1]).toMatchObject({ note: 71, name: 'B4', kind: 'white' });
    expect(layout.keys.filter((key) => key.kind === 'white')).toHaveLength(7);
    expect(layout.keys.filter((key) => key.kind === 'black')).toHaveLength(5);
  });

  it('clamps the 88-key edges: A0–B0 at octave 0 and only C8 at octave 8', () => {
    const low = octaveLayout(0);
    expect(low.keys.map((key) => key.name)).toEqual(['A0', 'A♯0', 'B0']);
    expect(low.whiteCount).toBe(2);
    const high = octaveLayout(8);
    expect(high.keys.map((key) => key.name)).toEqual(['C8']);
    expect(high.whiteCount).toBe(1);
    expect(clampOctave(-3)).toBe(0);
    expect(clampOctave(12)).toBe(8);
  });
});

describe('Progress sections and anchors', () => {
  it('starts only Core, Review and Backup open on single-column screens', () => {
    expect(defaultOpenSections(false)).toEqual({
      core: true,
      songbook: false,
      reading: false,
      review: true,
      sessions: false,
      runs: false,
      shortcuts: false,
      backup: true,
    });
  });

  it('opens every section on wide two-column screens', () => {
    expect(Object.values(defaultOpenSections(true)).every(Boolean)).toBe(true);
  });

  it('lists unique anchors that all map to real section targets', () => {
    const ids = PROGRESS_ANCHORS.map((anchor) => anchor.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain('progress-overview');
    for (const section of ['core', 'songbook', 'reading', 'review', 'sessions', 'backup'] as const) {
      expect(ids).toContain(`progress-${section}`);
    }
    expect(ids.every((id) => id.startsWith('progress-'))).toBe(true);
  });

  it('covers each section key in the default open map', () => {
    const keys: SectionKey[] = [
      'core',
      'songbook',
      'reading',
      'review',
      'sessions',
      'runs',
      'shortcuts',
      'backup',
    ];
    expect(Object.keys(defaultOpenSections(false)).sort()).toEqual([...keys].sort());
  });
});

describe('import dialog unsaved-changes detection', () => {
  const initial: ImportFormSnapshot = {
    title: 'Minuet in G',
    composer: 'Petzold',
    tempo: '96',
    keyName: 'G major',
    numerator: 3,
    denominator: 4,
    partIndex: 0,
    splitMidi: 60,
    maxNotesPerHand: 3,
    fromBar: 0,
    toBar: 15,
  };

  it('is clean when nothing has changed', () => {
    expect(isImportFormDirty(initial, { ...initial })).toBe(false);
  });

  it('flags an edit to any field', () => {
    const edits: Partial<ImportFormSnapshot>[] = [
      { title: 'Minuet' },
      { composer: '' },
      { tempo: '100' },
      { keyName: 'D major' },
      { numerator: 4 },
      { denominator: 8 },
      { partIndex: 1 },
      { splitMidi: 55 },
      { maxNotesPerHand: 1 },
      { fromBar: 4 },
      { toBar: 8 },
    ];
    for (const edit of edits) {
      expect(isImportFormDirty(initial, { ...initial, ...edit })).toBe(true);
    }
  });
});

describe('audio unlock after iOS interruptions', () => {
  it('resumes suspended and interrupted contexts only', () => {
    expect(shouldResumeAudioContext('suspended')).toBe(true);
    expect(shouldResumeAudioContext('interrupted')).toBe(true);
    expect(shouldResumeAudioContext('running')).toBe(false);
    expect(shouldResumeAudioContext('closed')).toBe(false);
  });
});

describe('lazy view failure fallback', () => {
  it('shows a reload action instead of a blank app after a load error', () => {
    const boundary = new ViewErrorBoundary({
      children: createElement('div', null, 'loaded'),
      label: 'Progress',
    });
    expect(renderToStaticMarkup(boundary.render() as ReactElement)).toContain('loaded');

    boundary.state = ViewErrorBoundary.getDerivedStateFromError();
    const html = renderToStaticMarkup(boundary.render() as ReactElement);
    expect(html).toContain('Progress didn’t load');
    expect(html).toContain('Reload');
    expect(html).toContain('role="alert"');
  });

  it('wraps every lazy route and the import dialog in an error boundary', async () => {
    const { readFileSync } = await import('node:fs');
    const app = readFileSync('src/App.tsx', 'utf8');
    expect(app).toContain('<ViewErrorBoundary key={view}');
    expect(app.indexOf('<ViewErrorBoundary key={view}')).toBeLessThan(app.indexOf('<Suspense'));
    const practice = readFileSync('src/views/PracticeView.tsx', 'utf8');
    expect(practice).toContain('<ViewErrorBoundary key={pendingImport.requestId}');
    expect(practice.indexOf('<ViewErrorBoundary key={pendingImport.requestId}')).toBeLessThan(
      practice.indexOf('<Suspense fallback={null}>'),
    );
  });
});

describe('backup recovery controls', () => {
  it('offers undo of the last restore and a recovery-data download', async () => {
    const { readFileSync } = await import('node:fs');
    const progress = readFileSync('src/views/ProgressView.tsx', 'utf8');
    expect(progress).toContain('Undo last restore');
    expect(progress).toContain('Download recovery data');
    expect(progress).toContain('preRestoreSummary()');
    expect(progress).toContain('recoveryInfo()');
    expect(progress).toContain('aria-label="Confirm undo restore"');
    expect(progress).toContain('Restore safety copy');
  });
});

describe('run result messaging', () => {
  const pass = {
    pass: 1,
    overall: 100,
    left: 100,
    right: 100,
    expected: { left: 4, right: 4 },
    hits: { left: 4, right: 4 },
    strays: { left: 0, right: 0, none: 0 },
    perfect: 8,
    good: 0,
    missed: 0,
    bars: [
      {
        bar: 0,
        overall: 100,
        expected: 8,
        hits: 8,
        missed: 0,
        strays: 0,
        missedNotes: [],
      },
    ],
    clean: true,
  };
  const run = {
    exerciseId: 'piece',
    mode: 'wait',
    hands: 'both',
    tempoScale: 0.5,
    startedAt: 1_000,
    endedAt: 2_000,
    durationMs: 1_000,
    passes: [pass],
    best: pass,
    cleanPasses: 1,
    clean: true,
    reading: false,
  } as unknown as Parameters<typeof RunResult>[0]['run'];
  const progress = {
    passes: 2,
    bestScore: 100,
    bestLeft: 100,
    bestRight: 100,
    attempts: 3,
    lastPlayedAt: 2_000,
    reviewStage: 0,
    reviewDueAt: 100_000,
    lastCleanAt: 1_000,
  };
  const outcome = { run, progress, becameMastered: false, unlockedId: null };

  it('says a slow clean run on a mastered piece did not refresh review', () => {
    const html = renderToStaticMarkup(
      createElement(RunResult, {
        run,
        outcome,
        progress,
        onAgain: () => {},
        nextExercise: null,
      }),
    );
    expect(html).toContain('too slow to count');
    expect(html).toContain('60%');
    expect(html).not.toContain('keeps this piece fresh');
  });

  it('still gives reading runs a clean-read slip at any tempo', () => {
    const readingRun = { ...run, reading: true, tempoScale: 0.4 };
    const html = renderToStaticMarkup(
      createElement(RunResult, {
        run: readingRun,
        outcome,
        progress,
        reading: true,
        onAgain: () => {},
        nextExercise: null,
      }),
    );
    expect(html).toContain('Clean read');
    expect(html).not.toContain('too slow to count');
  });
});

describe('route and import code splitting', () => {
  it('lazy-loads the non-Live views and the import dialog', async () => {
    const { readFileSync } = await import('node:fs');
    const app = readFileSync('src/App.tsx', 'utf8');
    expect(app).toContain("lazy(() =>\n  import('./views/PracticeView')");
    expect(app).toContain("import('./views/FocusView')");
    expect(app).toContain("import('./views/ProgressView')");
    expect(app).toContain('<Suspense');
    const practice = readFileSync('src/views/PracticeView.tsx', 'utf8');
    expect(practice).toContain("import('../components/ImportScoreDialog')");
    expect(practice).toContain('<Suspense');
  });
});
