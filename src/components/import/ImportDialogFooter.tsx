import type { RefObject } from 'react';

export interface ImportDialogFooterProps {
  confirmingClose: boolean;
  saving: boolean;
  canSave: boolean;
  replaceId?: string;
  keepEditingRef: RefObject<HTMLButtonElement | null>;
  cancelButtonRef: RefObject<HTMLButtonElement | null>;
  onKeepEditing: () => void;
  onClose: () => void;
  onRequestClose: () => void;
  onSave: () => void;
}

export function ImportDialogFooter({
  confirmingClose,
  saving,
  canSave,
  replaceId,
  keepEditingRef,
  cancelButtonRef,
  onKeepEditing,
  onClose,
  onRequestClose,
  onSave,
}: ImportDialogFooterProps) {
  return (
    <footer className="import-dialog-actions">
      {confirmingClose ? (
        <>
          <p className="import-discard-prompt" role="alert">
            Discard your unsaved changes?
          </p>
          <button
            ref={keepEditingRef}
            type="button"
            className="import-cancel"
            disabled={saving}
            onClick={onKeepEditing}
          >
            Keep editing
          </button>
          <button
            type="button"
            className="button-primary button-compact import-discard-confirm"
            disabled={saving}
            onClick={onClose}
          >
            Discard changes
          </button>
        </>
      ) : (
        <>
          <button
            ref={cancelButtonRef}
            type="button"
            className="import-cancel"
            disabled={saving}
            onClick={onRequestClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button-primary button-compact"
            disabled={!canSave || saving}
            aria-busy={saving || undefined}
            onClick={onSave}
          >
            {replaceId ? 'Replace import' : 'Save to My music'}
          </button>
        </>
      )}
    </footer>
  );
}
