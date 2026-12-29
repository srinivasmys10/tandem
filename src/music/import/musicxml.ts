import type { TieKind } from '../engraving';
import type { KeySignature } from '../keySignature';
import type { ParsedScore, RawImportNote, RawImportPart, RawImportRest } from './model';

/** Anything with DOMParser's parseFromString shape (browser DOMParser or test shim). */
export interface XmlParser {
  parseFromString(source: string, mimeType: string): Document;
}

const SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const MAJOR_KEYS: Record<number, string> = {
  '-7': 'Cb major',
  '-6': 'Gb major',
  '-5': 'Db major',
  '-4': 'Ab major',
  '-3': 'Eb major',
  '-2': 'Bb major',
  '-1': 'F major',
  '0': 'C major',
  '1': 'G major',
  '2': 'D major',
  '3': 'A major',
  '4': 'E major',
  '5': 'B major',
  '6': 'F# major',
  '7': 'C# major',
};

const MINOR_KEYS: Record<number, string> = {
  '-7': 'Ab minor',
  '-6': 'Eb minor',
  '-5': 'Bb minor',
  '-4': 'F minor',
  '-3': 'C minor',
  '-2': 'G minor',
  '-1': 'D minor',
  '0': 'A minor',
  '1': 'E minor',
  '2': 'B minor',
  '3': 'F# minor',
  '4': 'C# minor',
  '5': 'G# minor',
  '6': 'D# minor',
  '7': 'A# minor',
};

export function keyFromFifths(fifths: number, minor: boolean): string {
  const clamped = Math.max(-7, Math.min(7, Math.round(fifths)));
  const table = minor ? MINOR_KEYS : MAJOR_KEYS;
  return table[clamped] ?? 'C major';
}

function localName(node: Node): string {
  const element = node as Element;
  const raw = element.localName || element.nodeName || '';
  const colon = raw.indexOf(':');
  return colon >= 0 ? raw.slice(colon + 1) : raw;
}

function elementChildren(node: Node): Element[] {
  const result: Element[] = [];
  const list = node.childNodes;
  for (let i = 0; i < list.length; i += 1) {
    const child = list.item(i);
    if (child && child.nodeType === 1) result.push(child as Element);
  }
  return result;
}

function childrenNamed(node: Node, name: string): Element[] {
  return elementChildren(node).filter((child) => localName(child) === name);
}

function firstChildNamed(node: Node, name: string): Element | undefined {
  return elementChildren(node).find((child) => localName(child) === name);
}

function hasNavigationJump(words: string): boolean {
  const text = words.replace(/\s+/g, ' ').trim();
  return (
    /^(?:d\.\s*c\.|d\.\s*s\.|da capo|dal segno)(?:\s|\.|$)/i.test(text) ||
    /\bto coda\b/i.test(text) ||
    /^(?:coda|fine)$/i.test(text)
  );
}

function soundHasJump(sound: Element): boolean {
  for (const name of ['dacapo', 'dalsegno', 'tocoda', 'fine', 'segno', 'coda']) {
    const value = attr(sound, name).trim().toLowerCase();
    if (value !== '' && value !== 'no' && value !== 'false') return true;
  }
  return false;
}

function textOf(node: Node | undefined | null): string {
  return (node?.textContent ?? '').trim();
}

function attr(element: Element | undefined | null, name: string): string {
  const value = element?.getAttribute(name);
  return value == null ? '' : value.trim();
}

function firstDescendant(node: Node, name: string): Element | undefined {
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const current = stack.pop() as Node;
    for (const child of elementChildren(current)) {
      if (localName(child) === name) return child;
    }
    const children = elementChildren(current);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
  }
  return undefined;
}

function allDescendants(node: Node, name: string): Element[] {
  const result: Element[] = [];
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const current = stack.pop() as Node;
    const children = elementChildren(current);
    for (let i = children.length - 1; i >= 0; i -= 1) stack.push(children[i]);
    for (const child of children) {
      if (localName(child) === name) result.push(child);
    }
  }
  return result;
}

