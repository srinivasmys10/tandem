/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { appBuildVersion } from '../src/lib/appVersion';
import {
  ERROR_LOG_STORAGE_KEY,
  clearErrorCategoryLog,
  errorCategoryLog,
  recordErrorCategory,
} from '../src/lib/errorLog';

describe('persistent error category log', () => {
  beforeEach(() => {
    localStorage.clear();
    clearErrorCategoryLog();
    vi.resetModules();
  });

  it('persists categories and timestamps across a module reload', async () => {
    recordErrorCategory('import', 100);
    recordErrorCategory('storage', 200);
    const build = appBuildVersion();
    expect(JSON.parse(localStorage.getItem(ERROR_LOG_STORAGE_KEY) as string)).toEqual([
      { category: 'import', at: 100, build },
      { category: 'storage', at: 200, build },
    ]);

    vi.resetModules();
    const reloaded = await import('../src/lib/errorLog');
    expect(reloaded.errorCategoryLog()).toEqual([
      { category: 'import', at: 100, build },
      { category: 'storage', at: 200, build },
    ]);
  });

  it('ignores malformed persisted entries and keeps storage failures harmless', async () => {
    localStorage.setItem(
      ERROR_LOG_STORAGE_KEY,
      JSON.stringify([
        { category: 'import', at: 1 },
        { category: 'not-a-category', at: 2 },
        { category: 'midi', at: 'bad' },
        null,
      ]),
    );
    vi.resetModules();
    const reloaded = await import('../src/lib/errorLog');
    expect(reloaded.errorCategoryLog()).toEqual([{ category: 'import', at: 1 }]);

    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError');
    });
    expect(() => reloaded.recordErrorCategory('audio', 3)).not.toThrow();
    expect(reloaded.errorCategoryLog()).toContainEqual({
      category: 'audio',
      at: 3,
      build: appBuildVersion(),
    });
    setItem.mockRestore();
  });

  it('clears both memory and persisted storage', () => {
    recordErrorCategory('backup', 1);
    clearErrorCategoryLog();
    expect(errorCategoryLog()).toEqual([]);
    expect(localStorage.getItem(ERROR_LOG_STORAGE_KEY)).toBeNull();
  });
});
