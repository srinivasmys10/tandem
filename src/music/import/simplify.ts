import type {
  ImportedHand,
  ParsedScore,
  RawImportNote,
  SimplifiedNote,
  SimplifiedRest,
  SimplifiedScore,
  SimplifyOptions,
} from './model';
import { barBeatsFor, partForIndex, partUsesStaves } from './model';

export const LOWEST_KEY = 21; // A0
export const HIGHEST_KEY = 108; // C8
export const SPLIT_GRID = 4; // 0.25-beat (sixteenth-note) grid

interface QuantizedNote extends SimplifiedNote {
  order: number;
}

function quantizeToGrid(value: number): number {
  return Math.round(value * SPLIT_GRID) / SPLIT_GRID;
}

function handForNote(
  note: RawImportNote,
  usesStaves: boolean,
  splitMidi: number,
): ImportedHand {
  if (usesStaves) return (note.staff ?? 1) >= 2 ? 'left' : 'right';
  return note.midi < splitMidi ? 'left' : 'right';
}

/**
 * Turns a raw parsed part into a practise-size, lightly simplified excerpt:
 * - slices to the chosen bar range (using the preview's time signature),
 * - assigns hands from staves or a pitch split,
 * - drops notes outside A0–C8,
 * - quantises onsets and lengths to a 0.25-beat grid,
 * - keeps the highest N notes per hand at each onset,
 * - removes duplicate same-pitch notes and cross-hand conflicts.
 */
