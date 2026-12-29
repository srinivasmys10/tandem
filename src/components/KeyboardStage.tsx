import type { LivePiano } from '../hooks/useLivePiano';
import { useChordHistory } from '../hooks/useChordHistory';
import { identifyChord } from '../music/chords';
import { formatTimingDelta, midiNoteName } from '../music/piano';
import { PianoKeyboard } from './PianoKeyboard';

interface KeyboardStageProps {
  live: LivePiano;
}

const VELOCITY_SEGMENTS = 16;

export function KeyboardStage({ live }: KeyboardStageProps) {
  const { state, pressed, heldNotes, sustainedNotes, sustainedSet } = live;
  const lastNote = state.lastNote;
  const heldChord = identifyChord(Object.keys(pressed).map(Number));
  const chordHistory = useChordHistory(pressed);

  const velocity = lastNote?.velocity ?? 0;
  const litSegments =
    lastNote === null ? 0 : Math.max(1, Math.round((velocity / 127) * VELOCITY_SEGMENTS));

  let timingValue = '—';
  let timingHint = 'Play two notes to measure';
  if (lastNote) {
    if (lastNote.timingDelta === null) {
      timingValue = 'First note';
      timingHint = 'Waiting for the next note-on';
    } else {
      timingValue = formatTimingDelta(lastNote.timingDelta);
      timingHint = 'since the previous note-on';
    }
  }

  return (
    <section className="live-section" aria-labelledby="live-title">
      <div className="shell">
        <div className="section-head">
          <div className="section-title">
            <h2 id="live-title">All 88 keys</h2>
            <p>Play your piano, or tap a key here to check the display.</p>
            <p className="touch-hint">
              On a phone or tablet, use the octave control to move through the range.
            </p>
          </div>
          <div className="legend" aria-label="Keyboard colours">
            <span className="legend-item">
              <span className="legend-swatch legend-pressed" aria-hidden="true" />
              Key down
            </span>
            <span className="legend-item">
              <span className="legend-swatch legend-sustained" aria-hidden="true" />
              Held by pedal
            </span>
          </div>
        </div>

        <div className="piano-case">
          <div className="piano-lid" aria-hidden="true">
            <span className="piano-maker">Tandem</span>
            <span className="piano-range">A0 – C8 · 88 keys</span>
          </div>
          <div className="felt-strip" aria-hidden="true" />
          <PianoKeyboard
            pressed={pressed}
            sustained={sustainedSet}
            onNoteOn={live.pressVirtualNote}
            onNoteOff={live.releaseVirtualNote}
          />
        </div>

        <div className="telemetry" role="group" aria-label="Live note readout">
          <div className="telemetry-cell telemetry-note">
            <span className="telemetry-label">Last note</span>
            <span className="telemetry-value">
              {lastNote ? midiNoteName(lastNote.note) : '—'}
              <span className="telemetry-unit">
                {lastNote ? `MIDI ${lastNote.note}` : 'Play a key'}
              </span>
            </span>
          </div>

          <div className="telemetry-cell">
            <span className="telemetry-label">Velocity</span>
            <span className="telemetry-value">
              {lastNote ? velocity : '—'}
              <span className="telemetry-unit">{lastNote ? 'of 127' : 'How hard you played'}</span>
            </span>
            <span className="velocity-meter" aria-hidden="true">
              {Array.from({ length: VELOCITY_SEGMENTS }, (_, index) => (
                <span
                  key={index}
                  className="velocity-seg"
                  data-on={index < litSegments ? 'true' : 'false'}
                />
              ))}
            </span>
          </div>

          <div className="telemetry-cell">
            <span className="telemetry-label">Timing</span>
            <span className="telemetry-value telemetry-timing">
              {timingValue}
              <span className="telemetry-unit">{timingHint}</span>
            </span>
          </div>

          <div className="telemetry-cell">
            <span className="telemetry-label">Sustain pedal</span>
            <span className="telemetry-value" data-pedal-down={state.pedalDown}>
              {state.pedalDown ? 'Down' : 'Up'}
              <span className="telemetry-unit">CC 64 · value {state.pedalValue}</span>
            </span>
          </div>
        </div>

        <div className="held-row">
          <div className="held-group">
            <span className="held-label">Keys down</span>
            <div className="note-chips">
              {heldNotes.length === 0 ? (
                <span className="chips-empty">None</span>
              ) : (
                heldNotes.map((note) => (
                  <span key={note} className="note-chip note-chip-pressed">
                    {midiNoteName(note)}
                  </span>
                ))
              )}
            </div>
            {heldChord && (
              <span className="chord-badge" aria-live="polite" aria-label={`Chord: ${heldChord.name}`}>
                {heldChord.name}
              </span>
            )}
          </div>
          <span className="held-divider" aria-hidden="true" />
          <div className="held-group">
            <span className="held-label">Held by pedal</span>
            <div className="note-chips">
              {sustainedNotes.length === 0 ? (
                <span className="chips-empty">None</span>
              ) : (
                sustainedNotes.map((note) => (
                  <span key={note} className="note-chip note-chip-sustained">
                    {midiNoteName(note)}
                  </span>
                ))
              )}
            </div>
          </div>
        </div>

        {chordHistory.length > 0 && (
          <div className="chord-history" aria-label="Chord history">
            <span className="held-label">Chord history</span>
            <ol className="chord-history-list">
              {[...chordHistory].reverse().map((entry) => (
                <li
                  key={`${entry.at}-${entry.name}`}
                  className="chord-history-chip"
                  title={entry.midis.join(' · ')}
                >
                  {entry.name}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </section>
  );
}
