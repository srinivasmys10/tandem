import type { TieKind } from '../engraving';
import type { KeySignature } from '../keySignature';
import type { RawImportNote, RawImportPart, RawImportRest } from './model';
import {
  attr,
  childrenNamed,
  elementChildren,
  firstChildNamed,
  firstDescendant,
  localName,
  textOf,
} from './musicxmlDom';
import {
  SEMITONES,
  hasNavigationJump,
  parseKey,
  parseTimeSignature,
  soundHasJump,
  tempoFromDirection,
} from './musicxmlKeys';
import {
  MAX_MUSICXML_MEASURES,
  MAX_MUSICXML_NOTES,
  MUSICXML_COMPLEXITY_MESSAGE,
  MUSICXML_NOTE_LIMIT_MESSAGE,
  checkImportDeadline,
  type ImportParseOptions,
} from './limits';

export interface MusicXmlBudget {
  notes: number;
  measures: number;
}

export interface PartParseResult {
  part: RawImportPart;
  key?: string;
  keySignature?: KeySignature;
  timeSignature?: [number, number];
  tempo?: number;
  warnings: string[];
}

export function parsePart(
  partEl: Element,
  fallbackId: string,
  name: string,
  budget: MusicXmlBudget = { notes: 0, measures: 0 },
  options?: ImportParseOptions,
): PartParseResult {
  const id = attr(partEl, 'id') || fallbackId;
  const notes: RawImportNote[] = [];
  const rests: RawImportRest[] = [];
  const warnings: string[] = [];

  let divisions = 1;
  // First explicit signatures are the score-wide preview metadata; the
  // "current" values keep tracking changes so later bars are measured right.
  let initialKey: string | undefined;
  let initialKeySignature: KeySignature | undefined;
  let initialTime: [number, number] | undefined;
  let currentKey: string | undefined;
  let currentKeySignature: KeySignature | undefined;
  let currentTime: [number, number] = [4, 4];
  let currentTempo: number | undefined;
  let declaredStaves = 1;
  let maxStaff = 1;
  let measureStart = 0;
  let irregularBars = 0;
  let roundedMicrotones = 0;
  let repeatMeasures = 0;
  let endingMeasures = 0;
  let hasNavigation = false;
  let timeChanged = false;
  let keyChanged = false;
  let sawTime = false;
  let sawKey = false;

  const measures = childrenNamed(partEl, 'measure');
  budget.measures += measures.length;
  if (budget.measures > MAX_MUSICXML_MEASURES) throw new Error(MUSICXML_COMPLEXITY_MESSAGE);

  for (let measureIndex = 0; measureIndex < measures.length; measureIndex += 1) {
    checkImportDeadline(options);
    const measure = measures[measureIndex];
    if (firstDescendant(measure, 'repeat')) repeatMeasures += 1;
    if (firstDescendant(measure, 'ending')) endingMeasures += 1;
    if (firstDescendant(measure, 'segno') || firstDescendant(measure, 'coda')) hasNavigation = true;
    let cursor = 0;
    let measureEnd = 0;
    const lastOnset = new Map<string, number>();

    for (const child of elementChildren(measure)) {
      checkImportDeadline(options);
      const tag = localName(child);

      if (tag === 'attributes') {
        const divisionsText = textOf(firstChildNamed(child, 'divisions'));
        if (divisionsText !== '') {
          const value = Number(divisionsText);
          if (Number.isFinite(value) && value > 0) divisions = value;
        }
        const stavesText = textOf(firstChildNamed(child, 'staves'));
        if (stavesText !== '') {
          const value = Number.parseInt(stavesText, 10);
          if (Number.isInteger(value) && value > 0) declaredStaves = Math.max(declaredStaves, value);
        }
        const key = parseKey(firstChildNamed(child, 'key'));
        if (key) {
          if (!sawKey) {
            sawKey = true;
            initialKey = key.key;
            initialKeySignature = key.signature;
          } else if (
            key.key !== currentKey ||
            key.signature.fifths !== currentKeySignature?.fifths ||
            key.signature.mode !== currentKeySignature?.mode
          ) {
            keyChanged = true;
          }
          currentKey = key.key;
          currentKeySignature = key.signature;
        }
        const time = parseTimeSignature(firstChildNamed(child, 'time'));
        if (time) {
          if (!sawTime) {
            sawTime = true;
            initialTime = time;
          } else if (time[0] !== currentTime[0] || time[1] !== currentTime[1]) {
            timeChanged = true;
          }
          currentTime = time;
        }
        continue;
      }

      if (tag === 'direction') {
        const tempo = tempoFromDirection(child);
        if (tempo !== undefined && currentTempo === undefined) currentTempo = tempo;
        const words = firstDescendant(child, 'words');
        if (words && hasNavigationJump(textOf(words))) hasNavigation = true;
        const sound = firstDescendant(child, 'sound');
        if (sound && soundHasJump(sound)) hasNavigation = true;
        continue;
      }

      if (tag === 'sound') {
        const tempo = Number.parseFloat(attr(child, 'tempo'));
        if (Number.isFinite(tempo) && tempo > 0 && currentTempo === undefined) currentTempo = tempo;
        if (soundHasJump(child)) hasNavigation = true;
        continue;
      }

      if (tag === 'backup' || tag === 'forward') {
        const durationText = textOf(firstChildNamed(child, 'duration'));
        const value = Number(durationText);
        const beats = Number.isFinite(value) && value > 0 ? value / divisions : 0;
        if (tag === 'backup') cursor = Math.max(0, cursor - beats);
        else {
          cursor += beats;
          measureEnd = Math.max(measureEnd, cursor);
        }
        continue;
      }

      if (tag !== 'note') continue;

      if (firstChildNamed(child, 'grace') || firstChildNamed(child, 'cue')) continue;

      const durationEl = firstChildNamed(child, 'duration');
      const durationRaw = Number(textOf(durationEl));
      const durationBeats = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw / divisions : 0;
      const staffText = textOf(firstChildNamed(child, 'staff'));
      const staffRaw = Number.parseInt(staffText, 10);
      const staff = Number.isInteger(staffRaw) && staffRaw > 0 ? staffRaw : 1;
      maxStaff = Math.max(maxStaff, staff);
      const voice = textOf(firstChildNamed(child, 'voice')) || '1';
      const onsetKey = `${staff}:${voice}`;
      const isChord = firstChildNamed(child, 'chord') !== undefined;
      const isRest = firstChildNamed(child, 'rest') !== undefined;

      if (isRest) {
        if (!isChord && durationBeats > 0) {
          rests.push({
            beat: measureStart + cursor,
            duration: durationBeats,
            staff,
          });
          cursor += durationBeats;
          measureEnd = Math.max(measureEnd, cursor);
        }
        continue;
      }

      let onset: number;
      if (isChord) {
        onset = lastOnset.get(onsetKey) ?? cursor;
      } else {
        onset = cursor;
        lastOnset.set(onsetKey, onset);
        cursor += durationBeats;
        measureEnd = Math.max(measureEnd, cursor);
      }

      if (durationBeats <= 0) continue;

      const pitchEl = firstChildNamed(child, 'pitch');
      if (!pitchEl) continue; // unpitched / percussion
      const step = textOf(firstChildNamed(pitchEl, 'step')).toUpperCase();
      const semitone = SEMITONES[step];
      if (semitone === undefined) continue;
      const alterText = textOf(firstChildNamed(pitchEl, 'alter'));
      const alter = alterText === '' ? 0 : Number(alterText);
      const octave = Number.parseInt(textOf(firstChildNamed(pitchEl, 'octave')), 10);
      if (!Number.isFinite(alter) || !Number.isInteger(octave)) continue;
      // Piano keys are semitones; round rare microtonal (fractional) alters so
      // the resulting MIDI number always maps to a real key.
      if (!Number.isInteger(alter)) roundedMicrotones += 1;
      const semitoneAlter = Math.round(alter);
      const midi = 12 * (octave + 1) + semitone + semitoneAlter;
      if (!Number.isFinite(midi)) continue;

      const tieTypes = new Set<string>();
      for (const tie of childrenNamed(child, 'tie')) {
        const type = attr(tie, 'type');
        if (type) tieTypes.add(type);
      }
      for (const notations of childrenNamed(child, 'notations')) {
        for (const tied of childrenNamed(notations, 'tied')) {
          const type = attr(tied, 'type');
          if (type) tieTypes.add(type);
        }
      }

      let tie: TieKind | undefined;
      if (tieTypes.has('stop')) tie = tieTypes.has('start') ? 'continue' : 'stop';
      else if (tieTypes.has('start')) tie = 'start';

      // Printed fingering (<notations><technical><fingering>).
      let finger: number | undefined;
      for (const notations of childrenNamed(child, 'notations')) {
        for (const technical of childrenNamed(notations, 'technical')) {
          for (const fingering of childrenNamed(technical, 'fingering')) {
            const value = Number.parseInt(textOf(fingering), 10);
            if (Number.isInteger(value) && value >= 1 && value <= 5) {
              finger = value;
              break;
            }
          }
          if (finger !== undefined) break;
        }
        if (finger !== undefined) break;
      }

      const letterIndex = 'CDEFGAB'.indexOf(step);
      const rawNote: RawImportNote = {
        midi,
        beat: measureStart + onset,
        duration: durationBeats,
        staff,
        ...(letterIndex >= 0 && (semitoneAlter === -1 || semitoneAlter === 0 || semitoneAlter === 1)
          ? { letter: letterIndex, accidental: semitoneAlter as -1 | 0 | 1, octave }
          : {}),
        ...(tie !== undefined ? { tie } : {}),
        ...(finger !== undefined ? { finger } : {}),
      };
      budget.notes += 1;
      if (budget.notes > MAX_MUSICXML_NOTES) throw new Error(MUSICXML_NOTE_LIMIT_MESSAGE);
      notes.push(rawNote);
    }

    const barBeats = (currentTime[0] * 4) / currentTime[1];
    const actualLength = measureEnd > 1e-6 ? measureEnd : barBeats;
    const isPickup = measureIndex === 0 && actualLength < barBeats - 1e-4;
    if (!isPickup && Math.abs(actualLength - barBeats) > 1e-4) irregularBars += 1;
    measureStart += actualLength;
  }

  if (irregularBars > 0) {
    warnings.push(
      `${irregularBars} ${irregularBars === 1 ? 'bar doesn’t' : 'bars don’t'} add up to the time signature (irregular bars).`,
    );
  }
  if (roundedMicrotones > 0) {
    warnings.push(
      `${roundedMicrotones} microtonal ${roundedMicrotones === 1 ? 'note was' : 'notes were'} rounded to the nearest semitone.`,
    );
  }
  if (repeatMeasures > 0) {
    warnings.push(
      'This score uses repeat signs; repeats aren’t expanded, so each written bar is played once.',
    );
  }
  if (endingMeasures > 0) {
    warnings.push(
      'This score uses alternate endings; they aren’t expanded, so every written ending is played once.',
    );
  }
  if (hasNavigation) {
    warnings.push(
      'This score uses D.C., D.S., coda or similar jumps; jumps aren’t expanded, so the bars are played in written order.',
    );
  }
  if (timeChanged) warnings.push('The score changes time signature; the preview uses one time signature.');
  if (keyChanged) warnings.push('The score changes key signature; the preview uses the first key.');

  return {
    part: {
      id,
      name: name || id,
      notes,
      ...(rests.length > 0 ? { rests } : {}),
      staffCount: Math.max(declaredStaves, maxStaff, 1),
    },
    key: initialKey,
    ...(initialKeySignature !== undefined ? { keySignature: initialKeySignature } : {}),
    timeSignature: initialTime,
    tempo: currentTempo,
    warnings,
  };
}
