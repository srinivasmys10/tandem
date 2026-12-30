import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildImportRaw,
  clampImportTempo,
  defaultBarRange,
  formatLabel,
  newImportId,
  partBarCount,
  partUsesStaves,
  simplifyScore,
  type SimplifiedScore,
} from '../music/import';
import { isImportFormDirty, type ImportFormSnapshot } from '../music/import/formState';
import { saveImportedExercise, type ImportedEntry } from '../state/imports';
import { useModalDialog } from '../hooks/useModalDialog';
import { ImportDetailsSection } from './import/ImportDetailsSection';
import { ImportDialogFooter } from './import/ImportDialogFooter';
import { ImportHandsSection } from './import/ImportHandsSection';
import { ImportPreview } from './ImportPreview';
import {
  DENOMINATORS,
  NUMERATORS,
  importSaveError,
  initialImportForm,
  isValidTimeSignature,
  optionsWithCurrent,
  type PendingImport,
} from './importDialogModel';

export type { PendingImport } from './importDialogModel';

interface ImportScoreDialogProps {
  pending: PendingImport;
  onClose(): void;
  onSaved(entry: ImportedEntry): void;
}

export function ImportScoreDialog({ pending, onClose, onSaved }: ImportScoreDialogProps) {
  const { parsed, fileName } = pending;
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const initial = useMemo<ImportFormSnapshot>(
    () => initialImportForm(parsed, fileName),
    [parsed, fileName],
  );
  const [title, setTitle] = useState(initial.title);
  const [composer, setComposer] = useState(initial.composer);
  const [tempo, setTempo] = useState(initial.tempo);
  const [keyName, setKeyName] = useState(initial.keyName);
  const [numerator, setNumerator] = useState(initial.numerator);
  const [denominator, setDenominator] = useState(initial.denominator);
  const [partIndex, setPartIndex] = useState(initial.partIndex);
  const [splitMidi, setSplitMidi] = useState(initial.splitMidi);
  const [maxNotesPerHand, setMaxNotesPerHand] = useState(initial.maxNotesPerHand);
  const [fromBar, setFromBar] = useState(initial.fromBar);
  const [toBar, setToBar] = useState(initial.toBar);
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [confirmingClose, setConfirmingClose] = useState(false);
  const keepEditingRef = useRef<HTMLButtonElement | null>(null);
  const cancelButtonRef = useRef<HTMLButtonElement | null>(null);
  const wasConfirmingRef = useRef(false);

  const current: ImportFormSnapshot = {
    title,
    composer,
    tempo,
    keyName,
    numerator,
    denominator,
    partIndex,
    splitMidi,
    maxNotesPerHand,
    fromBar,
    toBar,
  };
  const dirty = isImportFormDirty(initial, current);

  const requestClose = () => {
    if (savingRef.current) return;
    if (dirty) setConfirmingClose(true);
    else onClose();
  };

  // Move focus into the discard prompt, and back to Cancel when it closes.
  useEffect(() => {
    if (confirmingClose) {
      keepEditingRef.current?.focus();
    } else if (wasConfirmingRef.current) {
      cancelButtonRef.current?.focus();
    }
    wasConfirmingRef.current = confirmingClose;
  }, [confirmingClose]);

  useModalDialog({
    backdropRef,
    dialogRef,
    hasUnsavedChanges: dirty && !saving,
    confirming: confirmingClose,
    setConfirming: setConfirmingClose,
    onClose: () => {
      if (!savingRef.current) onClose();
    },
  });

  const timeSignature: [number, number] = [numerator, denominator];
  const timeSignatureValid = isValidTimeSignature(numerator, denominator);
  const numeratorOptions = useMemo(() => optionsWithCurrent(NUMERATORS, numerator), [numerator]);
  const denominatorOptions = useMemo(
    () => optionsWithCurrent(DENOMINATORS, denominator),
    [denominator],
  );
  const part = parsed.parts[partIndex] ?? parsed.parts[0];
  const totalBars = useMemo(
    () => partBarCount(parsed, partIndex, [numerator, denominator]),
    [parsed, partIndex, numerator, denominator],
  );
  const safeFrom = Math.min(Math.max(0, fromBar), Math.max(0, totalBars - 1));
  const safeTo = Math.min(Math.max(safeFrom, toBar), Math.max(0, totalBars - 1));
  const usesStaves = part ? partUsesStaves(part) : false;

  const preview = useMemo((): { simplified: SimplifiedScore | null; error: string | null } => {
    try {
      return {
        simplified: simplifyScore(parsed, {
          partIndex,
          fromBar: safeFrom,
          toBar: safeTo,
          timeSignature: [numerator, denominator],
          splitMidi,
          maxNotesPerHand,
        }),
        error: null,
      };
    } catch (error) {
      return {
        simplified: null,
        error: error instanceof Error ? error.message : 'Couldn’t simplify that bar range.',
      };
    }
  }, [parsed, partIndex, safeFrom, safeTo, numerator, denominator, splitMidi, maxNotesPerHand]);

  const tempoValue = Number(tempo);
  const tempoValid = Number.isFinite(tempoValue) && tempo.trim() !== '';
  const titleValid = title.trim() !== '';
  const keyValid = keyName.trim() !== '';
  const canSave =
    preview.simplified !== null && titleValid && keyValid && tempoValid && timeSignatureValid;
  const formatName = formatLabel(parsed.format);
  const formError = importSaveError({
    saveError,
    titleValid,
    keyValid,
    tempoValid,
    timeSignatureValid,
  });

  const resetBarsFor = (nextPartIndex: number, nextNumerator: number, nextDenominator: number) => {
    const bars = partBarCount(parsed, nextPartIndex, [nextNumerator, nextDenominator]);
    const range = defaultBarRange(bars);
    setFromBar(range.fromBar);
    setToBar(range.toBar);
  };

  const handlePartChange = (nextIndex: number) => {
    setPartIndex(nextIndex);
    resetBarsFor(nextIndex, numerator, denominator);
  };

  const handleTimeChange = (nextNumerator: number, nextDenominator: number) => {
    setNumerator(nextNumerator);
    setDenominator(nextDenominator);
    resetBarsFor(partIndex, nextNumerator, nextDenominator);
  };

  const handleSave = async () => {
    if (!preview.simplified || !canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    try {
      const id = pending.replaceId ?? newImportId();
      const raw = buildImportRaw(parsed, preview.simplified, {
        id,
        title: title.trim() || parsed.title || 'Imported score',
        composer: composer.trim() || undefined,
        key: keyName.trim() || 'C major',
        timeSignature,
        tempo: clampImportTempo(tempoValue),
        fileName,
      });
      const entry = await saveImportedExercise(raw, parsed.format, pending.replaceId);
      onSaved(entry);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Tandem couldn’t save this score.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const simplified = preview.simplified;

  return (
    <div
      ref={backdropRef}
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) requestClose();
      }}
    >
      <div
        ref={dialogRef}
        className="import-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-dialog-title"
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="import-dialog-head">
          <div>
            <p className="eyebrow">Import score · {formatName}</p>
            <h2 id="import-dialog-title">Preview &amp; save</h2>
            <p className="import-dialog-file">{fileName}</p>
          </div>
          <button type="button" className="import-dialog-close" onClick={requestClose} aria-label="Close preview">
            ×
          </button>
        </header>

        <div className="import-dialog-body">
          <div className="import-form">
            <ImportDetailsSection
              parsed={parsed}
              title={title}
              setTitle={setTitle}
              composer={composer}
              setComposer={setComposer}
              tempo={tempo}
              setTempo={setTempo}
              keyName={keyName}
              setKeyName={setKeyName}
              numerator={numerator}
              denominator={denominator}
              numeratorOptions={numeratorOptions}
              denominatorOptions={denominatorOptions}
              onTimeChange={handleTimeChange}
              partIndex={partIndex}
              onPartChange={handlePartChange}
              part={part}
            />

            <ImportHandsSection
              formatName={formatName}
              usesStaves={usesStaves}
              splitMidi={splitMidi}
              setSplitMidi={setSplitMidi}
              safeFrom={safeFrom}
              safeTo={safeTo}
              totalBars={totalBars}
              setFromBar={setFromBar}
              setToBar={setToBar}
              maxNotesPerHand={maxNotesPerHand}
              setMaxNotesPerHand={setMaxNotesPerHand}
            />
          </div>

          <ImportPreview
            simplified={simplified}
            error={preview.error}
            partName={part?.name ?? 'Part'}
            replaceId={pending.replaceId}
          />
        </div>

        {formError && (
          <p className="import-error import-dialog-error" role="alert">
            {formError}
          </p>
        )}

        <ImportDialogFooter
          confirmingClose={confirmingClose}
          saving={saving}
          canSave={canSave}
          replaceId={pending.replaceId}
          keepEditingRef={keepEditingRef}
          cancelButtonRef={cancelButtonRef}
          onKeepEditing={() => setConfirmingClose(false)}
          onClose={onClose}
          onRequestClose={requestClose}
          onSave={() => void handleSave()}
        />
      </div>
    </div>
  );
}
