import { useEffect, useState } from 'react';
import { RESTORE_EVENT, STORAGE_ERROR_EVENT, saveRecoveryCopy } from '../state/store';

/** Read a preference, preserving any malformed or invalid raw value first. */
export function readPersistentValue<T>(
  key: string,
  initialValue: T,
  isValid?: (value: unknown) => value is T,
): T {
  let stored: string | null = null;
  try {
    stored = window.localStorage.getItem(key);
    if (stored !== null) {
      const parsed: unknown = JSON.parse(stored);
      if (isValid ? isValid(parsed) : true) return parsed as T;
      saveRecoveryCopy(key, stored);
    }
  } catch {
    // Private mode, disabled storage or malformed JSON: fall back to defaults.
    // If the raw value was read but could not be parsed, keep a recovery copy.
    if (stored !== null) saveRecoveryCopy(key, stored);
  }
  return initialValue;
}

/**
 * Write one preference. Returns false and notifies the app when storage refuses
 * the write, so a failed save is never silent.
 */
export function writePersistentValue(key: string, value: unknown): boolean {
  const serialized = JSON.stringify(value);
  try {
    if (window.localStorage.getItem(key) === serialized) return true;
  } catch {
    // Fall through to the write, which will report the failure.
  }
  try {
    window.localStorage.setItem(key, serialized);
    return true;
  } catch {
    window.dispatchEvent(new CustomEvent(STORAGE_ERROR_EVENT, { detail: { key } }));
    return false;
  }
}

/**
 * Tiny localStorage-backed state helper. Validators keep stale or hand-edited
 * values from breaking the UI. Re-reads after a backup import.
 */
export function usePersistentState<T>(
  key: string,
  initialValue: T,
  isValid?: (value: unknown) => value is T,
) {
  const [value, setValue] = useState<T>(() => readPersistentValue(key, initialValue, isValid));

  useEffect(() => {
    writePersistentValue(key, value);
  }, [key, value]);

  useEffect(() => {
    const onRestore = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key && detail.key !== key) return;
      setValue(readPersistentValue(key, initialValue, isValid));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== key) return;
      setValue(readPersistentValue(key, initialValue, isValid));
    };
    window.addEventListener(RESTORE_EVENT, onRestore);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(RESTORE_EVENT, onRestore);
      window.removeEventListener('storage', onStorage);
    };
    // The validator and default are treated as stable for the life of the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return [value, setValue] as const;
}
