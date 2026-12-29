import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from './audio/audioEngine';
import { BrandMark } from './components/BrandMark';
import { DevicePanel } from './components/DevicePanel';
import { KeyboardStage } from './components/KeyboardStage';
import { MetronomePanel } from './components/MetronomePanel';
import { SoundPanel } from './components/SoundPanel';
import { StatusPill } from './components/StatusPill';
import { WaveIcon } from './components/Icons';
import { useLivePiano } from './hooks/useLivePiano';
import { useMidi } from './hooks/useMidi';
import { usePersistentState } from './hooks/usePersistentState';
import { getMidiInput, type MidiPhase } from './midi';
import { isNativeIos } from './platform';
import { practiceInput } from './practice/input';
import { registerServiceWorker, reloadForUpdate } from './pwa';
import { LIBRARY } from './music/exercises';
import { importsStore } from './state/imports';
import { shortcutsStore, shouldIgnoreShortcut, type ShortcutAction } from './state/shortcuts';
import { useStore } from './state/store';
import { FocusView } from './views/FocusView';
import { PracticeView, type PracticeActions } from './views/PracticeView';
import { ProgressView } from './views/ProgressView';

interface HeroCopy {
  state: string;
  title: string;
  body: string;
  tone: 'live' | 'warn';
}

function getHeroCopy(phase: MidiPhase, hadDevice: boolean, nativeIos: boolean): HeroCopy {
  switch (phase) {
    case 'requesting':
      return {
        state: 'Connecting',
        title: 'Looking for your piano',
        body: nativeIos
          ? 'Connect the P-45 to your iPad and switch it on. Tandem listens through CoreMIDI — there is no permission prompt to approve.'
          : 'Approve Chrome’s MIDI prompt if it appears, then press a key on the P-45 and watch the keyboard light up.',
        tone: 'live',
      };
    case 'connected':
      return {
        state: 'Connected and listening',
        title: 'Play something',
        body: 'Every key you press lights up below. Try a low note, a high note, a chord — then hold the sustain pedal and let go.',
        tone: 'live',
      };
    case 'no-device':
      return hadDevice
        ? {
            state: 'Piano unplugged',
            title: 'The cable came loose',
            body: 'Plug the USB cable back in and check the P-45 is powered on. Tandem reconnects by itself and clears any held notes.',
            tone: 'warn',
          }
        : {
            state: 'Connect your P-45',
            title: 'Let’s hear your piano',
            body: nativeIos
              ? 'Connect the P-45’s USB TO HOST port to your iPad with a USB-B adapter or Camera Connection Kit, then switch it on. Tandem finds it by itself — there is nothing to install.'
              : 'Plug the P-45 into your Mac with a USB-B cable and switch it on. Tandem finds it by itself — there is nothing to install.',
            tone: 'live',
          };
    case 'denied':
      return nativeIos
        ? {
            state: 'MIDI access blocked',
            title: 'Tandem can’t reach the piano',
            body: 'Allow MIDI devices for Tandem in Settings, then try again. Tandem only listens to notes and pedals on this iPad.',
            tone: 'warn',
          }
        : {
            state: 'MIDI permission blocked',
            title: 'Chrome is holding the keys',
            body: 'Allow MIDI devices for this page in Chrome’s site settings, then try again. Tandem only listens to notes and pedals on this Mac.',
            tone: 'warn',
          };
    case 'error':
      return {
        state: 'Connection interrupted',
        title: 'We couldn’t open MIDI',
        body: 'Check that the piano is switched on and the USB cable is seated, then try again.',
        tone: 'warn',
      };
    case 'unsupported':
      return nativeIos
        ? {
            state: 'MIDI unavailable',
            title: 'Tandem can’t reach CoreMIDI',
            body: 'Rebuild the app in Xcode so the TandemMidi plugin is included, then reopen it.',
            tone: 'warn',
          }
        : {
            state: 'Browser check',
            title: 'This browser can’t hear MIDI yet',
            body: 'Open Tandem in Chrome on your Mac, from localhost or HTTPS. Web MIDI is built into Chrome, so the P-45 connects over USB with no extra software.',
            tone: 'warn',
          };
  }
}

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const isVolume = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;

