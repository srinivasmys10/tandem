import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from './audio/audioEngine';
import { ViewErrorBoundary } from './components/ViewErrorBoundary';
import { useLivePianoSnapshot, useLivePianoStore, type LivePianoStore } from './hooks/useLivePiano';
import { useMidi } from './hooks/useMidi';
import { usePersistentState } from './hooks/usePersistentState';
import { getMidiInput, isPercussionChannel } from './midi';
import { isNativeIos } from './platform';
import { practiceInput } from './practice/input';
import { registerServiceWorker, reloadForUpdate } from './pwa';
import { importsStore } from './state/imports';
import { shortcutsStore, shouldIgnoreShortcut, type ShortcutAction } from './state/shortcuts';
import {
  NEWER_STORE_VERSION_EVENT,
  STORAGE_ERROR_EVENT,
  findNewerVersionStores,
  useStore,
} from './state/store';
import type { PracticeActions } from './views/PracticeView';
import type { FocusViewProps } from './views/FocusView';
import type { MidiPhase } from './midi';
import type { ShortcutMap } from './state/shortcuts';
import { AppBanners, AppFooter, AppHeader, BottomNav } from './app/AppChrome';
import { getStatusAnnouncement } from './app/heroCopy';
import { LiveView, type LiveViewProps } from './app/LiveView';
import { useHashView } from './app/routing';

// Route views load on demand so the Live screen stays small.
const PracticeView = lazy(() =>
  import('./views/PracticeView').then((module) => ({ default: module.PracticeView })),
);
const FocusView = lazy(() =>
  import('./views/FocusView').then((module) => ({ default: module.FocusView })),
);
const ProgressView = lazy(() =>
  import('./views/ProgressView').then((module) => ({ default: module.ProgressView })),
);

// Live MIDI state lives in an external store; only the active view that
// displays keys subscribes, so the shell, header and Progress view do not
// re-render for every incoming MIDI message.
function LiveRoute(props: Omit<LiveViewProps, 'live'> & { liveStore: LivePianoStore }) {
  const { liveStore, ...rest } = props;
  const live = useLivePianoSnapshot(liveStore);
  return <LiveView {...rest} live={live} />;
}

type PracticeRouteProps = {
  liveStore: LivePianoStore;
  midiPhase: MidiPhase;
  registerActions(actions: PracticeActions | null): void;
  shortcuts: ShortcutMap;
};

function PracticeRoute({ liveStore, ...rest }: PracticeRouteProps) {
  const live = useLivePianoSnapshot(liveStore);
  return <PracticeView {...rest} live={live} />;
}

function FocusRoute(props: Omit<FocusViewProps, 'live'> & { liveStore: LivePianoStore }) {
  const { liveStore, ...rest } = props;
  const live = useLivePianoSnapshot(liveStore);
  return <FocusView {...rest} live={live} />;
}

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isVolume = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