function baseName(fileName: string): string {
  const file = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim();
  return file || 'Imported score';
}

function parseTimeSignature(timeEl: Element | undefined): [number, number] | undefined {
  if (!timeEl) return undefined;
  const beatsText = textOf(firstChildNamed(timeEl, 'beats'));
  const typeText = textOf(firstChildNamed(timeEl, 'beat-type'));
  const beats = Number.parseInt(beatsText, 10);
  const beatType = Number.parseInt(typeText, 10);
  if (!Number.isInteger(beats) || beats < 1 || beats > 32) return undefined;
  if (!Number.isInteger(beatType) || beatType < 2 || beatType > 32) return undefined;
  return [beats, beatType];
}

function parseKey(
  keyEl: Element | undefined,
): { key: string; signature: KeySignature } | undefined {
  if (!keyEl) return undefined;
  const fifthsText = textOf(firstChildNamed(keyEl, 'fifths'));
  if (fifthsText === '') return undefined;
  const fifths = Number(fifthsText);
  if (!Number.isFinite(fifths)) return undefined;
  const modeText = textOf(firstChildNamed(keyEl, 'mode')).toLowerCase();
  const mode: KeySignature['mode'] = modeText === 'minor' ? 'minor' : 'major';
  const clamped = Math.max(-7, Math.min(7, Math.round(fifths)));
  return {
    key: keyFromFifths(clamped, mode === 'minor'),
    signature: { fifths: clamped, mode },
  };
}

const BEAT_UNITS: Record<string, number> = {
  whole: 4,
  half: 2,
  quarter: 1,
  eighth: 0.5,
  '16th': 0.25,
  '32nd': 0.125,
};

function tempoFromDirection(direction: Element): number | undefined {
  const sound = firstDescendant(direction, 'sound');
  const soundTempo = Number.parseFloat(attr(sound, 'tempo'));
  if (Number.isFinite(soundTempo) && soundTempo > 0) return soundTempo;

  const metronome = firstDescendant(direction, 'metronome');
  if (!metronome) return undefined;
  const perMinute = Number.parseFloat(textOf(firstChildNamed(metronome, 'per-minute')));
  if (!Number.isFinite(perMinute) || perMinute <= 0) return undefined;
  const unit = textOf(firstChildNamed(metronome, 'beat-unit')).toLowerCase();
  const unitValue = BEAT_UNITS[unit] ?? 1;
  const dotted = firstChildNamed(metronome, 'beat-unit-dot') !== undefined ? 1.5 : 1;
  return perMinute * unitValue * dotted;
}

interface PartParseResult {
  part: RawImportPart;
  key?: string;
  keySignature?: KeySignature;
  timeSignature?: [number, number];
  tempo?: number;
  warnings: string[];
}

