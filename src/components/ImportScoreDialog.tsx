import { useEffect, useMemo, useRef, useState } from 'react';
import { midiToSpelledName } from '../music/pitch';
import {
  DEFAULT_MAX_NOTES_PER_HAND,
  DEFAULT_SPLIT_MIDI,
  MAX_IMPORT_TEMPO,
  MIN_IMPORT_TEMPO,
  buildImportRaw,
  clampImportTempo,
  defaultBarRange,
  formatLabel,
  newImportId,
  partBarCount,
  partUsesStaves,
  simplifyScore,
  type ParsedScore,
  type SimplifiedScore,
} from '../music/import';
import { isImportFormDirty, type ImportFormSnapshot } from '../music/import/formState';
import { saveImportedExercise, type ImportedEntry } from '../state/imports';

export interface PendingImport {
  /** Unique per opened preview so the dialog remounts with fresh local state. */
  requestId: number;
  parsed: ParsedScore;
  fileName: string;
  replaceId?: string;
}

interface ImportScoreDialogProps {
  pending: PendingImport;
  onClose(): void;
  onSaved(entry: ImportedEntry): void;
}

const NUMERATORS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const DENOMINATORS = [2, 4, 8, 16];

function splitOptions(): number[] {
  const options: number[] = [];
  for (let midi = 36; midi <= 84; midi += 1) options.push(midi);
  return options;
}

const SPLIT_OPTIONS = splitOptions();

function initialTitle(parsed: ParsedScore, fileName: string): string {
  const parsedTitle = parsed.title.trim();
  if (parsedTitle) return parsedTitle;
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
  return base || 'Imported score';
}

