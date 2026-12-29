import { DOMParser } from '@xmldom/xmldom';
import type { XmlParser } from './musicxml';

/**
 * XML parser for environments without a browser DOMParser (the import worker
 * and Node tests).
 *
 * xmldom only throws on fatal errors by default: error-level problems such as
 * trailing content after the root element or unknown entities are logged and
 * parsed anyway, while browsers reject those documents with a <parsererror>.
 * Treat error and fatalError as fatal so the worker and the main-thread
 * fallback accept and reject the same MusicXML. Warnings (for example an
 * unquoted attribute) stay recoverable.
 */
export function createStrictXmlParser(): XmlParser {
  return new DOMParser({
    onError(level, message) {
      if (level === 'error' || level === 'fatalError') {
        throw new Error(message);
      }
    },
  }) as unknown as XmlParser;
}
