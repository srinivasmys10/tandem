import { useEffect, useState } from 'react';
import { RESTORE_EVENT } from '../state/store';

function readStored<T>(key: string, initialValue: T, isValid?: (value: unknown) => value is T): T {
  try {
    const stored = window.localStorage.getItem(key);
    if (stored !== null) {
      const parsed: unknown = JSON.parse(stored);
      if (isValid ? isValid(parsed) : true) return parsed as T;
    }
  } catch {
    // Private mode, disabled storage or malformed JSON: fall back to defaults.
  }
  return initialValue;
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
  const [value, setValue] = useState<T>(() => readStored(key, initialValue, isValid));

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage is a convenience here, not a requirement.
    }
  }, [key, value]);

  useEffect(() => {
    const onRestore = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string }>).detail;
      if (detail?.key && detail.key !== key) return;
      setValue(readStored(key, initialValue, isValid));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key !== null && event.key !== key) return;
      setValue(readStored(key, initialValue, isValid));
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
