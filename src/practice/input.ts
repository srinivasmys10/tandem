/**
 * One place where played notes (MIDI or the on-screen practice keys) are fed
 * to whichever exercise player is on screen. App forwards MIDI note-ons here;
 * there is at most one active player at a time.
 */

type NoteListener = (midi: number, at?: number) => void;

const listeners = new Set<NoteListener>();

export const practiceInput = {
  subscribe(listener: NoteListener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  emit(midi: number, at?: number): void {
    for (const listener of Array.from(listeners)) listener(midi, at);
  },
};
