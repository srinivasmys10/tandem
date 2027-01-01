/** @vitest-environment jsdom */
import { act, createElement, createRef, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PiecesLibrary, ReadingLibrary } from '../src/views/practice/PracticeLibrary';
import { CurriculumTable, ReadingTable } from '../src/views/progress/ProgressTables';
import { CORE_LIBRARY, UNITS } from '../src/music/exercises';
import { READING_LIBRARY } from '../src/music/reading';
import { EMPTY_EXERCISE_PROGRESS, type ProgressState } from '../src/state/progressModel';
import type { ImportedEntry } from '../src/state/imports';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function stateWith(
  patches: Record<string, Partial<typeof EMPTY_EXERCISE_PROGRESS>> = {},
): ProgressState {
  return {
    version: 1,
    sessions: [],
    exercises: Object.fromEntries(
      Object.entries(patches).map(([id, patch]) => [id, { ...EMPTY_EXERCISE_PROGRESS, ...patch }]),
    ),
  };
}

function mount(element: ReactElement): { container: HTMLDivElement; root: Root; rerender: (next: ReactElement) => void } {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return {
    container,
    root,
    rerender: (next) => act(() => root.render(next)),
  };
}

function baseLibraryProps() {
  return {
    progressState: stateWith(),
    imported: [] as ImportedEntry[],
    exercise: CORE_LIBRARY[0],
    now: Date.UTC(2026, 11, 30),
    unit: UNITS[0].id as number | 'mymusic',
    setUnit: vi.fn(),
    notice: '',
    setNotice: vi.fn(),
    importError: '',
    dragging: false,
    importInputRef: createRef<HTMLInputElement>(),
    openImportPicker: vi.fn(),
    handleImportInputChange: vi.fn(),
    handleDragOver: vi.fn(),
    handleDragLeave: vi.fn(),
    handleDrop: vi.fn(),
    deleteConfirmId: null as string | null,
    setDeleteConfirmId: vi.fn(),
    handleDeleteImport: vi.fn(),
    selectExercise: vi.fn(),
    unitExercises: CORE_LIBRARY.filter((exercise) => exercise.unit === UNITS[0].id),
  };
}

describe('PiecesLibrary', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('switches unit tabs and handles locked and unlocked card clicks', () => {
    const props = baseLibraryProps();
    const { container, root } = mount(createElement(PiecesLibrary, props));
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    expect(tabs.length).toBe(UNITS.length + 1);
    act(() => tabs[1].click());
    expect(props.setUnit).toHaveBeenCalledWith(UNITS[1].id);
    act(() => {
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    });
    expect(props.setUnit).toHaveBeenCalled();

    const cards = container.querySelectorAll<HTMLButtonElement>('.exercise-card');
    act(() => cards[0].click());
    expect(props.selectExercise).toHaveBeenCalledWith(CORE_LIBRARY[0].id);

    // The second Core piece is locked until the first is mastered.
    const locked = container.querySelector<HTMLButtonElement>(
      `[data-exercise-id="${CORE_LIBRARY[1].id}"]`,
    ) as HTMLButtonElement;
    act(() => locked.click());
    expect(props.setNotice).toHaveBeenCalledWith(expect.stringContaining('is locked'));
    expect(props.selectExercise).toHaveBeenCalledTimes(1);

    act(() => root.unmount());
  });

  it('renders My music empty state, imported cards, import zone and delete confirmation', () => {
    const exercise = {
      ...CORE_LIBRARY[0],
      id: 'import-score-1',
      track: 'import' as const,
      title: 'My Tune',
    };
    const entry = {
      id: exercise.id,
      importedAt: 1,
      format: 'musicxml',
      exercise,
    } as ImportedEntry;
    const props = {
      ...baseLibraryProps(),
      unit: 'mymusic' as const,
      imported: [entry],
      exercise,
      notice: 'hello',
      importError: 'bad file',
    };
    const mounted = mount(createElement(PiecesLibrary, props));
    expect(mounted.container.textContent).toContain('My Tune');
    expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe('bad file');
    expect(mounted.container.querySelector('[role="status"]')?.textContent).toBe('hello');

    act(() => mounted.container.querySelector<HTMLButtonElement>('.import-choose')?.click());
    expect(props.openImportPicker).toHaveBeenCalledWith();

    const replace = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('.import-action')).find((button) =>
      button.textContent?.includes('Replace'),
    );
    act(() => replace?.click());
    expect(props.openImportPicker).toHaveBeenCalledWith(entry.id);

    const del = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('.import-action')).find((button) =>
      button.textContent?.trim() === 'Delete',
    );
    act(() => del?.click());
    expect(props.setDeleteConfirmId).toHaveBeenCalledWith(entry.id);

    mounted.rerender(
      createElement(PiecesLibrary, {
        ...props,
        deleteConfirmId: entry.id,
      }),
    );
    expect(mounted.container.textContent).toContain('Delete score and progress?');
    expect(document.activeElement?.textContent?.trim()).toBe('Cancel');
    const confirmDelete = Array.from(
      mounted.container.querySelectorAll<HTMLButtonElement>('.import-action-danger'),
    ).find((button) => button.textContent?.trim() === 'Delete');
    act(() => confirmDelete?.click());
    expect(props.handleDeleteImport).toHaveBeenCalledWith(entry);
    const cancel = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('.import-action')).find((button) =>
      button.textContent?.trim() === 'Cancel',
    );
    act(() => cancel?.click());
    expect(props.setDeleteConfirmId).toHaveBeenCalledWith(null);

    const input = mounted.container.querySelector<HTMLInputElement>('input[type="file"]') as HTMLInputElement;
    act(() => {
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(props.handleImportInputChange).toHaveBeenCalled();
    const zone = mounted.container.querySelector('.import-zone') as HTMLDivElement;
    act(() => {
      zone.dispatchEvent(new Event('dragover', { bubbles: true }));
      zone.dispatchEvent(new Event('dragleave', { bubbles: true }));
      zone.dispatchEvent(new Event('drop', { bubbles: true }));
    });
    expect(props.handleDragOver).toHaveBeenCalled();
    expect(props.handleDragLeave).toHaveBeenCalled();
    expect(props.handleDrop).toHaveBeenCalled();
    act(() => mounted.root.unmount());

    const emptyMounted = mount(
      createElement(PiecesLibrary, { ...baseLibraryProps(), unit: 'mymusic' }),
    );
    expect(emptyMounted.container.textContent).toContain('Nothing in My music yet');
    act(() => emptyMounted.root.unmount());
  });
});

