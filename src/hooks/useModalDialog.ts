import { useEffect, useRef, type RefObject } from 'react';

export interface ModalDialogOptions {
  backdropRef: RefObject<HTMLDivElement | null>;
  dialogRef: RefObject<HTMLDivElement | null>;
  /** Whether unsaved changes exist that should trigger the discard prompt. */
  hasUnsavedChanges: boolean;
  confirming: boolean;
  setConfirming: (confirming: boolean) => void;
  onClose: () => void;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shared modal accessibility behaviour: focuses the first control, traps Tab,
 * makes the rest of the page inert, closes on Escape (routing through the
 * discard prompt when needed), locks body scroll and restores focus on close.
 */
export function useModalDialog({
  backdropRef,
  dialogRef,
  hasUnsavedChanges,
  confirming,
  setConfirming,
  onClose,
}: ModalDialogOptions): void {
  const dirtyRef = useRef(hasUnsavedChanges);
  dirtyRef.current = hasUnsavedChanges;
  const confirmingRef = useRef(confirming);
  confirmingRef.current = confirming;
  const setConfirmingRef = useRef(setConfirming);
  setConfirmingRef.current = setConfirming;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    const backdrop = backdropRef.current;
    const inerted: HTMLElement[] = [];
    let branch: Element | null = backdrop;
    while (branch && branch.parentElement && branch !== document.body) {
      const parent = branch.parentElement;
      for (const sibling of Array.from(parent.children)) {
        if (sibling === branch || !(sibling instanceof HTMLElement)) continue;
        if (!sibling.inert) {
          sibling.inert = true;
          inerted.push(sibling);
        }
      }
      branch = parent;
    }

    const focusable = () => {
      const root = dialogRef.current;
      if (!root) return [] as HTMLElement[];
      return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) =>
          element.tabIndex >= 0 &&
          !element.hasAttribute('hidden') &&
          (element.offsetParent !== null || element.getClientRects().length > 0),
      );
    };

    if (document.activeElement !== dialog && !dialog?.contains(document.activeElement)) {
      const initial =
        dialog?.querySelector<HTMLElement>(
          'input:not([disabled]), select:not([disabled]), textarea:not([disabled])',
        ) ?? focusable()[0];
      initial?.focus();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (confirmingRef.current) setConfirmingRef.current(false);
        else if (dirtyRef.current) setConfirmingRef.current(true);
        else onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusable();
      if (items.length === 0) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!dialogRef.current?.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
        return;
      }
      if (event.shiftKey && (active === first || active === dialogRef.current)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      for (const element of inerted) element.inert = false;
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  }, [backdropRef, dialogRef]);
}
