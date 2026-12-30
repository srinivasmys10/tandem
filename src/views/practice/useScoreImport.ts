import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import type { PendingImport } from '../../components/ImportScoreDialog';
import { recordErrorCategory } from '../../lib/errorLog';
import {
  IMPORT_FILE_TOO_LARGE_MESSAGE,
  MAX_IMPORT_FILE_BYTES,
  isAcceptedImportFile,
  parseImportFileAsync,
  type ParsedScore,
} from '../../music/import';
import type { ImportedEntry } from '../../state/imports';

export interface ScoreImportController {
  pendingImport: PendingImport | null;
  importError: string;
  clearImportError: () => void;
  reportImportError: (message: string) => void;
  dragging: boolean;
  importInputRef: React.RefObject<HTMLInputElement | null>;
  openImportPicker: (replaceId?: string) => void;
  handleImportFile: (file: File | undefined) => Promise<void>;
  handleImportInputChange: (event: ChangeEvent<HTMLInputElement>) => void;
  handleDragOver: (event: DragEvent<HTMLDivElement>) => void;
  handleDragLeave: (event: DragEvent<HTMLDivElement>) => void;
  handleDrop: (event: DragEvent<HTMLDivElement>) => void;
  closeImportDialog: () => void;
  completeImport: (entry: ImportedEntry) => void;
}

/**
 * Owns the score-import picker, drag/drop target, worker parse lifecycle and
 * cancellation. The dialog saves the entry and hands it back via completeImport.
 */
export function useScoreImport(onSaved: (entry: ImportedEntry) => void): ScoreImportController {
  const [pendingImport, setPendingImport] = useState<PendingImport | null>(null);
  const [importError, setImportError] = useState('');
  const [dragging, setDragging] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const replaceIdRef = useRef<string | undefined>(undefined);
  const importRequestRef = useRef(0);
  const importAbortRef = useRef<AbortController | null>(null);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  // Stop any in-flight score import when leaving the view.
  useEffect(() => () => importAbortRef.current?.abort(), []);

  const openImportPicker = useCallback((replaceId?: string) => {
    replaceIdRef.current = replaceId;
    setImportError('');
    if (importInputRef.current) {
      importInputRef.current.value = '';
      importInputRef.current.click();
    }
  }, []);

  const handleImportFile = useCallback(async (file: File | undefined) => {
    if (!file) return;
    // Capture the replacement target before any await: opening another picker
    // (even one the user then cancels) or dropping a file must not retarget
    // this import while it is parsing.
    const replaceId = replaceIdRef.current;
    replaceIdRef.current = undefined;
    setImportError('');
    if (!isAcceptedImportFile(file.name)) {
      setImportError('Choose a MusicXML (.musicxml, .xml, .mxl) or MIDI (.mid, .midi) file.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setImportError(IMPORT_FILE_TOO_LARGE_MESSAGE);
      return;
    }
    // A newer selection (or replacing another file) cancels the previous parse.
    importAbortRef.current?.abort();
    const controller = new AbortController();
    importAbortRef.current = controller;
    try {
      const buffer = await file.arrayBuffer();
      if (controller.signal.aborted) return;
      const parsed: ParsedScore = await parseImportFileAsync(file.name, buffer, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      importRequestRef.current += 1;
      setPendingImport({
        requestId: importRequestRef.current,
        parsed,
        fileName: file.name,
        ...(replaceId ? { replaceId } : {}),
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      recordErrorCategory('import');
      setImportError(error instanceof Error ? error.message : 'Tandem couldn’t read that score file.');
    } finally {
      if (importAbortRef.current === controller) importAbortRef.current = null;
    }
  }, []);

  const handleImportInputChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      void handleImportFile(file);
    },
    [handleImportFile],
  );

  const closeImportDialog = useCallback(() => setPendingImport(null), []);

  const completeImport = useCallback((entry: ImportedEntry) => {
    setPendingImport(null);
    setImportError('');
    onSavedRef.current(entry);
  }, []);

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes('Files')) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setDragging(true);
    }
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      event.preventDefault();
      setDragging(false);
      // A dropped file is always a fresh import, never a leftover Replace target
      // from a file picker the user cancelled.
      replaceIdRef.current = undefined;
      const file = event.dataTransfer.files?.[0];
      if (file) void handleImportFile(file);
      else setImportError('Drop a MusicXML or MIDI file to import it.');
    },
    [handleImportFile],
  );

  const clearImportError = useCallback(() => setImportError(''), []);
  const reportImportError = useCallback((message: string) => setImportError(message), []);

  return {
    pendingImport,
    importError,
    clearImportError,
    reportImportError,
    dragging,
    importInputRef,
    openImportPicker,
    handleImportFile,
    handleImportInputChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    closeImportDialog,
    completeImport,
  };
}
