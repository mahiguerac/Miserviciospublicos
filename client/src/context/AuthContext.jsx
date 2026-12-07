import React, { createContext, useContext, useState, useEffect } from 'react';
import { apiFetch } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    try {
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

  useEffect(() => {
    const token = localStorage.getItem('msp_token');
    if (token && !user) {
      setLoading(true);
      apiFetch('/auth/me')
        .then((res) => {
          setUser(res.user);
          localStorage.setItem('msp_user', JSON.stringify(res.user));
        })
        .catch(() => logout())
        .finally(() => setLoading(false));
    }
  }, []);

  async function login(username, password) {
    const res = await apiFetch('/auth/login', {
      method: 'POST',
      body: { username, password },
    });
    localStorage.setItem('msp_token', res.token);
    localStorage.setItem('msp_user', JSON.stringify(res.user));
    localStorage.removeItem('msp_super_tenant_id');
    localStorage.removeItem('msp_super_tenant_obj');
    setImpersonatedTenant(null);
    setUser(res.user);
    return res.user;
  }

  function logout() {
    localStorage.removeItem('msp_token');
    localStorage.removeItem('msp_user');
    localStorage.removeItem('msp_super_tenant_id');
    localStorage.removeItem('msp_super_tenant_obj');
    setUser(null);
    setImpersonatedTenant(null);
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

  const isSuperAdminMode = user?.rol === 'SUPERADMIN' && !impersonatedTenant;

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        logout,
        impersonatedTenant,
        enterTenantAsSuperAdmin,
        exitTenantAsSuperAdmin,
        isSuperAdminMode,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
