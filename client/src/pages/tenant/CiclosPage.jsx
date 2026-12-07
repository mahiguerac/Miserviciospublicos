import React, { useEffect, useState } from 'react';
import { Lock, RefreshCw, Plus } from 'lucide-react';
import { apiFetch, fmtDate } from '../../api/client';

export default function CiclosPage() {
  const [data, setData] = useState({ ciclos: [], periodos: [] });
  const [showPer, setShowPer] = useState(false);
  const [pForm, setPForm] = useState({ ciclo_id: '', nombre: '', fecha_inicial: '', fecha_final: '', fecha_vencimiento: '', fecha_suspension: '', activar: false });

  const load = () => apiFetch('/core/ciclos').then(setData);
  useEffect(() => { load(); }, []);

  async function cerrarLecturas(cicloId) {
    if (!confirm('¿Cerrar las lecturas del período activo y abrir las lecturas del siguiente período con promedios actualizados?')) return;
    try {
      const r = await apiFetch(`/core/ciclos/${cicloId}/cerrar-lecturas`, { method: 'POST' });
      alert(`Lecturas cerradas: ${r.lecturas_cerradas}. Nuevas lecturas creadas: ${r.lecturas_creadas}.`);
      load();
    } catch (err) { alert(err.message); }
  }

  async function cerrarCiclo(cicloId) {
    if (!confirm('¿Cerrar definitivamente el ciclo actual y activar el siguiente período? No podrá modificar el período cerrado.')) return;
    try {
      const r = await apiFetch(`/core/ciclos/${cicloId}/cerrar-ciclo`, { method: 'POST' });
      alert(`Período "${r.periodo_cerrado}" cerrado. Nuevo período activo: "${r.periodo_activado?.nombre || 'Ninguno'}".`);
      load();
    } catch (err) { alert(err.message); }
  }

  async function crearPeriodo(e) {
    e.preventDefault();
    await apiFetch('/core/periodos', { method: 'POST', body: pForm });
    setShowPer(false);
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Ciclos y Períodos de Facturación</h2>
          <p className="text-sm text-slate-500">Cierra lecturas y ciclos con un clic para pasar al siguiente período de forma segura y automática.</p>
        </div>
        <button onClick={() => setShowPer(true)} className="btn-primary"><Plus className="w-4 h-4" /> Programar Período</button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.ciclos.map((c) => (
          <div key={c.id} className="card space-y-3">
            <div>
              <h3 className="font-bold text-lg text-slate-900">{c.nombre}</h3>
              <p className="text-xs text-slate-500">Frecuencia: cada {c.frecuencia_meses} meses • Vencimiento: +{c.dias_vencimiento} días</p>
            </div>
            <div className="flex flex-wrap gap-2 pt-2 border-t">
              <button onClick={() => cerrarLecturas(c.id)} className="btn-secondary text-xs">
                <RefreshCw className="w-3.5 h-3.5" /> Cerrar Lecturas
              </button>
              <button onClick={() => cerrarCiclo(c.id)} className="btn-primary text-xs">
                <Lock className="w-3.5 h-3.5" /> Cerrar Ciclo y Activar Siguiente
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-3">Historial de Períodos</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">#</th>
              <th className="py-2">Período / Ciclo</th>
              <th className="py-2">Rango Consumo</th>
              <th className="py-2">Pago Oportuno</th>
              <th className="py-2">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.periodos.map((p) => (
              <tr key={p.id}>
                <td className="py-2.5 font-bold">{p.numero_periodo}</td>
                <td className="py-2.5">
                  <p className="font-bold text-slate-800">{p.nombre}</p>
                  <p className="text-xs text-slate-500">{p.ciclo_nombre}</p>
                </td>
                <td className="py-2.5 text-xs">{fmtDate(p.fecha_inicial)} — {fmtDate(p.fecha_final)}</td>
                <td className="py-2.5 text-xs font-semibold text-rose-700">{fmtDate(p.fecha_vencimiento)}</td>
                <td className="py-2.5">
                  <span className={`badge ${p.estado === 'ACTIVO' ? 'bg-emerald-100 text-emerald-700' : p.estado === 'CERRADO' ? 'bg-slate-200 text-slate-600' : 'bg-sky-100 text-sky-700'}`}>
                    {p.estado}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showPer && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearPeriodo} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Programar Nuevo Período</h3>
            <div>
              <label className="label">Ciclo *</label>
              <select className="input" required value={pForm.ciclo_id} onChange={(e) => setPForm({ ...pForm, ciclo_id: e.target.value })}>
                <option value="">Seleccione...</option>
                {data.ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div><label className="label">Nombre</label><input className="input" value={pForm.nombre} onChange={(e) => setPForm({ ...pForm, nombre: e.target.value })} placeholder="Ej. Período 50 (Nov-Feb)" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Fecha Inicial *</label><input className="input" type="date" required value={pForm.fecha_inicial} onChange={(e) => setPForm({ ...pForm, fecha_inicial: e.target.value })} /></div>
              <div><label className="label">Fecha Final *</label><input className="input" type="date" required value={pForm.fecha_final} onChange={(e) => setPForm({ ...pForm, fecha_final: e.target.value })} /></div>
              <div><label className="label">Vencimiento *</label><input className="input" type="date" required value={pForm.fecha_vencimiento} onChange={(e) => setPForm({ ...pForm, fecha_vencimiento: e.target.value })} /></div>
              <div><label className="label">Suspensión *</label><input className="input" type="date" required value={pForm.fecha_suspension} onChange={(e) => setPForm({ ...pForm, fecha_suspension: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowPer(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
