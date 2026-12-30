import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
  setTimeout: (callback: () => void, ms?: number) => setTimeout(callback, ms),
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

const mockState = vi.hoisted(() => ({
  nativeIos: false,
  nativeShare: null as null | ((filename: string, content: string) => Promise<boolean | null>),
}));

vi.mock('../src/platform', () => ({
  isNativeIos: () => mockState.nativeIos,
}));

vi.mock('../src/nativeBackup', () => ({
  shareBackupNatively: (filename: string, content: string) =>
    mockState.nativeIos && mockState.nativeShare
      ? mockState.nativeShare(filename, content)
      : Promise.resolve(null),
}));

const { BACKUP_EXPORT_TOO_LARGE_MESSAGE, PRE_RESTORE_KEY, downloadBackup, downloadRecoveryData } =
  await import('../src/state/backup');
const { backupMetaStore } = await import('../src/state/backupMeta');
const { PROGRESS_KEY, progressStore } = await import('../src/state/progress');
const { resetSessionHistoryForTests } = await import('../src/state/sessionHistory');
const { RECOVERY_SUFFIX } = await import('../src/state/store');

const IPAD_UA = 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15';

let anchor: {
  href: string;
  download: string;
  style: Record<string, string>;
  click: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
};
let createObjectURL: ReturnType<typeof vi.fn>;
let revokeObjectURL: ReturnType<typeof vi.fn>;

beforeEach(() => {
  storage.clear();
  backupMetaStore.reload();
  progressStore.reload();
  mockState.nativeIos = false;
  mockState.nativeShare = null;
  anchor = { href: '', download: '', style: {}, click: vi.fn(), remove: vi.fn() };
  createObjectURL = vi.fn(() => 'blob:tandem');
  revokeObjectURL = vi.fn();
  vi.stubGlobal('document', {
    createElement: vi.fn(() => anchor),
    body: { appendChild: vi.fn() },
  });
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
  vi.stubGlobal('navigator', { userAgent: IPAD_UA, maxTouchPoints: 5 });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await resetSessionHistoryForTests();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase('tandem-sessions');
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
});

