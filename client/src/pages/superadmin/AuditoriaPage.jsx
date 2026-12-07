import React, { useEffect, useState } from 'react';
import { ShieldAlert, FileSpreadsheet, Search, Eye } from 'lucide-react';
import { apiFetch, apiDownload } from '../../api/client';

export default function AuditoriaPage() {
  const [logs, setLogs] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [tenantId, setTenantId] = useState('');
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState(null);

  const load = (tId = tenantId, query = q) => {
    const params = new URLSearchParams();
    if (tId) params.set('tenant_id', tId);
    if (query) params.set('q', query);
    apiFetch(`/superadmin/auditoria?${params.toString()}`).then(setLogs);
  };

  useEffect(() => {
    apiFetch('/superadmin/tenants').then(setTenants);
    load('', '');
  }, []);

  const badgeColor = (accion) => {
    if (/ANULAR|DESCARTAR|ELIMINAR|BORRAR|EXONERAR/.test(accion)) return 'bg-rose-100 text-rose-700';
    if (/TARIFA|CLAVE|CONFIG|NOTA|PROPIETARIO|MEDIDOR|CERRAR/.test(accion)) return 'bg-amber-100 text-amber-800';
    return 'bg-sky-100 text-sky-700';
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldAlert className="w-6 h-6 text-rose-600" /> Auditoría Global de Operaciones
          </h2>
          <p className="text-sm text-slate-500">Trazabilidad completa de borrados, anulaciones, cambios de valores, tarifas, claves y modificaciones en todos los acueductos.</p>
        </div>
        <button
          onClick={() => apiDownload(`/superadmin/auditoria/excel${tenantId ? `?tenant_id=${tenantId}` : ''}`, 'auditoria_plataforma.xlsx')}
          className="btn-success text-xs"
        >
          <FileSpreadsheet className="w-4 h-4" /> Exportar Auditoría Excel
        </button>
      </div>

      <div className="card flex flex-wrap gap-3 items-center">
        <select className="input w-64" value={tenantId} onChange={(e) => { setTenantId(e.target.value); load(e.target.value, q); }}>
          <option value="">Todos los acueductos</option>
          {tenants.map((t) => <option key={t.id} value={t.id}>{t.codigo} — {t.nombre}</option>)}
        </select>
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por usuario, acción o detalle..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(tenantId, q)} />
        </div>
        <button onClick={() => load(tenantId, q)} className="btn-secondary">Buscar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Fecha y Hora</th>
              <th className="py-2.5">Acueducto</th>
              <th className="py-2.5">Usuario / Perfil</th>
              <th className="py-2.5">Acción</th>
              <th className="py-2.5">Detalle</th>
              <th className="py-2.5 text-right">Datos</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.length === 0 ? (
              <tr><td colSpan={6} className="py-8 text-center text-slate-400">No hay eventos de auditoría registrados para este filtro.</td></tr>
            ) : logs.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="py-2.5 text-xs whitespace-nowrap text-slate-600">{new Date(l.created_at).toLocaleString('es-CO')}</td>
                <td className="py-2.5 font-bold text-xs text-sky-700">{l.tenant_codigo || 'GLOBAL'}</td>
                <td className="py-2.5 text-xs">
                  <p className="font-bold text-slate-800">{l.usuario_nombre}</p>
                  <p className="text-slate-400">{l.usuario_rol} • IP: {l.ip_address || '-'}</p>
                </td>
                <td className="py-2.5"><span className={`badge ${badgeColor(l.accion)}`}>{l.accion}</span></td>
                <td className="py-2.5 text-xs text-slate-700 max-w-md">{l.resumen}</td>
                <td className="py-2.5 text-right">
                  {(l.datos_anteriores || l.datos_nuevos) && (
                    <button onClick={() => setSelected(l)} className="btn-secondary text-xs py-1 px-2">
                      <Eye className="w-3.5 h-3.5" /> Ver
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <span className={`badge ${badgeColor(selected.accion)}`}>{selected.accion}</span>
                <h3 className="font-bold text-base text-slate-900 mt-1">{selected.resumen}</h3>
                <p className="text-xs text-slate-500">{selected.usuario_nombre} ({selected.usuario_rol}) • {new Date(selected.created_at).toLocaleString('es-CO')}</p>
              </div>
              <button onClick={() => setSelected(null)} className="btn-secondary text-xs">Cerrar</button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <p className="font-bold text-rose-700 mb-1 uppercase">Datos Anteriores</p>
                <pre className="bg-slate-900 text-slate-100 p-3 rounded-xl overflow-x-auto max-h-64">
                  {selected.datos_anteriores ? JSON.stringify(selected.datos_anteriores, null, 2) : 'N/A'}
                </pre>
              </div>
              <div>
                <p className="font-bold text-emerald-700 mb-1 uppercase">Datos Nuevos</p>
                <pre className="bg-slate-900 text-slate-100 p-3 rounded-xl overflow-x-auto max-h-64">
                  {selected.datos_nuevos ? JSON.stringify(selected.datos_nuevos, null, 2) : 'N/A'}
                </pre>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
