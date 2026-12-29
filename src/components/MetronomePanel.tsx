import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useMetronome } from '../hooks/useMetronome';
import { usePersistentState } from '../hooks/usePersistentState';
import { MinusIcon, PlayIcon, PlusIcon, StopIcon } from './Icons';

const BPM_MIN = 40;
const BPM_MAX = 208;
const BEAT_OPTIONS = [2, 3, 4, 6] as const;

interface MetronomeSettings {
  bpm: number;
  beats: number;
}

function isMetronomeSettings(value: unknown): value is MetronomeSettings {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.bpm === 'number' &&
    Number.isInteger(candidate.bpm) &&
    candidate.bpm >= BPM_MIN &&
    candidate.bpm <= BPM_MAX &&
    typeof candidate.beats === 'number' &&
    (BEAT_OPTIONS as readonly number[]).includes(candidate.beats)
  );
}

function clampBpm(bpm: number): number {
  return Math.min(BPM_MAX, Math.max(BPM_MIN, Math.round(bpm)));
}

export function MetronomePanel() {
  const [settings, setSettings] = usePersistentState<MetronomeSettings>(
    'tandem.metronome',
    { bpm: 80, beats: 4 },
    isMetronomeSettings,
  );
  const [draft, setDraft] = useState(String(settings.bpm));
  const tapsRef = useRef<number[]>([]);
  const metronome = useMetronome(settings.bpm, settings.beats);

  useEffect(() => {
    setDraft(String(settings.bpm));
  }, [settings.bpm]);

  const setBpm = (next: number) => {
    const safe = clampBpm(next);
    setSettings((previous) => (previous.bpm === safe ? previous : { ...previous, bpm: safe }));
  };

  const adjustBpm = (delta: number) => {
    setSettings((previous) => {
      const next = clampBpm(previous.bpm + delta);
      return previous.bpm === next ? previous : { ...previous, bpm: next };
    });
  };

  const handleDraftChange = (raw: string) => {
    setDraft(raw);
    const parsed = Number(raw);
    if (
      raw.trim() !== '' &&
      Number.isInteger(parsed) &&
      parsed >= BPM_MIN &&
      parsed <= BPM_MAX
    ) {
      setSettings((previous) => (previous.bpm === parsed ? previous : { ...previous, bpm: parsed }));
    }
  };

  const commitDraft = () => {
    const parsed = Number(draft);
    if (draft.trim() !== '' && Number.isFinite(parsed)) {
      setBpm(parsed);
    } else {
      setDraft(String(settings.bpm));
    }
  };

  const handleTap = () => {
    const now = performance.now();
    const recent = tapsRef.current.filter((time) => now - time < 2000);
    recent.push(now);
    tapsRef.current = recent.slice(-5);
    if (recent.length < 2) return;

    let total = 0;
    for (let index = 1; index < recent.length; index += 1) {
      total += recent[index] - recent[index - 1];
    }
    const averageInterval = total / (recent.length - 1);
    if (averageInterval > 0) setBpm(60000 / averageInterval);
  };

  const setBeats = (beats: number) => {
    setSettings((previous) => (previous.beats === beats ? previous : { ...previous, beats }));
  };

  return (
    <section className="panel metronome-panel" aria-labelledby="metronome-title">
      <div className="panel-heading">
        <div>
          <h3 id="metronome-title">Metronome</h3>
          <p>Clicks aloud, even with Tandem’s piano switched off.</p>
        </div>
        <div className="beat-dots" aria-hidden="true">
          {Array.from({ length: settings.beats }, (_, index) => {
            const isCurrent = metronome.running && metronome.beat === index;
            return (
              <span
                key={`${index}-${isCurrent ? metronome.pulse : 'rest'}`}
                className="beat-dot"
                data-current={isCurrent}
                data-downbeat={index === 0}
              />
            );
          })}
        </div>
      </div>

      <div className="metronome-controls">
        <button
          type="button"
          className="transport-button"
          data-running={metronome.running}
          onClick={metronome.toggle}
          aria-label={metronome.running ? 'Stop metronome' : 'Start metronome'}
        >
          {metronome.running ? <StopIcon size={24} /> : <PlayIcon size={26} />}
        </button>

        <div className="tempo-control">
          <div className="tempo-row">
            <button
              type="button"
              className="step-button"
              onClick={() => adjustBpm(-1)}
              aria-label="One beat per minute slower"
            >
              <MinusIcon />
            </button>

            <label className="tempo-display">
              <span className="sr-only">Tempo in beats per minute</span>
              <input
                className="tempo-input"
                type="number"
                inputMode="numeric"
                min={BPM_MIN}
                max={BPM_MAX}
                step={1}
                value={draft}
                style={{ width: `${Math.max(2, Math.min(3, draft.length))}ch` }}
                onChange={(event) => handleDraftChange(event.target.value)}
                onBlur={commitDraft}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') event.currentTarget.blur();
                }}
              />
              <span className="tempo-unit">BPM</span>
            </label>

            <button
              type="button"
              className="step-button"
              onClick={() => adjustBpm(1)}
              aria-label="One beat per minute faster"
            >
              <PlusIcon />
            </button>

            <button type="button" className="tap-button" onClick={handleTap}>
              Tap tempo
            </button>
          </div>

          <input
            className="range tempo-slider"
            type="range"
            min={BPM_MIN}
            max={BPM_MAX}
            step={1}
            value={settings.bpm}
            style={
              {
                '--fill': `${((settings.bpm - BPM_MIN) / (BPM_MAX - BPM_MIN)) * 100}%`,
              } as CSSProperties
            }
            onChange={(event) => setBpm(Number(event.target.value))}
            aria-label="Tempo"
          />
        </div>

        <fieldset className="meter-control">
          <legend>Beats per bar</legend>
          <div className="segmented">
            {BEAT_OPTIONS.map((beats) => (
              <button
                key={beats}
                type="button"
                className="segment"
                aria-pressed={settings.beats === beats}
                onClick={() => setBeats(beats)}
              >
                {beats}
              </button>
            ))}
          </div>
        </fieldset>
      </div>

      <p className="sr-only" role="status">
        {metronome.running
          ? `Metronome running at ${settings.bpm} beats per minute, ${settings.beats} beats per bar.`
          : 'Metronome stopped.'}
      </p>
    </section>
  );
}
