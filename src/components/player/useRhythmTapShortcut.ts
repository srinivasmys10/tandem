import { useEffect } from 'react';
import type { ExerciseEngine } from '../../practice/engine';

/**
 * Rhythm-tap reading drills: Space taps the current group. Captured before the
 * global shortcut handler so it never starts or stops the run.
 */
export function useRhythmTapShortcut(
  active: boolean,
  engineRef: { readonly current: ExerciseEngine | null },
): void {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' && event.key !== ' ') return;
      const engine = engineRef.current;
      const snap = engine?.getSnapshot();
      const accepting =
        snap &&
        (snap.phase === 'playing' ||
          snap.phase === 'countin' ||
          (snap.phase === 'settle' && snap.pass > 1));
      if (!engine || !accepting) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) engine.tap();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [active, engineRef]);
}
