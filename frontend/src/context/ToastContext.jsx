import { useCallback, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { ToastContext } from "./contexts";

const TOAST_ICONS = {
  success: CheckCircle2,
  error: AlertCircle,
  info: Info,
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const nextIdRef = useRef(1);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    (message, variant = "info", durationMs = 4000) => {
      if (!message) return;
      const id = nextIdRef.current++;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
      if (durationMs > 0) {
        setTimeout(() => {
          dismissToast(id);
        }, durationMs);
      }
    },
    [dismissToast]
  );

  const value = useMemo(
    () => ({
      showToast,
      success: (msg, ms) => showToast(msg, "success", ms),
      error: (msg, ms) => showToast(msg, "error", ms),
      info: (msg, ms) => showToast(msg, "info", ms),
    }),
    [showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="vn-toast-viewport" role="region" aria-label="Notifications">
        {toasts.map((item) => {
          const Icon = TOAST_ICONS[item.variant] || Info;
          return (
            <div
              key={item.id}
              role="status"
              aria-live="polite"
              className={`vn-toast vn-toast--${item.variant}`}
            >
              <Icon size={17} className="vn-toast-icon" />
              <span>{item.message}</span>
              <button
                type="button"
                className="vn-toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(item.id)}
              >
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
