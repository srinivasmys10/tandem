import type { MidiPhase } from '../midi';

export interface HeroCopy {
  state: string;
  title: string;
  body: string;
  tone: 'live' | 'warn';
  /** Calm numbered recovery steps for warning states. */
  steps?: string[];
}

export function getHeroCopy(phase: MidiPhase, hadDevice: boolean, nativeIos: boolean): HeroCopy {
  switch (phase) {
    case 'requesting':
      return {
        state: 'Connecting',
        title: 'Looking for your piano',
        body: nativeIos
          ? 'Connect your piano to your iPad and switch it on. Tandem listens through CoreMIDI — there is no permission prompt to approve.'
          : 'Approve Chrome’s MIDI prompt if it appears, then press a key on your piano and watch the keyboard light up.',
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
            body: 'Plug the USB cable back in and check your piano is powered on. Tandem reconnects by itself and clears any held notes.',
            tone: 'warn',
          }
        : {
            state: 'Connect your piano',
            title: 'Let’s hear your piano',
            body: nativeIos
              ? 'Connect your piano’s USB MIDI port to your iPad (using a USB adapter or Camera Connection Kit if needed), then switch it on. Tandem finds it by itself — there is nothing to install.'
              : 'Plug your piano into your computer or phone with a USB cable and switch it on. Tandem finds it by itself — there is nothing to install.',
            tone: 'live',
          };
    case 'denied':
      return nativeIos
        ? {
            state: 'MIDI access blocked',
            title: 'Allow MIDI for Tandem',
            body: 'Allow MIDI devices for Tandem in Settings, then try again.',
            tone: 'warn',
            steps: [
              'Open Settings and allow MIDI devices for Tandem.',
              'Return to Tandem and wait a moment for it to reconnect.',
              'Choose Try again below. Tandem only listens to notes and pedals on this iPad.',
            ],
          }
        : {
            state: 'MIDI permission blocked',
            title: 'Allow MIDI in Chrome',
            body: 'Allow MIDI devices for this site in Chrome, then try again.',
            tone: 'warn',
            steps: [
              'Open the site controls beside the address bar (the icon to the left of the URL).',
              'Set MIDI devices to Allow.',
              'Choose Try again below. Tandem only listens to notes and pedals on this device.',
            ],
          };
    case 'error':
      return {
        state: 'Connection interrupted',
        title: 'Tandem couldn’t open MIDI',
        body: 'Check that the piano is switched on and the USB cable is seated, then try again.',
        tone: 'warn',
        steps: [
          'Check that the piano is switched on and the USB cable is seated.',
          'Choose Try again below.',
        ],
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
            body: 'Open Tandem in Chrome on a computer or an Android phone, from localhost or HTTPS. Web MIDI is built into Chrome, so a USB MIDI piano connects with no extra software.',
            tone: 'warn',
          };
  }
}

export function getStatusAnnouncement(
  phase: MidiPhase,
  hadDevice: boolean,
  nativeIos: boolean,
  activeInputName: string | null,
): string {
  if (phase === 'connected' && activeInputName) {
    return `${activeInputName} connected.`;
  }
  if (phase === 'no-device') return hadDevice ? 'Piano disconnected.' : 'No piano detected.';
  if (phase === 'denied') return 'MIDI permission was blocked.';
  if (phase === 'error') return 'MIDI connection failed.';
  if (phase === 'unsupported') {
    return nativeIos
      ? 'The CoreMIDI plugin is not loaded.'
      : 'Web MIDI is not available in this browser.';
  }
  if (phase === 'requesting') return 'Looking for your piano.';
  return '';
}
