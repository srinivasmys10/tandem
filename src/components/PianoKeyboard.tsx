import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { KEY_LAYOUT, type KeyLayout } from '../music/piano';
import { OCTAVES, clampOctave, octaveLabel, octaveLayout } from '../music/octaveKeyboard';
import { usePlayableKeyboard } from '../hooks/usePlayableKeyboard';
import { usePointerNotes } from '../hooks/usePointerNotes';

const WHITE_KEYS = KEY_LAYOUT.filter((key) => key.kind === 'white');
const BLACK_KEYS = KEY_LAYOUT.filter((key) => key.kind === 'black');
// Phones, iPad portrait/split view and any coarse-pointer device get the
// one-octave keyboard; wide mouse-driven screens keep the 88-key layout.
const TOUCH_QUERY = '(max-width: 900px), (pointer: coarse)';

/** True on phones and touch-first devices, where 88 keys at 15px each are unusable. */
function useTouchKeyboard(): boolean {
  const [touch, setTouch] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia(TOUCH_QUERY).matches;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia(TOUCH_QUERY);
    const onChange = () => setTouch(media.matches);
    onChange();
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return touch;
}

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
  '--white-count'?: number;
}

export function PianoKeyboard({ pressed, sustained, onNoteOn, onNoteOff }: PianoKeyboardProps) {
  const pointer = usePointerNotes(
    (note) => onNoteOn(note, 84),
    onNoteOff,
  );
  const touchMode = useTouchKeyboard();
  const [octave, setOctave] = useState(4);
  const octaveKeys = useMemo(() => octaveLayout(octave), [octave]);
  const notes = useMemo(
    () => (touchMode ? octaveKeys.keys.map((key) => key.note) : KEY_LAYOUT.map((key) => key.note)),
    [touchMode, octaveKeys],
  );
  const playable = usePlayableKeyboard({
    notes,
    onNoteOn: (note) => onNoteOn(note, 84),
    onNoteOff,
  });

  // Release anything still held on the hidden octave when the range changes.
  const changeOctave = (next: number) => {
    pointer.releaseAll();
    playable.releaseAll();
    setOctave(clampOctave(next));
  };

  const renderKey = (key: KeyLayout) => {
    const velocity = pressed[key.note];
    const isPressed = velocity !== undefined;
    const isSustained = !isPressed && sustained.has(key.note);
    const style: KeyStyle = { '--slot': key.slot };
    if (touchMode) style['--white-count'] = octaveKeys.whiteCount;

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
        onPointerDown={(event) => pointer.onPointerDown(event, key.note)}
        onPointerUp={pointer.onPointerUp}
        onPointerCancel={pointer.onPointerCancel}
        onLostPointerCapture={pointer.onLostPointerCapture}
        onClick={(event) => pointer.onClick(event, key.note)}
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

  if (touchMode) {
    const visibleKeys = octaveKeys.keys;
    return (
      <div className="keyboard-touch">
        <div className="keyboard-touch-controls">
          <button
            type="button"
            className="octave-step"
            onClick={() => changeOctave(octave - 1)}
            disabled={octave === 0}
            aria-label="Show lower octave"
          >
            <span aria-hidden="true">−</span>
          </button>
          <label className="octave-select-label">
            <span>Octave</span>
            <select
              value={octave}
              onChange={(event) => changeOctave(Number(event.target.value))}
              aria-label="Keys to show on the touch keyboard"
            >
              {OCTAVES.map((value) => (
                <option key={value} value={value}>
                  {octaveLabel(value)}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="octave-step"
            onClick={() => changeOctave(octave + 1)}
            disabled={octave === 8}
            aria-label="Show higher octave"
          >
            <span aria-hidden="true">+</span>
          </button>
          <p className="keyboard-touch-hint">
            One octave at a time, sized for tapping. Connect a piano for all 88 keys.
          </p>
        </div>
        <div
          className="keyboard-scroll keyboard-scroll-touch"
          role="group"
          aria-label={`Touch keyboard, ${octaveLabel(octave)}. Tap a key, or use arrow keys and Space.`}
        >
          <div className="keys keys-octave">
            {visibleKeys.map(renderKey)}
          </div>
        </div>
      </div>
    );
  }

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
