const API_BASE = '/api';

export function getToken() {
  return localStorage.getItem('msp_token');
}

export function getActiveTenantOverride() {
  return localStorage.getItem('msp_super_tenant_id');
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (!(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers.Authorization = `Bearer ${token}`;
  const overrideTenant = getActiveTenantOverride();
  if (overrideTenant) headers['X-Tenant-Id'] = overrideTenant;

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
    body: options.body && !(options.body instanceof FormData) && typeof options.body !== 'string'
      ? JSON.stringify(options.body)
      : options.body,
  });

  if (res.status === 401 && !path.startsWith('/auth/login')) {
    localStorage.removeItem('msp_token');
    localStorage.removeItem('msp_user');
    window.location.href = '/login';
    throw new Error('Sesión expirada');
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    const errData = contentType.includes('application/json') ? await res.json() : { error: await res.text() };
    throw new Error(errData.error || `Error HTTP ${res.status}`);
  }

  if (contentType.includes('application/json')) return res.json();
  return res.blob();
}

export async function apiDownload(path, filename, method = 'GET') {
  const blob = await apiFetch(path, { method });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function fmtMoney(val) {
  return '$' + Number(val || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

export function fmtDate(val) {
  if (!val) return '-';
  return new Date(val).toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: '2-digit' });
}
