import { DevicePanel } from '../components/DevicePanel';
import { WaveIcon } from '../components/Icons';
import { KeyboardStage } from '../components/KeyboardStage';
import { MetronomePanel } from '../components/MetronomePanel';
import { SoundPanel } from '../components/SoundPanel';
import type { LivePiano } from '../hooks/useLivePiano';
import type { MidiDeviceInfo, MidiPhase, MidiSnapshot } from '../midi';
import { getHeroCopy } from './heroCopy';

export interface LiveViewProps {
  snapshot: MidiSnapshot;
  phase: MidiPhase;
  connect(): void;
  selectInput(inputId: string): void;
  activeInput: MidiDeviceInfo | null;
  hadDevice: boolean;
  nativeIos: boolean;
  live: LivePiano;
  soundEnabled: boolean;
  soundVolume: number;
  onSoundToggle(next: boolean): void;
  onSoundVolume(next: number): void;
}

export function LiveView({
  snapshot,
  phase,
  connect,
  selectInput,
  activeInput,
  hadDevice,
  nativeIos,
  live,
  soundEnabled,
  soundVolume,
  onSoundToggle,
  onSoundVolume,
}: LiveViewProps) {
  const copy = getHeroCopy(phase, hadDevice, nativeIos);
  const isRequesting = phase === 'requesting';
  let actionLabel: string | null = null;
  if (phase === 'no-device') actionLabel = hadDevice ? 'Look again' : 'Look for piano';
  if (phase === 'denied' || phase === 'error') actionLabel = 'Try again';

  return (
    <>
      <section className="hero" data-tone={copy.tone} aria-labelledby="hero-title">
        <div className="shell hero-grid">
          <div className="hero-copy">
            {copy.tone === 'live' && (
              <p className="state-line" data-tone={copy.tone}>
                <span className="state-line-mark" aria-hidden="true" />
                {copy.state}
              </p>
            )}
            <h1 id="hero-title">
              {copy.title}
              <span className="title-stop" aria-hidden="true" />
            </h1>
            {copy.steps ? (
              <div className="hero-status-block">
                <ol className="hero-steps">
                  {copy.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
                {phase === 'error' && snapshot.error && (
                  <p className="hero-error-detail">
                    {nativeIos ? 'CoreMIDI reported' : 'Chrome reported'}: {snapshot.error}
                  </p>
                )}
              </div>
            ) : (
              <p className="lede">{copy.body}</p>
            )}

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
                No account. Nothing leaves this {nativeIos ? 'iPad' : 'device'}.
              </p>
            </div>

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
              onToggle={onSoundToggle}
              onVolumeChange={onSoundVolume}
            />
          </div>
        </div>
      </section>
    </>
  );
}
