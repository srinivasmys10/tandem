import {
  MAX_IMPORT_TEMPO,
  MIN_IMPORT_TEMPO,
  clampImportTempo,
  type ParsedScore,
} from '../../music/import';

export interface ImportDetailsSectionProps {
  parsed: ParsedScore;
  title: string;
  setTitle: (value: string) => void;
  composer: string;
  setComposer: (value: string) => void;
  tempo: string;
  setTempo: (value: string) => void;
  keyName: string;
  setKeyName: (value: string) => void;
  numerator: number;
  denominator: number;
  numeratorOptions: number[];
  denominatorOptions: number[];
  onTimeChange: (numerator: number, denominator: number) => void;
  partIndex: number;
  onPartChange: (index: number) => void;
  part: ParsedScore['parts'][number] | undefined;
}

export function ImportDetailsSection({
  parsed,
  title,
  setTitle,
  composer,
  setComposer,
  tempo,
  setTempo,
  keyName,
  setKeyName,
  numerator,
  denominator,
  numeratorOptions,
  denominatorOptions,
  onTimeChange,
  partIndex,
  onPartChange,
  part,
}: ImportDetailsSectionProps) {
  return (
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
                      onChange={(event) => onTimeChange(Number(event.target.value), denominator)}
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
                      onChange={(event) => onTimeChange(numerator, Number(event.target.value))}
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
                      onChange={(event) => onPartChange(Number(event.target.value))}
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
  );
}
