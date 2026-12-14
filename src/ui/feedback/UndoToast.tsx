import { useEffect } from 'react';
import { Undo2, X } from 'lucide-react';

export interface UndoToastItem {
  id: string;
  message: string;
  onUndo: () => void | Promise<void>;
}

export interface UndoToastProps {
  toast: UndoToastItem | null;
  onDismiss: () => void;
  durationMs?: number;
}

export function UndoToast({
  toast,
  onDismiss,
  durationMs = 5000,
}: UndoToastProps) {
  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = setTimeout(() => {
      onDismiss();
    }, durationMs);
    return () => {
      clearTimeout(timer);
    };
  }, [toast, onDismiss, durationMs]);

  if (!toast) {
    return null;
  }

  return (
    <div
      data-testid="undo-toast"
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 rounded-full border border-slate-700/90 bg-slate-900/95 px-4 py-2 text-xs shadow-2xl backdrop-blur-md"
    >
      <span className="font-medium text-slate-200">{toast.message}</span>
      <button
        type="button"
        data-testid="undo-toast-action-btn"
        onClick={() => {
          void toast.onUndo();
          onDismiss();
        }}
        className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-semibold text-emerald-300 ring-1 ring-emerald-500/40 transition hover:bg-emerald-500/25 hover:text-emerald-200"
      >
        <Undo2 className="h-3 w-3" />
        <span>Undo</span>
      </button>
      <button
        type="button"
        data-testid="undo-toast-dismiss-btn"
        aria-label="Dismiss notification"
        onClick={onDismiss}
        className="rounded-full p-0.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
