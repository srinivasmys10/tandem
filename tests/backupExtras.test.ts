import { beforeEach, describe, expect, it } from 'vitest';

class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.has(key) ? (this.map.get(key) as string) : null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, String(value));
  }
}

const storage = new MemoryStorage();
const listeners = new Map<string, Set<(event: CustomEvent) => void>>();

const fakeWindow = {
  localStorage: storage,
  addEventListener(type: string, listener: (event: CustomEvent) => void) {
    const set = listeners.get(type) ?? new Set();
    set.add(listener);
    listeners.set(type, set);
  },
  removeEventListener(type: string, listener: (event: CustomEvent) => void) {
    listeners.get(type)?.delete(listener);
  },
  dispatchEvent(event: CustomEvent) {
    for (const listener of Array.from(listeners.get(event.type) ?? [])) listener(event);
    return true;
  },
};

if (typeof globalThis.CustomEvent === 'undefined') {
  (globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class CustomEvent {
    type: string;
    detail: unknown;
    constructor(type: string, init?: { detail?: unknown }) {
      this.type = type;
      this.detail = init?.detail;
    }
  };
}
(globalThis as unknown as { window: unknown }).window = fakeWindow;

const { CORE_LIBRARY, noteKey, parseExercise } = await import('../src/music/exercises');
const { effectiveFingers, suggestFingers } = await import('../src/music/fingering');
const {
  FINGERING_KEY,
  MAX_FINGER_OVERRIDES,
  clearExerciseFingerOverrides,
  fingeringStore,
  getFingerOverrides,
  nextFingerValue,
  normalizeFingerOverrides,
  setFingerOverride,
} = await import('../src/state/fingering');
const {
  BACKUP_META_KEY,
  BACKUP_NUDGE_DAYS_MS,
  backupMetaStore,
  backupNudge,
  normalizeBackupMeta,
  snoozeBackupNudge,
  stampBackupExported,
} = await import('../src/state/backupMeta');
const {
  DEFAULT_PRACTICE_SETTINGS,
  normalizePracticeSettings,
  practiceSettingsStore,
  updatePracticeSettings,
} = await import('../src/state/practiceSettings');
const {
  BACKUP_KEYS,
  BACKUP_TOO_LARGE_MESSAGE,
  MAX_BACKUP_BYTES,
  buildBackup,
  importBackup,
  previewBackup,
} = await import('../src/state/backup');
const { PROGRESS_KEY, progressStore } = await import('../src/state/progress');

const exerciseId = CORE_LIBRARY[0].id;

const chordExercise = parseExercise({
  id: 'override-test',
  track: 'import',
  unit: 0,
  order: 0,
  title: 'Override Test',
  subtitle: 's',
  key: 'C major',
  timeSignature: [4, 4],
  baseBpm: 60,
  source: 'Original',
  tip: 't',
  notes: [
    { hand: 'right', pitch: 'C4', beat: 0, duration: 1, finger: 2 },
    { hand: 'right', pitch: 'E4', beat: 0, duration: 1 },
    { hand: 'right', pitch: 'G4', beat: 2, duration: 1 },
    { hand: 'left', pitch: 'C3', beat: 0, duration: 1 },
  ],
});

const keys = {
  c4: noteKey({ beat: 0, hand: 'right', midi: 60 }),
  e4: noteKey({ beat: 0, hand: 'right', midi: 64 }),
  g4: noteKey({ beat: 2, hand: 'right', midi: 67 }),
  c3: noteKey({ beat: 0, hand: 'left', midi: 48 }),
};

beforeEach(() => {
  storage.clear();
  fingeringStore.reload();
  backupMetaStore.reload();
  practiceSettingsStore.reload();
  progressStore.reload();
});

describe('fingering overrides', () => {
  it('lets overrides win over authored and suggested fingers as fixed constraints', () => {
    const overrides = { [keys.e4]: 4 };
    const suggestions = suggestFingers(chordExercise, overrides);
    // Fixed fingered notes are never part of the suggestion map.
    expect(suggestions.has(keys.c4)).toBe(false);
    expect(suggestions.has(keys.e4)).toBe(false);
    expect(suggestions.get(keys.g4)).toBeGreaterThanOrEqual(1);
    expect(suggestions.get(keys.g4)).toBeLessThanOrEqual(5);
    expect(suggestions.get(keys.c3)).toBeGreaterThanOrEqual(1);

    const effective = effectiveFingers(chordExercise, overrides, suggestions);
    expect(effective.get(keys.c4)).toEqual({ finger: 2, source: 'authored' });
    expect(effective.get(keys.e4)).toEqual({ finger: 4, source: 'override' });
    expect(effective.get(keys.g4)).toEqual({
      finger: suggestions.get(keys.g4),
      source: 'suggested',
    });

    // An override can replace an authored finger too.
    const replaced = effectiveFingers(chordExercise, { [keys.c4]: 5 }, suggestions);
    expect(replaced.get(keys.c4)).toEqual({ finger: 5, source: 'override' });
  });

  it('cycles auto → 1 → 5 → auto and clears empty exercises', async () => {
    expect(nextFingerValue(undefined)).toBe(1);
    expect(nextFingerValue(1)).toBe(2);
    expect(nextFingerValue(4)).toBe(5);
    expect(nextFingerValue(5)).toBeNull();

    expect(getFingerOverrides(fingeringStore.get(), exerciseId)).toEqual({});
    setFingerOverride(exerciseId, 'k1', 1);
    setFingerOverride(exerciseId, 'k2', 3);
    expect(getFingerOverrides(fingeringStore.get(), exerciseId)).toEqual({ k1: 1, k2: 3 });
    await fingeringStore.whenIdle();
    expect(JSON.parse(storage.getItem(FINGERING_KEY) as string)).toEqual({
      version: 1,
      overrides: { [exerciseId]: { k1: 1, k2: 3 } },
    });

    setFingerOverride(exerciseId, 'k2', null);
    expect(getFingerOverrides(fingeringStore.get(), exerciseId)).toEqual({ k1: 1 });

    // Invalid fingers are ignored.
    setFingerOverride(exerciseId, 'k1', 9);
    expect(getFingerOverrides(fingeringStore.get(), exerciseId)).toEqual({ k1: 1 });

    clearExerciseFingerOverrides(exerciseId);
    expect(getFingerOverrides(fingeringStore.get(), exerciseId)).toEqual({});
    expect(fingeringStore.get().overrides).toEqual({});
  });

  it('caps overrides at the storage limit without wiping existing entries', async () => {
    for (let i = 0; i < MAX_FINGER_OVERRIDES; i += 1) {
      setFingerOverride(exerciseId, `k${i}`, 1);
    }
    setFingerOverride(exerciseId, 'one-too-many', 2);
    await fingeringStore.whenIdle();

    const raw = storage.getItem(FINGERING_KEY) as string;
    expect(normalizeFingerOverrides(JSON.parse(raw))).not.toBeNull();
    const storedKeys = Object.keys(JSON.parse(raw).overrides[exerciseId]);
    expect(storedKeys).toHaveLength(MAX_FINGER_OVERRIDES);
    expect(storedKeys).not.toContain('one-too-many');
    expect(storage.getItem(`${FINGERING_KEY}.recovery`)).toBeNull();

    // Updating an existing entry still works at the cap.
    setFingerOverride(exerciseId, 'k0', 3);
    expect(getFingerOverrides(fingeringStore.get(), exerciseId).k0).toBe(3);

    // Reload reads the full payload back instead of treating it as damaged.
    fingeringStore.reload();
    expect(Object.keys(getFingerOverrides(fingeringStore.get(), exerciseId))).toHaveLength(
      MAX_FINGER_OVERRIDES,
    );
  });

  it('tolerates missing or damaged stored overrides', () => {
    expect(normalizeFingerOverrides(undefined)).toBeNull();
    expect(normalizeFingerOverrides({ version: 2, overrides: {} })).toBeNull();
    expect(normalizeFingerOverrides({ version: 1, overrides: { 'no-such-id': { k: 1 } } })).toBeNull();
    expect(normalizeFingerOverrides({ version: 1, overrides: { [exerciseId]: { k: 0 } } })).toBeNull();
    expect(normalizeFingerOverrides({ version: 1, overrides: { [exerciseId]: { k: 2.5 } } })).toBeNull();
    expect(normalizeFingerOverrides({ version: 1, overrides: { [exerciseId]: { k: 3 } } })).toEqual({
      version: 1,
      overrides: { [exerciseId]: { k: 3 } },
    });
  });
});

describe('practise settings additions', () => {
  it('fills new fields with defaults on legacy settings and preserves valid values', () => {
    const legacy = normalizePracticeSettings({
      exerciseId,
      mode: 'wait',
      hands: 'both',
      tempoScale: 0.75,
      loop: false,
      fromBar: 0,
      toBar: 0,
      click: true,
      keyboard: true,
      falling: true,
    });
    expect(legacy).toMatchObject({
      tempoLadder: false,
      accompanyVolume: 0.75,
      noteNames: false,
      readingTap: false,
    });

    const custom = normalizePracticeSettings({
      ...legacy,
      tempoLadder: true,
      accompanyVolume: 0.3,
      noteNames: true,
      readingTap: true,
    });
    expect(custom).toMatchObject({
      tempoLadder: true,
      accompanyVolume: 0.3,
      noteNames: true,
      readingTap: true,
    });

    const clamped = normalizePracticeSettings({ ...legacy, accompanyVolume: 5 });
    expect(clamped?.accompanyVolume).toBe(1);
    const bad = normalizePracticeSettings({ ...legacy, accompanyVolume: 'loud', tempoLadder: 'yes' });
    expect(bad?.accompanyVolume).toBe(DEFAULT_PRACTICE_SETTINGS.accompanyVolume);
    expect(bad?.tempoLadder).toBe(false);

    updatePracticeSettings({ tempoLadder: true, accompanyVolume: 0.5, noteNames: true, readingTap: true });
    expect(practiceSettingsStore.get()).toMatchObject({
      tempoLadder: true,
      accompanyVolume: 0.5,
      noteNames: true,
      readingTap: true,
    });
  });
});

describe('backup meta and nudge', () => {
  const NOW = Date.UTC(2026, 11, 29, 12, 0, 0);
  const DAY = BACKUP_NUDGE_DAYS_MS;

  it('returns no nudge without data, within 14 days, or while snoozed', () => {
    const fresh = { lastExportedAt: null, lastImportedAt: null, snoozedUntil: null };
    expect(backupNudge(fresh, NOW, { hasData: false, firstActivityAt: NOW - 100 * DAY })).toBeNull();
    expect(
      backupNudge(
        { ...fresh, lastExportedAt: NOW - 13 * DAY },
        NOW,
        { hasData: true, firstActivityAt: NOW - 100 * DAY },
      ),
    ).toBeNull();
    expect(
      backupNudge(
        { ...fresh, lastExportedAt: NOW - 40 * DAY, snoozedUntil: NOW + 1 },
        NOW,
        { hasData: true, firstActivityAt: null },
      ),
    ).toBeNull();
    // No anchor at all → nothing to remind about.
    expect(backupNudge(fresh, NOW, { hasData: true, firstActivityAt: null })).toBeNull();
  });

  it('escalates from gentle at 14 days to strong at 30 days', () => {
    const fresh = { lastExportedAt: null, lastImportedAt: null, snoozedUntil: null };
    expect(
      backupNudge({ ...fresh, lastExportedAt: NOW - 14 * DAY }, NOW, { hasData: true, firstActivityAt: null }),
    ).toEqual({ level: 'gentle', days: 14, everExported: true });
    expect(
      backupNudge({ ...fresh, lastExportedAt: NOW - 29 * DAY }, NOW, { hasData: true, firstActivityAt: null }),
    ).toEqual({ level: 'gentle', days: 29, everExported: true });
    expect(
      backupNudge({ ...fresh, lastExportedAt: NOW - 30 * DAY }, NOW, { hasData: true, firstActivityAt: null }),
    ).toEqual({ level: 'strong', days: 30, everExported: true });

    // Never exported: the clock runs from first activity.
    expect(
      backupNudge(fresh, NOW, { hasData: true, firstActivityAt: NOW - 20 * DAY }),
    ).toEqual({ level: 'gentle', days: 20, everExported: false });
    expect(
      backupNudge(fresh, NOW, { hasData: true, firstActivityAt: NOW - 45 * DAY }),
    ).toEqual({ level: 'strong', days: 45, everExported: false });
  });

  it('snoozes for seven days and clears an expired snooze when exporting', () => {
    snoozeBackupNudge(NOW);
    expect(backupMetaStore.get().snoozedUntil).toBe(NOW + 7 * DAY);
    expect(
      backupNudge(
        { lastExportedAt: NOW - 40 * DAY, lastImportedAt: null, snoozedUntil: NOW + 7 * DAY },
        NOW,
        { hasData: true, firstActivityAt: null },
      ),
    ).toBeNull();
    // Still snoozed when exporting early: keep the snooze.
    stampBackupExported(NOW + DAY);
    expect(backupMetaStore.get()).toMatchObject({
      lastExportedAt: NOW + DAY,
      snoozedUntil: NOW + 7 * DAY,
    });
    // Exporting after the snooze expired clears it.
    stampBackupExported(NOW + 8 * DAY);
    expect(backupMetaStore.get().snoozedUntil).toBeNull();
    expect(normalizeBackupMeta({ lastExportedAt: 'nope', snoozedUntil: 5 })).toEqual({
      lastExportedAt: null,
      lastImportedAt: null,
      snoozedUntil: 5,
    });
    expect(normalizeBackupMeta('bad')).toBeNull();
  });

  it('exports and imports finger overrides and backup meta, stamping the import', async () => {
    expect(BACKUP_KEYS).toContain(FINGERING_KEY);
    expect(BACKUP_KEYS).toContain(BACKUP_META_KEY);

    setFingerOverride(exerciseId, 'note-a', 4);
    stampBackupExported(1_000);
    await Promise.all([fingeringStore.whenIdle(), backupMetaStore.whenIdle()]);
    const backup = await buildBackup(new Date(NOW));
    expect(backup.data[FINGERING_KEY]).toEqual({
      version: 1,
      overrides: { [exerciseId]: { 'note-a': 4 } },
    });
    expect(backup.data[BACKUP_META_KEY]).toMatchObject({ lastExportedAt: 1_000 });

    storage.clear();
    fingeringStore.reload();
    backupMetaStore.reload();
    expect(fingeringStore.get().overrides).toEqual({});

    await importBackup(JSON.stringify(backup));
    expect(getFingerOverrides(fingeringStore.get(), exerciseId)).toEqual({ 'note-a': 4 });
    const meta = backupMetaStore.get();
    expect(meta.lastExportedAt).toBe(1_000);
    expect(meta.lastImportedAt).not.toBeNull();
    expect(meta.lastImportedAt as number).toBeGreaterThan(0);
  });

  it('still imports old backups without the new sections', async () => {
    const oldBackup = {
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-20T10:00:00.000Z',
      data: {
        [PROGRESS_KEY]: { version: 1, exercises: {}, sessions: [] },
        'tandem.practice.v1': {
          exerciseId,
          mode: 'wait',
          hands: 'both',
          tempoScale: 0.8,
          loop: false,
          fromBar: 0,
          toBar: 0,
          click: false,
          keyboard: true,
          falling: true,
        },
      },
    };
    await importBackup(JSON.stringify(oldBackup));
    expect(practiceSettingsStore.get()).toMatchObject({
      tempoLadder: false,
      accompanyVolume: 0.75,
      noteNames: false,
      readingTap: false,
    });
    expect(progressStore.get().runs).toEqual({});
    expect(backupMetaStore.get().lastExportedAt).toBeNull();
    expect(backupMetaStore.get().lastImportedAt).not.toBeNull();
  });
});

describe('backup size limit', () => {
  it('accepts a valid backup below the limit', () => {
    const text = JSON.stringify({
      app: 'tandem',
      kind: 'backup',
      version: 1,
      exportedAt: '2026-12-29T12:00:00.000Z',
      data: { [PROGRESS_KEY]: progressStore.get() },
    });
    expect(text.length).toBeLessThan(MAX_BACKUP_BYTES);
    expect(() => previewBackup(text)).not.toThrow();
  });

  it('rejects an oversized backup before parsing and leaves storage untouched', async () => {
    progressStore.set((previous) => ({ ...previous, sessions: previous.sessions }));
    const before = storage.getItem(PROGRESS_KEY);
    const oversized = ' '.repeat(MAX_BACKUP_BYTES + 1);
    expect(() => previewBackup(oversized)).toThrow(BACKUP_TOO_LARGE_MESSAGE);
    await expect(importBackup(oversized)).rejects.toThrow(BACKUP_TOO_LARGE_MESSAGE);
    expect(storage.getItem(PROGRESS_KEY)).toBe(before);
  });

  it('rejects an empty or malformed backup with a controlled error', () => {
    expect(() => previewBackup('')).toThrow(/valid JSON/i);
    expect(() => previewBackup('{not json')).toThrow(/valid JSON/i);
    expect(() => previewBackup('{"app":"tandem"}')).toThrow(/doesn.t look like a Tandem backup/i);
  });
});
