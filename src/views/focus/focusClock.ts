/** Tiny external clock so Focus timer ticks re-render only the clock readout. */
export interface FocusClock {
  getSnapshot(): number;
  subscribe(listener: () => void): () => void;
  tick(now: number): void;
}

export function createFocusClock(initial: number): FocusClock {
  let now = initial;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => now,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    tick(next) {
      if (next === now) return;
      now = next;
      for (const listener of listeners) listener();
    },
  };
}
