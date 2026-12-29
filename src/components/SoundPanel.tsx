import type { CSSProperties } from 'react';
import { SpeakerIcon } from './Icons';

interface SoundPanelProps {
  enabled: boolean;
  volume: number;
  onToggle(next: boolean): void;
  onVolumeChange(next: number): void;
}

export function SoundPanel({ enabled, volume, onToggle, onVolumeChange }: SoundPanelProps) {
  const percent = Math.round(volume * 100);

  return (
    <section className="panel sound-panel" aria-labelledby="sound-title">
      <div className="panel-heading">
        <div>
          <h3 id="sound-title">Tandem piano</h3>
          <p>
            {enabled
              ? 'On — Tandem adds a soft second piano underneath your playing.'
              : 'Off — your piano is the only one you hear.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Tandem piano sound"
          className="switch"
          data-on={enabled}
          onClick={() => onToggle(!enabled)}
        >
          <span className="switch-thumb" aria-hidden="true" />
        </button>
      </div>

      <div className="volume-row" data-disabled={!enabled}>
        <label htmlFor="piano-volume">Volume</label>
        <input
          id="piano-volume"
          className="range range--volume"
          type="range"
          min={0}
          max={100}
          step={1}
          value={percent}
          style={{ '--fill': `${percent}%` } as CSSProperties}
          disabled={!enabled}
          onChange={(event) => onVolumeChange(Number(event.target.value) / 100)}
        />
        <output htmlFor="piano-volume">{percent}%</output>
      </div>

      <p className="sound-note">
        <SpeakerIcon />
        <span>
          {enabled
            ? 'Turn Local Control off on your piano if you want to hear only Tandem’s piano.'
            : 'Your keyboard keeps its own sound. Clicks are separate and always available.'}
        </span>
      </p>
    </section>
  );
}
