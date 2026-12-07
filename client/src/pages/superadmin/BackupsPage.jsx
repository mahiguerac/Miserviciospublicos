import React, { useEffect, useState } from 'react';
import { DatabaseBackup, Download, ShieldCheck } from 'lucide-react';
import { apiFetch, apiDownload, fmtDate } from '../../api/client';

export default function BackupsPage() {
  const [tenants, setTenants] = useState([]);
  const [backups, setBackups] = useState([]);
  const [busyId, setBusyId] = useState(null);

  const load = () => {
    apiFetch('/superadmin/tenants').then(setTenants);
    apiFetch('/superadmin/backups').then(setBackups);
  };
  useEffect(() => { load(); }, []);

  async function descargarBackup(t) {
    setBusyId(t.id);
    try {
      const stamp = new Date().toISOString().slice(0, 10);
      await apiDownload(`/superadmin/backups/${t.id}/download`, `backup_${t.codigo.toLowerCase()}_${stamp}.json`, 'POST');
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">Backups Independientes por Acueducto</h2>
        <p className="text-sm text-slate-500">Genera y descarga copias de seguridad completas y aisladas de cada acueducto cliente.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {tenants.map((t) => (
          <div key={t.id} className="card flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                <DatabaseBackup className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <p className="font-bold text-slate-900 truncate">{t.codigo} — {t.nombre}</p>
                <p className="text-xs text-slate-500">{t.total_suscripciones} suscripciones • Aislamiento RLS activo</p>
              </div>
            </div>
            <button
              onClick={() => descargarBackup(t)}
              disabled={busyId === t.id}
              className="btn-primary shrink-0"
            >
              <Download className="w-4 h-4" /> {busyId === t.id ? 'Generando...' : 'Descargar Backup'}
            </button>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-4 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-emerald-600" /> Historial de Backups Generados
        </h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">Fecha</th>
              <th className="py-2">Acueducto</th>
              <th className="py-2">Archivo</th>
              <th className="py-2">Registros</th>
              <th className="py-2">Tamaño</th>
              <th className="py-2">Generado Por</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {backups.length === 0 ? (
              <tr><td colSpan={6} className="py-6 text-center text-slate-400">Aún no se han generado backups.</td></tr>
            ) : backups.map((b) => (
              <tr key={b.id}>
                <td className="py-2.5">{fmtDate(b.created_at)}</td>
                <td className="py-2.5 font-semibold text-sky-700">{b.tenant_codigo}</td>
                <td className="py-2.5 font-mono text-xs">{b.nombre_archivo}</td>
                <td className="py-2.5">{b.total_registros}</td>
                <td className="py-2.5">{(Number(b.tamano_bytes) / 1024).toFixed(1)} KB</td>
                <td className="py-2.5">{b.creado_por_nombre || 'Superadmin'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