export function simplifyScore(parsed: ParsedScore, options: SimplifyOptions): SimplifiedScore {
  const part = partForIndex(parsed, options.partIndex);
  if (part.notes.length === 0) {
    throw new Error('That part doesn’t contain any playable notes.');
  }

  const barBeats = barBeatsFor(options.timeSignature);
  if (!(barBeats > 0)) throw new Error('The time signature must have a positive length.');
  const fromBar = Math.max(0, Math.round(options.fromBar));
  const toBar = Math.max(fromBar, Math.round(options.toBar));
  const fromBeat = fromBar * barBeats;
  const toBeat = (toBar + 1) * barBeats;
  const excerptBeats = toBeat - fromBeat;
  const excerptBars = toBar - fromBar + 1;
  const usesStaves = partUsesStaves(part);
  const maxPerHand = Math.max(1, Math.min(4, Math.round(options.maxNotesPerHand)));

  let quantizedCount = 0;
  let rangeDropped = 0;
  let duplicateDropped = 0;
  const candidates: QuantizedNote[] = [];

  for (let index = 0; index < part.notes.length; index += 1) {
    const note = part.notes[index];
    if (note.beat < fromBeat - 1e-6 || note.beat >= toBeat - 1e-6) continue;

    if (note.midi < LOWEST_KEY || note.midi > HIGHEST_KEY) {
      rangeDropped += 1;
      continue;
    }

    const quantizedBeat = quantizeToGrid(note.beat);
    const quantizedDuration = Math.max(0.25, quantizeToGrid(note.duration));
    const wasQuantized =
      Math.abs(quantizedBeat - note.beat) > 1e-6 ||
      Math.abs(quantizedDuration - note.duration) > 1e-6;
    if (wasQuantized) quantizedCount += 1;

    if (quantizedBeat < fromBeat - 1e-6 || quantizedBeat >= toBeat - 1e-6) {
      // Rounded across the excerpt edge; drop it rather than move a bar.
      duplicateDropped += 1;
      continue;
    }
    const localBeat = Math.max(0, Math.round((quantizedBeat - fromBeat) * SPLIT_GRID) / SPLIT_GRID);
    const remaining = excerptBeats - localBeat;
    if (remaining <= 0) {
      duplicateDropped += 1;
      continue;
    }
    const duration = Math.max(
      0.25,
      Math.min(Math.round(quantizedDuration * SPLIT_GRID) / SPLIT_GRID, remaining),
    );

    const hand = handForNote(note, usesStaves, options.splitMidi);
    const spelling =
      note.letter !== undefined && note.accidental !== undefined && note.octave !== undefined
        ? { letter: note.letter, accidental: note.accidental, octave: note.octave }
        : {};
    candidates.push({
      hand,
      midi: note.midi,
      beat: localBeat,
      duration,
      ...spelling,
      ...(note.tie !== undefined ? { tie: note.tie } : {}),
      ...(note.finger !== undefined ? { finger: note.finger } : {}),
      order: index,
    });
  }

  if (candidates.length === 0) {
    throw new Error('No playable notes fall inside that bar range.');
  }

  // Keep the highest N notes per hand at each onset.
  const byHandBeat = new Map<string, QuantizedNote[]>();
  for (const note of candidates) {
    const key = `${note.hand}:${note.beat}`;
    const bucket = byHandBeat.get(key);
    if (bucket) bucket.push(note);
    else byHandBeat.set(key, [note]);
  }

  let chordDropped = 0;
  const thinned: QuantizedNote[] = [];
  for (const bucket of byHandBeat.values()) {
    bucket.sort((a, b) => b.midi - a.midi || a.order - b.order);
    for (let i = 0; i < bucket.length; i += 1) {
      if (i < maxPerHand) thinned.push(bucket[i]);
      else chordDropped += 1;
    }
  }

  // Drop exact duplicate same-hand notes, keeping the longer one.
  const byHandPitchBeat = new Map<string, QuantizedNote>();
  for (const note of thinned) {
    const key = `${note.hand}:${note.midi}:${note.beat}`;
    const existing = byHandPitchBeat.get(key);
    if (!existing) {
      byHandPitchBeat.set(key, note);
    } else {
      duplicateDropped += 1;
      if (note.duration > existing.duration) byHandPitchBeat.set(key, note);
    }
  }

  // Drop same-pitch same-onset conflicts between hands (right hand wins).
  const byPitchBeat = new Map<string, QuantizedNote[]>();
  for (const note of byHandPitchBeat.values()) {
    const key = `${note.midi}:${note.beat}`;
    const bucket = byPitchBeat.get(key);
    if (bucket) bucket.push(note);
    else byPitchBeat.set(key, [note]);
  }
  let conflictDropped = 0;
  const kept: SimplifiedNote[] = [];
  const plain = (note: QuantizedNote): SimplifiedNote => ({
    hand: note.hand,
    midi: note.midi,
    beat: note.beat,
    duration: note.duration,
    ...(note.letter !== undefined && note.accidental !== undefined && note.octave !== undefined
      ? { letter: note.letter, accidental: note.accidental, octave: note.octave }
      : {}),
    ...(note.tie !== undefined ? { tie: note.tie } : {}),
    ...(note.finger !== undefined ? { finger: note.finger } : {}),
  });
  for (const bucket of byPitchBeat.values()) {
    if (bucket.length === 1) {
      kept.push(plain(bucket[0]));
      continue;
    }
    bucket.sort((a, b) => {
      if (a.hand !== b.hand) return a.hand === 'right' ? -1 : 1;
      return b.duration - a.duration;
    });
    kept.push(plain(bucket[0]));
    conflictDropped += bucket.length - 1;
  }

  kept.sort((a, b) => a.beat - b.beat || (a.hand === b.hand ? 0 : a.hand === 'left' ? -1 : 1) || a.midi - b.midi);

  // Keep written rests inside the excerpt, mapped to hands the same way as notes.
  const restSeen = new Set<string>();
  const rests: SimplifiedRest[] = [];
  for (const rest of part.rests ?? []) {
    const start = Math.max(rest.beat, fromBeat);
    const end = Math.min(rest.beat + rest.duration, toBeat);
    if (end <= start + 1e-6) continue;
    let localBeat = quantizeToGrid(start - fromBeat);
    if (localBeat < 0) localBeat = 0;
    let localEnd = quantizeToGrid(end - fromBeat);
    if (localBeat >= excerptBeats - 1e-6) continue;
    if (localEnd > excerptBeats) localEnd = excerptBeats;
    const duration = Math.max(0.25, localEnd - localBeat);
    if (duration <= 0) continue;
    const hand: ImportedHand | 'both' = usesStaves
      ? (rest.staff ?? 1) >= 2
        ? 'left'
        : 'right'
      : 'both';
    const key = `${hand}:${localBeat}:${duration}`;
    if (restSeen.has(key)) continue;
    restSeen.add(key);
    rests.push({ hand, beat: localBeat, duration });
  }
  rests.sort((a, b) => a.beat - b.beat || (a.hand === b.hand ? 0 : a.hand === 'left' ? -1 : 1));

  const counts: Record<ImportedHand, number> = { left: 0, right: 0 };
  let min = 128;
  let max = 0;
  let maxEnd = 0;
  for (const note of kept) {
    counts[note.hand] += 1;
    min = Math.min(min, note.midi);
    max = Math.max(max, note.midi);
    maxEnd = Math.max(maxEnd, note.beat + note.duration);
  }
  for (const rest of rests) {
    maxEnd = Math.max(maxEnd, rest.beat + rest.duration);
  }
  const barCount = Math.max(1, Math.min(excerptBars, Math.ceil(maxEnd / barBeats - 1e-6)));

  const warnings = [...parsed.warnings];
  if (quantizedCount > 0) {
    warnings.push(
      `${quantizedCount} ${quantizedCount === 1 ? 'note was' : 'notes were'} nudged onto the nearest 0.25-beat grid.`,
    );
  }
  const droppedTotal = rangeDropped + chordDropped + conflictDropped + duplicateDropped;
  if (droppedTotal > 0) {
    const reasons: string[] = [];
    if (rangeDropped > 0) reasons.push('outside A0–C8');
    if (chordDropped > 0) reasons.push(`more than ${maxPerHand} at once in one hand`);
    if (conflictDropped > 0) reasons.push('the same pitch in both hands');
    if (duplicateDropped > 0) reasons.push('duplicate notes');
    warnings.push(
      `${droppedTotal} ${droppedTotal === 1 ? 'note was' : 'notes were'} dropped (${reasons.join(', ')}).`,
    );
  }

  return {
    notes: kept,
    rests,
    barCount,
    counts,
    range: kept.length > 0 ? { min, max } : null,
    warnings,
    partName: part.name,
    usesStaves,
    excerptBars,
  };
}

/** Convenience helper used by the preview to label the raw bar count. */
export function excerptLabel(fromBar: number, toBar: number): string {
  const bars = toBar - fromBar + 1;
  return `${bars} ${bars === 1 ? 'bar' : 'bars'}`;
}
