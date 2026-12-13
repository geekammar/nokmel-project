"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

/**
 * Accessible native <dialog> confirmation container with focus restoration
 * to the invoking trigger element on close.
 */
export function FounderDialog({
  open,
  onClose,
  titleId,
  title,
  triggerRef,
  onRestoreFocus,
  closeLabel,
  actions,
  children,
}: {
  open: boolean;
  onClose: () => void;
  titleId: string;
  title: string;
  triggerRef?: RefObject<HTMLElement | null>;
  /** Overrides triggerRef when the invoking control may be hidden at close time. */
  onRestoreFocus?: () => void;
  closeLabel?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
    if (wasOpen.current && !open) {
      if (onRestoreFocus) onRestoreFocus();
      else triggerRef?.current?.focus();
    }
    wasOpen.current = open;
  }, [open, triggerRef, onRestoreFocus]);

  return (
    <dialog
      ref={dialogRef}
      className="founder-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <div className="founder-dialog-panel">
        <div className="founder-dialog-header">
          <h2 id={titleId} className="founder-dialog-title">
            {title}
          </h2>
          {closeLabel ? (
            <button
              type="button"
              className="button button-secondary button-small"
              onClick={onClose}
            >
              {closeLabel}
            </button>
          ) : null}
        </div>
        <div className="founder-dialog-body">{children}</div>
        {actions ? <div className="founder-dialog-actions">{actions}</div> : null}
      </div>
    </dialog>
  );
}
