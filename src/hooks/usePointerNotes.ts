import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';

export interface PointerNoteHandlers {
  onPointerDown(event: ReactPointerEvent<HTMLButtonElement>, note: number): void;
  onPointerUp(event: ReactPointerEvent<HTMLButtonElement>): void;
  onPointerCancel(event: ReactPointerEvent<HTMLButtonElement>): void;
  onLostPointerCapture(event: ReactPointerEvent<HTMLButtonElement>): void;
  onClick(event: ReactMouseEvent<HTMLButtonElement>, note: number): void;
  releaseAll(): void;
}

/**
 * Shared pointer/tap handling for the on-screen keyboards.
 *
 * Pointer presses hold a note until release and never get lost on unmount or
 * when the keyboard's range changes. A pointer gesture also produces a click
 * event after pointerup; that click is suppressed so it cannot fire the note
 * twice. A click with no preceding pointer gesture (assistive tech, a
 * programmatic `.click()`, or a browser that only synthesises clicks) plays a
 * short tap instead.
 */
export function usePointerNotes(
  onNoteOn: (note: number) => void,
  onNoteOff: (note: number) => void,
): PointerNoteHandlers {
  const activePointers = useRef(new Map<number, number>());
  const suppressedClicks = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const onNoteOnRef = useRef(onNoteOn);
  onNoteOnRef.current = onNoteOn;
  const onNoteOffRef = useRef(onNoteOff);
  onNoteOffRef.current = onNoteOff;

  const clearSuppressedClick = (note: number) => {
    const timer = suppressedClicks.current.get(note);
    if (timer === undefined) return;
    clearTimeout(timer);
    suppressedClicks.current.delete(note);
  };

  const suppressNextClick = (note: number) => {
    clearSuppressedClick(note);
    const timer = setTimeout(() => {
      if (suppressedClicks.current.get(note) === timer) suppressedClicks.current.delete(note);
    }, 0);
    suppressedClicks.current.set(note, timer);
  };

  const releaseAll = () => {
    const held = [...activePointers.current.values()];
    activePointers.current.clear();
    for (const note of held) onNoteOffRef.current(note);
  };

  // Pointer-held keys never see pointerup once unmounted; release them so the
  // app-level live state does not keep a phantom held note.
  useEffect(
    () => () => {
      releaseAll();
      for (const timer of suppressedClicks.current.values()) clearTimeout(timer);
      suppressedClicks.current.clear();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const releasePointer = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const note = activePointers.current.get(event.pointerId);
    if (note === undefined) return;
    activePointers.current.delete(event.pointerId);
    onNoteOffRef.current(note);
    suppressNextClick(note);
  };

  return {
    onPointerDown(event, note) {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      event.preventDefault();
      activePointers.current.set(event.pointerId, note);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture is a nicety for drag release; tapping still works without it.
      }
      onNoteOnRef.current(note);
    },
    onPointerUp: releasePointer,
    onPointerCancel: releasePointer,
    onLostPointerCapture: releasePointer,
    onClick(_event, note) {
      const timer = suppressedClicks.current.get(note);
      if (timer !== undefined) {
        clearTimeout(timer);
        suppressedClicks.current.delete(note);
        return;
      }
      onNoteOnRef.current(note);
      onNoteOffRef.current(note);
    },
    releaseAll,
  };
}
