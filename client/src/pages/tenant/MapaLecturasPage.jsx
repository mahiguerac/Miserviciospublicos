import React, { useEffect, useState, useMemo, useCallback } from 'react';
import {
  MapPin, Search, Navigation, CheckCircle2, Clock, Crosshair, Save, X, AlertCircle, Download
} from 'lucide-react';
import { apiFetch, apiDownload, fmtDate } from '../../api/client';
import LeafletMap, { isValidCoord } from '../../components/LeafletMap';

export default function MapaLecturasPage() {
  const [data, setData] = useState({ resumen: {}, puntos: [], sin_gps: [] });
  const [rutas, setRutas] = useState([]);
  const [barrios, setBarrios] = useState([]);
  const [loading, setLoading] = useState(true);

  const [rutaId, setRutaId] = useState('');
  const [barrioId, setBarrioId] = useState('');
  const [estado, setEstado] = useState('TODOS');
  const [q, setQ] = useState('');

  const [selectedItem, setSelectedItem] = useState(null);
  const [editingTarget, setEditingTarget] = useState(null); // { propiedad_id, codigo_suscripcion, tercero_nombre, direccion, lat, lng, precision_gps }
  const [savingGps, setSavingGps] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  async function exportarExcel() {
    setExportingExcel(true);
    setErr('');
    try {
      const params = new URLSearchParams();
      if (rutaId) params.set('ruta_id', rutaId);
      if (barrioId) params.set('barrio_id', barrioId);
      if (estado !== 'TODOS') params.set('estado', estado);
      if (q.trim()) params.set('q', q.trim());
      await apiDownload(`/core/mapa/excel?${params.toString()}`, 'coordenadas_gps_acueducto.xlsx');
    } catch (e) {
      setErr(e.message);
    } finally {
      setExportingExcel(false);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const params = new URLSearchParams();
      if (rutaId) params.set('ruta_id', rutaId);
      if (barrioId) params.set('barrio_id', barrioId);
      if (estado !== 'TODOS') params.set('estado', estado);
      if (q.trim()) params.set('q', q.trim());
      const res = await apiFetch(`/core/mapa/puntos?${params.toString()}`);
      setData(res);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [rutaId, barrioId, estado, q]);

  useEffect(() => {
    apiFetch('/core/rutas').then((r) => setRutas(Array.isArray(r) ? r : [])).catch(() => {});
    apiFetch('/core/barrios').then((b) => setBarrios(Array.isArray(b) ? b : [])).catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const markers = useMemo(() => {
    return (data.puntos || []).map((p) => ({
      id: p.suscripcion_id,
      lat: Number(p.latitud),
      lng: Number(p.longitud),
      color: p.facturada_en_periodo ? '#10b981' : '#0284c7',
      size: selectedItem?.suscripcion_id === p.suscripcion_id ? 34 : 26,
      selected: selectedItem?.suscripcion_id === p.suscripcion_id,
      label: `#${p.codigo_suscripcion} • ${p.tercero_nombre} (Med: ${p.numero_medidor})`,
      data: p,
    }));
  }, [data.puntos, selectedItem?.suscripcion_id]);

  const handleMarkerClick = useCallback((p) => {
    setSelectedItem(p);
    setEditingTarget(null);
  }, []);

  const handlePickMap = useCallback(({ lat, lng, precision_gps }) => {
    setEditingTarget((prev) => (prev ? { ...prev, lat, lng, precision_gps } : prev));
  }, []);

  async function guardarUbicacionEditada() {
    if (!editingTarget || !isValidCoord(editingTarget.lat, editingTarget.lng)) {
      return setErr('Haz clic en el mapa o captura tu GPS para definir coordenadas válidas.');
    }
    setSavingGps(true);
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/core/propiedades/${editingTarget.propiedad_id}`, {
        method: 'PUT',
        body: {
          latitud: editingTarget.lat,
          longitud: editingTarget.lng,
          precision_gps: editingTarget.precision_gps ?? null,
        },
      });
      setMsg(`Coordenadas guardadas para #${editingTarget.codigo_suscripcion} (${editingTarget.lat}, ${editingTarget.lng}).`);
      setEditingTarget(null);
      setSelectedItem(null);
      await load();
    } catch (e) {
      setErr(e.message);
    } finally {
      setSavingGps(false);
    }
  }

  const res = data.resumen || {};
  const pct = res.total_suscripciones > 0
    ? Math.round(((res.georreferenciadas || 0) / res.total_suscripciones) * 100)
    : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <MapPin className="w-6 h-6 text-sky-600" /> Mapa GPS de Lecturas y Predios
          </h2>
          <p className="text-sm text-slate-500">
            Visualiza las coordenadas capturadas en campo con mapas Esri gratuitos (Calles, Satélite y Rural), ubica predios o exporta el listado a Excel.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={exportingExcel}
            onClick={exportarExcel}
            className="btn-primary text-xs bg-emerald-600 hover:bg-emerald-700"
          >
            <Download className="w-3.5 h-3.5" /> {exportingExcel ? 'Exportando...' : 'Exportar Listado GPS (Excel)'}
          </button>
          <button onClick={load} className="btn-secondary text-xs">Actualizar Mapa</button>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-4 border-l-4 border-sky-500">
          <p className="text-xs text-slate-500 font-medium">Suscripciones Activas</p>
          <p className="text-2xl font-extrabold text-slate-900 mt-1">{(res.total_suscripciones || 0).toLocaleString('es-CO')}</p>
        </div>
        <div className="card p-4 border-l-4 border-emerald-500">
          <p className="text-xs text-slate-500 font-medium">Georreferenciadas (GPS)</p>
          <p className="text-2xl font-extrabold text-emerald-600 mt-1">
            {(res.georreferenciadas || 0).toLocaleString('es-CO')} <span className="text-xs font-bold text-slate-500">({pct}%)</span>
          </p>
        </div>
        <div className="card p-4 border-l-4 border-amber-500">
          <p className="text-xs text-slate-500 font-medium">Sin Coordenadas GPS</p>
          <p className="text-2xl font-extrabold text-amber-600 mt-1">{(res.pendientes_gps || 0).toLocaleString('es-CO')}</p>
        </div>
        <div className="card p-4 border-l-4 border-indigo-500">
          <p className="text-xs text-slate-500 font-medium">Lecturas GPS Período Activo</p>
          <p className="text-2xl font-extrabold text-indigo-600 mt-1">{(res.lecturas_con_gps_periodo || 0).toLocaleString('es-CO')}</p>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> <span>{err}</span>
        </div>
      )}

      {/* Filtros */}
      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
          <input
            className="input pl-9 text-xs"
            placeholder="Buscar #ID, nombre, cédula, medidor o finca..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select className="input text-xs" value={rutaId} onChange={(e) => setRutaId(e.target.value)}>
          <option value="">Todas las rutas</option>
          {rutas.map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
        </select>
        <select className="input text-xs" value={barrioId} onChange={(e) => setBarrioId(e.target.value)}>
          <option value="">Todas las veredas / barrios</option>
          {barrios.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
        </select>
        <select className="input text-xs" value={estado} onChange={(e) => setEstado(e.target.value)}>
          <option value="TODOS">Todos (Facturados + Pendientes)</option>
          <option value="FACTURADAS">Solo Facturados Período Actual</option>
          <option value="PENDIENTES">Solo Pendientes de Facturar</option>
        </select>
      </div>

      {/* Mapa + Panel Lateral */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 card p-4 space-y-3">
          {editingTarget && (
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <p className="font-bold text-amber-900">
                  Ubicando pin para Suscripción #{editingTarget.codigo_suscripcion} ({editingTarget.tercero_nombre})
                </p>
                <p className="text-amber-800">
                  Haz clic en cualquier punto del mapa (o arrastra el pin rojo).{' '}
                  {isValidCoord(editingTarget.lat, editingTarget.lng)
                    ? `Coordenadas: ${editingTarget.lat}, ${editingTarget.lng}`
                    : 'Aún sin punto seleccionado.'}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={savingGps}
                  onClick={guardarUbicacionEditada}
                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold inline-flex items-center gap-1"
                >
                  <Save className="w-3.5 h-3.5" /> {savingGps ? 'Guardando...' : 'Guardar GPS'}
                </button>
                <button
                  type="button"
                  onClick={() => setEditingTarget(null)}
                  className="px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 text-slate-700 font-semibold"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}

          <LeafletMap
            markers={markers}
            selectable={Boolean(editingTarget)}
            selectedPos={editingTarget ? { lat: editingTarget.lat, lng: editingTarget.lng } : null}
            onPick={handlePickMap}
            onMarkerClick={handleMarkerClick}
            height="540px"
          />

          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-emerald-500 inline-block" /> Facturada período activo
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-sky-600 inline-block" /> Pendiente de lectura/factura
            </span>
            {editingTarget && (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-full bg-rose-600 inline-block" /> Pin en edición (arrastrable)
              </span>
            )}
          </div>
        </div>

        {/* Panel derecho: Detalle seleccionado + Pendientes sin GPS */}
        <div className="lg:col-span-4 space-y-4">
          {selectedItem && (
            <div className="card p-4 border-2 border-sky-500 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="px-2 py-0.5 rounded-lg bg-sky-100 text-sky-800 font-extrabold text-xs">
                    Suscripción #{selectedItem.codigo_suscripcion}
                  </span>
                  <h3 className="font-bold text-slate-900 mt-1">{selectedItem.tercero_nombre}</h3>
                  <p className="text-xs text-slate-500">Doc: {selectedItem.documento} • Med: {selectedItem.numero_medidor}</p>
                </div>
                <button onClick={() => setSelectedItem(null)} className="text-slate-400 hover:text-slate-700">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="text-xs space-y-1 bg-slate-50 p-3 rounded-xl">
                <p><strong>Predio:</strong> {selectedItem.direccion} {selectedItem.barrio_nombre ? `(${selectedItem.barrio_nombre})` : ''}</p>
                <p><strong>Ruta:</strong> {selectedItem.ruta_nombre || 'Sin ruta'}</p>
                <p>
                  <strong>Coordenadas:</strong>{' '}
                  <span className="font-mono">{selectedItem.latitud}, {selectedItem.longitud}</span>
                  {selectedItem.precision_gps ? ` (±${selectedItem.precision_gps}m)` : ''}
                </p>
                {selectedItem.fecha_lectura && (
                  <p>
                    <strong>Última lectura:</strong> {selectedItem.lectura_anterior} → <b>{selectedItem.lectura_actual}</b> ({selectedItem.consumo} m³ • {fmtDate(selectedItem.fecha_lectura)})
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-2">
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${selectedItem.latitud},${selectedItem.longitud}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn-secondary text-xs flex-1"
                >
                  <Navigation className="w-3.5 h-3.5" /> Abrir Google Maps
                </a>
                <button
                  type="button"
                  onClick={() =>
                    setEditingTarget({
                      propiedad_id: selectedItem.propiedad_id,
                      codigo_suscripcion: selectedItem.codigo_suscripcion,
                      tercero_nombre: selectedItem.tercero_nombre,
                      direccion: selectedItem.direccion,
                      lat: Number(selectedItem.latitud),
                      lng: Number(selectedItem.longitud),
                      precision_gps: selectedItem.precision_gps || null,
                    })
                  }
                  className="btn-primary text-xs flex-1"
                >
                  <Crosshair className="w-3.5 h-3.5" /> Reubicar Pin
                </button>
              </div>
            </div>
          )}

          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm text-slate-800">
                Predios sin GPS ({(data.sin_gps || []).length}{res.pendientes_gps > 150 ? '+' : ''})
              </h3>
              <Clock className="w-4 h-4 text-amber-500" />
            </div>
            <p className="text-[11px] text-slate-500">
              Se completan automáticamente cuando el recorredor factura con la App Móvil, o puedes ubicarlos manualmente aquí:
            </p>
            <div className="max-h-[380px] overflow-y-auto divide-y divide-slate-100">
              {loading ? (
                <p className="text-xs text-slate-400 py-4 text-center">Cargando puntos...</p>
              ) : (data.sin_gps || []).length === 0 ? (
                <p className="text-xs text-emerald-700 font-semibold py-4 text-center">
                  ¡Todos los predios filtrados ya tienen coordenadas GPS!
                </p>
              ) : (
                (data.sin_gps || []).map((s) => (
                  <div key={s.suscripcion_id} className="py-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">
                        <span className="text-sky-700">#{s.codigo_suscripcion}</span> • {s.tercero_nombre}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        Med: {s.numero_medidor} • {s.direccion}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedItem(null);
                        setEditingTarget({
                          propiedad_id: s.propiedad_id,
                          codigo_suscripcion: s.codigo_suscripcion,
                          tercero_nombre: s.tercero_nombre,
                          direccion: s.direccion,
                          lat: null,
                          lng: null,
                          precision_gps: null,
                        });
                      }}
                      className="px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 text-[11px] font-bold shrink-0"
                    >
                      Ubicar
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
