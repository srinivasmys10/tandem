import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

interface PlayableKeyboardOptions {
  /** Notes in ascending order. */
  notes: readonly number[];
  onNoteOn(note: number): void;
  onNoteOff(note: number): void;
}

/**
 * Keyboard support for on-screen piano keys: a single roving tab stop, arrow
 * keys to move between keys (Home/End jump to the ends), and Space/Enter to
 * hold and release the focused note.
 */
export function usePlayableKeyboard({ notes, onNoteOn, onNoteOff }: PlayableKeyboardOptions) {
  const initial =
    notes.includes(60) ? 60 : (notes[Math.floor(notes.length / 2)] ?? 60);
  const [focusedNote, setFocusedNote] = useState<number>(initial);
  const heldRef = useRef(new Set<number>());
  const elements = useRef(new Map<number, HTMLButtonElement>());
  const onNoteOnRef = useRef(onNoteOn);
  onNoteOnRef.current = onNoteOn;
  const onNoteOffRef = useRef(onNoteOff);
  onNoteOffRef.current = onNoteOff;

  const tabNote = notes.includes(focusedNote) ? focusedNote : (notes[0] ?? focusedNote);

  const focusNote = useCallback((note: number) => {
    setFocusedNote(note);
    const element = elements.current.get(note);
    if (element) element.focus();
  }, []);

  const release = useCallback((note: number) => {
    if (!heldRef.current.delete(note)) return;
    onNoteOffRef.current(note);
  }, []);

  /** Releases every key held via Space/Enter (used on unmount and range changes). */
  const releaseAll = useCallback(() => {
    for (const note of heldRef.current) {
      onNoteOffRef.current(note);
    }
    heldRef.current.clear();
  }, []);

  // Release held keys when the keyboard unmounts, so app-level live state
  // does not keep a note pressed after its key is gone.
  useEffect(() => () => releaseAll(), [releaseAll]);

  // The playable range can change (octave switch, layout toggle, new exercise
  // geometry) while a key is held; its button then disappears without a keyup.
  const notesRef = useRef(notes);
  useEffect(() => {
    if (notesRef.current === notes) return;
    notesRef.current = notes;
    releaseAll();
  }, [notes, releaseAll]);

  const setKeyRef = useCallback(
    (note: number) => (element: HTMLButtonElement | null) => {
      if (element) elements.current.set(note, element);
      else elements.current.delete(note);
    },
    [],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, note: number) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const index = notes.indexOf(note);
      if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') {
        event.preventDefault();
        const next = notes[Math.max(0, index - 1)];
        if (next !== undefined) focusNote(next);
        return;
      }
      if (event.key === 'ArrowRight' || event.key === 'ArrowUp') {
        event.preventDefault();
        const next = notes[Math.min(notes.length - 1, index + 1)];
        if (next !== undefined) focusNote(next);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        if (notes.length > 0) focusNote(notes[0]);
        return;
      }
      if (event.key === 'End') {
        event.preventDefault();
        if (notes.length > 0) focusNote(notes[notes.length - 1]);
        return;
      }
      if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
        event.preventDefault();
        if (event.repeat || heldRef.current.has(note)) return;
        heldRef.current.add(note);
        onNoteOnRef.current(note);
      }
    },
    [focusNote, notes],
  );

  const handleKeyUp = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, note: number) => {
      if (event.key === ' ' || event.key === 'Spacebar' || event.key === 'Enter') {
        event.preventDefault();
        release(note);
      }
    },
    [release],
  );

  const handleFocus = useCallback((note: number) => {
    setFocusedNote(note);
  }, []);

  const handleBlur = useCallback(
    (note: number) => {
      release(note);
    },
    [release],
  );

  const tabIndexFor = useCallback((note: number) => (note === tabNote ? 0 : -1), [tabNote]);

  return { setKeyRef, tabIndexFor, handleKeyDown, handleKeyUp, handleFocus, handleBlur, releaseAll };
}
