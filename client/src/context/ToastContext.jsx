import React, { createContext, useContext, useEffect, useState } from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle, X } from 'lucide-react';

const ToastContext = createContext(null);

const listeners = new Set();
let nextToastId = 1;
let lastSig = '';
let lastSigTime = 0;

export function emitToast({ type = 'info', title = '', detail = '', duration = null }) {
  const cleanTitle = String(title || '').trim();
  const cleanDetail = String(detail || '').trim();
  if (!cleanTitle && !cleanDetail) return null;

  const sig = `${type}|${cleanTitle}|${cleanDetail}`;
  const now = Date.now();
  if (sig === lastSig && now - lastSigTime < 800) return null;
  lastSig = sig;
  lastSigTime = now;

  const ms = duration ?? (type === 'error' || type === 'warning' ? 6500 : 5200);
  const item = { id: nextToastId++, type, title: cleanTitle, detail: cleanDetail, duration: ms };
  listeners.forEach((fn) => fn(item));
  return item.id;
}

export const toastNotify = {
  success: (title, detail = '', duration = null) => emitToast({ type: 'success', title, detail, duration }),
  warning: (title, detail = '', duration = null) => emitToast({ type: 'warning', title, detail, duration }),
  info: (title, detail = '', duration = null) => emitToast({ type: 'info', title, detail, duration }),
  error: (title, detail = '', duration = null) => emitToast({ type: 'error', title, detail, duration }),
};

const STYLES = {
  success: {
    wrap: 'bg-emerald-50 border-emerald-300 text-emerald-950 shadow-emerald-900/10',
    icon: CheckCircle2,
    iconCls: 'text-emerald-600',
  },
  warning: {
    wrap: 'bg-amber-50 border-amber-300 text-amber-950 shadow-amber-900/10',
    icon: AlertTriangle,
    iconCls: 'text-amber-600',
  },
  info: {
    wrap: 'bg-sky-50 border-sky-300 text-sky-950 shadow-sky-900/10',
    icon: Info,
    iconCls: 'text-sky-600',
  },
  error: {
    wrap: 'bg-rose-50 border-rose-300 text-rose-950 shadow-rose-900/10',
    icon: XCircle,
    iconCls: 'text-rose-600',
  },
};

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  useEffect(() => {
    const onAdd = (item) => {
      setToasts((prev) => [...prev.slice(-4), item]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== item.id));
      }, item.duration);
    };
    listeners.add(onAdd);
    return () => {
      listeners.delete(onAdd);
    };
  }, []);

  const dismiss = (id) => setToasts((prev) => prev.filter((t) => t.id !== id));

  return (
    <ToastContext.Provider value={{ notify: toastNotify, emitToast, dismiss }}>
      {children}
      <div
        aria-live="polite"
        className="fixed top-4 right-4 z-[9999] max-w-sm w-[calc(100%-2rem)] space-y-2.5 pointer-events-none"
      >
        {toasts.map((t) => {
          const st = STYLES[t.type] || STYLES.info;
          const Icon = st.icon;
          return (
            <div
              key={t.id}
              className={`pointer-events-auto rounded-2xl border p-3.5 shadow-xl flex items-start gap-3 transition-all ${st.wrap}`}
            >
              <Icon className={`w-5 h-5 shrink-0 mt-0.5 ${st.iconCls}`} />
              <div className="min-w-0 flex-1">
                {t.title && <p className="text-xs font-extrabold leading-snug">{t.title}</p>}
                {t.detail && <p className="text-[11px] opacity-90 mt-0.5 leading-snug whitespace-pre-line">{t.detail}</p>}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="p-0.5 rounded-lg opacity-60 hover:opacity-100 transition shrink-0"
                title="Cerrar notificación"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  return ctx || { notify: toastNotify, emitToast, dismiss: () => {} };
}
