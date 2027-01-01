import { createPersistentStore } from './store';

/**
 * Remappable keyboard controls for the practise player. Bindings are stored as
 * `KeyboardEvent.code` values so they follow the physical keys on any layout.
 */

export type ShortcutAction =
  | 'startStop'
  | 'toggleWait'
  | 'toggleLoop'
  | 'toggleMetronome'
  | 'tempoDown'
  | 'tempoUp'
  | 'cycleHands'
  | 'toggleKeyboard'
  | 'toggleFalling'
  | 'stepBack'
  | 'stepForward';

export type ShortcutMap = Record<ShortcutAction, string>;

export interface ShortcutDef {
  id: ShortcutAction;
  label: string;
  hint: string;
}

export const SHORTCUT_KEY = 'tandem.shortcuts.v1';

export const SHORTCUT_DEFS: readonly ShortcutDef[] = [
  { id: 'startStop', label: 'Start / stop', hint: 'Begin the pass, or stop it' },
  { id: 'toggleWait', label: 'Wait / timed mode', hint: 'Switch between waiting for you and playing in time' },
  { id: 'toggleLoop', label: 'Loop', hint: 'Repeat the chosen bars' },
  { id: 'toggleMetronome', label: 'Metronome clicks', hint: 'Hear clicks during timed play' },
  { id: 'tempoDown', label: 'Slower', hint: 'Step the tempo down 5%' },
  { id: 'tempoUp', label: 'Faster', hint: 'Step the tempo up 5%' },
  { id: 'cycleHands', label: 'Hands', hint: 'Both → left → right' },
  { id: 'toggleKeyboard', label: 'On-screen keyboard', hint: 'Show or hide the practise keys' },
  { id: 'toggleFalling', label: 'Falling notes', hint: 'Show or hide the falling-note lane' },
  { id: 'stepBack', label: 'Step back', hint: 'In Step through: go to the previous chord' },
  { id: 'stepForward', label: 'Step forward', hint: 'In Step through: go to the next chord' },
];

export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = SHORTCUT_DEFS.map((def) => def.id);

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  startStop: 'Space',
  toggleWait: 'KeyW',
  toggleLoop: 'KeyL',
  toggleMetronome: 'KeyM',
  tempoDown: 'BracketLeft',
  tempoUp: 'BracketRight',
  cycleHands: 'KeyH',
  toggleKeyboard: 'KeyK',
  toggleFalling: 'KeyF',
  stepBack: 'ArrowLeft',
  stepForward: 'ArrowRight',
};

const CODE_LABELS: Record<string, string> = {
  Space: 'Space',
  BracketLeft: '[',
  BracketRight: ']',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Enter: 'Enter',
  Backspace: 'Backspace',
};

/** Human-readable key cap label, or null if the code cannot be bound. */
export function shortcutLabel(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return CODE_LABELS[code] ?? null;
}

const MODIFIER_CODES = new Set([
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'Escape',
  'Tab',
]);

/**
 * Converts a keydown into a bindable code. Modifier chords and keys without a
 * printed label return null. Tab is reserved for moving focus.
 */
export function shortcutFromEvent(
  event: Pick<KeyboardEvent, 'code' | 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>,
): string | null {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null;
  if (MODIFIER_CODES.has(event.code) || event.key === 'Tab') return null;
  if (event.code === 'Space') return 'Space';
  return shortcutLabel(event.code) === null ? null : event.code;
}

/** True when a key code can be assigned to a shortcut. */
export function isBindableCode(code: string): boolean {
  return !MODIFIER_CODES.has(code) && shortcutLabel(code) !== null;
}

const PALETTE = [
  'KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ',
  'KeyK', 'KeyL', 'KeyM', 'KeyN', 'KeyO', 'KeyP', 'KeyQ', 'KeyR', 'KeyS', 'KeyT',
  'KeyU', 'KeyV', 'KeyW', 'KeyX', 'KeyY', 'KeyZ',
  'Digit0', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9',
  'Space', 'BracketLeft', 'BracketRight', 'Comma', 'Period', 'Slash', 'Backslash',
  'Semicolon', 'Quote', 'Minus', 'Equal', 'Backquote',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Backspace',
];

export function normalizeShortcuts(raw: unknown): ShortcutMap | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const result = { ...DEFAULT_SHORTCUTS };
  const used = new Set<string>();
  for (const action of SHORTCUT_ACTIONS) {
    const code = record[action];
    if (typeof code === 'string' && isBindableCode(code) && !used.has(code)) {
      result[action] = code;
      used.add(code);
    }
  }
  // Any action whose saved key collided or was missing gets a free default key.
  for (const action of SHORTCUT_ACTIONS) {
    if (used.has(result[action])) continue;
    result[action] = pickFreeCode(used, DEFAULT_SHORTCUTS[action]);
    used.add(result[action]);
  }
  return result;
}

function pickFreeCode(used: ReadonlySet<string>, preferred: string): string {
  if (!used.has(preferred)) return preferred;
  for (const code of PALETTE) {
    if (!used.has(code)) return code;
  }
  // Every bindable key is taken; reuse the preferred one rather than crash.
  return preferred;
}

/** Binds `code` to `action`; if another action owned that key, the two swap. */
export function remapShortcut(map: ShortcutMap, action: ShortcutAction, code: string): ShortcutMap {
  const previous = map[action];
  const next: ShortcutMap = { ...map };
  const conflict = SHORTCUT_ACTIONS.find((other) => other !== action && map[other] === code);
  next[action] = code;
  if (conflict) next[conflict] = previous;
  return next;
}

export const shortcutsStore = createPersistentStore<ShortcutMap>(
  SHORTCUT_KEY,
  DEFAULT_SHORTCUTS,
  normalizeShortcuts,
);

/** True when a keydown came from a field where the user is typing. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const ElementCtor = typeof Element !== 'undefined' ? Element : null;
  if (!ElementCtor || !(target instanceof ElementCtor)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if ((target as HTMLElement).isContentEditable) return true;
  return target.closest('[data-shortcut-ignore]') !== null;
}

/** True while a modal dialog is open; shortcuts must not act behind it. */
export function isModalDialogOpen(): boolean {
  if (typeof document === 'undefined') return false;
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

/**
 * Shortcuts stay out of the way while typing, while a dialog is open, after a
 * handler has already used the key, and Space/Enter keep activating whichever
 * button, link or SVG role="button" control has focus.
 */
export function shouldIgnoreShortcut(event: KeyboardEvent): boolean {
  if (event.defaultPrevented) return true;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return true;
  if (isTypingTarget(event.target)) return true;
  if (isModalDialogOpen()) return true;
  const ElementCtor = typeof Element !== 'undefined' ? Element : null;
  if (
    ElementCtor &&
    event.target instanceof ElementCtor &&
    event.target.closest('button, a, summary, [role="button"], [role="switch"]') !== null &&
    (event.code === 'Space' || event.code === 'Enter' || event.code === 'NumpadEnter')
  ) {
    return true;
  }
  return false;
}
