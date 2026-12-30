/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSessionHistory } from '../src/views/progress/useSessionHistory';
import { PROGRESS_KEY, type SessionRecord } from '../src/state/progress';
import { RESTORE_EVENT } from '../src/state/store';
import { getSessionsPage, sessionHistoryAvailable } from '../src/state/sessionHistory';

vi.mock('../src/state/sessionHistory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/state/sessionHistory')>();
  return {
    ...actual,
    sessionHistoryAvailable: vi.fn(),
    getSessionsPage: vi.fn(),
  };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function session(id: string, startedAt: number): SessionRecord {
  return {
    id,
    startedAt,
    endedAt: startedAt + 1000,
    plannedMinutes: 10,
    plannedMs: 600_000,
    actualMs: 1000,
    completed: true,
    blocks: [],
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('useSessionHistory hook', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;
  let latest: ReturnType<typeof useSessionHistory> | null = null;
  let pending: SessionRecord[] = [];
  let reloadKey = 'one';
  let enabled = true;

  function Harness() {
    latest = useSessionHistory(pending, reloadKey, enabled);
    return null;
  }

  const render = () =>
    act(() => {
      root?.render(createElement(Harness));
    });

  beforeEach(() => {
    vi.mocked(sessionHistoryAvailable).mockReset();
    vi.mocked(getSessionsPage).mockReset();
    latest = null;
    pending = [];
    reloadKey = 'one';
    enabled = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    if (root) {
      const mounted = root;
      root = null;
      act(() => mounted.unmount());
    }
    container.remove();
  });

  it('loads pages, merges pending sessions and appends older pages once', async () => {
    const pageOne = [session('b', 200), session('c', 300)];
    const pageTwo = [session('d', 400)];
    vi.mocked(sessionHistoryAvailable).mockResolvedValue(true);
    vi.mocked(getSessionsPage)
      .mockResolvedValueOnce({ sessions: pageOne, hasMore: true, nextCursor: [200, 'b'] })
      .mockResolvedValueOnce({ sessions: pageTwo, hasMore: false, nextCursor: null });
    pending = [session('b', 200), session('a', 100)];
    render();
    await flush();
    expect(latest?.historyAvailable).toBe(true);
    expect(latest?.loading).toBe(false);
    expect(latest?.hasMore).toBe(true);
    expect(latest?.sessions.map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
    expect(getSessionsPage).toHaveBeenCalledWith(null, 50);

    await act(async () => {
      latest?.loadMore();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(getSessionsPage).toHaveBeenLastCalledWith([200, 'b'], 50);
    expect(latest?.sessions.map((entry) => entry.id)).toEqual(['d', 'c', 'b', 'a']);
    expect(latest?.hasMore).toBe(false);
    expect(latest?.loadingMore).toBe(false);

    await act(async () => {
      latest?.loadMore();
    });
    expect(getSessionsPage).toHaveBeenCalledTimes(2);
  });

  it('reports unavailable history and skips loading when disabled', async () => {
    vi.mocked(sessionHistoryAvailable).mockResolvedValue(false);
    render();
    await flush();
    expect(latest?.historyAvailable).toBe(false);
    expect(latest?.sessions).toEqual([]);
    expect(latest?.loading).toBe(false);
    expect(getSessionsPage).not.toHaveBeenCalled();
    act(() => latest?.loadMore());
    expect(getSessionsPage).not.toHaveBeenCalled();

    enabled = false;
    render();
    await flush();
    expect(sessionHistoryAvailable).toHaveBeenCalledTimes(1);
  });

  it('recovers from initial and load-more errors and refreshes on restore events', async () => {
    vi.mocked(sessionHistoryAvailable).mockResolvedValue(true);
    vi.mocked(getSessionsPage)
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({
        sessions: [session('x', 500)],
        hasMore: true,
        nextCursor: [500, 'x'],
      })
      .mockRejectedValueOnce(new Error('older boom'))
      .mockResolvedValueOnce({ sessions: [session('y', 100)], hasMore: false, nextCursor: null });
    render();
    await flush();
    expect(latest?.error).toContain('couldn’t load focus session history');
    expect(latest?.loading).toBe(false);
    expect(latest?.sessions).toEqual([]);

    act(() => latest?.retry());
    await flush();
    expect(latest?.sessions.map((entry) => entry.id)).toEqual(['x']);
    expect(latest?.hasMore).toBe(true);

    await act(async () => {
      latest?.loadMore();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(latest?.error).toContain('couldn’t load older focus sessions');
    expect(latest?.loadingMore).toBe(false);

    window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: PROGRESS_KEY } }));
    await flush();
    expect(latest?.sessions.map((entry) => entry.id)).toEqual(['y']);
    expect(latest?.error).toBeNull();
    expect(latest?.hasMore).toBe(false);

    // Unrelated restore events do not reload, and changing reloadKey does.
    await act(async () => {
      window.dispatchEvent(new CustomEvent(RESTORE_EVENT, { detail: { key: 'other' } }));
    });
    expect(getSessionsPage).toHaveBeenCalledTimes(4);
    vi.mocked(getSessionsPage).mockResolvedValue({ sessions: [], hasMore: false, nextCursor: null });
    reloadKey = 'two';
    render();
    await flush();
    expect(getSessionsPage).toHaveBeenCalledTimes(5);
  });
});
