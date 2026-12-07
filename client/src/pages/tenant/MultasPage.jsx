import React, { useEffect, useState } from 'react';
import { Play, Plus, ShieldOff } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';

export default function MultasPage() {
  const [data, setData] = useState({ reglas: [], aplicadas: [] });
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ nombre: '', dias_despues_vencimiento: 30, valor_multa: 15000, reemplaza_regla_id: '', ejecucion_automatica: true });

  const load = () => apiFetch('/op/multas').then(setData);
  useEffect(() => { load(); }, []);

  async function crearRegla(e) {
    e.preventDefault();
    await apiFetch('/op/multas/reglas', { method: 'POST', body: form });
    setShowNew(false);
    load();
  }

  async function ejecutarAhora() {
    const r = await apiFetch('/op/multas/ejecutar', { method: 'POST' });
    const item = r.resumen?.[0];
    alert(`Proceso ejecutado. Multas aplicadas: ${item?.aplicadas || 0}, Reemplazadas: ${item?.reemplazadas || 0}`);
    load();
  }

  async function exonerar(id) {
    const motivo = prompt('Motivo de exoneración (ej. Usuario consignó a tiempo pero no avisó):', 'Consignación comprobada a tiempo');
    if (!motivo) return;
    await apiFetch(`/op/multas/${id}/exonerar`, { method: 'POST', body: { motivo_exoneracion: motivo } });
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Multas Programadas por Mora</h2>
          <p className="text-sm text-slate-500">Automatiza el cobro escalonado de multas (una multa puede reemplazar a la anterior) y permite exoneraciones manuales.</p>
        </div>
        <div className="flex gap-2">
          <button onClick={ejecutarAhora} className="btn-success"><Play className="w-4 h-4" /> Ejecutar Multas Ahora</button>
          <button onClick={() => setShowNew(true)} className="btn-primary"><Plus className="w-4 h-4" /> Nueva Regla</button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.reglas.map((r) => (
          <div key={r.id} className="card">
            <div className="flex justify-between items-start">
              <div>
                <h3 className="font-bold text-slate-900">{r.nombre}</h3>
                <p className="text-xs text-slate-500">Se aplica a los <b>{r.dias_despues_vencimiento} días</b> de vencida la factura</p>
              </div>
              <span className="text-lg font-extrabold text-rose-600">{fmtMoney(r.valor_multa)}</span>
            </div>
            <div className="mt-3 flex gap-2 text-xs">
              <span className="badge bg-sky-100 text-sky-700">{r.ejecucion_automatica ? 'Automática (Cron Diario)' : 'Solo Manual'}</span>
              {r.reemplaza_regla_id && <span className="badge bg-amber-100 text-amber-700">Reemplaza regla #{r.reemplaza_regla_id}</span>}
            </div>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-3">Multas Aplicadas</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">Fecha</th>
              <th className="py-2">Suscriptor</th>
              <th className="py-2">Descripción</th>
              <th className="py-2">Valor</th>
              <th className="py-2">Estado</th>
              <th className="py-2 text-right">Exonerar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.aplicadas.length === 0 ? (
              <tr><td colSpan={6} className="py-6 text-center text-slate-400">No hay multas aplicadas aún.</td></tr>
            ) : data.aplicadas.map((m) => (
              <tr key={m.id}>
                <td className="py-2.5 text-xs">{fmtDate(m.fecha_aplicacion)}</td>
                <td className="py-2.5 font-bold">{m.tercero_nombre} (#{m.codigo_suscripcion})</td>
                <td className="py-2.5 text-xs">{m.descripcion}</td>
                <td className="py-2.5 font-bold text-rose-600">{fmtMoney(m.valor)}</td>
                <td className="py-2.5"><span className="badge bg-slate-100">{m.estado}</span></td>
                <td className="py-2.5 text-right">
                  {m.estado === 'ACTIVA' && (
                    <button onClick={() => exonerar(m.id)} className="btn-secondary text-xs py-1 px-2.5">
                      <ShieldOff className="w-3.5 h-3.5" /> Quitar Multa
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearRegla} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Nueva Regla de Multa</h3>
            <div>
              <label className="label">Nombre *</label>
              <input className="input" required value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej. Multa Mora 30 días" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Días tras Vencimiento *</label>
                <input className="input" type="number" required value={form.dias_despues_vencimiento} onChange={(e) => setForm({ ...form, dias_despues_vencimiento: e.target.value })} />
              </div>
              <div>
                <label className="label">Valor Multa (COP) *</label>
                <input className="input" type="number" required value={form.valor_multa} onChange={(e) => setForm({ ...form, valor_multa: e.target.value })} />
              </div>
            </div>
            <div>
              <label className="label">Reemplaza Regla Anterior (Opcional)</label>
              <select className="input" value={form.reemplaza_regla_id} onChange={(e) => setForm({ ...form, reemplaza_regla_id: e.target.value })}>
                <option value="">No reemplaza ninguna</option>
                {data.reglas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Regla</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
