import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { MidiInputService } from '../midi';

export function useMidi(service: MidiInputService) {
  const snapshot = useSyncExternalStore(service.subscribe, service.getSnapshot, service.getSnapshot);

  useEffect(() => {
    void service.connect();
  }, [service]);

  const connect = useCallback(() => service.connect(), [service]);
  const selectInput = useCallback((inputId: string) => service.selectInput(inputId), [service]);

  return { snapshot, connect, selectInput };
}
