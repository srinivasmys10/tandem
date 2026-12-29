import { DOMParser } from '@xmldom/xmldom';
import type { XmlParser } from './musicxml';
import { parseImportFile } from './parse';
import type { ImportWorkerRequest, ImportWorkerResponse } from './workerProtocol';

/**
 * Runs the blocking part of score import (ZIP decompression, XML/MIDI parsing)
 * off the main thread. Workers have no DOM DOMParser, so use xmldom here and
 * inject it into the existing parsers.
 */
const xmlParser = new DOMParser() as unknown as XmlParser;

interface WorkerScope {
  onmessage: ((event: MessageEvent<ImportWorkerRequest>) => void) | null;
  postMessage(message: ImportWorkerResponse): void;
}

const scope = self as unknown as WorkerScope;

scope.onmessage = (event) => {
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