describe('backup export across browsers and the iPad wrapper', () => {
  it('uses the Web Share sheet on iPad browsers and records the export', async () => {
    const share = vi.fn(async () => undefined);
    const canShare = vi.fn(() => true);
    vi.stubGlobal('navigator', { userAgent: IPAD_UA, maxTouchPoints: 5, share, canShare });

    const result = await downloadBackup();

    expect(result.method).toBe('web-share');
    expect(result.filename).toMatch(/^tandem-backup-\d{4}-\d{2}-\d{2}\.json$/);
    expect(canShare).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledTimes(1);
    const shared = (share.mock.calls[0] as unknown as [ShareData])[0];
    expect(shared.files?.[0]?.name).toBe(result.filename);
    expect(shared.files?.[0]?.type).toBe('application/json');
    expect(anchor.click).not.toHaveBeenCalled();
    expect(backupMetaStore.get().lastExportedAt).not.toBeNull();
  });

  it('does not count a cancelled share as an export', async () => {
    const share = vi.fn(async () => {
      throw new DOMException('The user cancelled the share sheet.', 'AbortError');
    });
    vi.stubGlobal('navigator', {
      userAgent: IPAD_UA,
      maxTouchPoints: 5,
      share,
      canShare: () => true,
    });

    const result = await downloadBackup();

    expect(result.method).toBe('cancelled');
    expect(backupMetaStore.get().lastExportedAt).toBeNull();
    expect(anchor.click).not.toHaveBeenCalled();
  });

  it('uses the native share sheet in the iPad wrapper', async () => {
    mockState.nativeIos = true;
    const nativeShare = vi.fn(async () => true);
    mockState.nativeShare = nativeShare;

    const result = await downloadBackup();

    expect(result.method).toBe('native-share');
    expect(nativeShare).toHaveBeenCalledTimes(1);
    const [filename, content] = nativeShare.mock.calls[0] as unknown as [string, string];
    expect(filename).toBe(result.filename);
    const parsed = JSON.parse(content);
    expect(parsed).toMatchObject({ app: 'tandem', kind: 'backup', version: 1 });
    expect(typeof parsed.exportedAt).toBe('string');
    expect(typeof parsed.data).toBe('object');
    expect(backupMetaStore.get().lastExportedAt).not.toBeNull();
  });

  it('reports progress entries left out when some stored entries are damaged', async () => {
    const goodId = 'step-by-step';
    storage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        exercises: {
          [goodId]: {
            passes: 2,
            bestScore: 96,
            bestLeft: 95,
            bestRight: 97,
            attempts: 4,
            lastPlayedAt: 1_700_000_000_000,
            reviewStage: 0,
            reviewDueAt: null,
            lastCleanAt: 1_700_000_000_000,
          },
          'unknown-piece': { passes: 99 },
        },
        sessions: [],
        runs: {},
      }),
    );

    const result = await downloadBackup();

    expect(result.droppedProgress).toBe(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    const parsed = JSON.parse(await blob.text());
    expect(parsed.data[PROGRESS_KEY].exercises[goodId]?.passes).toBe(2);
    expect(parsed.data[PROGRESS_KEY].exercises['unknown-piece']).toBeUndefined();
  });

  it('fails the export without stamping the reminder when IndexedDB session history cannot be read', async () => {
    const spy = vi.spyOn(IDBObjectStore.prototype, 'getAll').mockImplementation(() => {
      throw new Error('fault-injected IndexedDB read failure');
    });
    try {
      await expect(downloadBackup()).rejects.toThrow(/session history/i);
    } finally {
      spy.mockRestore();
    }
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(anchor.click).not.toHaveBeenCalled();
    expect(backupMetaStore.get().lastExportedAt).toBeNull();
  });

  it('refuses an oversized backup before downloading it or recording an export', async () => {
    const block = {
      kind: 'free',
      exerciseId: null,
      plannedMs: 1000,
      actualMs: 1000,
      runs: 0,
      cleanPasses: 0,
      bestScore: null,
      avgLeft: null,
      avgRight: null,
    };
    storage.setItem(
      PROGRESS_KEY,
      JSON.stringify({
        version: 1,
        exercises: {},
        sessions: [
          {
            id: 'oversized',
            startedAt: 1000,
            endedAt: 2000,
            plannedMinutes: 10,
            plannedMs: 600_000,
            actualMs: 1000,
            completed: true,
            blocks: Array.from({ length: 45_000 }, () => block),
          },
        ],
        runs: {},
      }),
    );

    await expect(downloadBackup()).rejects.toThrow(BACKUP_EXPORT_TOO_LARGE_MESSAGE);
    expect(createObjectURL).not.toHaveBeenCalled();
    expect(anchor.click).not.toHaveBeenCalled();
    expect(backupMetaStore.get().lastExportedAt).toBeNull();
  });

  it('downloads recovery copies and the safety snapshot without counting a backup', async () => {
    const recoveryKey = `${PROGRESS_KEY}${RECOVERY_SUFFIX}`;
    storage.setItem(recoveryKey, '{broken');
    storage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({ version: 1, savedAt: 1234, data: { [PROGRESS_KEY]: '{}' } }),
    );

    const result = await downloadRecoveryData(new Date('2026-12-29T10:00:00.000Z'));

    expect(result.method).toBe('download');
    expect(result.filename).toBe('tandem-recovery-2026-12-29.json');
    expect(result.recoveryKeys).toEqual([recoveryKey]);
    expect(result.hasSafetyCopy).toBe(true);
    expect(anchor.download).toBe(result.filename);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(backupMetaStore.get().lastExportedAt).toBeNull();
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('application/json');
    const parsed = JSON.parse(await blob.text());
    expect(parsed).toMatchObject({
      app: 'tandem',
      kind: 'recovery',
      version: 1,
      exportedAt: '2026-12-29T10:00:00.000Z',
      recovery: { [recoveryKey]: '{broken' },
    });
    expect(JSON.parse(parsed.preRestore)).toMatchObject({ savedAt: 1234 });
  });

  it('does not record a cancelled native share, and falls back to a download elsewhere', async () => {
    mockState.nativeIos = true;
    mockState.nativeShare = vi.fn(async () => false);
    expect((await downloadBackup()).method).toBe('cancelled');
    expect(backupMetaStore.get().lastExportedAt).toBeNull();

    storage.clear();
    backupMetaStore.reload();
    mockState.nativeIos = false;
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 });

    const result = await downloadBackup();
    expect(result.method).toBe('download');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(anchor.download).toBe(result.filename);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(backupMetaStore.get().lastExportedAt).not.toBeNull();
  });
});