function parsePart(
  partEl: Element,
  fallbackId: string,
  name: string,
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

  for (let measureIndex = 0; measureIndex < measures.length; measureIndex += 1) {
    const measure = measures[measureIndex];
    if (firstDescendant(measure, 'repeat')) repeatMeasures += 1;
    if (firstDescendant(measure, 'ending')) endingMeasures += 1;
    if (firstDescendant(measure, 'segno') || firstDescendant(measure, 'coda')) hasNavigation = true;
    let cursor = 0;
    let measureEnd = 0;
    const lastOnset = new Map<string, number>();

    for (const child of elementChildren(measure)) {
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

/**
 * Parses a MusicXML score-partwise document into raw parts and score metadata.
 * Staff 1 is the right hand and staff 2+ the left hand; single-staff scores are
 * left for the preview's pitch split.
 */
export function parseMusicXml(
  text: string,
  fileName = 'score.musicxml',
  xmlParser?: XmlParser,
): ParsedScore {
  const parser =
    xmlParser ??
    (typeof DOMParser !== 'undefined' ? (new DOMParser() as unknown as XmlParser) : undefined);
  if (!parser) throw new Error('MusicXML parsing is not available in this environment.');

  let doc: Document;
  try {
    doc = parser.parseFromString(text, 'application/xml');
  } catch {
    throw new Error('That file isn’t valid MusicXML.');
  }

  const root = doc.documentElement;
  if (
    !root ||
    localName(root) === 'parsererror' ||
    doc.getElementsByTagName('parsererror').length > 0
  ) {
    throw new Error('That file isn’t valid MusicXML.');
  }
  if (localName(root) === 'score-timewise') {
    throw new Error(
      'Score-timewise MusicXML isn’t supported. Export the score as MusicXML (score-partwise) instead.',
    );
  }
  if (localName(root) !== 'score-partwise') {
    throw new Error('That XML file doesn’t look like a MusicXML score-partwise score.');
  }

  const title =
    textOf(firstDescendant(root, 'work-title')) ||
    textOf(firstDescendant(root, 'movement-title')) ||
    baseName(fileName);

  let composer: string | undefined;
  for (const creator of allDescendants(root, 'creator')) {
    if (attr(creator, 'type').toLowerCase() === 'composer') {
      const value = textOf(creator);
      if (value) {
        composer = value;
        break;
      }
    }
  }

  const partNames = new Map<string, string>();
  const partList = firstChildNamed(root, 'part-list');
  if (partList) {
    for (const scorePart of childrenNamed(partList, 'score-part')) {
      const id = attr(scorePart, 'id');
      if (!id) continue;
      const name = textOf(firstChildNamed(scorePart, 'part-name')) || id;
      partNames.set(id, name);
    }
  }

  const parts: RawImportPart[] = [];
  const warnings: string[] = [];
  let scoreKey: string | undefined;
  let scoreKeySignature: KeySignature | undefined;
  let scoreTime: [number, number] | undefined;
  let scoreTempo: number | undefined;

  const partElements = childrenNamed(root, 'part');
  if (partElements.length === 0) throw new Error('That MusicXML score has no parts.');

  partElements.forEach((partEl, index) => {
    const id = attr(partEl, 'id') || `P${index + 1}`;
    const name = partNames.get(id) || `Part ${index + 1}`;
    const result = parsePart(partEl, `P${index + 1}`, name);
    parts.push(result.part);
    if (scoreKey === undefined && result.key) scoreKey = result.key;
    if (scoreKeySignature === undefined && result.keySignature) scoreKeySignature = result.keySignature;
    if (scoreTime === undefined && result.timeSignature) scoreTime = result.timeSignature;
    if (scoreTempo === undefined && result.tempo !== undefined) scoreTempo = result.tempo;
    for (const warning of result.warnings) {
      if (!warnings.includes(warning)) warnings.push(warning);
    }
  });

  if (!parts.some((part) => part.notes.length > 0)) {
    throw new Error('This MusicXML score doesn’t contain any playable pitched notes.');
  }

  let suggestedPartIndex = parts.findIndex(
    (part) =>
      part.notes.length > 0 &&
      part.staffCount >= 2 &&
      /piano|keyboard|klavier|pianoforte/i.test(part.name),
  );
  if (suggestedPartIndex < 0) {
    suggestedPartIndex = parts.findIndex(
      (part) => part.notes.length > 0 && /piano|keyboard|klavier|pianoforte/i.test(part.name),
    );
  }
  if (suggestedPartIndex < 0) {
    suggestedPartIndex = parts.findIndex((part) => part.notes.length > 0 && part.staffCount >= 2);
  }
  if (suggestedPartIndex < 0) {
    suggestedPartIndex = parts.findIndex((part) => part.notes.length > 0);
  }
  if (suggestedPartIndex < 0) suggestedPartIndex = 0;

  return {
    format: 'musicxml',
    title,
    ...(composer !== undefined ? { composer } : {}),
    key: scoreKey ?? 'C major',
    ...(scoreKeySignature !== undefined ? { keySignature: scoreKeySignature } : {}),
    timeSignature: scoreTime ?? [4, 4],
    tempo: scoreTempo ?? 80,
    parts,
    suggestedPartIndex,
    warnings,
  };
}
