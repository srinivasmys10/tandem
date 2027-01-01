/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportScoreDialog } from '../src/components/ImportScoreDialog';
import type { PendingImport } from '../src/components/importDialogModel';
import {
  MAX_IMPORT_TEMPO,
  parseMusicXml,
  type ImportFormat,
  type ImportRawExercise,
  type ParsedScore,
} from '../src/music/import';
import { createStrictXmlParser } from '../src/music/import/xmldomParser';
import { importsStore, type ImportedEntry } from '../src/state/imports';

const dialogMocks = vi.hoisted(() => ({
  saveImpl:
    null as
      | null
      | ((
          raw: ImportRawExercise,
          format: ImportFormat,
          replaceId?: string,
        ) => Promise<void>),
}));

vi.mock('../src/state/imports', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/imports')>();
  return {
    ...actual,
    saveImportedExercise: vi.fn(async (raw: ImportRawExercise, format: ImportFormat, replaceId?: string) => {
      if (dialogMocks.saveImpl) return dialogMocks.saveImpl(raw, format, replaceId);
      return actual.saveImportedExercise(raw, format, replaceId);
    }),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const parser = createStrictXmlParser();
function parsedFixture(name: string): ParsedScore {
  return parseMusicXml(readFileSync(`tests/fixtures/${name}`, 'utf8'), name, parser);
}
const twoStaff = parsedFixture('two-staff.musicxml');
const singleStaff = parsedFixture('single-staff.musicxml');
const multiPart = parsedFixture('multi-part.musicxml');

function pendingFor(parsed: ParsedScore, replaceId?: string): PendingImport {
  return {
    requestId: 1,
    parsed,
    fileName: `${parsed.format}-score.${parsed.format === 'midi' ? 'mid' : 'musicxml'}`,
    ...(replaceId ? { replaceId } : {}),
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

function inputByLabel(container: HTMLElement, label: string): HTMLInputElement {
  const labels = Array.from(container.querySelectorAll('label'));
  const match = labels.find((item) => item.textContent?.includes(label));
  if (!match) throw new Error(`No label containing ${label}`);
  const input = match.querySelector('input');
  if (!input) throw new Error(`No input under ${label}`);
  return input;
}

function renderDialog(
  pending: PendingImport,
  options: { onClose?: () => void; onSaved?: (entry: ImportedEntry) => void } = {},
) {
  const onClose = options.onClose ?? vi.fn();
  const onSaved = options.onSaved ?? vi.fn();
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(ImportScoreDialog, { pending, onClose, onSaved }));
  });
  return {
    container,
    onClose,
    onSaved,
    unmount() {
      act(() => root.unmount());
      container.remove();
    },
  };
}

beforeEach(() => {
  localStorage.clear();
  importsStore.reload();
  dialogMocks.saveImpl = null;
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('ImportScoreDialog', () => {
  it('previews, edits details and hands, and saves a replacement with clamped tempo', async () => {
    const saved: unknown[] = [];
    const mounted = renderDialog(pendingFor(twoStaff, 'import-old'), {
      onSaved: (entry) => saved.push(entry),
    });
    const dialog = mounted.container.querySelector('[role="dialog"]') as HTMLDivElement;
    expect(dialog).not.toBeNull();
    expect(mounted.container.textContent).toContain('Import score · MusicXML');
    expect(mounted.container.textContent).toContain('Preview & save');
    expect(mounted.container.querySelector('.import-summary')?.textContent).toContain(
      'No warnings',
    );
    expect(mounted.container.textContent).toContain('Replacing this import keeps its place');

    const title = inputByLabel(mounted.container, 'Title');
    const composer = inputByLabel(mounted.container, 'Composer / credit');
    const tempo = inputByLabel(mounted.container, 'Tempo (BPM');
    const key = inputByLabel(mounted.container, 'Key');
    expect(title.value).toBe('Fixture Waltz');
    expect(composer.value).toBe('Test Composer');
    expect(tempo.value).toBe('90');
    expect(key.value).toBe('C major');

    act(() => {
      setInputValue(title, '  My Arrangement  ');
      setInputValue(composer, '  Arranger  ');
      setInputValue(key, 'D major');
      setInputValue(tempo, '999');
    });
    act(() => {
      tempo.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    });
    expect(tempo.value).toBe(String(MAX_IMPORT_TEMPO));

    const num = mounted.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Beats per bar"]',
    ) as HTMLSelectElement;
    const den = mounted.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Beat unit"]',
    ) as HTMLSelectElement;
    act(() => {
      setSelectValue(num, '3');
      setSelectValue(den, '8');
    });
    expect(num.value).toBe('3');
    expect(den.value).toBe('8');
    expect(mounted.container.textContent).toContain('of');

    const maxNotes = mounted.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Maximum notes per hand at each onset"]',
    ) as HTMLSelectElement;
    act(() => {
      setSelectValue(maxNotes, '2');
    });
    expect(maxNotes.value).toBe('2');

    const save = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent === 'Replace import',
    ) as HTMLButtonElement;
    expect(save.disabled).toBe(false);
    await act(async () => {
      save.click();
      for (let i = 0; i < 20 && saved.length === 0; i += 1) await Promise.resolve();
    });

    expect(saved).toHaveLength(1);
    const entry = saved[0] as {
      id: string;
      title: string;
      format: ImportFormat;
      exercise: { title: string; composer?: string; key: string; baseBpm: number };
    };
    expect(entry.id).toBe('import-old');
    expect(entry.format).toBe('musicxml');
    expect(entry.exercise.title).toBe('My Arrangement');
    expect(entry.exercise.composer).toBe('Arranger');
    expect(entry.exercise.key).toBe('D major');
    expect(entry.exercise.baseBpm).toBe(MAX_IMPORT_TEMPO);
    mounted.unmount();
  });

  it('validates required fields and reports save failures without reporting success', async () => {
    const mounted = renderDialog(pendingFor(twoStaff));
    const title = inputByLabel(mounted.container, 'Title');
    const key = inputByLabel(mounted.container, 'Key');
    const tempo = inputByLabel(mounted.container, 'Tempo (BPM');

    act(() => setInputValue(title, '   '));
    expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe(
      'Give the score a title before saving.',
    );
    const save = Array.from(mounted.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent === 'Save to My music',
    ) as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    act(() => {
      setInputValue(title, 'Valid title');
      setInputValue(key, '');
    });
    expect(mounted.container.textContent).toContain('Enter a key');
    act(() => {
      setInputValue(key, 'C major');
      setInputValue(tempo, '');
    });
    expect(mounted.container.textContent).toContain('Enter a tempo');
    expect(save.disabled).toBe(true);

    act(() => {
      setInputValue(tempo, '120');
      setInputValue(title, 'Valid title');
    });
    expect(mounted.container.textContent).not.toContain('before saving');
    expect(save.disabled).toBe(false);

    dialogMocks.saveImpl = async () => {
      throw new Error('Storage full');
    };
    await act(async () => {
      save.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mounted.container.querySelector('[role="alert"]')?.textContent).toBe('Storage full');
    expect(mounted.onSaved).not.toHaveBeenCalled();
    expect(save.disabled).toBe(false);
    mounted.unmount();
  });

  it('confirms before discarding dirty edits and closes cleanly when pristine', () => {
    const cleanClose = vi.fn();
    const clean = renderDialog(pendingFor(twoStaff), { onClose: cleanClose });
    act(() => {
      (clean.container.querySelector('.import-dialog-close') as HTMLButtonElement).click();
    });
    expect(cleanClose).toHaveBeenCalledTimes(1);
    clean.unmount();

    const dirtyClose = vi.fn();
    const dirty = renderDialog(pendingFor(twoStaff), { onClose: dirtyClose });
    const composer = inputByLabel(dirty.container, 'Composer / credit');
    act(() => setInputValue(composer, 'Changed'));
    const close = dirty.container.querySelector('.import-dialog-close') as HTMLButtonElement;
    act(() => close.click());
    expect(dirty.container.textContent).toContain('Discard your unsaved changes?');
    expect(dirtyClose).not.toHaveBeenCalled();

    const keep = Array.from(dirty.container.querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent === 'Keep editing',
    ) as HTMLButtonElement;
    act(() => keep.click());
    expect(dirty.container.textContent).not.toContain('Discard your unsaved changes?');

    act(() => close.click());
    const discard = dirty.container.querySelector<HTMLButtonElement>('.import-discard-confirm') as HTMLButtonElement;
    act(() => discard.click());
    expect(dirtyClose).toHaveBeenCalledTimes(1);
    dirty.unmount();
  });

  it('switches parts and time signatures, and handles split-pitch and bar-range controls', () => {
    const multi = renderDialog(pendingFor(multiPart));
    const partSelect = multi.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Score part"]',
    ) as HTMLSelectElement;
    expect(Array.from(partSelect.options).map((option) => option.textContent)).toEqual([
      'Voice',
      'Piano (suggested)',
    ]);
    expect(partSelect.value).toBe('1');
    act(() => setSelectValue(partSelect, '0'));
    expect(partSelect.value).toBe('0');
    expect(multi.container.querySelector('.import-summary-line')?.textContent).toContain('Voice');
    multi.unmount();

    const single = renderDialog(pendingFor(singleStaff));
    expect(single.container.querySelector('select[aria-label="Score part"]')).toBeNull();
    const split = single.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Split pitch"]',
    ) as HTMLSelectElement;
    expect(split).not.toBeNull();
    act(() => setSelectValue(split, '60'));

    const rangeInputs = Array.from(
      single.container.querySelectorAll<HTMLInputElement>('.import-range-row input'),
    );
    expect(rangeInputs).toHaveLength(2);
    act(() => setInputValue(rangeInputs[0], '2'));
    expect(rangeInputs[0].value).toBe('2');
    // Typing a multi-digit bar keeps each keystroke intact until blur.
    act(() => setInputValue(rangeInputs[0], '1'));
    expect(rangeInputs[0].value).toBe('1');
    act(() => setInputValue(rangeInputs[0], '12'));
    expect(rangeInputs[0].value).toBe('12');
    expect(single.container.textContent).toContain('Bars 1–2 of 2');
    act(() => {
      rangeInputs[0].focus();
      rangeInputs[0].blur();
    });
    expect(rangeInputs[0].value).toBe('2');
    expect(single.container.textContent).toContain('Bars 2–2 of 2');
    // Out-of-range drafts stay visible until blur, then clamp to the score.
    act(() => setInputValue(rangeInputs[1], '999'));
    expect(rangeInputs[1].value).toBe('999');
    act(() => {
      rangeInputs[1].focus();
      rangeInputs[1].blur();
    });
    expect(rangeInputs[1].value).toBe('2');
    expect(single.container.textContent).toContain('Bars 2–2 of 2');
    act(() => setInputValue(rangeInputs[0], '999'));
    expect(rangeInputs[0].value).toBe('999');
    act(() => {
      rangeInputs[0].focus();
      rangeInputs[0].blur();
    });
    expect(rangeInputs[0].value).toBe('2');
    expect(single.container.textContent).toContain('Bars 2–2 of 2');

    const num = single.container.querySelector<HTMLSelectElement>(
      'select[aria-label="Beats per bar"]',
    ) as HTMLSelectElement;
    act(() => setSelectValue(num, '6'));
    expect(num.value).toBe('6');
    single.unmount();
  });
});
