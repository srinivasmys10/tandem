/** Editable fields of the import preview dialog. */
export interface ImportFormSnapshot {
  title: string;
  composer: string;
  tempo: string;
  keyName: string;
  numerator: number;
  denominator: number;
  partIndex: number;
  splitMidi: number;
  maxNotesPerHand: number;
  fromBar: number;
  toBar: number;
}

/** True when any import dialog field differs from the values it opened with. */
export function isImportFormDirty(
  initial: ImportFormSnapshot,
  current: ImportFormSnapshot,
): boolean {
  const keys = Object.keys(initial) as (keyof ImportFormSnapshot)[];
  return keys.some((key) => initial[key] !== current[key]);
}
