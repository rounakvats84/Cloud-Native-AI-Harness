interface ConfirmModalProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  loading?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmModal({
  open,
  title,
  description,
  confirmLabel = "Delete",
  loading = false,
  onCancel,
  onConfirm,
}: ConfirmModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] px-4"
      onClick={onCancel}
    >
      <div
        className="w-full max-w-[400px] rounded-lg border border-border-hairline bg-surface p-6 shadow-xl dark:border-dark-border-hairline dark:bg-dark-surface-elevated"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-start gap-3 mb-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-DEFAULT bg-error-bg text-error dark:bg-[#2E1A1A] dark:text-[#FCA5A5]">
            <span className="material-symbols-outlined text-[20px]">
              delete_outline
            </span>
          </div>
          <div>
            <h3 className="text-title-md text-on-surface dark:text-dark-on-surface">
              {title}
            </h3>
            <p className="mt-1 text-body-sm text-text-muted dark:text-dark-text-muted">
              {description}
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="rounded-DEFAULT border border-border-hairline px-3.5 py-2 text-label-sm text-text-muted hover:text-on-surface hover:bg-surface-pill-active transition-colors duration-state-change dark:border-dark-border-hairline dark:text-dark-text-muted dark:hover:text-dark-on-surface dark:hover:bg-dark-surface-code"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading}
            data-testid="confirm-delete-btn"
            className="rounded-DEFAULT bg-error px-4 py-2 text-label-sm font-medium text-white hover:opacity-90 disabled:opacity-50 transition-opacity duration-state-change"
          >
            {loading ? "Deleting..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
