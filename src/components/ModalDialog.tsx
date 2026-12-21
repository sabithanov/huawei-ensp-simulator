import React, { useEffect, useId, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}

/**
 * Accessible native <dialog> modal following Modern Web Guidance:
 * - Opened via showModal() for native top-layer, inert background, focus return, and Esc handling.
 * - Uses closedby="any" with pointerdown/pointerup outside-rect fallback for light dismiss.
 * - Uses a level-1 heading referenced by aria-labelledby.
 */
export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  maxWidthClass = 'max-w-2xl',
  children,
  footer,
}) => {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  // Sync native close event (Esc, closedby="any", form method="dialog") back to React state
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onClose]);

  // Fallback light-dismiss for browsers without native closedby support
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog || 'closedBy' in HTMLDialogElement.prototype) return;

    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };

    let pressedOutside = false;
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e)) {
        dialog.close();
      }
      pressedOutside = false;
    };

    dialog.addEventListener('pointerdown', onPointerDown);
    dialog.addEventListener('pointerup', onPointerUp);
    return () => {
      dialog.removeEventListener('pointerdown', onPointerDown);
      dialog.removeEventListener('pointerup', onPointerUp);
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      {...({ closedby: 'any' } as Record<string, string>)}
      className="rounded-2xl shadow-2xl"
    >
      {open && (
        <div
          className={`theme-modal-box w-[92vw] ${maxWidthClass} max-h-[88vh] flex flex-col bg-white rounded-2xl border-2 border-sky-300 overflow-hidden shadow-2xl`}
        >
          {/* Header */}
          <div className="flex items-start justify-between gap-4 px-5 py-4 bg-gradient-to-r from-sky-50 to-blue-50/70 border-b border-sky-200">
            <div>
              <h1 id={titleId} className="text-lg font-bold text-slate-800 leading-tight">
                {title}
              </h1>
              {subtitle && <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p>}
            </div>
            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close dialog"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-sky-100 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 overflow-y-auto lab-scroll flex-1">{children}</div>

          {/* Optional Footer */}
          {footer && (
            <div className="px-5 py-3.5 bg-slate-50/80 border-t border-sky-100 flex items-center justify-end gap-2.5">
              {footer}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
};
