import { useEffect, useState } from 'react';
import {
  DEFAULT_SHORTCUTS,
  SHORTCUT_DEFS,
  remapShortcut,
  shortcutFromEvent,
  shortcutLabel,
  shortcutsStore,
  type ShortcutAction,
} from '../../state/shortcuts';
import { useStore } from '../../state/store';
import { ProgressSection } from './ProgressSection';

export interface ShortcutsPanelProps {
  open: boolean;
  onToggle: (open: boolean) => void;
}

export function ShortcutsPanel({ open, onToggle }: ShortcutsPanelProps) {
  const shortcuts = useStore(shortcutsStore);
  const [capturing, setCapturing] = useState<ShortcutAction | null>(null);
  const [captureNote, setCaptureNote] = useState('');
  const [shortcutNote, setShortcutNote] = useState('');
  // ── Shortcut capture ───────────────────────────────────────────────────

  useEffect(() => {
    if (!capturing) return;
    const def = SHORTCUT_DEFS.find((entry) => entry.id === capturing);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape' || event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setCapturing(null);
        setShortcutNote(`Cancelled — “${def?.label}” keeps ${shortcutLabel(shortcutsStore.get()[capturing]) ?? 'its key'}.`);
        return;
      }
      if (event.repeat) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const code = shortcutFromEvent(event);
      if (!code) {
        setCaptureNote('That key can’t be used here. Try a letter, number, Space, Enter or an arrow.');
        return;
      }
      const map = shortcutsStore.get();
      const conflict = SHORTCUT_DEFS.find((entry) => entry.id !== capturing && map[entry.id] === code);
      shortcutsStore.set(remapShortcut(map, capturing, code));
      const label = shortcutLabel(code) ?? code;
      setShortcutNote(
        conflict
          ? `${label} was assigned to “${conflict.label}” — the two keys swapped.`
          : `“${def?.label}” is now ${label}.`,
      );
      setCaptureNote('');
      setCapturing(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [capturing]);

  const startCapture = (action: ShortcutAction) => {
    setCaptureNote(`Listening for a new key for “${SHORTCUT_DEFS.find((entry) => entry.id === action)?.label}”. Escape cancels.`);
    setShortcutNote('');
    setCapturing(action);
  };

  const resetShortcuts = () => {
    setCapturing(null);
    shortcutsStore.set({ ...DEFAULT_SHORTCUTS });
    setCaptureNote('');
    setShortcutNote('Shortcuts reset to the defaults.');
  };


  return (
    <ProgressSection
      id="progress-shortcuts"
      className="progress-shortcuts"
      titleId="shortcuts-title"
      title="Keyboard controls"
      description="Active in Practise. Choose Change, then press the key you want."
      open={open}
      onToggle={onToggle}
    >
            <div className="progress-card-toolbar">
              <button type="button" className="row-action" onClick={resetShortcuts}>
                Reset defaults
              </button>
            </div>
            <ul className="shortcut-list">
              {SHORTCUT_DEFS.map((def) => {
                const code = shortcuts[def.id];
                const label = shortcutLabel(code) ?? code;
                const isCapturing = capturing === def.id;
                return (
                  <li key={def.id} className="shortcut-row" data-action={def.id}>
                    <span className="shortcut-text">
                      <strong>{def.label}</strong>
                      <span>{def.hint}</span>
                    </span>
                    <kbd className="shortcut-key" data-capturing={isCapturing ? 'true' : 'false'}>
                      {isCapturing ? 'Press a key…' : label}
                    </kbd>
                    <button
                      type="button"
                      className="row-action"
                      data-capturing={isCapturing ? 'true' : 'false'}
                      aria-label={`Change shortcut for ${def.label}`}
                      onClick={() => (isCapturing ? setCapturing(null) : startCapture(def.id))}
                    >
                      {isCapturing ? 'Cancel' : 'Change'}
                    </button>
                  </li>
                );
              })}
            </ul>
            {captureNote && capturing && (
              <p className="shortcut-capture-note" role="status" aria-live="assertive">
                {captureNote}
              </p>
            )}
            {shortcutNote && (
              <p className="shortcut-note" role="status" aria-live="polite">
                {shortcutNote}
              </p>
            )}
    </ProgressSection>
  );
}
