import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { createPortal } from "react-dom";

export type ToastVariant = "info" | "success" | "warning" | "error";

export interface ToastInput {
  title: string;
  message?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

export interface ToastItem extends ToastInput {
  id: string;
  variant: ToastVariant;
}

interface ToastContextValue {
  toasts: ToastItem[];
  showToast: (input: ToastInput | string, variant?: ToastVariant) => string;
  dismissToast: (id: string) => void;
  clearToasts: () => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export interface ToastProviderProps {
  children: ReactNode;
  defaultDurationMs?: number;
}

export function ToastProvider({ children, defaultDurationMs = 4000 }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, number>>(new Map());
  const counterRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearToasts = useCallback(() => {
    timersRef.current.forEach((timer) => window.clearTimeout(timer));
    timersRef.current.clear();
    setToasts([]);
  }, []);

  const showToast = useCallback(
    (input: ToastInput | string, variantArg: ToastVariant = "info"): string => {
      const normalized: ToastInput =
        typeof input === "string" ? { title: input, variant: variantArg } : input;
      const id = `veltro-toast-${++counterRef.current}`;
      const variant = normalized.variant ?? variantArg;
      const durationMs = normalized.durationMs ?? defaultDurationMs;

      setToasts((prev) => [...prev, { ...normalized, id, variant }]);

      if (durationMs > 0) {
        const timer = window.setTimeout(() => {
          dismissToast(id);
        }, durationMs);
        timersRef.current.set(id, timer);
      }
      return id;
    },
    [defaultDurationMs, dismissToast]
  );

  useEffect(() => {
    return () => {
      timersRef.current.forEach((timer) => window.clearTimeout(timer));
      timersRef.current.clear();
    };
  }, []);

  const value = useMemo(
    () => ({ toasts, showToast, dismissToast, clearToasts }),
    [toasts, showToast, dismissToast, clearToasts]
  );

  const container = (
    <div className="veltro-toast-container" aria-live="polite" aria-label="Bildirimler">
      {toasts.map((toast) => (
        <div key={toast.id} className={`veltro-toast veltro-toast--${toast.variant}`} role="status">
          <div className="veltro-toast-body">
            <div className="veltro-toast-title">{toast.title}</div>
            {toast.message ? <div className="veltro-toast-message">{toast.message}</div> : null}
          </div>
          <button
            type="button"
            className="veltro-toast-close"
            onClick={() => dismissToast(toast.id)}
            aria-label="Kapat"
            title="Kapat"
          >
            <X size={14} strokeWidth={1.5} />
          </button>
        </div>
      ))}
    </div>
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      {typeof document !== "undefined" ? createPortal(container, document.body) : container}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast yalnızca ToastProvider içinde kullanılabilir.");
  }
  return ctx;
}
