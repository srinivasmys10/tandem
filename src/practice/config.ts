import { MAX_TEMPO_SCALE, MIN_TEMPO_SCALE, type Exercise } from '../music/exercises';
import { clampNumber } from './scoring';
import type { PracticeConfig, PracticeMode } from './types';

/** Normalise a bar range against the exercise, ordering reversed ranges. */
export function clampPracticeBars(
  exercise: Exercise,
  fromBar: number,
  toBar: number,
): { fromBar: number; toBar: number } {
  const last = Math.max(0, exercise.barCount - 1);
  const a = clampNumber(Math.round(fromBar), 0, last);
  const b = clampNumber(Math.round(toBar), 0, last);
  return a <= b ? { fromBar: a, toBar: b } : { fromBar: b, toBar: a };
}

/**
 * Apply the rules that keep a practice config coherent: reading always runs
 * as a single timed pass over the full piece, step mode never loops, and
 * accompaniment is only for one-hand practice outside reading.
 */
export function sanitizePracticeConfig(exercise: Exercise, config: PracticeConfig): PracticeConfig {
  const reading = config.reading === true;
  const mode: PracticeMode = reading ? 'timed' : config.mode;
  const lastBar = Math.max(0, exercise.barCount - 1);
  const { fromBar, toBar } = reading
    ? { fromBar: 0, toBar: lastBar }
    : clampPracticeBars(exercise, config.fromBar, config.toBar);
  return {
    ...config,
    mode,
    reading,
    loop: reading || mode === 'step' ? false : config.loop,
    accompany: reading ? false : config.accompany === true && config.hands !== 'both',
    rhythmTap: reading && config.rhythmTap === true,
    fromBar,
    toBar,
    tempoScale: clampNumber(
      Math.round(config.tempoScale * 100) / 100,
      MIN_TEMPO_SCALE,
      MAX_TEMPO_SCALE,
    ),
  };
}
