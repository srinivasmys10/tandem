import { midiToSpelledName } from '../music/pitch';
import type { SimplifiedScore } from '../music/import';

export interface ImportPreviewProps {
  simplified: SimplifiedScore | null;
  error: string | null;
  partName: string;
  replaceId?: string;
}

export function ImportPreview({ simplified, error, partName, replaceId }: ImportPreviewProps) {
  const rangeLabel =
    simplified?.range
      ? `${midiToSpelledName(simplified.range.min)} – ${midiToSpelledName(simplified.range.max)}`
      : '—';

  return (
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
            {partName}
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
            Only this simplified excerpt is saved — the original file is never kept or uploaded. Make
            sure you have the rights to the music you import.
          </p>
          {replaceId && (
            <p className="import-note">
              Replacing this import keeps its place in My music and clears its old progress.
            </p>
          )}
        </>
      ) : (
        <p className="import-error" role="alert">
          {error ?? 'Couldn’t build a preview.'}
        </p>
      )}
    </aside>
  );
}
