import {
  createContext,
  useCallback,
  useContext,
  useState,
  type ReactNode,
} from "react";

export type ToastVariant = "info" | "success" | "error";

interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  showToast: (message: string, variant?: ToastVariant) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const showToast = useCallback(
    (message: string, variant: ToastVariant = "info") => {
      const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
      setTimeout(() => {
        dismiss(id);
      }, 4200);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-sm pointer-events-none">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role="status"
            className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-md border text-body-sm shadow-lg transition-all duration-surface-enter ${
              toast.variant === "error"
                ? "bg-error-bg text-error border-error/25 dark:bg-[#2E1A1A] dark:text-[#FCA5A5] dark:border-[#5C2B2B]"
                : toast.variant === "success"
                  ? "bg-success-bg text-success border-success/25 dark:bg-dark-success-bg dark:text-dark-success dark:border-dark-success/25"
                  : "bg-surface text-on-surface border-border-hairline dark:bg-dark-surface-elevated dark:text-dark-on-surface dark:border-dark-border-hairline"
            }`}
          >
            <span className="material-symbols-outlined text-[18px] shrink-0">
              {toast.variant === "error"
                ? "error_outline"
                : toast.variant === "success"
                  ? "check_circle"
                  : "info"}
            </span>
            <span className="flex-1 leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="opacity-65 hover:opacity-100 transition-opacity"
              aria-label="Dismiss notification"
            >
              <span className="material-symbols-outlined text-[16px]">
                close
              </span>
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
