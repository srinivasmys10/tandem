import { BrandMark } from '../components/BrandMark';
import { StatusPill } from '../components/StatusPill';
import { LIBRARY } from '../music/exercises';
import type { MidiPhase } from '../midi';
import { VIEWS, ViewIcon, type ViewId } from './routing';

export function AppHeader({
  view,
  importedCount,
  phase,
}: {
  view: ViewId;
  importedCount: number;
  phase: MidiPhase;
}) {
  return (
    <header className="topbar">
      <div className="shell topbar-inner">
        <a className="brand brand-link" href="#live" aria-label="Tandem home">
          <BrandMark />
          <span className="brand-text">
            <span className="brand-name">Tandem</span>
            <span className="brand-tagline">Piano practise companion</span>
          </span>
        </a>

        <nav className="view-nav" aria-label="Sections">
          {VIEWS.map((entry) => (
            <a
              key={entry.id}
              className="view-tab"
              href={`#${entry.id}`}
              aria-current={view === entry.id ? 'page' : undefined}
              data-view-tab={entry.id}
            >
              <span className="view-tab-no" aria-hidden="true">
                {entry.no}
              </span>
              {entry.label}
            </a>
          ))}
        </nav>

        <div className="topbar-meta">
          <span className="stage-chip">
            Local · {LIBRARY.length + importedCount} {LIBRARY.length + importedCount === 1 ? 'piece' : 'pieces'}
          </span>
          <StatusPill phase={phase} />
        </div>
      </div>
    </header>
  );
}

export function AppBanners({
  storageError,
  updateReady,
  newerVersion,
  onDismissStorage,
  onReload,
  onDismissUpdate,
}: {
  storageError: boolean;
  updateReady: boolean;
  newerVersion?: boolean;
  onDismissStorage(): void;
  onReload(): void;
  onDismissUpdate(): void;
}) {
  return (
    <>
      {newerVersion && (
        <div className="storage-warning newer-version-warning" role="alert">
          <div className="shell pwa-update-inner">
            <span>
              Saved Tandem data was written by a newer app version. This build won’t overwrite it —
              reload or update Tandem before making changes.
            </span>
            <div className="pwa-update-actions">
              <button type="button" className="button-primary button-compact" onClick={onReload}>
                Reload
              </button>
            </div>
          </div>
        </div>
      )}

      {storageError && (
        <div className="storage-warning" role="alert">
          <div className="shell pwa-update-inner">
            <span>
              Tandem couldn’t save to this device’s storage, so this change will be lost when you
              reload. Check that storage isn’t full or blocked in private browsing.
            </span>
            <div className="pwa-update-actions">
              <button
                type="button"
                className="button-primary button-compact"
                onClick={onDismissStorage}
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      {updateReady && (
        <div className="pwa-update" role="status">
          <div className="shell pwa-update-inner">
            <span>A new version of Tandem is ready.</span>
            <div className="pwa-update-actions">
              <button
                type="button"
                className="button-primary button-compact"
                onClick={onReload}
              >
                Reload
              </button>
              <button
                type="button"
                className="button-ghost button-compact"
                onClick={onDismissUpdate}
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function AppFooter() {
  return (
    <footer className="footer">
      <div className="shell footer-inner">
        <p>
          <span className="footer-stage">Tandem</span>
          Live keys, a twelve-piece core curriculum, a 25-piece Songbook, your own imported
          scores, focus sessions and progress — kept on this device.
        </p>
        <p>No account · No network · Back up anytime from Progress.</p>
      </div>
    </footer>
  );
}

export function BottomNav({ view }: { view: ViewId }) {
  return (
    <nav className="bottom-nav" aria-label="Sections">
      {VIEWS.map((entry) => (
        <a
          key={entry.id}
          className="bottom-tab"
          href={`#${entry.id}`}
          aria-current={view === entry.id ? 'page' : undefined}
          data-bottom-tab={entry.id}
        >
          <ViewIcon id={entry.id} size={22} />
          <span className="bottom-tab-label">{entry.label}</span>
        </a>
      ))}
    </nav>
  );
}
