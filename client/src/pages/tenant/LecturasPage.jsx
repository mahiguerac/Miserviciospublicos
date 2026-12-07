import React, { useEffect, useState } from 'react';
import { Search, Edit3, Cpu } from 'lucide-react';
import { apiFetch } from '../../api/client';

export default function LecturasPage() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ lectura_anterior: '', lectura_actual: '', novedad: '', limpieza_medidor: false, observaciones: '' });

  const load = (query = q) => apiFetch(`/op/lecturas?q=${encodeURIComponent(query)}`).then(setRows);
  useEffect(() => { load(''); }, []);

  async function save(e) {
    e.preventDefault();
    try {
      await apiFetch(`/op/lecturas/${editing.id}`, { method: 'PUT', body: form });
      setEditing(null);
      load();
    } catch (err) { alert(err.message); }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Lecturas y Medición</h2>
          <p className="text-sm text-slate-500">Registra o corrige lecturas anteriores/actuales. También recibe lecturas automáticas de App Móvil y medidores IoT.</p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs bg-indigo-50 text-indigo-700 px-3 py-2 rounded-xl border border-indigo-200">
          <Cpu className="w-4 h-4" /> Webhook IoT listo: <code className="font-mono font-bold">POST /api/op/iot/lectura</code>
        </div>
      </div>

      <div className="card flex gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por suscripción, tercero o medidor..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q)} />
        </div>
        <button onClick={() => load(q)} className="btn-secondary">Buscar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Suscr.</th>
              <th className="py-2.5">Usuario / Medidor</th>
              <th className="py-2.5">Período</th>
              <th className="py-2.5">Lect. Ant → Act</th>
              <th className="py-2.5">Consumo</th>
              <th className="py-2.5">Origen / Estado</th>
              <th className="py-2.5 text-right">Editar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((l) => (
              <tr key={l.id} className="hover:bg-slate-50">
                <td className="py-3 font-extrabold text-sky-700">#{l.codigo_suscripcion}</td>
                <td className="py-3">
                  <p className="font-bold text-slate-800">{l.tercero_nombre}</p>
                  <p className="text-xs text-slate-500">Med: {l.numero_medidor} • {l.direccion}</p>
                </td>
                <td className="py-3 text-xs">{l.periodo_nombre}</td>
                <td className="py-3 font-mono text-xs">{l.lectura_anterior} → <b>{l.lectura_actual}</b></td>
                <td className="py-3">
                  <span className="font-bold text-slate-900">{l.consumo} m³</span>
                  <p className="text-[11px] text-slate-400">Prom: {l.promedio_consumo} m³</p>
                </td>
                <td className="py-3">
                  <span className={`badge ${l.estado === 'FACTURADA' ? 'bg-emerald-100 text-emerald-700' : l.estado === 'CERRADA' ? 'bg-slate-200 text-slate-700' : 'bg-amber-100 text-amber-700'}`}>
                    {l.estado}
                  </span>
                  <span className="ml-1 text-[10px] text-slate-400">{l.origen}</span>
                  {l.limpieza_medidor && <span className="ml-1 badge bg-sky-100 text-sky-700">Limpieza</span>}
                </td>
                <td className="py-3 text-right">
                  {l.estado !== 'CERRADA' && (
                    <button
                      onClick={() => {
                        setEditing(l);
                        setForm({
                          lectura_anterior: l.lectura_anterior,
                          lectura_actual: l.lectura_actual,
                          novedad: l.novedad || '',
                          limpieza_medidor: Boolean(l.limpieza_medidor),
                          observaciones: l.observaciones || '',
                        });
                      }}
                      className="btn-secondary text-xs py-1 px-2.5"
                    >
                      <Edit3 className="w-3.5 h-3.5" /> Registrar / Corregir
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={save} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Lectura Suscripción #{editing.codigo_suscripcion}</h3>
            <p className="text-xs text-slate-500">{editing.tercero_nombre} — Medidor {editing.numero_medidor}</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Lectura Anterior</label>
                <input className="input" type="number" step="0.01" required value={form.lectura_anterior} onChange={(e) => setForm({ ...form, lectura_anterior: e.target.value })} />
              </div>
              <div>
                <label className="label">Lectura Actual *</label>
                <input className="input" type="number" step="0.01" required value={form.lectura_actual} onChange={(e) => setForm({ ...form, lectura_actual: e.target.value })} />
              </div>
            </div>
            <div className="p-3 rounded-xl bg-sky-50 text-xs font-bold text-sky-800">
              Consumo Calculado: {Math.max(0, Number(form.lectura_actual) - Number(form.lectura_anterior))} m³
            </div>
            <div>
              <label className="label">Novedad</label>
              <select className="input" value={form.novedad} onChange={(e) => setForm({ ...form, novedad: e.target.value })}>
                <option value="">Sin novedad</option>
                <option value="MEDIDOR_DANADO">Medidor dañado</option>
                <option value="PREDIO_CERRADO">Predio cerrado</option>
                <option value="FUGA_VISIBLE">Fuga visible</option>
                <option value="MEDIDOR_TAPADO">Medidor tapado / sucio</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.limpieza_medidor} onChange={(e) => setForm({ ...form, limpieza_medidor: e.target.checked })} />
              <span>Requirió limpieza de medidor en campo</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Lectura</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
