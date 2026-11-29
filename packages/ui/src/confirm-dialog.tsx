import { useEffect, useId, useRef, type ReactNode } from 'react';

import { Button } from './button.js';
import { cn } from './cn.js';

export interface ConfirmDialogProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  confirmLabel: ReactNode;
  /** Cancel button text, translated by the app (docs/localization.md): the UI package holds no text of its own. */
  cancelLabel: ReactNode;
  /** Irreversible action (close, restart): destructive confirm button. */
  destructive?: boolean;
  /** Confirmation in progress: disables the buttons. */
  busy?: boolean;
  onConfirm: () => void;
  /** Cancel button, Esc key or click outside. */
  onCancel: () => void;
  className?: string;
}

/**
 * Modal confirmation over the native `<dialog>` (ADR-0001): the browser handles focus, the Esc key and
 * making the rest of the page inert. Used by the Admin before closing or restarting the room
 * (docs/stack.md §10).
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
  className,
}: ConfirmDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      aria-describedby={description === undefined ? undefined : descriptionId}
      onCancel={(event) => {
        // The `open` state is controlled by the caller: Esc only requests cancellation.
        event.preventDefault();
        if (!busy) onCancel();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel();
      }}
      className={cn(
        'm-auto w-[calc(100%-2rem)] max-w-md rounded-lg border border-border bg-card p-0 text-card-foreground shadow-lg backdrop:bg-black/50',
        className,
      )}
    >
      <div className="grid gap-4 p-6">
        <div className="grid gap-2">
          <h2 id={titleId} className="text-lg leading-none font-semibold">
            {title}
          </h2>
          {description !== undefined && (
            <p id={descriptionId} className="text-sm text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="outline" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
