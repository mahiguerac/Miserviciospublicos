import { emitToast } from '../context/ToastContext';

const API_BASE = '/api';

export const LAST_ACTIVITY_KEY = 'msp_last_activity';

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function describeMutation(method, path) {
  const p = String(path || '').split('?')[0];
  if (p.includes('/core/terceros')) return method === 'DELETE' ? 'Tercero eliminado' : 'Tercero guardado correctamente';
  if (p.includes('/core/propiedades')) return 'Propiedad actualizada correctamente';
  if (p.includes('/core/suscripciones')) return 'Suscripción guardada correctamente';
  if (p.includes('/core/rutas')) return 'Ruta de lectura actualizada';
  if (p.includes('/core/estratos')) return 'Configuración de estratos guardada';
  if (p.includes('/core/conceptos') || p.includes('/core/liquidaciones')) return 'Tarifas y conceptos actualizados';
  if (p.includes('/core/barrios')) return 'Sector / vereda guardado correctamente';
  if (p.includes('/core/ciclos') || p.includes('/core/periodos')) return 'Ciclos y períodos actualizados';
  if (p.includes('/core/usuarios')) return 'Usuario del acueducto actualizado';
  if (p.includes('/core/configuracion')) return 'Configuración del acueducto guardada';
  if (p.includes('/op/recaudos')) return 'Recaudo procesado correctamente';
  if (p.includes('/op/acuerdos')) return 'Acuerdo de pago actualizado';
  if (p.includes('/op/notas')) return 'Nota contable aplicada';
  if (p.includes('/op/solicitudes')) return 'Solicitud de servicio actualizada';
  if (p.includes('/op/reuniones')) return 'Reunión / asistencia registrada';
  if (p.includes('/op/multas')) return 'Regla / multa actualizada';
  if (p.includes('/op/lecturas')) return 'Lectura actualizada correctamente';
  if (p.includes('/op/facturas')) return 'Proceso de facturación ejecutado';
  if (p.includes('/superadmin/')) return 'Operación de Superadministrador ejecutada';
  if (method === 'DELETE') return 'Registro eliminado correctamente';
  return 'Operación ejecutada correctamente';
}

function shouldSkipAutoToast(path) {
  const p = String(path || '').split('?')[0];
  return (
    p.startsWith('/auth/login') ||
    p.startsWith('/auth/logout') ||
    p.startsWith('/portal/consultar')
  );
}

export function touchSessionActivity() {
  if (localStorage.getItem('msp_token')) {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
  }
}

export function getToken() {
  return localStorage.getItem('msp_token');
}

export function getActiveTenantOverride() {
  return localStorage.getItem('msp_super_tenant_id');
}

export async function apiFetch(path, options = {}) {
  const { silentToast = false, silentErrorToast = false, ...fetchOpts } = options;
  const method = String(fetchOpts.method || 'GET').toUpperCase();
  const token = getToken();
  const headers = { ...(fetchOpts.headers || {}) };
  if (!(fetchOpts.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    touchSessionActivity();
  }
  const overrideTenant = getActiveTenantOverride();
  if (overrideTenant) headers['X-Tenant-Id'] = overrideTenant;

  const res = await fetch(`${API_BASE}${path}`, {
    ...fetchOpts,
    headers,
    body: fetchOpts.body && !(fetchOpts.body instanceof FormData) && typeof fetchOpts.body !== 'string'
      ? JSON.stringify(fetchOpts.body)
      : fetchOpts.body,
  });

  if (res.status === 401 && !path.startsWith('/auth/login')) {
    localStorage.removeItem('msp_token');
    localStorage.removeItem('msp_user');
    localStorage.removeItem(LAST_ACTIVITY_KEY);
    window.location.href = '/login';
    throw new Error('Sesión expirada');
  }

  const contentType = res.headers.get('content-type') || '';
  if (!res.ok) {
    const errData = contentType.includes('application/json') ? await res.json() : { error: await res.text() };
    const errMsg = errData.error || `Error HTTP ${res.status}`;
    if (!silentErrorToast && !shouldSkipAutoToast(path)) {
      emitToast({ type: 'error', title: 'No se pudo completar la acción', detail: errMsg });
    }
    throw new Error(errMsg);
  }

  const data = contentType.includes('application/json') ? await res.json() : await res.blob();
  if (MUTATION_METHODS.has(method) && !silentToast && !shouldSkipAutoToast(path)) {
    const msg = data && typeof data === 'object' && !Array.isArray(data) && data.message ? String(data.message) : '';
    emitToast({
      type: 'success',
      title: describeMutation(method, path),
      detail: msg,
    });
  }
  return data;
}

export async function apiDownload(path, filename, method = 'GET') {
  const blob = await apiFetch(path, { method, silentToast: true });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  emitToast({
    type: 'success',
    title: 'Descarga completada',
    detail: filename ? `Archivo descargado: ${filename}` : 'Archivo descargado correctamente.',
  });
}

export function fmtMoney(val) {
  return '$' + Number(val || 0).toLocaleString('es-CO', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}

export function fmtDate(val) {
  if (!val) return '-';
  return new Date(val).toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: '2-digit' });
}
