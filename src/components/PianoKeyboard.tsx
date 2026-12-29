import { useMemo, useRef, type CSSProperties, type PointerEvent } from 'react';
import { KEY_LAYOUT, type KeyLayout } from '../music/piano';
import { usePlayableKeyboard } from '../hooks/usePlayableKeyboard';

const WHITE_KEYS = KEY_LAYOUT.filter((key) => key.kind === 'white');
const BLACK_KEYS = KEY_LAYOUT.filter((key) => key.kind === 'black');

interface PianoKeyboardProps {
  /** Notes currently held down, mapped to velocity. */
  pressed: Record<number, number>;
  /** Notes still ringing because the sustain pedal is down. */
  sustained: ReadonlySet<number>;
  onNoteOn(note: number, velocity: number): void;
  onNoteOff(note: number): void;
}

interface KeyStyle extends CSSProperties {
  '--slot': number;
}

export function PianoKeyboard({ pressed, sustained, onNoteOn, onNoteOff }: PianoKeyboardProps) {
  const activePointers = useRef(new Map<number, number>());
  const notes = useMemo(() => KEY_LAYOUT.map((key) => key.note), []);
  const playable = usePlayableKeyboard({
    notes,
    onNoteOn: (note) => onNoteOn(note, 84),
    onNoteOff,
  });

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>, note: number) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    activePointers.current.set(event.pointerId, note);
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is a nicety for drag release; tapping still works without it.
    }
    onNoteOn(note, 84);
  };

  const releasePointer = (event: PointerEvent<HTMLButtonElement>) => {
    const note = activePointers.current.get(event.pointerId);
    if (note === undefined) return;
    activePointers.current.delete(event.pointerId);
    onNoteOff(note);
  };

  const renderKey = (key: KeyLayout) => {
    const velocity = pressed[key.note];
    const isPressed = velocity !== undefined;
    const isSustained = !isPressed && sustained.has(key.note);
    const style: KeyStyle = { '--slot': key.slot };

    return (
      <button
        key={key.note}
        ref={playable.setKeyRef(key.note)}
        type="button"
        tabIndex={playable.tabIndexFor(key.note)}
        className={`key key-${key.kind}`}
        style={style}
        data-note={key.note}
        data-pressed={isPressed ? 'true' : 'false'}
        data-sustained={isSustained ? 'true' : 'false'}
        aria-label={`${key.name}, MIDI note ${key.note}`}
        aria-pressed={isPressed || isSustained}
        onPointerDown={(event) => handlePointerDown(event, key.note)}
        onPointerUp={releasePointer}
        onPointerCancel={releasePointer}
        onLostPointerCapture={releasePointer}
        onKeyDown={(event) => playable.handleKeyDown(event, key.note)}
        onKeyUp={(event) => playable.handleKeyUp(event, key.note)}
        onFocus={() => playable.handleFocus(key.note)}
        onBlur={() => playable.handleBlur(key.note)}
        onContextMenu={(event) => event.preventDefault()}
      >
        {key.label && <span className="key-label">{key.label}</span>}
      </button>
    );
  };

  return (
    <div
      className="keyboard-scroll"
      role="group"
      aria-label="88-key test keyboard, from A0 to C8. Play your piano, tap a key, or use arrow keys and Space."
    >
      <div className="keys">
        {WHITE_KEYS.map(renderKey)}
        {BLACK_KEYS.map(renderKey)}
      </div>
    </div>
  );
}
