import React, { useEffect, useState } from 'react';
import { Plus, Search, Eye } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';
import PaginationBar from '../../components/PaginationBar';

export default function SuscripcionesPage() {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [ciclos, setCiclos] = useState([]);
  const [liquidaciones, setLiquidaciones] = useState([]);
  const [rutas, setRutas] = useState([]);
  const [q, setQ] = useState('');
  const [modalNew, setModalNew] = useState(false);
  const [seg, setSeg] = useState(null);
  const [form, setForm] = useState({ tercero_id: '', propiedad_id: '', ciclo_id: '', liquidacion_id: '', tipo_uso: 'RESIDENCIAL', ruta_id: '', lectura_inicial: 0 });
  const [pickedTercero, setPickedTercero] = useState('');
  const [pickedPropiedad, setPickedPropiedad] = useState('');

  const load = (query = q, nextPage = page, nextLimit = limit) => {
    apiFetch(`/core/suscripciones?paginated=1&page=${nextPage}&limit=${nextLimit}&q=${encodeURIComponent(query)}`).then((d) => {
      setRows(d.items || []);
      setTotal(d.total || 0);
      setPage(d.page || nextPage);
    });
    apiFetch('/core/ciclos').then((d) => setCiclos(d.ciclos));
    apiFetch('/core/tarifas').then((d) => setLiquidaciones(d.liquidaciones));
    apiFetch('/core/rutas').then(setRutas);
  };
  useEffect(() => { load('', 1, 50); }, []);

  async function crear(e) {
    e.preventDefault();
    if (!form.tercero_id || !form.propiedad_id) return alert('Debe buscar y seleccionar el tercero y la propiedad.');
    try {
      await apiFetch('/core/suscripciones', { method: 'POST', body: form });
      setModalNew(false);
      setForm({ tercero_id: '', propiedad_id: '', ciclo_id: '', liquidacion_id: '', tipo_uso: 'RESIDENCIAL', ruta_id: '', lectura_inicial: 0 });
      setPickedTercero('');
      setPickedPropiedad('');
      load();
    } catch (err) { alert(err.message); }
  }

  async function verSeguimiento(id) {
    const data = await apiFetch(`/core/suscripciones/${id}/seguimiento`);
    setSeg(data);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            Suscripciones
            <span className="ml-2 text-xs font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-800 align-middle">
              {total.toLocaleString('es-CO')} registradas
            </span>
          </h2>
          <p className="text-sm text-slate-500">Control central de usuarios del servicio, tarifas asignadas y seguimiento integral.</p>
        </div>
        <button onClick={() => setModalNew(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Nueva Suscripción
        </button>
      </div>

      <div className="card flex gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por #ID suscripción, nombre, apellido, cédula, medidor, finca, vereda o teléfono..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q, 1, limit)} />
        </div>
        <button onClick={() => load(q, 1, limit)} className="btn-secondary">Buscar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">ID</th>
              <th className="py-2.5">Suscriptor</th>
              <th className="py-2.5">Medidor / Predio</th>
              <th className="py-2.5">Tarifa / Ciclo</th>
              <th className="py-2.5">Saldo</th>
              <th className="py-2.5 text-right">Seguimiento</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((s) => (
              <tr key={s.id} className="hover:bg-slate-50">
                <td className="py-3 font-extrabold text-sky-700">#{s.codigo_suscripcion}</td>
                <td className="py-3">
                  <p className="font-bold text-slate-800">{s.tercero_nombre}</p>
                  <p className="text-xs text-slate-500">Doc: {s.tercero_documento}</p>
                </td>
                <td className="py-3">
                  <p className="font-mono text-xs font-bold">{s.numero_medidor}</p>
                  <p className="text-xs text-slate-500">{s.direccion} ({s.barrio_nombre || '-'})</p>
                </td>
                <td className="py-3 text-xs">
                  <p className="font-semibold text-slate-700">{s.liquidacion_nombre}</p>
                  <p className="text-slate-500">{s.ciclo_nombre} • Est. {s.estrato}</p>
                </td>
                <td className="py-3 font-bold">
                  <span className={Number(s.saldo_total) > 0 ? 'text-rose-600' : 'text-emerald-600'}>
                    {fmtMoney(s.saldo_total)}
                  </span>
                </td>
                <td className="py-3 text-right">
                  <button onClick={() => verSeguimiento(s.id)} className="btn-secondary text-xs py-1 px-2.5">
                    <Eye className="w-3.5 h-3.5" /> Seguimiento 360°
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <PaginationBar
          page={page}
          limit={limit}
          total={total}
          onPageChange={(p) => load(q, p, limit)}
          onLimitChange={(lim) => { setLimit(lim); load(q, 1, lim); }}
        />
      </div>

      {/* Modal Nueva Suscripción con Buscadores Inteligentes */}
      {modalNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crear} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Registrar Suscripción</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="label">Tercero (Buscar por nombre, apellido o cédula) *</label>
                <SearchableSelect
                  endpoint="/core/terceros"
                  placeholder="Escriba nombre, apellido o documento..."
                  value={form.tercero_id}
                  selectedLabel={pickedTercero}
                  getLabel={(t) => `${t.documento} — ${t.nombres} ${t.apellidos}`}
                  onSelect={(t) => {
                    setForm({ ...form, tercero_id: t ? t.id : '' });
                    setPickedTercero(t ? `${t.documento} — ${t.nombres} ${t.apellidos}` : '');
                  }}
                  renderOption={(t) => (
                    <div>
                      <p className="font-bold text-slate-900 text-xs">{t.nombres} {t.apellidos}</p>
                      <p className="text-[11px] text-slate-500">Doc: {t.documento} {t.telefono ? `• Tel: ${t.telefono}` : ''}</p>
                    </div>
                  )}
                  required
                />
              </div>

              <div className="col-span-2">
                <label className="label">Propiedad / Medidor (Buscar por medidor, finca, vereda o propietario) *</label>
                <SearchableSelect
                  endpoint="/core/propiedades"
                  placeholder="Escriba # medidor, nombre finca, vereda o propietario..."
                  value={form.propiedad_id}
                  selectedLabel={pickedPropiedad}
                  getLabel={(p) => `Med: ${p.numero_medidor} — ${p.direccion} (${p.barrio_nombre || 'Sin sector'})`}
                  onSelect={(p) => {
                    setForm({ ...form, propiedad_id: p ? p.id : '' });
                    setPickedPropiedad(p ? `Med: ${p.numero_medidor} — ${p.direccion} (${p.barrio_nombre || 'Sin sector'})` : '');
                  }}
                  renderOption={(p) => (
                    <div>
                      <p className="font-bold text-slate-900 text-xs">Medidor: {p.numero_medidor} — {p.direccion}</p>
                      <p className="text-[11px] text-slate-500">{p.barrio_nombre || 'Sin sector'} • Propietario: {p.propietario_nombre} ({p.propietario_documento})</p>
                    </div>
                  )}
                  required
                />
              </div>

              <div>
                <label className="label">Ciclo *</label>
                <select className="input" required value={form.ciclo_id} onChange={(e) => setForm({ ...form, ciclo_id: e.target.value })}>
                  <option value="">Seleccione...</option>
                  {ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Liquidación / Tarifa *</label>
                <select className="input" required value={form.liquidacion_id} onChange={(e) => setForm({ ...form, liquidacion_id: e.target.value })}>
                  <option value="">Seleccione...</option>
                  {liquidaciones.map((l) => <option key={l.id} value={l.id}>{l.nombre}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Ruta (Opcional)</label>
                <select className="input" value={form.ruta_id} onChange={(e) => setForm({ ...form, ruta_id: e.target.value })}>
                  <option value="">Sin asignar</option>
                  {rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Lectura Inicial Medidor</label>
                <input className="input" type="number" value={form.lectura_inicial} onChange={(e) => setForm({ ...form, lectura_inicial: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Suscripción</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Seguimiento 360 */}
      {seg && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Seguimiento Suscripción #{seg.suscripcion.codigo_suscripcion} — {seg.suscripcion.tercero_nombre}
                </h3>
                <p className="text-xs text-slate-500">
                  Medidor: {seg.suscripcion.numero_medidor} • {seg.suscripcion.direccion} ({seg.suscripcion.barrio_nombre || '-'})
                </p>
              </div>
              <button onClick={() => setSeg(null)} className="btn-secondary text-xs">Cerrar</button>
            </div>

            <div>
              <h4 className="font-bold text-sm text-slate-800 mb-2">Últimas Facturas</h4>
              <div className="space-y-1.5">
                {seg.facturas.map((f) => (
                  <div key={f.id} className="flex justify-between items-center text-xs bg-slate-50 p-2.5 rounded-xl">
                    <span><b>#{f.numero_factura}</b> ({f.periodo_nombre}) • Cons: {f.consumo} m³</span>
                    <span>Valor: <b>{fmtMoney(f.valor_actual)}</b> • Saldo: <b className="text-rose-600">{fmtMoney(f.saldo)}</b> • <span className="badge bg-slate-200">{f.estado}</span></span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="font-bold text-sm text-slate-800 mb-2">Últimos Recaudos</h4>
              <div className="space-y-1.5">
                {seg.recaudos.length === 0 ? <p className="text-xs text-slate-400">Sin pagos registrados.</p> : seg.recaudos.map((r) => (
                  <div key={r.id} className="flex justify-between items-center text-xs bg-emerald-50 p-2.5 rounded-xl">
                    <span>Recibo <b>#{r.numero_recibo}</b> • {fmtDate(r.fecha_pago)} • {r.medio_pago}</span>
                    <span className="font-bold text-emerald-700">{fmtMoney(r.valor_pagado)} ({r.estado})</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