export function ImportScoreDialog({ pending, onClose, onSaved }: ImportScoreDialogProps) {
  const { parsed, fileName } = pending;
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const initial = useMemo<ImportFormSnapshot>(() => {
    const bars = partBarCount(parsed, parsed.suggestedPartIndex, parsed.timeSignature);
    return {
      title: initialTitle(parsed, fileName),
      composer: parsed.composer ?? '',
      tempo: String(clampImportTempo(parsed.tempo)),
      keyName: parsed.key,
      numerator: parsed.timeSignature[0],
      denominator: parsed.timeSignature[1],
      partIndex: parsed.suggestedPartIndex,
      splitMidi: DEFAULT_SPLIT_MIDI,
      maxNotesPerHand: DEFAULT_MAX_NOTES_PER_HAND,
      fromBar: 0,
      toBar: defaultBarRange(bars).toBar,
    };
  }, [parsed, fileName]);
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
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const confirmingRef = useRef(confirmingClose);
  confirmingRef.current = confirmingClose;

  const requestClose = () => {
    if (dirtyRef.current) setConfirmingClose(true);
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

  const timeSignature: [number, number] = [numerator, denominator];
  const timeSignatureValid =
    Number.isInteger(numerator) &&
    numerator >= 1 &&
    Number.isInteger(denominator) &&
    denominator >= 2;
  const numeratorOptions = useMemo(
    () => (NUMERATORS.includes(numerator) ? NUMERATORS : [...NUMERATORS, numerator].sort((a, b) => a - b)),
    [numerator],
  );
  const denominatorOptions = useMemo(
    () =>
      DENOMINATORS.includes(denominator)
        ? DENOMINATORS
        : [...DENOMINATORS, denominator].sort((a, b) => a - b),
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

  // Close on Escape, keep keyboard focus inside the dialog, make the page
  // behind it inert, and restore focus to the opener when it closes.
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const backdrop = backdropRef.current;
    const inerted: HTMLElement[] = [];
    let branch: Element | null = backdrop;
    while (branch && branch.parentElement && branch !== document.body) {
      const parent = branch.parentElement;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
        if (!sibling.inert) {
          sibling.inert = true;
          inerted.push(sibling);
        }
      }
      branch = parent;
    }

    const focusable = () => {
      const root = dialogRef.current;
      if (!root) return [] as HTMLElement[];
      return Array.from(
        root.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.hasAttribute('hidden') &&
          (element.offsetParent !== null || element.getClientRects().length > 0),
      );
    };

    if (document.activeElement !== dialog && !dialog?.contains(document.activeElement)) {
      const initial =
        dialog?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])') ??
        focusable()[0];
      initial?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (confirmingRef.current) setConfirmingClose(false);
        else if (dirtyRef.current) setConfirmingClose(true);
        else onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialogRef.current?.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && (active === first || active === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      for (const element of inerted) element.inert = false;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [onClose]);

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

  const handleSave = () => {
    if (!preview.simplified || !canSave) return;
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
      const entry = saveImportedExercise(raw, parsed.format, pending.replaceId);
      onSaved(entry);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Tandem couldn’t save this score.');
    }
  };

  const simplified = preview.simplified;
  const rangeLabel =
    simplified?.range
      ? `${midiToSpelledName(simplified.range.min)} – ${midiToSpelledName(simplified.range.max)}`
      : '—';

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
            <section className="import-section" aria-labelledby="import-details-title">
              <h3 id="import-details-title">Details</h3>
              <div className="import-field-grid">
                <label className="import-field import-field-wide">
                  <span>Title</span>
                  <input
                    type="text"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    autoFocus
                    required
                  />
                </label>
                <label className="import-field import-field-wide">
                  <span>Composer / credit</span>
                  <input
                    type="text"
                    value={composer}
                    placeholder="Optional"
                    onChange={(event) => setComposer(event.target.value)}
                  />
                </label>
                <label className="import-field">
                  <span>Tempo (BPM, {MIN_IMPORT_TEMPO}–{MAX_IMPORT_TEMPO})</span>
                  <input
                    type="number"
                    min={MIN_IMPORT_TEMPO}
                    max={MAX_IMPORT_TEMPO}
                    step={1}
                    value={tempo}
                    onChange={(event) => setTempo(event.target.value)}
                    onBlur={() => {
                      const value = Number(tempo);
                      if (tempo.trim() !== '' && Number.isFinite(value)) {
                        setTempo(String(clampImportTempo(value)));
                      }
                    }}
                  />
                </label>
                <label className="import-field">
                  <span>Key</span>
                  <input
                    type="text"
                    value={keyName}
                    onChange={(event) => setKeyName(event.target.value)}
                    required
                  />
                </label>
                <div className="import-field">
                  <span>Time signature</span>
                  <div className="import-time-signature">
                    <select
                      aria-label="Beats per bar"
                      value={numerator}
                      onChange={(event) => handleTimeChange(Number(event.target.value), denominator)}
                    >
                      {numeratorOptions.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <span aria-hidden="true">/</span>
                    <select
                      aria-label="Beat unit"
                      value={denominator}
                      onChange={(event) => handleTimeChange(numerator, Number(event.target.value))}
                    >
                      {denominatorOptions.map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="import-field">
                  <span>Part</span>
                  {parsed.parts.length > 1 ? (
                    <select
                      aria-label="Score part"
                      value={partIndex}
                      onChange={(event) => handlePartChange(Number(event.target.value))}
                    >
                      {parsed.parts.map((item, index) => (
                        <option key={item.id} value={index} disabled={item.notes.length === 0}>
                          {item.name}
                          {index === parsed.suggestedPartIndex ? ' (suggested)' : ''}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <p className="import-static">{part?.name ?? 'Score'}</p>
                  )}
                </div>
              </div>
            </section>

            <section className="import-section" aria-labelledby="import-hands-title">
              <h3 id="import-hands-title">Hands &amp; excerpt</h3>
              {usesStaves ? (
                <p className="import-note">
                  {formatName === 'MusicXML'
                    ? 'Hands follow the score: staff 1 is the right hand, staff 2 and below are the left.'
                    : 'Hands follow the two staves in the score.'}
                </p>
              ) : (
                <label className="import-field import-field-wide">
                  <span>Split pitch (below goes left, this pitch and above goes right)</span>
                  <select
                    aria-label="Split pitch"
                    value={splitMidi}
                    onChange={(event) => setSplitMidi(Number(event.target.value))}
                  >
                    {SPLIT_OPTIONS.map((midi) => (
                      <option key={midi} value={midi}>
                        {midiToSpelledName(midi)} ({midi})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="import-range-row">
                <label className="import-field">
                  <span>First bar</span>
                  <input
                    type="number"
                    min={1}
                    max={totalBars}
                    value={safeFrom + 1}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      if (!Number.isFinite(next)) return;
                      const clamped = Math.min(totalBars, Math.max(1, Math.round(next))) - 1;
                      setFromBar(clamped);
                      if (clamped > safeTo) setToBar(clamped);
                    }}
                  />
                </label>
                <label className="import-field">
                  <span>Last bar</span>
                  <input
                    type="number"
                    min={safeFrom + 1}
                    max={totalBars}
                    value={safeTo + 1}
                    onChange={(event) => {
                      const next = Number(event.target.value);
                      if (!Number.isFinite(next)) return;
                      const clamped = Math.min(totalBars, Math.max(safeFrom + 1, Math.round(next))) - 1;
                      setToBar(clamped);
                    }}
                  />
                </label>
                <p className="import-range-hint">
                  Bars {safeFrom + 1}–{safeTo + 1} of {totalBars}
                  <span>Long scores default to the first 16 bars so they stay practice-size.</span>
                </p>
              </div>
            </section>

            <section className="import-section" aria-labelledby="import-simplify-title">
              <h3 id="import-simplify-title">Light simplification</h3>
              <label className="import-field import-field-wide">
                <span>Most notes kept per chord, per hand</span>
                <select
                  aria-label="Maximum notes per hand at each onset"
                  value={maxNotesPerHand}
                  onChange={(event) => setMaxNotesPerHand(Number(event.target.value))}
                >
                  {[1, 2, 3, 4].map((value) => (
                    <option key={value} value={value}>
                      {value} {value === 1 ? 'note (melody / bass only)' : 'notes'}
                    </option>
                  ))}
                </select>
              </label>
              <p className="import-note">
                Notes snap to a 0.25-beat grid. Notes outside A0–C8, extra chord notes and
                same-pitch clashes between hands are dropped so the excerpt stays playable.
              </p>
            </section>
          </div>

          <aside className="import-summary" aria-label="Preview summary">
            <h3>Preview</h3>
            {simplified ? (
              <>
                <div className="import-stats">
                  <div>
                    <span>Bars</span>
                    <strong>{simplified.barCount}</strong>
                  </div>
                  <div>
                    <span>Left notes</span>
                    <strong>{simplified.counts.left}</strong>
                  </div>
                  <div>
                    <span>Right notes</span>
                    <strong>{simplified.counts.right}</strong>
                  </div>
                  <div>
                    <span>Range</span>
                    <strong>{rangeLabel}</strong>
                  </div>
                </div>
                <p className="import-summary-line">
                  {part?.name ?? 'Part'}
                  {simplified.usesStaves ? ' · hands from staves' : ' · hands from split pitch'}
                </p>
                <div className="import-warnings" role="status" aria-live="polite">
                  {simplified.warnings.length === 0 ? (
                    <p className="import-warning import-warning-ok">No warnings — the excerpt is clean.</p>
                  ) : (
                    <ul>
                      {simplified.warnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  )}
                </div>
                <p className="import-privacy">
                  Only this simplified excerpt is saved — the original file is never kept or
                  uploaded. Make sure you have the rights to the music you import.
                </p>
                {pending.replaceId && (
                  <p className="import-note">
                    Replacing this import keeps its place in My music and clears its old progress.
                  </p>
                )}
              </>
            ) : (
              <p className="import-error" role="alert">
                {preview.error ?? 'Couldn’t build a preview.'}
              </p>
            )}
          </aside>
        </div>

        {(saveError || !titleValid || !keyValid || !tempoValid || !timeSignatureValid) && (
          <p className="import-error import-dialog-error" role="alert">
            {saveError ||
              (!titleValid
                ? 'Give the score a title before saving.'
                : !keyValid
                  ? 'Enter a key (for example C major).'
                  : !tempoValid
                    ? 'Enter a tempo between 30 and 208 BPM.'
                    : 'Choose a valid time signature.')}
          </p>
        )}

        <footer className="import-dialog-actions">
          {confirmingClose ? (
            <>
              <p className="import-discard-prompt" role="alert">
                Discard your unsaved changes?
              </p>
              <button
                ref={keepEditingRef}
                type="button"
                className="import-cancel"
                onClick={() => setConfirmingClose(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className="button-primary button-compact import-discard-confirm"
                onClick={onClose}
              >
                Discard changes
              </button>
            </>
          ) : (
            <>
              <button ref={cancelButtonRef} type="button" className="import-cancel" onClick={requestClose}>
                Cancel
              </button>
              <button
                type="button"
                className="button-primary button-compact"
                disabled={!canSave}
                onClick={handleSave}
              >
                {pending.replaceId ? 'Replace import' : 'Save to My music'}
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}