// ── Views & hash routing ────────────────────────────────────────────────

const VIEWS = [
  { id: 'live', no: '01', label: 'Live' },
  { id: 'practice', no: '02', label: 'Practice' },
  { id: 'focus', no: '03', label: 'Focus' },
  { id: 'progress', no: '04', label: 'Progress' },
] as const;

type ViewId = (typeof VIEWS)[number]['id'];

function viewFromHash(): ViewId {
  const hash = window.location.hash.replace(/^#\/?/, '').toLowerCase();
  return VIEWS.some((view) => view.id === hash) ? (hash as ViewId) : 'live';
}

function useHashView(): ViewId {
  const [view, setView] = useState<ViewId>(() => viewFromHash());
  useEffect(() => {
    const onHashChange = () => setView(viewFromHash());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return view;
}

export default function App() {
  const midi = useMemo(() => getMidiInput(), []);
  const { snapshot, connect, selectInput } = useMidi(midi);
  const activeInput = snapshot.inputs.find((input) => input.id === snapshot.activeInputId) ?? null;
  const live = useLivePiano(midi, activeInput?.id ?? null);

  const view = useHashView();
  const [updateReady, setUpdateReady] = useState(false);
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
        if (event.type === 'noteon') practiceInput.emit(event.note);
      }),
    [midi],
  );

  // Practice keyboard shortcuts. The player registers what each action does.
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

  // Start each view from the top.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [view]);

  // Register the production service worker (browser builds only).
  useEffect(
    () => registerServiceWorker({ onUpdateReady: () => setUpdateReady(true) }),
    [],
  );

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
  const copy = getHeroCopy(phase, hadDevice, nativeIos);
  const isRequesting = phase === 'requesting';

  let actionLabel: string | null = null;
  if (phase === 'no-device') actionLabel = hadDevice ? 'Look again' : 'Look for piano';
  if (phase === 'denied' || phase === 'error') actionLabel = 'Try again';

  let statusAnnouncement = '';
  if (phase === 'connected' && activeInput) {
    statusAnnouncement = `${activeInput.name} connected.`;
  } else if (phase === 'no-device') {
    statusAnnouncement = hadDevice ? 'Piano disconnected.' : 'No piano detected.';
  } else if (phase === 'denied') {
    statusAnnouncement = 'MIDI permission was blocked.';
  } else if (phase === 'error') {
    statusAnnouncement = 'MIDI connection failed.';
  } else if (phase === 'unsupported') {
    statusAnnouncement = nativeIos
      ? 'The CoreMIDI plugin is not loaded.'
      : 'Web MIDI is not available in this browser.';
  } else if (phase === 'requesting') {
    statusAnnouncement = 'Looking for your piano.';
  }

  return (
    <div className="app" data-view={view}>
      <div className="grain" aria-hidden="true" />

      <header className="topbar">
        <div className="shell topbar-inner">
          <a className="brand brand-link" href="#live" aria-label="Tandem home">
            <BrandMark />
            <span className="brand-text">
              <span className="brand-name">Tandem</span>
              <span className="brand-tagline">Piano practice companion</span>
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

      <p className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement}
      </p>

      {updateReady && (
        <div className="pwa-update" role="status">
          <div className="shell pwa-update-inner">
            <span>A new version of Tandem is ready.</span>
            <div className="pwa-update-actions">
              <button
                type="button"
                className="button-primary button-compact"
                onClick={() => reloadForUpdate()}
              >
                Reload
              </button>
              <button
                type="button"
                className="button-ghost button-compact"
                onClick={() => setUpdateReady(false)}
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      )}

      <main>
        {view === 'live' && (
          <>
            <section className="hero" aria-labelledby="hero-title">
              <div className="shell hero-grid">
                <div className="hero-copy">
                  <p className="state-line" data-tone={copy.tone}>
                    <span className="state-line-mark" aria-hidden="true" />
                    {copy.state}
                  </p>
                  <h1 id="hero-title">
                    {copy.title}
                    <span className="title-stop" aria-hidden="true" />
                  </h1>
                  <p className="lede">{copy.body}</p>

                  <div className="hero-actions">
                    {isRequesting && (
                      <button type="button" className="button-primary" disabled>
                        <span className="button-spinner" aria-hidden="true" />
                        {nativeIos ? 'Looking for your piano' : 'Waiting for Chrome'}
                      </button>
                    )}

                    {actionLabel && (
                      <button type="button" className="button-primary" onClick={() => void connect()}>
                        <WaveIcon size={20} />
                        {actionLabel}
                      </button>
                    )}

                    {phase === 'connected' && (
                      <div className="listening-block" role="status">
                        <span className="listening-bars" aria-hidden="true">
                          <span />
                          <span />
                          <span />
                          <span />
                        </span>
                        <span>
                          {live.state.eventCount === 0
                            ? 'Listening for your first note'
                            : live.state.pedalDown
                              ? 'Pedal down — still listening'
                              : 'Listening for notes'}
                        </span>
                      </div>
                    )}

                    <p className="privacy-line">
                      No account. Nothing leaves this {nativeIos ? 'iPad' : 'Mac'}.
                    </p>
                  </div>

                  {phase === 'denied' && (
                    <div className="hero-notice" role="alert">
                      {nativeIos ? (
                        <>
                          <strong>MIDI access is off.</strong>
                          <span>Allow MIDI devices for Tandem in Settings, then choose Try again.</span>
                        </>
                      ) : (
                        <>
                          <strong>Chrome blocked MIDI for this page.</strong>
                          <span>
                            Open the site controls beside Chrome’s address bar, set MIDI devices to Allow,
                            then choose Try again.
                          </span>
                        </>
                      )}
                    </div>
                  )}

                  {phase === 'error' && snapshot.error && (
                    <div className="hero-notice" role="alert">
                      <strong>{nativeIos ? 'CoreMIDI reported:' : 'Chrome reported:'}</strong>
                      <span>{snapshot.error}</span>
                    </div>
                  )}
                </div>

                <DevicePanel
                  snapshot={snapshot}
                  nativeIos={nativeIos}
                  activeInput={activeInput}
                  hadDevice={hadDevice}
                  pedalDown={live.state.pedalDown}
                  eventCount={live.state.eventCount}
                  onSelectInput={selectInput}
                />
              </div>
            </section>

            <KeyboardStage live={live} />

            <section className="console" aria-labelledby="console-title">
              <div className="shell">
                <div className="console-head">
                  <h2 id="console-title">Console</h2>
                  <p>Keep time with clicks, and add a Tandem piano layer if you want one.</p>
                </div>
                <div className="tools">
                  <MetronomePanel />
                  <SoundPanel
                    enabled={soundEnabled}
                    volume={soundVolume}
                    onToggle={handleSoundToggle}
                    onVolumeChange={setSoundVolume}
                  />
                </div>
              </div>
            </section>
          </>
        )}

        {view === 'practice' && (
          <PracticeView
            live={live}
            midiPhase={phase}
            registerActions={registerPracticeActions}
            shortcuts={shortcuts}
          />
        )}

        {view === 'focus' && (
          <FocusView
            live={live}
            midiPhase={phase}
            soundEnabled={soundEnabled}
            soundVolume={soundVolume}
            onSoundToggle={handleSoundToggle}
            onSoundVolume={setSoundVolume}
          />
        )}

        {view === 'progress' && <ProgressView />}
      </main>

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
    </div>
  );
}