export default function App() {
  const midi = useMemo(() => getMidiInput(), []);
  const { snapshot, connect, selectInput } = useMidi(midi);
  const activeInput = snapshot.inputs.find((input) => input.id === snapshot.activeInputId) ?? null;
  const liveStore = useLivePianoStore(midi, activeInput?.id ?? null);

  const view = useHashView();
  const [updateReady, setUpdateReady] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [newerVersion, setNewerVersion] = useState(() => findNewerVersionStores().length > 0);
  const shortcuts = useStore(shortcutsStore);
  const importedCount = useStore(importsStore).imports.length;
  const practiceActionsRef = useRef<PracticeActions | null>(null);
  const registerPracticeActions = useCallback((actions: PracticeActions | null) => {
    practiceActionsRef.current = actions;
  }, []);

  // Every played note also feeds the exercise player on screen (if any).
  useEffect(
    () =>
      midi.onEvent((event) => {
        if (event.type === 'noteon' && !isPercussionChannel(event.channel)) {
          practiceInput.emit(event.note, event.timestamp);
        }
      }),
    [midi],
  );

  // Practise keyboard shortcuts. The player registers what each action does.
  useEffect(() => {
    if (view !== 'practice') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const actions = practiceActionsRef.current;
      if (!actions || event.repeat) return;
      if (shouldIgnoreShortcut(event)) return;
      const action = (Object.keys(shortcuts) as ShortcutAction[]).find(
        (key) => shortcuts[key] === event.code,
      );
      if (!action) return;
      if (actions.trigger(action)) event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, shortcuts]);

  // Start each view from the top, and move focus to the content on route
  // changes (not on first load) so keyboard and screen-reader users land there.
  const mainRef = useRef<HTMLElement | null>(null);
  const hasMountedRef = useRef(false);
  useEffect(() => {
    window.scrollTo(0, 0);
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [view]);

  // Register the production service worker (browser builds only).
  useEffect(
    () => registerServiceWorker({ onUpdateReady: () => setUpdateReady(true) }),
    [],
  );

  // Tell the user when a write failed so a result is never silently lost.
  useEffect(() => {
    const onStorageError = () => setStorageError(true);
    window.addEventListener(STORAGE_ERROR_EVENT, onStorageError);
    return () => window.removeEventListener(STORAGE_ERROR_EVENT, onStorageError);
  }, []);

  // Warn when stored data comes from a newer build; those stores are read-only
  // rather than treated as corrupt and overwritten.
  useEffect(() => {
    const refreshNewer = () => setNewerVersion(findNewerVersionStores().length > 0);
    window.addEventListener(NEWER_STORE_VERSION_EVENT, refreshNewer);
    refreshNewer();
    return () => window.removeEventListener(NEWER_STORE_VERSION_EVENT, refreshNewer);
  }, []);

  const hadDeviceRef = useRef(false);
  useEffect(() => {
    if (snapshot.phase === 'connected') hadDeviceRef.current = true;
  }, [snapshot.phase]);
  const hadDevice = hadDeviceRef.current;

  const [soundEnabled, setSoundEnabled] = usePersistentState('tandem.sound.enabled', false, isBoolean);
  const [soundVolume, setSoundVolume] = usePersistentState('tandem.sound.volume', 0.7, isVolume);

  useEffect(() => {
    audioEngine.setPianoVolume(soundVolume);
  }, [soundVolume]);

  useEffect(() => {
    audioEngine.setPianoEnabled(soundEnabled);
  }, [soundEnabled]);

  // If sound was left on from a previous visit, unlock Web Audio on the first gesture.
  useEffect(() => {
    if (!soundEnabled) return;
    const unlock = () => {
      void audioEngine.unlock();
    };
    window.addEventListener('pointerdown', unlock, { once: true, capture: true });
    window.addEventListener('keydown', unlock, { once: true, capture: true });
    return () => {
      window.removeEventListener('pointerdown', unlock, { capture: true });
      window.removeEventListener('keydown', unlock, { capture: true });
    };
  }, [soundEnabled]);

  const handleSoundToggle = (next: boolean) => {
    audioEngine.setPianoEnabled(next);
    if (next) void audioEngine.unlock();
    setSoundEnabled(next);
  };

  const nativeIos = isNativeIos();
  const { phase } = snapshot;
  const statusAnnouncement = getStatusAnnouncement(
    phase,
    hadDevice,
    nativeIos,
    activeInput?.name ?? null,
  );

  return (
    <div className="app" data-view={view}>
      <div className="grain" aria-hidden="true" />
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>

      <AppHeader view={view} importedCount={importedCount} phase={phase} />

      <p className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </p>

      <AppBanners
        storageError={storageError}
        updateReady={updateReady}
        newerVersion={newerVersion}
        onDismissStorage={() => setStorageError(false)}
        onReload={() => reloadForUpdate()}
        onDismissUpdate={() => setUpdateReady(false)}
      />

      <main id="main-content" ref={mainRef} tabIndex={-1}>
        {view === 'live' && (
          <LiveRoute
            liveStore={liveStore}
            snapshot={snapshot}
            phase={phase}
            connect={() => void connect()}
            selectInput={selectInput}
            activeInput={activeInput}
            hadDevice={hadDevice}
            nativeIos={nativeIos}
            soundEnabled={soundEnabled}
            soundVolume={soundVolume}
            onSoundToggle={handleSoundToggle}
            onSoundVolume={setSoundVolume}
          />
        )}

        {view !== 'live' && (
          <ViewErrorBoundary key={view} label={view === 'focus' ? 'Focus' : view === 'progress' ? 'Progress' : 'Practise'}>
            <Suspense
              fallback={
                <div className="shell view-loading" role="status">
                  Loading…
                </div>
              }
            >
              {view === 'practice' && (
                <PracticeRoute
                  liveStore={liveStore}
                  midiPhase={phase}
                  registerActions={registerPracticeActions}
                  shortcuts={shortcuts}
                />
              )}

              {view === 'focus' && (
                <FocusRoute
                  liveStore={liveStore}
                  midiPhase={phase}
                  soundEnabled={soundEnabled}
                  soundVolume={soundVolume}
                  onSoundToggle={handleSoundToggle}
                  onSoundVolume={setSoundVolume}
                />
              )}

              {view === 'progress' && <ProgressView />}
            </Suspense>
          </ViewErrorBoundary>
        )}
      </main>

      <AppFooter />
      <BottomNav view={view} />
    </div>
  );
}
