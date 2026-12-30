import { DOMParser as XmlDomParser } from '@xmldom/xmldom';
import type { XmlParser } from './musicxmlDom';

export const UNSUPPORTED_XML_ENTITIES_MESSAGE =
  'That MusicXML file uses XML entities, which Tandem doesn’t support.';

/**
 * XML parser for every MusicXML entry point: the import worker and the
 * main-thread fallback when Workers are unavailable.
 *
 * xmldom only throws on fatal errors by default: error-level problems such as
 * trailing content after the root element or unknown entities are logged and
 * parsed anyway, while browsers reject those documents with a <parsererror>.
 * Treat error and fatalError as fatal so the worker and the main-thread
 * fallback accept and reject the same MusicXML. Warnings (for example an
 * unquoted attribute) stay recoverable.
 *
 * The parser does not resolve custom DTD entities; reject any internal DTD
 * subset as well so entity-expansion or XXE declarations are refused outright.
 * External MusicXML DOCTYPE declarations stay allowed because no external DTD
 * is fetched.
 */
export function createStrictXmlParser(): XmlParser {
  const domParser = new XmlDomParser({
    onError(level, message) {
      if (level === 'error' || level === 'fatalError') {
        throw new Error(message);
      }
    },
  });

  return {
    parse(source: string): Document {
      const doc = domParser.parseFromString(source, 'application/xml') as unknown as Document;
      const doctype = doc.doctype as (DocumentType & { internalSubset?: string }) | null;
      if (doctype?.internalSubset && doctype.internalSubset.trim() !== '') {
        throw new Error(UNSUPPORTED_XML_ENTITIES_MESSAGE);
      }
      return doc;
    },
  };
}
