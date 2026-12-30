import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  IMPORT_TIMEOUT_MESSAGE,
  IMPORT_WORKER_CRASH_MESSAGE,
  parseImportFile,
  parseImportFileAsync,
} from '../src/music/import';
import { createStrictXmlParser } from '../src/music/import/xmldomParser';

/** Emulates a browser DOMParser global using the same strict rules as the worker. */
class StrictDOMParser {
  parseFromString(source: string, mimeType: string): Document {
    return createStrictXmlParser().parseFromString(source, mimeType);
  }
}

function fixture(name: string): Buffer {
  return readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url)));
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength) as ArrayBuffer;
}

const originalSelf = Object.getOwnPropertyDescriptor(globalThis, 'self');
const originalWorker = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
const originalDOMParser = Object.getOwnPropertyDescriptor(globalThis, 'DOMParser');

beforeEach(() => {
  // Browsers provide DOMParser; Node tests stand in with strict xmldom for the sync fallback.
  Object.defineProperty(globalThis, 'DOMParser', { value: StrictDOMParser, configurable: true, writable: true });
});

afterEach(() => {
  if (originalSelf) Object.defineProperty(globalThis, 'self', originalSelf);
  else delete (globalThis as { self?: unknown }).self;
  if (originalWorker) Object.defineProperty(globalThis, 'Worker', originalWorker);
  else delete (globalThis as { Worker?: unknown }).Worker;
  if (originalDOMParser) Object.defineProperty(globalThis, 'DOMParser', originalDOMParser);
  else delete (globalThis as { DOMParser?: unknown }).DOMParser;
});

abstract class FakeWorkerBase {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event?: unknown) => void) | null = null;
  onmessageerror: ((event?: unknown) => void) | null = null;
  terminated = false;
  abstract postMessage(message?: unknown, transfer?: unknown[]): void;
  terminate() {
    this.terminated = true;
  }
}