describe('ReadingLibrary', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('filters drills, shows next-drill hint and selects drills', () => {
    const first = READING_LIBRARY[0];
    const next = READING_LIBRARY[1];
    const props = {
      readingFilter: 'all' as const,
      setReadingFilter: vi.fn(),
      filteredReading: READING_LIBRARY,
      progressState: stateWith({ [first.exercise.id]: { passes: 2, bestScore: 100 } }),
      exercise: first.exercise,
      isReading: true,
      progress: { ...EMPTY_EXERCISE_PROGRESS, passes: 2, bestScore: 100 },
      nextExercise: next.exercise,
      readingDrill: first,
      selectExercise: vi.fn(),
      notice: '',
    };
    const mounted = mount(createElement(ReadingLibrary, props));
    expect(mounted.container.textContent).toContain('ready for the next one');
    const nextButton = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('button')).find((button) =>
      button.textContent?.includes('Next drill'),
    );
    act(() => nextButton?.click());
    expect(props.selectExercise).toHaveBeenCalledWith(next.exercise.id);

    const tabs = mounted.container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    act(() => tabs[1].click());
    expect(props.setReadingFilter).toHaveBeenCalled();
    act(() => tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
    expect(props.setReadingFilter).toHaveBeenCalled();

    const card = mounted.container.querySelector<HTMLButtonElement>('.reading-card');
    act(() => card?.click());
    expect(props.selectExercise).toHaveBeenCalled();
    act(() => mounted.root.unmount());
  });
});

