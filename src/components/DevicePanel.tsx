import type { MidiDeviceInfo, MidiSnapshot } from '../midi';
import { KeyboardIcon, PedalIcon } from './Icons';

interface DevicePanelProps {
  snapshot: MidiSnapshot;
  /** Running inside the Capacitor iPad wrapper (CoreMIDI, no Chrome). */
  nativeIos?: boolean;
  activeInput: MidiDeviceInfo | null;
  hadDevice: boolean;
  pedalDown: boolean;
  eventCount: number;
  onSelectInput(inputId: string): void;
}

type StampTone = 'ok' | 'busy' | 'neutral' | 'warn';

function getStamp(snapshot: MidiSnapshot, hadDevice: boolean): { label: string; tone: StampTone } {
  switch (snapshot.phase) {
    case 'requesting':
      return { label: 'Looking', tone: 'busy' };
    case 'connected':
      return { label: 'Listening', tone: 'ok' };
    case 'no-device':
      return hadDevice ? { label: 'Unplugged', tone: 'warn' } : { label: 'No signal', tone: 'neutral' };
    case 'denied':
      return { label: 'Blocked', tone: 'warn' };
    case 'error':
      return { label: 'Error', tone: 'warn' };
    case 'unsupported':
      return { label: 'No MIDI', tone: 'warn' };
  }
}

export function DevicePanel({
  snapshot,
  nativeIos = false,
  activeInput,
  hadDevice,
  pedalDown,
  eventCount,
  onSelectInput,
}: DevicePanelProps) {
  const connectedInputs = snapshot.inputs.filter((input) => input.connected);
  const isConnected = snapshot.phase === 'connected' && activeInput !== null;
  const stamp = getStamp(snapshot, hadDevice);

  let deviceName = 'No piano yet';
  let deviceMeta = 'Waiting for a USB MIDI input';
  if (isConnected) {
    deviceName = activeInput.name;
    deviceMeta = activeInput.manufacturer
      ? `USB MIDI from ${activeInput.manufacturer}`
      : 'USB MIDI input';
  } else if (snapshot.phase === 'requesting') {
    deviceName = 'Looking for your piano';
    deviceMeta = nativeIos ? 'Waiting for CoreMIDI' : 'Waiting for Chrome’s permission';
  } else if (snapshot.phase === 'denied') {
    deviceName = 'Permission needed';
    deviceMeta = nativeIos ? 'MIDI access is off for Tandem' : 'Chrome blocked MIDI for this page';
  } else if (snapshot.phase === 'unsupported') {
    deviceName = nativeIos ? 'CoreMIDI needed' : 'Chrome needed';
    deviceMeta = nativeIos
      ? 'The CoreMIDI plugin is not loaded'
      : 'Web MIDI is unavailable in this browser';
  } else if (snapshot.phase === 'error') {
    deviceName = 'MIDI unavailable';
    deviceMeta = nativeIos
      ? 'CoreMIDI could not open the connection'
      : 'Chrome could not open the connection';
  } else if (hadDevice) {
    deviceName = 'Piano disconnected';
    deviceMeta = 'Waiting for the USB cable to come back';
  }

  return (
    <aside className="device-panel" aria-labelledby="device-panel-title">
      <div className="device-panel-head">
        <h2 id="device-panel-title">Your piano</h2>
      </div>

      <span className="tag-stamp" data-tone={stamp.tone} aria-hidden="true">
        {stamp.label}
      </span>

      <div className="device-identity">
        <div className="device-icon" aria-hidden="true">
          <KeyboardIcon size={28} />
        </div>
        <div className="device-identity-copy">
          <p className="device-name">{deviceName}</p>
          <p className="device-meta">{deviceMeta}</p>
        </div>
      </div>

      {connectedInputs.length > 1 && (
        <label className="input-picker">
          <span>MIDI input</span>
          <select
            value={activeInput?.id ?? ''}
            onChange={(event) => onSelectInput(event.target.value)}
          >
            {connectedInputs.map((input) => (
              <option key={input.id} value={input.id}>
                {input.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <dl className="device-facts">
        <div className="device-fact">
          <dt>Sustain pedal</dt>
          <dd>
            <span className="pedal-state" data-down={isConnected && pedalDown}>
              <span className="pedal-state-dot" aria-hidden="true" />
              {isConnected ? (pedalDown ? 'Down' : 'Up') : '—'}
            </span>
          </dd>
        </div>
        <div className="device-fact">
          <dt>Messages heard</dt>
          <dd className="numeric">{isConnected ? eventCount : '—'}</dd>
        </div>
      </dl>

      <p className="panel-tip">
        <PedalIcon size={18} />
        <span>
          Hold the pedal, play a note, then release the key. It stays lit until you lift the pedal.
        </span>
      </p>

      <details className="help-details">
        <summary>Piano not showing up?</summary>
        {nativeIos ? (
          <ul>
            <li>
              Connect your piano’s USB MIDI port (often labelled USB TO HOST) to your iPad with
              the right USB adapter or Camera Connection Kit, then power the piano on.
            </li>
            <li>If your piano has a 5-pin MIDI OUT port instead, connect it through a USB MIDI interface.</li>
            <li>If the iPad asks whether to trust the accessory, tap Trust.</li>
            <li>Close other apps that may be using the piano, then reseat the USB cable.</li>
            <li>USB MIDI needs no permission prompt — Tandem starts listening as soon as the piano appears.</li>
          </ul>
        ) : (
          <ul>
            <li>
              Connect your piano’s USB MIDI port (often labelled USB TO HOST) to your computer —
              on a phone or tablet, use a USB-C OTG adapter — then power the piano on.
            </li>
            <li>If your piano has a 5-pin MIDI OUT port instead, connect it through a USB MIDI interface.</li>
            <li>Close other apps that may be holding the MIDI port, then reseat the USB cable.</li>
            <li>
              In Chrome, allow MIDI devices for this page from the site controls beside the address
              bar, then try again.
            </li>
            <li>
              Web MIDI needs Chrome (or another Chromium browser) on HTTPS or localhost. On Android,
              use current Chrome for Android.
            </li>
          </ul>
        )}
      </details>
    </aside>
  );
}
