import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { apiFetch, LAST_ACTIVITY_KEY } from '../api/client';

const AuthContext = createContext(null);

export const IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutos
export const IDLE_WARNING_MS = 28 * 60 * 1000; // Aviso en los últimos 2 minutos
export const LOGOUT_REASON_KEY = 'msp_logout_reason';

export const PLATFORM_ROLES = ['SUPERADMIN', 'SUPERADMIN_GESTOR', 'SUPERADMIN_FACTURACION'];

export const PLATFORM_ROLE_LABELS = {
  SUPERADMIN: 'Superadministrador Total',
  SUPERADMIN_GESTOR: 'Gestor Plataforma',
  SUPERADMIN_FACTURACION: 'Facturación y Cobranza SaaS',
};

function clearStoredSession(reason = null) {
  localStorage.removeItem('msp_token');
  localStorage.removeItem('msp_user');
  localStorage.removeItem('msp_super_tenant_id');
  localStorage.removeItem('msp_super_tenant_obj');
  localStorage.removeItem(LAST_ACTIVITY_KEY);
  if (reason) {
    sessionStorage.setItem(LOGOUT_REASON_KEY, reason);
  }
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
      const token = localStorage.getItem('msp_token');
      if (!token) return null;
      const lastRaw = localStorage.getItem(LAST_ACTIVITY_KEY);
      if (lastRaw && Date.now() - Number(lastRaw) >= IDLE_TIMEOUT_MS) {
        clearStoredSession('inactividad');
        return null;
      }
      if (!lastRaw) {
        localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
      }
      return JSON.parse(localStorage.getItem('msp_user') || 'null');
    } catch {
      return null;
    }
  });

  const [impersonatedTenant, setImpersonatedTenant] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem('msp_super_tenant_obj') || 'null');
    } catch {
      return null;
    }
  });
  const [loading, setLoading] = useState(false);
  const [idleSecondsLeft, setIdleSecondsLeft] = useState(null);
  const lastTouchRef = useRef(0);

  const logout = useCallback((reason = null) => {
    clearStoredSession(reason);
    setUser(null);
    setImpersonatedTenant(null);
    setIdleSecondsLeft(null);
  }, []);

  const keepSessionAlive = useCallback(() => {
    const now = Date.now();
    lastTouchRef.current = now;
    if (localStorage.getItem('msp_token')) {
      localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
    }
    setIdleSecondsLeft(null);
  }, []);

  useEffect(() => {
    const token = localStorage.getItem('msp_token');
    if (token && !user) {
      const lastRaw = localStorage.getItem(LAST_ACTIVITY_KEY);
      if (lastRaw && Date.now() - Number(lastRaw) >= IDLE_TIMEOUT_MS) {
        logout('inactividad');
        return;
      }
      setLoading(true);
      apiFetch('/auth/me')
        .then((res) => {
          setUser(res.user);
          localStorage.setItem('msp_user', JSON.stringify(res.user));
          localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
        })
        .catch(() => logout())
        .finally(() => setLoading(false));
    }
  }, [user, logout]);

  // Vigilancia de inactividad de 30 minutos + sincronización entre pestañas
  useEffect(() => {
    if (!user) {
      setIdleSecondsLeft(null);
      return undefined;
    }

    if (!localStorage.getItem(LAST_ACTIVITY_KEY)) {
      localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    }

    const handleActivity = () => {
      const now = Date.now();
      if (now - lastTouchRef.current < 10000) return; // throttle 10s
      lastTouchRef.current = now;
      localStorage.setItem(LAST_ACTIVITY_KEY, String(now));
      setIdleSecondsLeft(null);
    };

    const handleStorage = (e) => {
      if (e.key === 'msp_token' && !e.newValue) {
        setUser(null);
        setImpersonatedTenant(null);
        setIdleSecondsLeft(null);
      } else if (e.key === LAST_ACTIVITY_KEY && e.newValue) {
        setIdleSecondsLeft(null);
      }
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'scroll', 'click'];
    events.forEach((ev) => window.addEventListener(ev, handleActivity, { passive: true }));
    window.addEventListener('storage', handleStorage);

    const timer = setInterval(() => {
      const token = localStorage.getItem('msp_token');
      if (!token) {
        logout();
        return;
      }
      const last = Number(localStorage.getItem(LAST_ACTIVITY_KEY) || Date.now());
      const elapsed = Date.now() - last;
      if (elapsed >= IDLE_TIMEOUT_MS) {
        logout('inactividad');
        if (!window.location.pathname.startsWith('/login')) {
          window.location.href = '/login?motivo=inactividad';
        }
      } else if (elapsed >= IDLE_WARNING_MS) {
        setIdleSecondsLeft(Math.max(1, Math.ceil((IDLE_TIMEOUT_MS - elapsed) / 1000)));
      } else {
        setIdleSecondsLeft(null);
      }
    }, 5000);

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, handleActivity));
      window.removeEventListener('storage', handleStorage);
      clearInterval(timer);
    };
  }, [user, logout]);

  const completeLoginWithToken = useCallback((token, userData) => {
    sessionStorage.removeItem(LOGOUT_REASON_KEY);
    localStorage.setItem('msp_token', token);
    localStorage.setItem('msp_user', JSON.stringify(userData));
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
    localStorage.removeItem('msp_super_tenant_id');
    localStorage.removeItem('msp_super_tenant_obj');
    setImpersonatedTenant(null);
    setIdleSecondsLeft(null);
    setUser(userData);
    return userData;
  }, []);

  async function login(username, password) {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    if (res.require_password_change) {
      return res;
    }
    completeLoginWithToken(res.token, res.user);
    return { ...res.user, password_info: res.password_info };
  }

  function enterTenantAsSuperAdmin(tenant) {
    localStorage.setItem('msp_super_tenant_id', String(tenant.id));
    localStorage.setItem('msp_super_tenant_obj', JSON.stringify(tenant));
    setImpersonatedTenant(tenant);
  }

  function exitTenantAsSuperAdmin() {
    localStorage.removeItem('msp_super_tenant_id');
    localStorage.removeItem('msp_super_tenant_obj');
    setImpersonatedTenant(null);
  }

  const isPlatformUser = PLATFORM_ROLES.includes(user?.rol);
  const isFullSuperAdmin = user?.rol === 'SUPERADMIN';
  const isSuperAdminMode = isPlatformUser && !impersonatedTenant;

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        completeLoginWithToken,
        logout,
        impersonatedTenant,
        enterTenantAsSuperAdmin,
        exitTenantAsSuperAdmin,
        isSuperAdminMode,
        isPlatformUser,
        isFullSuperAdmin,
        idleSecondsLeft,
        keepSessionAlive,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
