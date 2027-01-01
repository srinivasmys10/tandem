/** @vitest-environment jsdom */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AppBanners,
  AppFooter,
  AppHeader,
  BottomNav,
} from '../src/app/AppChrome';
import { StatusPill } from '../src/components/StatusPill';
import { LIBRARY } from '../src/music/exercises';
import { SoundPanel } from '../src/components/SoundPanel';
import { StoragePersistenceNotice } from '../src/views/progress/StoragePersistenceNotice';
import { BackupPanel } from '../src/views/progress/BackupPanel';
import { PRE_RESTORE_KEY } from '../src/state/backup/safety';
import { resetPersistenceForTests } from '../src/state/persistence';
import { resetNewerVersionStoresForTests } from '../src/state/store';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function setNavigatorStorage(storage: unknown) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { storage },
  });
}

beforeEach(() => {
  resetPersistenceForTests();
  resetNewerVersionStoresForTests();
  localStorage.clear();
  window.location.hash = '#live';
  window.scrollTo = vi.fn();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
});

describe('status pill and app chrome', () => {
  it('labels every MIDI phase with the right tone', () => {
    const cases = [
      ['requesting', 'Looking for piano', 'busy'],
      ['connected', 'Piano connected', 'ok'],
      ['no-device', 'No piano found', 'neutral'],
      ['denied', 'Permission blocked', 'warn'],
      ['error', 'MIDI error', 'warn'],
      ['unsupported', 'Open in Chrome', 'warn'],
    ] as const;
    for (const [phase, label, tone] of cases) {
      const html = renderStatic(createElement(StatusPill, { phase }));
      expect(html).toContain(`data-tone="${tone}"`);
      expect(html).toContain(`<span>${label}</span>`);
    }
  });

  it('renders header, footer and bottom navigation from the shared route table', () => {
    const header = renderStatic(createElement(AppHeader, { view: 'practice', importedCount: 2, phase: 'connected' }));
    expect(header).toContain(`Local · ${LIBRARY.length + 2} pieces`);
    expect(header).toContain('aria-current="page"');
    expect(header).toContain('Piano connected');
    const footer = renderStatic(createElement(AppFooter));
    expect(footer).toContain('No account');
    const bottom = renderStatic(createElement(BottomNav, { view: 'focus' }));
    expect(bottom).toContain('href="#progress"');
    expect(bottom).toContain('aria-current="page"');
  });

  it('shows and dismisses the storage-write warning, update and newer-version banners', () => {
    let dismissed = 0;
    let reloaded = 0;
    const html = renderStatic(
      createElement(AppBanners, {
        storageError: true,
        updateReady: true,
        newerVersion: true,
        onDismissStorage: () => {
          dismissed += 1;
        },
        onReload: () => {
          reloaded += 1;
        },
        onDismissUpdate: () => undefined,
      }),
    );
    expect(html).toContain('couldn’t save to this device’s storage');
    expect(html).toContain('newer app version');
    expect(html).toContain('A new version of Tandem is ready');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    act(() => {
      root.render(
        createElement(AppBanners, {
          storageError: true,
          updateReady: false,
          newerVersion: false,
          onDismissStorage: () => {
            dismissed += 1;
          },
          onReload: () => {
            reloaded += 1;
          },
          onDismissUpdate: () => undefined,
        }),
      );
    });
    act(() => {
      container.querySelector('button')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    act(() => root.unmount());
    container.remove();
    expect(dismissed).toBe(1);
    expect(reloaded).toBe(0);
  });
});

describe('sound panel and storage persistence notice', () => {
  it('toggles sound and reports volume changes from the panel controls', () => {
    let enabled = false;
    let volume = 0.7;
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    const render = () =>
      act(() => {
        root.render(
          createElement(SoundPanel, {
            enabled,
            volume,
            onToggle: (next: boolean) => {
              enabled = next;
              render();
            },
            onVolumeChange: (next: number) => {
              volume = next;
              render();
            },
          }),
        );
      });
    render();
    expect(container.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    expect(container.textContent).toContain('70%');
    act(() => {
      container.querySelector<HTMLButtonElement>('[role="switch"]')?.click();
    });
    expect(enabled).toBe(true);
    expect(container.textContent).toContain('Tandem adds a soft second piano');
    act(() => {
      const input = container.querySelector<HTMLInputElement>('input[type="range"]');
      if (input) {
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setValue?.call(input, '40');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    expect(volume).toBe(0.4);
    expect(container.textContent).toContain('40%');
    act(() => root.unmount());
    container.remove();
  });

  it('reports persistent storage status and unsupported browsers', async () => {
    const persisted = vi.fn(async () => false);
    const persist = vi.fn(async () => true);
    setNavigatorStorage({ persisted, persist });
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(StoragePersistenceNotice));
      await Promise.resolve();
    });
    expect(persisted).toHaveBeenCalled();
    expect(container.querySelector('[role="status"]')?.getAttribute('data-status')).toBe('unknown');
    expect(container.textContent).toContain('asks the browser for persistent storage');
    act(() => root.unmount());

    resetPersistenceForTests();
    setNavigatorStorage(undefined);
    const second = createRoot(container);
    await act(async () => {
      second.render(createElement(StoragePersistenceNotice));
      await Promise.resolve();
    });
    expect(container.querySelector('[role="status"]')?.getAttribute('data-status')).toBe('unsupported');
    expect(container.textContent).toContain('can’t guarantee persistent storage');
    act(() => second.unmount());
    container.remove();
  });

  it('shows restore safety and recovery actions in the backup panel', () => {
    localStorage.setItem(
      PRE_RESTORE_KEY,
      JSON.stringify({ version: 1, savedAt: 1_700_000_000_000, data: { 'tandem.progress.v1': '{}' } }),
    );
    localStorage.setItem('tandem.progress.v1.recovery-deadbeef', '{"bad":true}');
    const html = renderStatic(
      createElement(BackupPanel, {
        open: true,
        onToggle: () => undefined,
        now: 1_700_000_100_000,
        onDataRestored: () => undefined,
        hasData: true,
        firstActivityAt: 1_699_000_000_000,
      }),
    );
    expect(html).toContain('Undo last restore');
    expect(html).toContain('Download recovery data');
    expect(html).toContain('Download and delete recovery data');
    expect(html).toContain('Safety copy from');
  });
});

describe('app shell', () => {
  it('renders the live screen, header, console and footer', async () => {
    const { default: App } = await import('../src/App');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(App));
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Tandem');
    expect(container.textContent).toContain('All 88 keys');
    expect(container.textContent).toContain('No account');
    expect(container.querySelector('[data-view="live"]')).not.toBeNull();

    await act(async () => {
      window.dispatchEvent(new CustomEvent('tandem:storage-error'));
    });
    expect(container.textContent).toContain('couldn’t save to this device’s storage');
    const dismiss = [...container.querySelectorAll('button')].find(
      (button) => button.textContent === 'Dismiss',
    );
    await act(async () => {
      dismiss?.click();
    });
    expect(container.textContent).not.toContain('couldn’t save to this device’s storage');
    act(() => root.unmount());
    container.remove();
  });

  it('shows the newer-version warning when stored progress is from a future schema', async () => {
    localStorage.setItem('tandem.progress.v1', JSON.stringify({ version: 99, exercises: {} }));
    const { progressStore } = await import('../src/state/progress');
    progressStore.get();
    const { default: App } = await import('../src/App');
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(createElement(App));
      await Promise.resolve();
    });
    expect(container.textContent).toContain('Saved Tandem data was written by a newer app version');
    act(() => root.unmount());
    container.remove();
  });
});

function renderStatic(element: Parameters<typeof renderToStaticMarkup>[0]) {
  return renderToStaticMarkup(element);
}