describe('progress tables', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('shows mastered, in-progress, unlocked and collapsible locked rows', () => {
    const first = CORE_LIBRARY[0];
    const second = CORE_LIBRARY[1];
    const state = stateWith({
      [first.id]: {
        passes: 2,
        bestScore: 97,
        bestLeft: 95,
        bestRight: 96,
        reviewDueAt: Date.UTC(2026, 11, 31),
      },
      [second.id]: { passes: 1, bestScore: 90 },
    });
    const mounted = mount(
      createElement(CurriculumTable, {
        exercises: [first, second, CORE_LIBRARY[2]],
        state,
        now: Date.UTC(2026, 11, 30),
        collapsibleLocked: true,
      }),
    );
    expect(mounted.container.querySelectorAll('tbody tr')).toHaveLength(2);
    const toggle = mounted.container.querySelector<HTMLButtonElement>('.disclosure-button') as HTMLButtonElement;
    expect(toggle.textContent).toContain('Show locked');
    act(() => toggle.click());
    expect(mounted.container.querySelectorAll('tbody tr')).toHaveLength(3);
    expect(mounted.container.textContent).toContain('Hide locked pieces');

    const rows = mounted.container.querySelectorAll<HTMLTableRowElement>('tbody tr');
    expect(rows[1].dataset.locked).toBe('false');
    const practiceButton = rows[1].querySelector<HTMLButtonElement>('button');
    act(() => practiceButton?.click());
    expect(window.location.hash).toBe('#practice');
    expect(mounted.container.querySelector('[data-exercise-id="' + second.id + '"]')?.textContent).toContain(
      'In progress',
    );
    act(() => mounted.root.unmount());
  });

  it('renders reading rows with mastery, progress and review status', () => {
    const first = READING_LIBRARY[0];
    const second = READING_LIBRARY[1];
    const state = stateWith({
      [first.exercise.id]: { passes: 2, bestScore: 100, reviewDueAt: Date.UTC(2026, 11, 28) },
      [second.exercise.id]: { passes: 1, bestScore: 92 },
    });
    const mounted = mount(
      createElement(ReadingTable, {
        drills: [first, second],
        state,
        now: Date.UTC(2026, 11, 30),
      }),
    );
    const rows = mounted.container.querySelectorAll<HTMLTableRowElement>('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Mastered');
    expect(rows[1].textContent).toContain('In progress');
    const read = rows[1].querySelector<HTMLButtonElement>('button');
    act(() => read?.click());
    expect(window.location.hash).toBe('#practice');
    act(() => mounted.root.unmount());
  });
});

describe('ShortcutsPanel capture and reset', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  it('captures valid keys, reports conflicts, cancels, rejects invalid keys and resets', async () => {
    const { ShortcutsPanel } = await import('../src/views/progress/ShortcutsPanel');
    const { SHORTCUT_DEFS, SHORTCUT_KEY, DEFAULT_SHORTCUTS, shortcutsStore } = await import(
      '../src/state/shortcuts'
    );
    localStorage.clear();
    shortcutsStore.reload();
    const onToggle = vi.fn();
    const mounted = mount(createElement(ShortcutsPanel, { open: false, onToggle }));
    const details = mounted.container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(false);
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
    });
    expect(onToggle).toHaveBeenCalledWith(true);

    const changeButton = (action: string) =>
      mounted.container.querySelector<HTMLButtonElement>(`[data-action="${action}"] button`) as HTMLButtonElement;
    const startStop = SHORTCUT_DEFS[0].id;
    const toggleWait = SHORTCUT_DEFS[1].id;

    act(() => changeButton(toggleWait).click());
    expect(mounted.container.querySelector(`[data-action="${toggleWait}"] kbd`)?.textContent).toBe(
      'Press a key…',
    );
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', bubbles: true, cancelable: true }),
      );
    });
    expect(shortcutsStore.get()[toggleWait]).toBe('KeyZ');
    expect(mounted.container.textContent).toContain('is now Z');

    // Remapping onto an occupied key swaps both shortcuts.
    act(() => changeButton(startStop).click());
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyZ', key: 'z', bubbles: true, cancelable: true }),
      );
    });
    expect(shortcutsStore.get()[startStop]).toBe('KeyZ');
    expect(shortcutsStore.get()[toggleWait]).toBe(DEFAULT_SHORTCUTS[startStop]);
    expect(mounted.container.textContent).toContain('the two keys swapped');

    // Reject modified keys and keep listening, then cancel with Escape.
    act(() => changeButton(startStop).click());
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', ctrlKey: true, bubbles: true }),
      );
    });
    expect(mounted.container.textContent).toContain('can’t be used here');
    expect(mounted.container.querySelector(`[data-action="${startStop}"] kbd`)?.textContent).toBe(
      'Press a key…',
    );
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', bubbles: true }),
      );
    });
    expect(mounted.container.textContent).toContain('Cancelled');

    // The per-row button cancels capture without changing anything.
    act(() => changeButton(startStop).click());
    act(() => changeButton(startStop).click());
    expect(mounted.container.querySelector(`[data-action="${startStop}"] kbd`)?.textContent).toBe('Z');

    // Reset restores the defaults.
    const reset = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent === 'Reset defaults',
    );
    act(() => reset?.click());
    expect(shortcutsStore.get()).toEqual(DEFAULT_SHORTCUTS);
    expect(localStorage.getItem(SHORTCUT_KEY)).not.toBeNull();
    expect(mounted.container.textContent).toContain('Shortcuts reset to the defaults.');
    act(() => mounted.root.unmount());
  });
});
