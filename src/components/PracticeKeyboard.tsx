import { useMemo, useRef, type CSSProperties, type PointerEvent } from 'react';
import type { Hand } from '../music/exercises';
import { blackKeyLeft, whiteKeyLeft, type LaneGeometry } from '../practice/lane';
import { usePlayableKeyboard } from '../hooks/usePlayableKeyboard';

interface PracticeKeyboardProps {
  geometry: LaneGeometry;
  /** Notes in the group being played, coloured by their written hand. */
  activeNotes: ReadonlyMap<number, Hand>;
  /** Notes currently held down (MIDI or pointer). */
  pressed: Record<number, number>;
  onNoteOn(note: number): void;
  onNoteOff(note: number): void;
}

type KeyStyle = CSSProperties & { '--w'?: string };

/** Compact, playable keyboard strip under the falling-note lane. */
export function PracticeKeyboard({ geometry, activeNotes, pressed, onNoteOn, onNoteOff }: PracticeKeyboardProps) {
  const pointers = useRef(new Map<number, number>());
  const notes = useMemo(
    () =>
      [...geometry.whites, ...geometry.blacks]
        .map((key) => key.note)
        .sort((a, b) => a - b),
    [geometry],
  );
  const playable = usePlayableKeyboard({ notes, onNoteOn, onNoteOff });

  const handleDown = (event: PointerEvent<HTMLButtonElement>, note: number) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    pointers.current.set(event.pointerId, note);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Capture only matters for drag-release; a plain tap still works.
    }
    onNoteOn(note);
  };

  const handleUp = (event: PointerEvent<HTMLButtonElement>) => {
    const note = pointers.current.get(event.pointerId);
    if (note === undefined) return;
    pointers.current.delete(event.pointerId);
    onNoteOff(note);
  };

  const keyProps = (note: number) => ({
    'data-note': note,
    'data-hand': activeNotes.get(note),
    'data-pressed': pressed[note] !== undefined ? 'true' : 'false',
  });

  return (
    <div
      className="lane-keys"
      role="group"
      aria-label="Practice keyboard showing the notes to play. Tap a key, or use arrow keys and Space."
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="lane-keys-white">
        {geometry.whites.map((key) => {
          const style: KeyStyle = { '--w': `${geometry.colW}%`, left: `${whiteKeyLeft(geometry, key)}%` };
          const label = key.name.startsWith('C') ? key.name : null;
          return (
            <button
              key={key.note}
              ref={playable.setKeyRef(key.note)}
              type="button"
              tabIndex={playable.tabIndexFor(key.note)}
              className="lane-key lane-key-white"
              style={style}
              aria-label={`${key.name}${activeNotes.has(key.note) ? `, ${activeNotes.get(key.note)} hand` : ''}`}
              {...keyProps(key.note)}
              onPointerDown={(event) => handleDown(event, key.note)}
              onPointerUp={handleUp}
              onPointerCancel={handleUp}
              onLostPointerCapture={handleUp}
              onKeyDown={(event) => playable.handleKeyDown(event, key.note)}
              onKeyUp={(event) => playable.handleKeyUp(event, key.note)}
              onFocus={() => playable.handleFocus(key.note)}
              onBlur={() => playable.handleBlur(key.note)}
            >
              {label && (
                <span className="lane-key-label" aria-hidden="true">
                  {label}
                </span>
              )}
              <span className="lane-key-tint" aria-hidden="true" />
            </button>
          );
        })}
      </div>
      {geometry.blacks.map((key) => {
        const style: KeyStyle = { '--w': `${geometry.colW}%`, left: `${blackKeyLeft(geometry, key)}%` };
        return (
          <button
            key={key.note}
            ref={playable.setKeyRef(key.note)}
            type="button"
            tabIndex={playable.tabIndexFor(key.note)}
            className="lane-key lane-key-black"
            style={style}
            aria-label={`${key.name}${activeNotes.has(key.note) ? `, ${activeNotes.get(key.note)} hand` : ''}`}
            {...keyProps(key.note)}
            onPointerDown={(event) => handleDown(event, key.note)}
            onPointerUp={handleUp}
            onPointerCancel={handleUp}
            onLostPointerCapture={handleUp}
            onKeyDown={(event) => playable.handleKeyDown(event, key.note)}
            onKeyUp={(event) => playable.handleKeyUp(event, key.note)}
            onFocus={() => playable.handleFocus(key.note)}
            onBlur={() => playable.handleBlur(key.note)}
          >
            <span className="lane-key-tint" aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}
