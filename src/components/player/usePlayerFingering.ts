import { useMemo } from 'react';
import type { Exercise } from '../../music/exercises';
import { needsFingerHints, suggestFingers } from '../../music/fingering';
import { fingeringStore, getFingerOverrides } from '../../state/fingering';
import { useStore } from '../../state/store';

/** Finger-override state and model-generated suggestions for the visible score. */
export function usePlayerFingering(
  exercise: Exercise,
  showFingerHints: boolean,
  reading: boolean,
) {
  const fingeringState = useStore(fingeringStore);
  const fingerOverrides = useMemo(
    () => getFingerOverrides(fingeringState, exercise.id),
    [fingeringState, exercise.id],
  );
  const hasFingerOverrides = Object.keys(fingerOverrides).length > 0;
  const needsHints = useMemo(() => needsFingerHints(exercise), [exercise]);
  const fingerHints = useMemo(
    () =>
      showFingerHints && !reading && (needsHints || hasFingerOverrides)
        ? suggestFingers(exercise, fingerOverrides)
        : null,
    [exercise, fingerOverrides, hasFingerOverrides, needsHints, reading, showFingerHints],
  );
  return { fingerOverrides, hasFingerOverrides, needsHints, fingerHints };
}
