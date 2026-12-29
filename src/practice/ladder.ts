import { MAX_TEMPO_SCALE, TEMPO_STEP, MIN_TEMPO_SCALE } from '../music/exercises';

/**
 * Tempo ladder: after a clean run, nudge the tempo one 5% step faster until
 * 100%. Pure so the player, result slip and tests share the same rule.
 */
export function nextLadderTempo(scale: number): number | null {
  const stepped = Math.round(scale * 100) / 100 + TEMPO_STEP;
  const clamped = Math.min(MAX_TEMPO_SCALE, Math.max(MIN_TEMPO_SCALE, stepped));
  const rounded = Math.round(clamped * 100) / 100;
  if (rounded <= Math.round(scale * 100) / 100 + 1e-9) return null;
  return rounded;
}
