/** @vitest-environment jsdom */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHORTCUTS,
  isBindableCode,
  isTypingTarget,
  normalizeShortcuts,
  remapShortcut,
  shortcutFromEvent,
  shortcutLabel,
  shouldIgnoreShortcut,
  type ShortcutMap,
} from '../src/state/shortcuts';

describe('shortcut labels and capture', () => {
  it('prints labels for letters, digits and punctuation and rejects unknown codes', () => {
    expect(shortcutLabel('KeyA')).toBe('A');
    expect(shortcutLabel('Digit7')).toBe('7');
    expect(shortcutLabel('BracketLeft')).toBe('[');
    expect(shortcutLabel('ArrowLeft')).toBe('←');
    expect(shortcutLabel('F13')).toBeNull();
  });

  it('converts plain keydowns into bindable codes', () => {
    const base = { code: 'KeyZ', key: 'z', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
    expect(shortcutFromEvent(base)).toBe('KeyZ');
    expect(shortcutFromEvent({ ...base, code: 'Space', key: ' ' })).toBe('Space');
    expect(shortcutFromEvent({ ...base, ctrlKey: true })).toBeNull();
    expect(shortcutFromEvent({ ...base, shiftKey: true })).toBeNull();
    expect(shortcutFromEvent({ ...base, code: 'ShiftLeft' })).toBeNull();
    expect(shortcutFromEvent({ ...base, key: 'Tab' })).toBeNull();
    expect(shortcutFromEvent({ ...base, code: 'F13' })).toBeNull();
    expect(isBindableCode('KeyQ')).toBe(true);
    expect(isBindableCode('Escape')).toBe(false);
  });
});

describe('shortcut map normalization and remapping', () => {
  it('rejects non-objects and repairs missing, invalid and duplicate bindings', () => {
    expect(normalizeShortcuts(null)).toBeNull();
    expect(normalizeShortcuts([])).toBeNull();
    expect(normalizeShortcuts('nope')).toBeNull();

    const normalized = normalizeShortcuts({
      startStop: 'KeyX',
      toggleWait: 'KeyX',
      toggleLoop: 'Escape',
      tempoUp: 42,
    });
    expect(normalized).not.toBeNull();
    const map = normalized as ShortcutMap;
    expect(map.startStop).toBe('KeyX');
    expect(map.toggleWait).not.toBe('KeyX');
    expect(map.toggleLoop).toBe(DEFAULT_SHORTCUTS.toggleLoop);
    expect(Object.values(map).filter((code, index, all) => all.indexOf(code) === index).length).toBe(
      Object.values(map).length,
    );
  });

  it('falls back to a free palette key when every preferred key is taken', () => {
    const allSame = Object.fromEntries(
      Object.keys(DEFAULT_SHORTCUTS).map((action) => [action, 'Space']),
    );
    const normalized = normalizeShortcuts(allSame);
    expect(normalized).not.toBeNull();
    const unique = new Set(Object.values(normalized as ShortcutMap));
    expect(unique.size).toBe(Object.values(normalized as ShortcutMap).length);
  });

  it('swaps shortcuts when remapping onto an occupied key', () => {
    const original = { ...DEFAULT_SHORTCUTS };
    const remapped = remapShortcut(original, 'startStop', original.toggleLoop);
    expect(remapped.startStop).toBe(original.toggleLoop);
    expect(remapped.toggleLoop).toBe(original.startStop);
    expect(original).toEqual(DEFAULT_SHORTCUTS);

    const free = remapShortcut(original, 'startStop', 'KeyZ');
    expect(free.startStop).toBe('KeyZ');
    expect(free.toggleLoop).toBe(original.toggleLoop);
  });
});

describe('typing and focused-control guards', () => {
  it('ignores shortcuts while typing or inside marked containers', () => {
    const input = document.createElement('input');
    const textarea = document.createElement('textarea');
    const select = document.createElement('select');
    const editable = document.createElement('div');
    Object.defineProperty(editable, 'isContentEditable', { value: true });
    const marked = document.createElement('div');
    marked.dataset.shortcutIgnore = 'true';
    const child = document.createElement('span');
    marked.append(child);
    const plain = document.createElement('div');

    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(textarea)).toBe(true);
    expect(isTypingTarget(select)).toBe(true);
    expect(isTypingTarget(editable)).toBe(true);
    expect(isTypingTarget(child)).toBe(true);
    expect(isTypingTarget(plain)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });

  it('ignores modified keys and Space/Enter on interactive focused controls', () => {
    const target = document.createElement('button');
    const keyEvent = (init: KeyboardEventInit, eventTarget: EventTarget = target) => {
      const event = new KeyboardEvent('keydown', { bubbles: true, ...init });
      Object.defineProperty(event, 'target', { value: eventTarget });
      return event;
    };
    expect(shouldIgnoreShortcut(keyEvent({ code: 'Space' }))).toBe(true);
    expect(shouldIgnoreShortcut(keyEvent({ code: 'KeyA' }))).toBe(false);
    expect(shouldIgnoreShortcut(keyEvent({ code: 'Space', ctrlKey: true }))).toBe(true);

    const input = document.createElement('input');
    expect(shouldIgnoreShortcut(keyEvent({ code: 'KeyA' }, input))).toBe(true);
    expect(shouldIgnoreShortcut(keyEvent({ code: 'Space' }, document.body))).toBe(false);
  });

  it('ignores Space on focused SVG role=button controls and already-handled keys', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const control = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    control.setAttribute('role', 'button');
    control.setAttribute('tabindex', '0');
    svg.append(control);
    document.body.append(svg);
    try {
      const event = new KeyboardEvent('keydown', { code: 'Space', bubbles: true, cancelable: true });
      Object.defineProperty(event, 'target', { value: control });
      expect(shouldIgnoreShortcut(event)).toBe(true);

      const handled = new KeyboardEvent('keydown', { code: 'KeyA', bubbles: true, cancelable: true });
      handled.preventDefault();
      expect(shouldIgnoreShortcut(handled)).toBe(true);
    } finally {
      svg.remove();
    }
  });

  it('ignores shortcuts while a modal dialog is open', () => {
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    try {
      const event = new KeyboardEvent('keydown', { code: 'KeyA' });
      Object.defineProperty(event, 'target', { value: document.body });
      expect(shouldIgnoreShortcut(event)).toBe(true);
    } finally {
      dialog.remove();
    }
  });
});