describe('score import worker', () => {
  it('parses MusicXML inside the worker with an injected xmldom parser', async () => {
    const responses: unknown[] = [];
    const scope: {
      onmessage?: (event: { data: { id: number; fileName: string; buffer: ArrayBuffer } }) => void;
      postMessage: (message: unknown) => void;
    } = {
      postMessage: (message) => responses.push(message),
    };
    Object.defineProperty(globalThis, 'self', { value: scope, configurable: true, writable: true });
    await import('../src/music/import/import.worker');
    expect(typeof scope.onmessage).toBe('function');

    const xml = fixture('two-staff.musicxml').toString('utf8');
    const buffer = new TextEncoder().encode(xml).buffer;
    scope.onmessage?.({ data: { id: 7, fileName: 'two-staff.musicxml', buffer } });
    expect(responses).toHaveLength(1);
    const ok = responses[0] as { id: number; ok: boolean; parsed: { title: string; parts: unknown[] } };
    expect(ok.id).toBe(7);
    expect(ok.ok).toBe(true);
    expect(ok.parsed.title).toBe('Fixture Waltz');
    expect(ok.parsed.parts).toHaveLength(1);

    scope.onmessage?.({ data: { id: 8, fileName: 'broken.musicxml', buffer: new Uint8Array([1, 2, 3]).buffer } });
    expect(responses[1]).toMatchObject({ id: 8, ok: false });

    // Non-fatal-but-invalid XML (trailing content, unknown entity) must fail
    // in the worker just as the browser DOMParser rejects it.
    for (const [index, malformed] of [
      `${xml}<extra/>`,
      xml.replace('Fixture Waltz', 'Fixture &nbsp; Waltz'),
    ].entries()) {
      const malformedBuffer = new TextEncoder().encode(malformed).buffer;
      scope.onmessage?.({ data: { id: 9 + index, fileName: 'malformed.musicxml', buffer: malformedBuffer } });
      expect(responses[2 + index]).toMatchObject({ id: 9 + index, ok: false });
    }
  });

  it('falls back to the synchronous parser when Web Workers are unavailable', async () => {
    delete (globalThis as { Worker?: unknown }).Worker;
    const buffer = toArrayBuffer(fixture('two-staff.musicxml'));
    const parsed = await parseImportFileAsync('two-staff.musicxml', buffer);
    expect(parsed).toEqual(parseImportFile('two-staff.musicxml', toArrayBuffer(fixture('two-staff.musicxml'))));
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      parseImportFileAsync('two-staff.musicxml', toArrayBuffer(fixture('two-staff.musicxml')), {
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('transfers a copy to the worker and terminates it on abort', async () => {
    const instances: FakeWorker[] = [];
    class FakeWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      posted: { id: number; fileName: string; buffer: ArrayBuffer }[] = [];
      transfers: unknown[][] = [];
      terminated = false;
      constructor() {
        instances.push(this);
      }
      postMessage(message: { id: number; fileName: string; buffer: ArrayBuffer }, transfer?: unknown[]) {
        this.posted.push(message);
        this.transfers.push(transfer ?? []);
      }
      terminate() {
        this.terminated = true;
      }
    }
    Object.defineProperty(globalThis, 'Worker', { value: FakeWorker, configurable: true, writable: true });

    const original = toArrayBuffer(fixture('two-staff.musicxml'));
    const controller = new AbortController();
    const promise = parseImportFileAsync('two-staff.musicxml', original, { signal: controller.signal });
    expect(instances).toHaveLength(1);
    const fake = instances[0];
    expect(fake.posted).toHaveLength(1);
    expect(fake.posted[0].fileName).toBe('two-staff.musicxml');
    // The copy is transferred; the caller's buffer is not detached so fallback can use it.
    expect(fake.transfers[0]).toEqual([fake.posted[0].buffer]);
    expect(fake.posted[0].buffer).not.toBe(original);
    expect(original.byteLength).toBeGreaterThan(0);

    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    expect(fake.terminated).toBe(true);
  });

  it('falls back to the main thread only when the worker fails to start', async () => {
    class BrokenWorker {
      constructor() {
        throw new Error('Worker is not available in this runtime');
      }
    }
    Object.defineProperty(globalThis, 'Worker', { value: BrokenWorker, configurable: true, writable: true });
    const parsed = await parseImportFileAsync('two-staff.musicxml', toArrayBuffer(fixture('two-staff.musicxml')));
    expect(parsed.title).toBe('Fixture Waltz');
  });

  it('reports a worker crash as an error instead of retrying on the main thread', async () => {
    const instances: FakeWorkerBase[] = [];
    class FakeCrashedWorker extends FakeWorkerBase {
      postMessage() {
        // The worker dies before responding.
      }
    }
    Object.defineProperty(globalThis, 'Worker', {
      value: class extends FakeCrashedWorker {
        constructor() {
          super();
          instances.push(this);
        }
      },
      configurable: true,
      writable: true,
    });
    const promise = parseImportFileAsync('two-staff.musicxml', toArrayBuffer(fixture('two-staff.musicxml')));
    expect(instances).toHaveLength(1);
    instances[0].onerror?.(new Error('worker crashed'));
    await expect(promise).rejects.toThrow(IMPORT_WORKER_CRASH_MESSAGE);
    expect(instances[0].terminated).toBe(true);
  });

  it('times out a stalled worker and terminates it', async () => {
    vi.useFakeTimers();
    try {
      const instances: FakeWorkerBase[] = [];
      class FakeStalledWorker extends FakeWorkerBase {
        postMessage() {
          // Never responds.
        }
      }
      Object.defineProperty(globalThis, 'Worker', {
        value: class extends FakeStalledWorker {
          constructor() {
            super();
            instances.push(this);
          }
        },
        configurable: true,
        writable: true,
      });
      const promise = parseImportFileAsync('two-staff.musicxml', toArrayBuffer(fixture('two-staff.musicxml')));
      const rejection = expect(promise).rejects.toThrow(IMPORT_TIMEOUT_MESSAGE);
      await vi.advanceTimersByTimeAsync(30_000);
      await rejection;
      expect(instances).toHaveLength(1);
      expect(instances[0].terminated).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('resolves with the parsed score posted back by the worker', async () => {
    class RespondingWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      postMessage(message: { id: number; fileName: string; buffer: ArrayBuffer }) {
        const parsed = parseImportFile(message.fileName, message.buffer);
        queueMicrotask(() => this.onmessage?.({ data: { id: message.id, ok: true, parsed } }));
      }
      terminate() {
        // no-op for the test double
      }
    }
    Object.defineProperty(globalThis, 'Worker', { value: RespondingWorker, configurable: true, writable: true });
    const parsed = await parseImportFileAsync('two-staff.musicxml', toArrayBuffer(fixture('two-staff.musicxml')));
    expect(parsed.title).toBe('Fixture Waltz');
    expect(parsed.parts[0].notes).toHaveLength(11);
  });
});
