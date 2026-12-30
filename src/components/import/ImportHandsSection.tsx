import { midiToSpelledName } from '../../music/pitch';
import { SPLIT_OPTIONS } from '../importDialogModel';

export interface ImportHandsSectionProps {
  formatName: string;
  usesStaves: boolean;
  splitMidi: number;
  setSplitMidi: (value: number) => void;
  safeFrom: number;
  safeTo: number;
  totalBars: number;
  setFromBar: (value: number) => void;
  setToBar: (value: number) => void;
  maxNotesPerHand: number;
  setMaxNotesPerHand: (value: number) => void;
}

export function ImportHandsSection({
  formatName,
  usesStaves,
  splitMidi,
  setSplitMidi,
  safeFrom,
  safeTo,
  totalBars,
  setFromBar,
  setToBar,
  maxNotesPerHand,
  setMaxNotesPerHand,
}: ImportHandsSectionProps) {
  return (
    <>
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
                  <span>Long scores default to the first 16 bars so they stay practise-size.</span>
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
    </>
  );
}
