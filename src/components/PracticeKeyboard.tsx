import { useEffect, useMemo, useRef, type CSSProperties, type PointerEvent, type RefObject } from 'react';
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
  /** Shared sideways scroller from the falling lane so notes and keys stay aligned. */
  scrollerRef?: RefObject<HTMLDivElement | null>;
}

type KeyStyle = CSSProperties & { '--w'?: string };

/** Compact, playable keyboard strip under the falling-note lane. */
export function PracticeKeyboard({ geometry, activeNotes, pressed, onNoteOn, onNoteOff, scrollerRef }: PracticeKeyboardProps) {
  const pointers = useRef(new Map<number, number>());
  const onNoteOffRef = useRef(onNoteOff);
  onNoteOffRef.current = onNoteOff;

  // Pointer-held keys never see pointerup once unmounted; release them so the
  // app-level live state does not keep a phantom held note.
  useEffect(
    () => () => {
      const held = [...pointers.current.values()];
      pointers.current.clear();
      for (const note of held) onNoteOffRef.current(note);
    },
    [],
  );

  // On phones the lane and strip are wider than the card and scroll sideways
  // together: start centred on the exercise range, then keep active notes in view.
  useEffect(() => {
    const scroller = scrollerRef?.current;
    if (!scroller) return;
    scroller.scrollLeft = Math.max(0, (scroller.scrollWidth - scroller.clientWidth) / 2);
  }, [geometry, scrollerRef]);

  useEffect(() => {
    const scroller = scrollerRef?.current;
    if (!scroller || activeNotes.size === 0) return;
    const keys = [...activeNotes.keys()]
      .map((note) => scroller.querySelector<HTMLElement>(`[data-note="${note}"]`))
      .filter((key): key is HTMLElement => key !== null);
    if (keys.length === 0) return;
    const pad = 28;
    const firstLeft = Math.min(...keys.map((key) => key.offsetLeft));
    const lastRight = Math.max(...keys.map((key) => key.offsetLeft + key.offsetWidth));
    const viewLeft = scroller.scrollLeft;
    const viewRight = viewLeft + scroller.clientWidth;
    if (firstLeft >= viewLeft + pad && lastRight <= viewRight - pad) return;
    const span = lastRight - firstLeft;
    const target =
      span <= scroller.clientWidth - pad * 2
        ? firstLeft + span / 2 - scroller.clientWidth / 2
        : firstLeft - pad;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({ left: Math.max(0, target), behavior: reduce ? 'auto' : 'smooth' });
  }, [activeNotes, scrollerRef]);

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
      aria-label="Practise keyboard showing the notes to play. Tap a key, swipe or scroll sideways for a wider range, or use arrow keys and Space."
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
