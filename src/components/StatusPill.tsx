import type { MidiPhase } from '../midi';
import { isNativeIos } from '../platform';

const LABELS: Record<MidiPhase, string> = {
  requesting: 'Looking for piano',
  connected: 'Piano connected',
  'no-device': 'No piano found',
  denied: 'Permission blocked',
  error: 'MIDI error',
  unsupported: 'Open in Chrome',
};

type Tone = 'ok' | 'busy' | 'warn' | 'neutral';

const TONES: Record<MidiPhase, Tone> = {
  requesting: 'busy',
  connected: 'ok',
  'no-device': 'neutral',
  denied: 'warn',
  error: 'warn',
  unsupported: 'warn',
};

export function StatusPill({ phase }: { phase: MidiPhase }) {
  const label = phase === 'unsupported' && isNativeIos() ? 'CoreMIDI needed' : LABELS[phase];
  return (
    <span className="status-pill" data-tone={TONES[phase]}>
      <span className="status-pill-dot" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
