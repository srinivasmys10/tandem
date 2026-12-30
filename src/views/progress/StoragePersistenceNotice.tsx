import { useEffect, useSyncExternalStore } from 'react';
import {
  getPersistenceState,
  refreshPersistenceStatus,
  subscribePersistence,
} from '../../state/persistence';

const COPY: Record<string, string> = {
  persisted:
    'Persistent storage is enabled for Tandem, so this browser keeps your progress even when device storage runs low. Keep exporting backups for device loss.',
  'not-persisted':
    'The browser declined persistent storage for Tandem. Clearing site data, storage pressure or unused-site cleanup can remove progress — export backups regularly.',
  unsupported:
    'This browser can’t guarantee persistent storage. Clearing site data, storage pressure or unused-site cleanup can remove progress — export backups regularly.',
  error:
    'Tandem couldn’t check persistent storage. Clearing site data or storage pressure can remove progress — export backups regularly.',
  unknown:
    'Tandem asks the browser for persistent storage after your first save. Until it is granted, clearing site data or storage pressure can remove progress — export backups regularly.',
};

export function StoragePersistenceNotice() {
  const state = useSyncExternalStore(
    subscribePersistence,
    getPersistenceState,
    getPersistenceState,
  );

  useEffect(() => {
    void refreshPersistenceStatus().catch(() => undefined);
  }, []);

  return (
    <p
      className="progress-hint storage-persistence"
      data-status={state.status}
      role="status"
    >
      {COPY[state.status]}
    </p>
  );
}
