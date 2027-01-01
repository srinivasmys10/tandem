/** @vitest-environment jsdom */
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StartupRecoveryScreen } from '../src/state/backup/startupRecovery';
import {
  PRE_RESTORE_KEY,
  RESTORE_IN_PROGRESS_KEY,
  clearRestoreInProgress,
} from '../src/state/backup/safety';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('startup recovery screen', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    localStorage.clear();
  });

  it('keeps the app blocked on failure, retries recovery, and only then mounts', async () => {
    // Without IndexedDB, a snapshot that expects archived sessions cannot be
    // restored: recovery must fail instead of being swallowed.
    localStorage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({
        version: 1,
        savedAt: 1,
        data: { 'tandem.progress.v1': '{"version":1,"exercises":{},"sessions":[],"runs":{}}' },
        sessionsSnapshotId: 'snap-missing',
      }),
    );
    localStorage.setItem(
      RESTORE_IN_PROGRESS_KEY,
      JSON.stringify({ version: 1, kind: 'import', startedAt: 1, previousSafetyRaw: null }),
    );
    const onRecovered = vi.fn();

    act(() => {
      root.render(createElement(StartupRecoveryScreen, { error: new Error('Initial failure'), onRecovered }));
    });
    expect(container.textContent).toContain('Initial failure');
    expect(onRecovered).not.toHaveBeenCalled();

    await act(async () => {
      const retry = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Retry recovery',
      );
      retry?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(container.textContent).toMatch(/session storage/i);
    expect(onRecovered).not.toHaveBeenCalled();
    expect(localStorage.getItem(RESTORE_IN_PROGRESS_KEY)).not.toBeNull();

    // Once the snapshot no longer needs missing archives, retry succeeds and
    // clears the marker before mounting the app.
    const snapshot = JSON.parse(localStorage.getItem(PRE_RESTORE_KEY) as string);
    delete snapshot.sessionsSnapshotId;
    localStorage.setItem(PRE_RESTORE_KEY, JSON.stringify(snapshot));

    await act(async () => {
      const retry = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Retry recovery',
      );
      retry?.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(RESTORE_IN_PROGRESS_KEY)).toBeNull();
    expect(localStorage.getItem('tandem.progress.v1')).toContain('"version":1');
  });

  it('lets the user explicitly keep the current data and clear the marker', () => {
    clearRestoreInProgress();
    localStorage.setItem(
      RESTORE_IN_PROGRESS_KEY,
      JSON.stringify({ version: 1, kind: 'undo', startedAt: 1, previousSafetyRaw: null }),
    );
    const onRecovered = vi.fn();

    function Host() {
      const [mounted, setMounted] = useState(false);
      if (mounted) return createElement('p', null, 'App mounted');
      return createElement(StartupRecoveryScreen, {
        error: new Error('Broken'),
        onRecovered: () => {
          onRecovered();
          setMounted(true);
        },
      });
    }

    act(() => {
      root.render(createElement(Host));
    });
    expect(container.textContent).not.toContain('App mounted');
    act(() => {
      const keep = Array.from(container.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Keep current data',
      );
      keep?.click();
    });
    expect(onRecovered).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('App mounted');
    expect(localStorage.getItem(RESTORE_IN_PROGRESS_KEY)).toBeNull();
  });
});
