/** @vitest-environment jsdom */
import { readFileSync } from 'node:fs';
import { act, createElement, type ChangeEvent, type DragEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useScoreImport } from '../src/views/practice/useScoreImport';
import { MAX_IMPORT_FILE_BYTES } from '../src/music/import';
import type { ImportedEntry } from '../src/state/imports';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const xml = readFileSync('tests/fixtures/two-staff.musicxml', 'utf8');

function fakeFile(name: string, bytes: Uint8Array, size = bytes.length): File {
  return {
    name,
    size,
    arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  } as unknown as File;
}

function renderImportHook(onSaved = vi.fn<(entry: ImportedEntry) => void>()) {
  let latest: ReturnType<typeof useScoreImport> | undefined;
  function Harness() {
    latest = useScoreImport(onSaved);
    return null;
  }
  const container = document.createElement('div');
  const input = document.createElement('input');
  input.type = 'file';
  document.body.append(container, input);
  const root = createRoot(container);
  act(() => {
    root.render(createElement(Harness));
  });
  return {
    controller: () => latest as ReturnType<typeof useScoreImport>,
    input,
    onSaved,
    root,
    container,
  };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('useScoreImport controller', () => {
  let root: Root | null = null;
  afterEach(() => {
    if (root) {
      const mounted = root;
      root = null;
      act(() => mounted.unmount());
    }
  });

  it('opens the picker, validates files and reports parse errors', async () => {
    const mounted = renderImportHook();
    root = mounted.root;
    // Point the hook ref at a real input so openImportPicker can click it.
    Object.defineProperty(mounted.controller().importInputRef, 'current', {
      configurable: true,
      value: mounted.input,
      writable: true,
    });
    const click = vi.spyOn(mounted.input, 'click').mockImplementation(() => undefined);
    act(() => mounted.controller().openImportPicker('replace-id'));
    expect(click).toHaveBeenCalled();
    expect(mounted.input.value).toBe('');

    await act(async () => {
      await mounted.controller().handleImportFile(undefined);
    });
    expect(mounted.controller().importError).toBe('');

    await act(async () => {
      await mounted.controller().handleImportFile(fakeFile('notes.txt', new Uint8Array([1])));
    });
    expect(mounted.controller().importError).toContain('Choose a MusicXML');
    expect(mounted.controller().pendingImport).toBeNull();

    await act(async () => {
      await mounted.controller().handleImportFile(
        fakeFile('huge.musicxml', new Uint8Array(1), MAX_IMPORT_FILE_BYTES + 1),
      );
    });
    expect(mounted.controller().importError).toContain('too large');

    await act(async () => {
      await mounted.controller().handleImportFile(fakeFile('broken.musicxml', new TextEncoder().encode('<score')));
    });
    expect(mounted.controller().importError).toMatch(/MusicXML|took too long|valid/i);
    expect(localStorage.getItem('tandem.error-log.v1')).toContain('import');
  });

  it('parses a valid file into pendingImport and completes/saves it', async () => {
    const onSaved = vi.fn();
    const mounted = renderImportHook(onSaved);
    root = mounted.root;
    const encoder = new TextEncoder();
    await act(async () => {
      await mounted.controller().handleImportFile(fakeFile('waltz.musicxml', encoder.encode(xml)));
    });
    const pending = mounted.controller().pendingImport;
    expect(pending).not.toBeNull();
    expect(pending?.fileName).toBe('waltz.musicxml');
    expect(pending?.parsed.parts.length).toBeGreaterThan(0);

    const entry = { id: 'import-1', importedAt: 1, format: 'musicxml', exercise: {} } as unknown as ImportedEntry;
    act(() => mounted.controller().completeImport(entry));
    expect(mounted.controller().pendingImport).toBeNull();
    expect(onSaved).toHaveBeenCalledWith(entry);

    act(() => mounted.controller().reportImportError('Nope'));
    expect(mounted.controller().importError).toBe('Nope');
    act(() => mounted.controller().clearImportError());
    expect(mounted.controller().importError).toBe('');
  });

  it('handles input, drag and drop events and drag state', async () => {
    const mounted = renderImportHook();
    root = mounted.root;
    const controller = mounted.controller();
    const encoder = new TextEncoder();

    const inputEvent = {
      target: { files: [fakeFile('drop.musicxml', encoder.encode(xml))], value: 'selected' },
    } as unknown as ChangeEvent<HTMLInputElement>;
    await act(async () => {
      controller.handleImportInputChange(inputEvent);
      for (let i = 0; i < 50 && !mounted.controller().pendingImport; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
    expect(mounted.controller().pendingImport?.fileName).toBe('drop.musicxml');

    const preventDefault = vi.fn();
    const dragOver = {
      preventDefault,
      dataTransfer: { types: ['Files'], dropEffect: '' },
    } as unknown as DragEvent<HTMLDivElement>;
    act(() => controller.handleDragOver(dragOver));
    expect(preventDefault).toHaveBeenCalled();
    expect(dragOver.dataTransfer.dropEffect).toBe('copy');
    expect(mounted.controller().dragging).toBe(true);

    act(() =>
      controller.handleDragLeave({
        currentTarget: { contains: () => true },
        relatedTarget: document.body,
      } as unknown as DragEvent<HTMLDivElement>),
    );
    expect(mounted.controller().dragging).toBe(true);
    act(() =>
      controller.handleDragLeave({
        currentTarget: { contains: () => false },
        relatedTarget: document.body,
      } as unknown as DragEvent<HTMLDivElement>),
    );
    expect(mounted.controller().dragging).toBe(false);

    const noFilePrevent = vi.fn();
    act(() =>
      controller.handleDrop({
        preventDefault: noFilePrevent,
        dataTransfer: { files: [] },
      } as unknown as DragEvent<HTMLDivElement>),
    );
    expect(noFilePrevent).toHaveBeenCalled();
    expect(mounted.controller().importError).toContain('Drop a MusicXML');

    await act(async () => {
      controller.handleDrop({
        preventDefault: vi.fn(),
        dataTransfer: { files: [fakeFile('dropped.musicxml', encoder.encode(xml))] },
      } as unknown as DragEvent<HTMLDivElement>);
      for (let i = 0; i < 50 && !mounted.controller().pendingImport; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    });
    expect(mounted.controller().pendingImport?.fileName).toBe('dropped.musicxml');

    act(() => controller.closeImportDialog());
    expect(mounted.controller().pendingImport).toBeNull();
  });

  it('ignores a superseded file and stops parsing after unmount', async () => {
    const mounted = renderImportHook();
    root = mounted.root;
    const controller = mounted.controller();
    let releaseFirst: (buffer: ArrayBuffer) => void = () => undefined;
    const firstFile = {
      name: 'first.musicxml',
      size: 10,
      arrayBuffer: () =>
        new Promise<ArrayBuffer>((resolve) => {
          releaseFirst = resolve;
        }),
    } as unknown as File;
    let firstPromise: Promise<void> = Promise.resolve();
    act(() => {
      firstPromise = controller.handleImportFile(firstFile);
    });
    const encoded = new TextEncoder().encode(xml);
    await act(async () => {
      await controller.handleImportFile(fakeFile('second.musicxml', encoded));
    });
    expect(mounted.controller().pendingImport?.fileName).toBe('second.musicxml');
    await act(async () => {
      releaseFirst(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength));
      await firstPromise;
    });
    expect(mounted.controller().pendingImport?.fileName).toBe('second.musicxml');

    let releasePending: (buffer: ArrayBuffer) => void = () => undefined;
    let pendingPromise: Promise<void> = Promise.resolve();
    act(() => {
      pendingPromise = controller.handleImportFile({
        name: 'unmount.musicxml',
        size: 10,
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((resolve) => {
            releasePending = resolve;
          }),
      } as unknown as File);
    });
    act(() => {
      mounted.root.unmount();
      root = null;
    });
    await act(async () => {
      releasePending(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength));
      await pendingPromise;
    });
  });
});
