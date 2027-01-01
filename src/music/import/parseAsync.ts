import type { ParsedScore } from './model';
import { IMPORT_TIMEOUT_MS, IMPORT_TIMEOUT_MESSAGE } from './limits';
import { parseImportFile } from './parse';
import type { ImportWorkerRequest, ImportWorkerResponse } from './workerProtocol';

export { IMPORT_TIMEOUT_MS, IMPORT_TIMEOUT_MESSAGE } from './limits';
export const IMPORT_WORKER_CRASH_MESSAGE =
  'Tandem couldn’t read that score file because the import worker stopped unexpectedly. Try again or reload the page.';

interface PendingRequest {
  resolve: (score: ParsedScore) => void;
  reject: (error: Error) => void;
  fileName: string;
  buffer: ArrayBuffer;
  cleanup: () => void;
}

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, PendingRequest>();

function abortError(): Error {
  const error = new Error('Import cancelled.');
  error.name = 'AbortError';
  return error;
}

async function parseSync(fileName: string, buffer: ArrayBuffer): Promise<ParsedScore> {
  try {
    // Load the strict XML parser only when the Worker path is unavailable so
    // xmldom stays out of the main bundle. Parsers poll this deadline at
    // bounded intervals so a fallback parse cannot hang the main thread.
    const { createStrictXmlParser } = await import('./xmldomParser');
    const deadline = performance.now() + IMPORT_TIMEOUT_MS;
    return parseImportFile(fileName, buffer, createStrictXmlParser(), { deadline });
  } catch (error) {
    throw error instanceof Error ? error : new Error('Import failed.');
  }
}

/** Fail every waiting request; a crashed or timed-out worker is never retried on the UI thread. */
function failWorker(target: Worker, error: Error): void {
  target.terminate();
  if (worker !== target) return;
  worker = null;
  const waiting = Array.from(pending.entries());
  pending.clear();
  for (const [, request] of waiting) {
    request.cleanup();
    request.reject(error);
  }
}

function settle(id: number, response: ImportWorkerResponse): void {
  const request = pending.get(id);
  if (!request) return;
  pending.delete(id);
  request.cleanup();
  if (response.ok) request.resolve(response.parsed);
  else request.reject(new Error(response.error));
}

function getWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (worker) return worker;
  try {
    const created = new Worker(new URL('./import.worker.ts', import.meta.url), {
      type: 'module',
      name: 'tandem-score-import',
    });
    created.onmessage = (event: MessageEvent<ImportWorkerResponse>) => {
      settle(event.data.id, event.data);
    };
    created.onerror = () => {
      // A worker that loaded and then crashed must not re-run the heavy parse
      // on the UI thread; report a clear error instead.
      failWorker(created, new Error(IMPORT_WORKER_CRASH_MESSAGE));
    };
    created.onmessageerror = () => {
      failWorker(created, new Error(IMPORT_WORKER_CRASH_MESSAGE));
    };
    worker = created;
    return created;
  } catch {
    worker = null;
    return null;
  }
}

/** Clears the shared worker and pending requests between test cases. */
export function resetImportWorkerForTests(): void {
  const current = worker;
  worker = null;
  if (current) {
    current.onmessage = null;
    current.onerror = null;
    current.onmessageerror = null;
    current.terminate();
  }
  nextId = 1;
  const waiting = Array.from(pending.values());
  pending.clear();
  for (const request of waiting) {
    request.cleanup();
    request.reject(new Error('Import worker reset.'));
  }
}

/**
 * Parses an uploaded score without blocking the UI thread. Falls back to the
 * synchronous parser where Web Workers are unavailable (tests, old runtimes).
 * Aborting the signal terminates the worker so a large parse stops promptly.
 */
export function parseImportFileAsync(
  fileName: string,
  data: ArrayBuffer,
  options: { signal?: AbortSignal } = {},
): Promise<ParsedScore> {
  const { signal } = options;
  if (signal?.aborted) return Promise.reject(abortError());

  const activeWorker = getWorker();
  if (!activeWorker) return parseSync(fileName, data);

  const id = nextId;
  nextId += 1;
  return new Promise<ParsedScore>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = () => {
      const request = pending.get(id);
      if (!request) return;
      pending.delete(id);
      request.cleanup();
      reject(abortError());
      if (worker === activeWorker) {
        worker = null;
        activeWorker.terminate();
        const waiting = Array.from(pending.entries());
        pending.clear();
        for (const [, other] of waiting) {
          other.cleanup();
          other.reject(abortError());
        }
      }
    };

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      if (timer !== undefined) clearTimeout(timer);
    };
    pending.set(id, { resolve, reject, fileName, buffer: data, cleanup });
    signal?.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      if (!pending.has(id)) return;
      const request = pending.get(id);
      pending.delete(id);
      request?.cleanup();
      const error = new Error(IMPORT_TIMEOUT_MESSAGE);
      failWorker(activeWorker, error);
      reject(error);
    }, IMPORT_TIMEOUT_MS);

    // Send a copy so the original buffer stays usable for fallback parsing if
    // the worker fails to start.
    const message: ImportWorkerRequest = { id, fileName, buffer: data.slice(0) };
    try {
      activeWorker.postMessage(message, [message.buffer]);
    } catch {
      pending.delete(id);
      cleanup();
      if (worker === activeWorker) {
        worker = null;
        activeWorker.terminate();
      }
      parseSync(fileName, data).then(resolve, reject);
    }
  });
}
