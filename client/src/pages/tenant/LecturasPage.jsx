import React, { useEffect, useState } from 'react';
import { Search, Edit3, Cpu, MapPin, Navigation } from 'lucide-react';
import { apiFetch } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import PaginationBar from '../../components/PaginationBar';
import LeafletMap, { isValidCoord } from '../../components/LeafletMap';

export default function LecturasPage() {
  const { notify } = useToast();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState(null);
  const [mapTarget, setMapTarget] = useState(null);
  const [form, setForm] = useState({ lectura_anterior: '', lectura_actual: '', novedad: '', limpieza_medidor: false, observaciones: '', motivo_ajuste: '', actualizar_factura: false });

  const load = (query = q, nextPage = page, nextLimit = limit) =>
    apiFetch(`/op/lecturas?paginated=1&page=${nextPage}&limit=${nextLimit}&q=${encodeURIComponent(query)}`).then((d) => {
      setRows(d.items || []);
      setTotal(d.total || 0);
      setPage(d.page || nextPage);
    });
  useEffect(() => { load('', 1, 50); }, []);

  async function save(e) {
    e.preventDefault();
    try {
      const r = await apiFetch(`/op/lecturas/${editing.id}`, { method: 'PUT', body: form, silentToast: true });
      if (r.nueva_factura) {
        notify.success(
          `Lectura ajustada y factura reliquidada #${r.nueva_factura.numero_factura}`,
          `Consumo actualizado: ${r.consumo ?? Math.max(0, Number(form.lectura_actual) - Number(form.lectura_anterior))} m³.`
        );
      } else {
        notify.success('Lectura actualizada', `Suscripción #${editing.codigo_suscripcion} guardada correctamente.`);
      }
      setEditing(null);
      load();
    } catch (err) {
      notify.error('No se pudo guardar la lectura', err.message);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            Lecturas y Medición
            <span className="ml-2 text-xs font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-800 align-middle">
              {total.toLocaleString('es-CO')} registros
            </span>
          </h2>
          <p className="text-sm text-slate-500">Registra o corrige lecturas anteriores/actuales. También recibe lecturas automáticas de App Móvil y medidores IoT.</p>
        </div>
        <div className="inline-flex items-center gap-2 text-xs bg-indigo-50 text-indigo-700 px-3 py-2 rounded-xl border border-indigo-200">
          <Cpu className="w-4 h-4" /> Webhook IoT listo: <code className="font-mono font-bold">POST /api/op/iot/lectura</code>
        </div>
      </div>

      <div className="card flex gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por #ID suscripción, nombre, apellido, cédula, medidor, finca o período..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q, 1, limit)} />
        </div>
        <button onClick={() => load(q, 1, limit)} className="btn-secondary">Buscar</button>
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
              <th className="py-2.5">Origen / GPS</th>
              <th className="py-2.5 text-right">Editar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((l) => {
              const gpsLat = l.latitud ?? l.propiedad_latitud;
              const gpsLng = l.longitud ?? l.propiedad_longitud;
              const hasGps = isValidCoord(gpsLat, gpsLng);
              return (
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
                    {hasGps && (
                      <div>
                        <button
                          type="button"
                          onClick={() => setMapTarget({ ...l, gpsLat: Number(gpsLat), gpsLng: Number(gpsLng) })}
                          className="mt-1 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-[10px] font-bold"
                        >
                          <MapPin className="w-3 h-3" /> {Number(gpsLat).toFixed(4)}, {Number(gpsLng).toFixed(4)}
                        </button>
                      </div>
                    )}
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
                            motivo_ajuste: '',
                            actualizar_factura: l.estado === 'FACTURADA',
                          });
                        }}
                        className="btn-secondary text-xs py-1 px-2.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" /> Registrar / Corregir
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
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
            <div>
              <label className="label">Motivo del Ajuste (Auditoría)</label>
              <input className="input" value={form.motivo_ajuste} onChange={(e) => setForm({ ...form, motivo_ajuste: e.target.value })} placeholder="Ej. Error de digitación en campo / recalibración" />
            </div>
            <label className="flex items-center gap-2 text-xs bg-amber-50 p-2.5 rounded-xl border border-amber-200 text-amber-900">
              <input type="checkbox" checked={form.actualizar_factura} onChange={(e) => setForm({ ...form, actualizar_factura: e.target.checked })} />
              <span>Actualizar y reliquidar automáticamente la factura si ya fue emitida (sin pagos)</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Lectura</button>
            </div>
          </form>
        </div>
      )}

      {mapTarget && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold text-lg flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-emerald-600" /> Punto GPS Lectura #{mapTarget.codigo_suscripcion}
                </h3>
                <p className="text-xs text-slate-500">
                  {mapTarget.tercero_nombre} • Med: {mapTarget.numero_medidor} • {mapTarget.gpsLat}, {mapTarget.gpsLng}
                  {mapTarget.precision_gps ? ` (±${mapTarget.precision_gps}m)` : ''}
                </p>
              </div>
              <button onClick={() => setMapTarget(null)} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>
            <LeafletMap
              markers={[{
                id: mapTarget.id,
                lat: mapTarget.gpsLat,
                lng: mapTarget.gpsLng,
                color: '#10b981',
                label: `#${mapTarget.codigo_suscripcion} • ${mapTarget.tercero_nombre}`,
              }]}
              height="340px"
            />
            <div className="flex justify-between items-center">
              <a
                href={`https://www.google.com/maps/search/?api=1&query=${mapTarget.gpsLat},${mapTarget.gpsLng}`}
                target="_blank"
                rel="noreferrer"
                className="btn-secondary text-xs"
              >
                <Navigation className="w-3.5 h-3.5" /> Abrir en Google Maps
              </a>
              <button onClick={() => setMapTarget(null)} className="btn-primary text-xs">Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
