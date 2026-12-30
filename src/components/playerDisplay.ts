import { MAX_TEMPO_SCALE, MIN_TEMPO_SCALE } from '../music/exercises';
import type { EnginePhase, PassSummary, PracticeMode } from '../practice/engine';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function snapScale(value: number): number {
  return Math.round(clamp(value, MIN_TEMPO_SCALE, MAX_TEMPO_SCALE) * 100) / 100;
}

export function formatBpm(value: number): string {
  return Math.abs(value - Math.round(value)) < 0.05 ? String(Math.round(value)) : value.toFixed(1);
}

export function scoreText(value: number | null): string {
  return value === null ? '—' : `${value}%`;
}

export function passNote(pass: PassSummary): string {
  const parts = [`Overall ${pass.overall}%`];
  parts.push(`left ${pass.left === null ? 'not played' : `${pass.left}%`}`);
  parts.push(`right ${pass.right === null ? 'not played' : `${pass.right}%`}`);
  return parts.join(', ');
}

export interface PhaseLabelInput {
  paused: boolean;
  running: boolean;
  phase: EnginePhase;
  reading: boolean;
  mode: PracticeMode;
  activeGroup: number;
  groupCount: number;
  pass: number;
  countInBeat: number;
  countInBeats: number;
  lastPass: PassSummary | null;
  runClean: boolean | undefined;
}

export function phaseLabelFor(input: PhaseLabelInput): string {
  const {
    paused,
    running,
    phase,
    reading,
    mode,
    activeGroup,
    groupCount,
    pass,
    countInBeat,
    countInBeats,
    lastPass,
    runClean,
  } = input;
  if (paused && running) return 'Paused';
  if (phase === 'idle') {
    if (reading) return 'Ready to sight-read';
    if (mode === 'step') return 'Ready to step through';
    if (mode === 'wait') return 'Ready when you are';
    return 'Count-in, then off you go';
  }
  if (phase === 'countin') {
    return `Count-in · ${Math.min(countInBeats, Math.max(0, countInBeat) + 1)} of ${countInBeats}`;
  }
  if (phase === 'playing') {
    if (reading) return 'One-pass reading · keep with the beat';
    if (mode === 'step') return `Step ${Math.max(1, activeGroup + 1)} of ${groupCount} · use ← and →`;
    if (mode === 'wait') return `Pass ${pass} · play the highlighted keys`;
    return `Pass ${pass} · keep with the beat`;
  }
  if (phase === 'settle') {
    if (mode === 'wait') {
      return lastPass && pass > lastPass.pass ? 'Nice pass — here we go again' : 'Next…';
    }
    return 'Breathe — round again';
  }
  if (runClean) return reading ? 'Reading complete · clean' : 'Pass complete · clean';
  return reading ? 'Reading complete' : 'Pass complete';
}

export function startLabelFor(input: {
  running: boolean;
  reading: boolean;
  phase: EnginePhase;
  mode: PracticeMode;
}): string {
  if (input.running) return 'Stop';
  if (input.reading) return input.phase === 'complete' ? 'Read again' : 'Start reading';
  if (input.phase === 'complete') return 'Go again';
  if (input.mode === 'step') return 'Start step-through';
  return 'Start practising';
}

export function startAriaFor(input: {
  running: boolean;
  reading: boolean;
  phase: EnginePhase;
  mode: PracticeMode;
}): string {
  if (input.running) return 'Stop';
  if (input.reading) return input.phase === 'complete' ? 'Read the drill again' : 'Start reading run';
  if (input.phase === 'complete') return 'Play the exercise again';
  if (input.mode === 'step') return 'Start stepping through the notes';
  return 'Start practising';
}
