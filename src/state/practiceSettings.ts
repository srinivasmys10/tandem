import type { PracticeMode } from '../practice/engine';
import {
  LIBRARY,
  MAX_TEMPO_SCALE,
  MIN_TEMPO_SCALE,
  READING_EXERCISES,
  TEMPO_STEP,
  clampBarRange,
  getExercise,
  type Exercise,
  type HandFilter,
} from '../music/exercises';
import { isGoalId, type GoalId, type PracticeStrand } from '../music/strands';
import { createPersistentStore } from './store';

export const PRACTICE_SETTINGS_KEY = 'tandem.practice.v1';

export interface PracticeSettings {
  exerciseId: string;
  /** Active Practice strand: pieces or reading drills. */
  strand: PracticeStrand;
  /** Light preference used to suggest where to start; never restricts practice. */
  goal: GoalId | null;
  mode: PracticeMode;
  hands: HandFilter;
  /** Tempo as a fraction of the exercise's tempo, 0.4 – 1.0 in 0.05 steps. */
  tempoScale: number;
  loop: boolean;
  /** Loop range in 0-based bars, inclusive. Ignored unless loop is on. */
  fromBar: number;
  toBar: number;
  /** Clicks during timed play; the count-in always clicks. */
  click: boolean;
  /** Tandem plays the other hand when practising one hand. */
  accompany: boolean;
  /** Show the on-screen practice keyboard. */
  keyboard: boolean;
  /** Show the falling-note lane. */
  falling: boolean;
  /** Suggest fingers for notes that have no printed fingering. */
  fingerHints: boolean;
  /** Automatically bump the tempo 5% after a clean run (pieces only). */
  tempoLadder: boolean;
  /** Playback volume for Tandem's accompaniment and step-through cue, 0–1. */
  accompanyVolume: number;
  /** Print note names beside noteheads on the practice sheet. */
  noteNames: boolean;
  /** Rhythm-tap reading drills: any key press hits the current rhythm group. */
  readingTap: boolean;
}

export const DEFAULT_PRACTICE_SETTINGS: PracticeSettings = {
  exerciseId: LIBRARY[0].id,
  strand: 'pieces',
  goal: null,
  mode: 'wait',
  hands: 'both',
  tempoScale: 0.6,
  loop: false,
  fromBar: 0,
  toBar: LIBRARY[0].barCount - 1,
  click: true,
  accompany: false,
  keyboard: true,
  falling: true,
  fingerHints: true,
  tempoLadder: false,
  accompanyVolume: 0.75,
  noteNames: false,
  readingTap: false,
};

function isMode(value: unknown): value is PracticeMode {
  return value === 'wait' || value === 'timed' || value === 'step';
}

function isHands(value: unknown): value is HandFilter {
  return value === 'both' || value === 'left' || value === 'right';
}

export function clampVolume(volume: number): number {
  return Math.round(Math.min(1, Math.max(0, volume)) * 100) / 100;
}

export function snapTempo(tempo: number): number {
  const stepped = Math.round(tempo / TEMPO_STEP) * TEMPO_STEP;
  const clamped = Math.min(MAX_TEMPO_SCALE, Math.max(MIN_TEMPO_SCALE, stepped));
  return Math.round(clamped * 100) / 100;
}

/** Keeps the loop bar range inside the selected exercise. */
export function clampSettingsToExercise(settings: PracticeSettings): PracticeSettings {
  const exercise = getExercise(settings.exerciseId);
  if (!exercise) return settings;
  const { fromBar, toBar } = clampBarRange(exercise, settings.fromBar, settings.toBar);
  if (fromBar === settings.fromBar && toBar === settings.toBar) return settings;
  return { ...settings, fromBar, toBar };
}

export interface NormalizePracticeSettingsOptions {
  /** Overrides the exercise lookup so the normaliser can be used alone. */
  resolveExercise?: (exerciseId: string) => Exercise | undefined;
}

function fallbackExercise(strand: unknown): Exercise {
  if (strand === 'reading') return READING_EXERCISES[0] ?? LIBRARY[0];
  return LIBRARY[0];
}

