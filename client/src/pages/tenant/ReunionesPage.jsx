import React, { useEffect, useState } from 'react';
import { Plus, ScanBarcode, AlertTriangle } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';

export default function ReunionesPage() {
  const [reuniones, setReuniones] = useState([]);
  const [selected, setSelected] = useState(null);
  const [asistencia, setAsistencia] = useState([]);
  const [carnet, setCarnet] = useState('');
  const [tipoMarca, setTipoMarca] = useState('ENTRADA');
  const [showNew, setShowNew] = useState(false);
  const [form, setForm] = useState({ asunto: '', descripcion: '', fecha: '', responsable: 'Junta Directiva', valor_multa_inasistencia: 25000 });

  const load = () => {
    apiFetch('/op/reuniones').then((rows) => {
      setReuniones(rows);
      if (rows.length > 0 && !selected) selectReunion(rows[0]);
    });
  };
  useEffect(() => { load(); }, []);

  async function selectReunion(r) {
    setSelected(r);
    const a = await apiFetch(`/op/reuniones/${r.id}/asistencia`);
    setAsistencia(a);
  }

  async function escanear(e) {
    e.preventDefault();
    if (!carnet.trim()) return;
    try {
      const r = await apiFetch(`/op/reuniones/${selected.id}/escanear`, {
        method: 'POST',
        body: { codigo_carnet: carnet.trim(), tipo_marca: tipoMarca },
      });
      setCarnet('');
      selectReunion(selected);
      alert(`Asistencia (${r.tipo_marca}) registrada: ${r.suscripcion.nombre} (Suscr #${r.suscripcion.codigo_suscripcion})`);
    } catch (err) { alert(err.message); }
  }

  async function aplicarMultas() {
    if (!confirm(`¿Generar multa de ${fmtMoney(selected.valor_multa_inasistencia)} a todos los usuarios que NO asistieron a "${selected.asunto}"?`)) return;
    try {
      const r = await apiFetch(`/op/reuniones/${selected.id}/aplicar-multas`, { method: 'POST' });
      alert(`Se generaron ${r.multas_generadas} multas por inasistencia para la próxima factura.`);
      load();
      selectReunion({ ...selected, multas_generadas: true });
    } catch (err) { alert(err.message); }
  }

  async function crear(e) {
    e.preventDefault();
    await apiFetch('/op/reuniones', { method: 'POST', body: form });
    setShowNew(false);
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Reuniones, Asambleas y Control de Asistencia</h2>
          <p className="text-sm text-slate-500">Valida asistencia con lector de código de barras (entrada y salida) y aplica multas por inasistencia.</p>
        </div>
        <button onClick={() => setShowNew(true)} className="btn-primary"><Plus className="w-4 h-4" /> Nueva Asamblea</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card space-y-2">
          <h3 className="font-bold text-slate-800 mb-2">Asambleas</h3>
          {reuniones.map((r) => (
            <button
              key={r.id}
              onClick={() => selectReunion(r)}
              className={`w-full text-left p-3 rounded-xl border transition ${
                selected?.id === r.id ? 'bg-sky-50 border-sky-400' : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <p className="font-bold text-slate-900 text-sm">{r.asunto}</p>
              <p className="text-xs text-slate-500">{fmtDate(r.fecha)} • Asistentes: {r.total_asistentes}/{r.total_suscripciones}</p>
              <p className="text-xs font-semibold text-rose-600 mt-0.5">Multa inasistencia: {fmtMoney(r.valor_multa_inasistencia)}</p>
            </button>
          ))}
        </div>

        <div className="card lg:col-span-2 space-y-4">
          {selected ? (
            <>
              <div className="flex flex-wrap justify-between items-start gap-3 border-b pb-3">
                <div>
                  <h3 className="font-bold text-lg text-slate-900">{selected.asunto}</h3>
                  <p className="text-xs text-slate-500">{selected.descripcion}</p>
                </div>
                {!selected.multas_generadas && Number(selected.valor_multa_inasistencia) > 0 && (
                  <button onClick={aplicarMultas} className="btn-danger text-xs">
                    <AlertTriangle className="w-3.5 h-3.5" /> Aplicar Multa a Ausentes
                  </button>
                )}
              </div>

              <form onSubmit={escanear} className="bg-sky-50 border border-sky-200 p-4 rounded-xl flex flex-wrap gap-3 items-end">
                <div className="flex-1 min-w-[200px]">
                  <label className="label">Escanear Carnet (Código de Barras / Documento / ID Suscripción)</label>
                  <div className="relative">
                    <ScanBarcode className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
                    <input className="input pl-9" value={carnet} onChange={(e) => setCarnet(e.target.value)} placeholder="Escanee el carnet aquí..." autoFocus />
                  </div>
                </div>
                <div>
                  <label className="label">Registro</label>
                  <select className="input" value={tipoMarca} onChange={(e) => setTipoMarca(e.target.value)}>
                    <option value="ENTRADA">Entrada (Inicio)</option>
                    <option value="SALIDA">Salida (Final)</option>
                  </select>
                </div>
                <button type="submit" className="btn-primary">Registrar</button>
              </form>

              <div className="overflow-x-auto max-h-[420px]">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-slate-500 uppercase">
                      <th className="py-2">Suscr.</th>
                      <th className="py-2">Usuario</th>
                      <th className="py-2">Entrada</th>
                      <th className="py-2">Salida</th>
                      <th className="py-2">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {asistencia.map((a) => (
                      <tr key={a.suscripcion_id}>
                        <td className="py-2 font-bold">#{a.codigo_suscripcion}</td>
                        <td className="py-2">{a.tercero_nombre} <span className="text-xs text-slate-400">({a.documento})</span></td>
                        <td className="py-2 text-xs">{a.hora_entrada ? new Date(a.hora_entrada).toLocaleTimeString('es-CO') : '-'}</td>
                        <td className="py-2 text-xs">{a.hora_salida ? new Date(a.hora_salida).toLocaleTimeString('es-CO') : '-'}</td>
                        <td className="py-2">
                          {a.asistio ? (
                            <span className="badge bg-emerald-100 text-emerald-700">ASISTIÓ</span>
                          ) : a.multa_generada ? (
                            <span className="badge bg-rose-100 text-rose-700">MULTADO</span>
                          ) : (
                            <span className="badge bg-slate-100 text-slate-500">PENDIENTE</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : <p className="text-slate-400 text-sm">Seleccione una reunión.</p>}
        </div>
      </div>

      {showNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crear} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Programar Asamblea / Reunión</h3>
            <div><label className="label">Asunto *</label><input className="input" required value={form.asunto} onChange={(e) => setForm({ ...form, asunto: e.target.value })} /></div>
            <div><label className="label">Fecha y Hora *</label><input className="input" type="datetime-local" required value={form.fecha} onChange={(e) => setForm({ ...form, fecha: e.target.value })} /></div>
            <div><label className="label">Multa por Inasistencia (COP)</label><input className="input" type="number" value={form.valor_multa_inasistencia} onChange={(e) => setForm({ ...form, valor_multa_inasistencia: e.target.value })} /></div>
            <div><label className="label">Descripción</label><textarea className="input" rows={2} value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} /></div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Reunión</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
