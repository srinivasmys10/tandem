import { parseImportFile } from './parse';
import type { ImportWorkerRequest, ImportWorkerResponse } from './workerProtocol';
import { createStrictXmlParser } from './xmldomParser';

/**
 * Runs the blocking part of score import (ZIP decompression, XML/MIDI parsing)
 * off the main thread. Workers have no DOM DOMParser, so use a strict xmldom
 * parser here and inject it into the existing parsers.
 */
const xmlParser = createStrictXmlParser();

interface WorkerScope {
  onmessage: ((event: MessageEvent<ImportWorkerRequest>) => void) | null;
  postMessage(message: ImportWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
  // A dedicated Worker's owner is fixed by construction; browsers deliver its
  // messages with an empty origin and a null source. Reject anything else.
  if (event.source !== null) return;
  if (event.origin !== '' && event.origin !== self.location.origin) return;

  const { id, fileName, buffer } = event.data;
  try {
    const parsed = parseImportFile(fileName, new Uint8Array(buffer), xmlParser);
    scope.postMessage({ id, ok: true, parsed });
  } catch (error) {
    scope.postMessage({
      id,
      ok: false,
      error: error instanceof Error ? error.message : 'Tandem couldn’t read that score file.',
    });
  }
};