export function normalizePracticeSettings(
  raw: unknown,
  options: NormalizePracticeSettingsOptions = {},
): PracticeSettings | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const resolves = options.resolveExercise ?? getExercise;
  const requested =
    typeof record.exerciseId === 'string' ? resolves(record.exerciseId) : undefined;
  // A deleted import (or missing exercise) falls back to the first piece in
  // the same strand, preserving tempo, goal, mode and every other preference.
  const exercise = requested ?? fallbackExercise(record.strand);
  const tempoScale =
    typeof record.tempoScale === 'number' && Number.isFinite(record.tempoScale)
      ? snapTempo(record.tempoScale)
      : DEFAULT_PRACTICE_SETTINGS.tempoScale;
  const { fromBar, toBar } = clampBarRange(
    exercise,
    typeof record.fromBar === 'number' ? record.fromBar : 0,
    typeof record.toBar === 'number' ? record.toBar : exercise.barCount - 1,
  );
  const settings: PracticeSettings = {
    exerciseId: exercise.id,
    strand: exercise.track === 'reading' ? 'reading' : 'pieces',
    goal: isGoalId(record.goal) ? record.goal : null,
    mode: isMode(record.mode) ? record.mode : DEFAULT_PRACTICE_SETTINGS.mode,
    hands: isHands(record.hands) ? record.hands : DEFAULT_PRACTICE_SETTINGS.hands,
    tempoScale,
    loop: typeof record.loop === 'boolean' ? record.loop : false,
    fromBar,
    toBar,
    click: typeof record.click === 'boolean' ? record.click : true,
    accompany: typeof record.accompany === 'boolean' ? record.accompany : false,
    keyboard: typeof record.keyboard === 'boolean' ? record.keyboard : true,
    falling: typeof record.falling === 'boolean' ? record.falling : true,
    fingerHints: typeof record.fingerHints === 'boolean' ? record.fingerHints : true,
    tempoLadder: typeof record.tempoLadder === 'boolean' ? record.tempoLadder : false,
    accompanyVolume:
      typeof record.accompanyVolume === 'number' && Number.isFinite(record.accompanyVolume)
        ? clampVolume(record.accompanyVolume)
        : DEFAULT_PRACTICE_SETTINGS.accompanyVolume,
    noteNames: typeof record.noteNames === 'boolean' ? record.noteNames : false,
    readingTap: typeof record.readingTap === 'boolean' ? record.readingTap : false,
  };
  return settings;
}

function parseStoredPracticeSettings(raw: unknown): PracticeSettings | null {
  return normalizePracticeSettings(raw);
}

export const practiceSettingsStore = createPersistentStore<PracticeSettings>(
  PRACTICE_SETTINGS_KEY,
  DEFAULT_PRACTICE_SETTINGS,
  parseStoredPracticeSettings,
  { version: 1 },
);

export function updatePracticeSettings(patch: Partial<PracticeSettings>): void {
  practiceSettingsStore.set((previous) => {
    const merged = { ...previous, ...patch };
    const requested = getExercise(merged.exerciseId);
    const target = requested ?? fallbackExercise(merged.strand ?? previous.strand);
    const next: PracticeSettings = {
      ...merged,
      exerciseId: target.id,
      tempoScale: snapTempo(merged.tempoScale),
      accompanyVolume: clampVolume(merged.accompanyVolume),
      mode: isMode(merged.mode) ? merged.mode : previous.mode,
      hands: isHands(merged.hands) ? merged.hands : previous.hands,
      strand: target.track === 'reading' ? 'reading' : 'pieces',
      goal: merged.goal === null || isGoalId(merged.goal) ? merged.goal : previous.goal,
    };
    return clampSettingsToExercise(next);
  });
}

/** Next hand filter in the shortcut cycle: both → left → right → both. */
export function nextHands(current: HandFilter): HandFilter {
  if (current === 'both') return 'left';
  if (current === 'left') return 'right';
  return 'both';
}

export function handFilterLabel(filter: HandFilter): string {
  return filter === 'both' ? 'Both hands' : filter === 'left' ? 'Left hand' : 'Right hand';
}
