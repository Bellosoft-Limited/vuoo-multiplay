// A confirmation dialog of our own, in place of `window.confirm`: styled like the rest of the screen, keyboard and
// screen-reader friendly. Reusable: it only knows texts and answers a promise.
import { el } from './dom.js';

export interface ConfirmDialogOptions {
  title: string;
  body?: string;
  confirmLabel: string;
  cancelLabel: string;
}

export const CONFIRM_DIALOG_CSS = `
.vm-dialog-backdrop { position: fixed; inset: 0; z-index: 10; display: grid; place-items: center; padding: 1rem;
  background: rgb(2 6 23 / .72); animation: vm-fade .15s ease-out; }
.vm-dialog { width: min(100%, 24rem); display: grid; gap: 1rem; padding: 1.5rem; border-radius: 1rem;
  background: #1e293b; color: #f8fafc; box-shadow: 0 0 0 2px #334155, 0 1rem 2.5rem rgb(0 0 0 / .45);
  animation: vm-dialog-in .2s ease-out; }
.vm-dialog h2 { margin: 0; font-size: 1.25rem; }
.vm-dialog p { margin: 0; color: #cbd5e1; }
.vm-dialog-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .75rem; margin-top: .5rem; }
.vm-btn-primary { background: #f8fafc; color: #0f172a; border-color: #f8fafc; }
@keyframes vm-fade { from { opacity: 0; } }
@keyframes vm-dialog-in { from { opacity: 0; transform: translateY(.5rem) scale(.97); } }
@media (prefers-reduced-motion: reduce) { .vm-dialog-backdrop, .vm-dialog { animation: none; } }
`;

/**
 * Shows the dialog inside `host` and resolves `true` on confirm, `false` on cancel, Escape, a click outside or when
 * `signal` aborts (the screen was unmounted).
 */
export function confirmDialog(
  host: HTMLElement,
  options: ConfirmDialogOptions,
  signal?: AbortSignal,
): Promise<boolean> {
  const doc = host.ownerDocument;
  const previouslyFocused = doc.activeElement;
  return new Promise((resolve) => {
    const backdrop = el(doc, 'div', 'vm-dialog-backdrop');
    const dialog = el(doc, 'div', 'vm-dialog');
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    const title = el(doc, 'h2', '', options.title);
    title.id = 'vm-dialog-title';
    dialog.setAttribute('aria-labelledby', title.id);
    dialog.append(title);
    if (options.body) dialog.append(el(doc, 'p', '', options.body));

    const cancel = el(doc, 'button', 'vm-btn', options.cancelLabel);
    cancel.type = 'button';
    const confirm = el(doc, 'button', 'vm-btn vm-btn-primary', options.confirmLabel);
    confirm.type = 'button';
    dialog.append(el(doc, 'div', 'vm-dialog-actions'));
    dialog.lastElementChild?.append(cancel, confirm);
    backdrop.append(dialog);

    const close = (answer: boolean) => {
      doc.removeEventListener('keydown', onKeyDown, true);
      backdrop.remove();
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus();
      resolve(answer);
    };
    // Captured before the game's own keys, so Enter or the arrows never push a mark behind the dialog.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(false);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        (doc.activeElement === cancel ? confirm : cancel).focus();
      } else if (event.key !== 'Enter' && event.key !== ' ') {
        event.preventDefault();
      }
      event.stopPropagation();
    };
    doc.addEventListener('keydown', onKeyDown, true);
    cancel.addEventListener('click', () => {
      close(false);
    });
    confirm.addEventListener('click', () => {
      close(true);
    });
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) close(false);
    });
    signal?.addEventListener('abort', () => {
      close(false);
    });
    host.append(backdrop);
    // The safe answer has the focus: Enter alone never ends a match.
    cancel.focus();
  });
}
