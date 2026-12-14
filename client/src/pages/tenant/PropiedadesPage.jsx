import React, { useEffect, useState } from 'react';
import { Plus, Search, UserCheck, Gauge, Layers, MapPin } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import SearchableSelect from '../../components/SearchableSelect';
import PaginationBar from '../../components/PaginationBar';
import LeafletMap, { isValidCoord } from '../../components/LeafletMap';

export default function PropiedadesPage() {
  const { notify } = useToast();
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [barrios, setBarrios] = useState([]);
  const [estratos, setEstratos] = useState([]);
  const [q, setQ] = useState('');
  const [modalNew, setModalNew] = useState(false);
  const [modalOwner, setModalOwner] = useState(null);
  const [modalMeter, setModalMeter] = useState(null);
  const [modalEstrato, setModalEstrato] = useState(null);
  const [modalGps, setModalGps] = useState(null);
  const [gpsPick, setGpsPick] = useState({ lat: null, lng: null, precision_gps: null });

  const [form, setForm] = useState({ barrio_id: '', propietario_id: '', numero_medidor: '', digitos_medidor: 5, direccion: '', estrato: 1, alto_riesgo: false, coordenadas: '' });
  const [pickedPropOwner, setPickedPropOwner] = useState('');
  const [ownerForm, setOwnerForm] = useState({ nuevo_propietario_id: '', observaciones: '' });
  const [pickedNewOwner, setPickedNewOwner] = useState('');
  const [meterForm, setMeterForm] = useState({ nuevo_numero_medidor: '', digitos_medidor: 5, lectura_final_anterior: '', lectura_inicial_nuevo: 0, facturar_cambio: false, valor_cambio: 0, concepto_id: '', concepto_nombre: '', observaciones: '' });
  const [meterInfo, setMeterInfo] = useState(null);
  const [meterLoading, setMeterLoading] = useState(false);
  const [estratoVal, setEstratoVal] = useState(1);

  async function openCambioMedidor(p) {
    setModalMeter(p);
    setMeterInfo(null);
    setMeterLoading(true);
    setMeterForm({
      nuevo_numero_medidor: '',
      digitos_medidor: p.digitos_medidor || 5,
      lectura_final_anterior: '',
      lectura_inicial_nuevo: 0,
      facturar_cambio: false,
      valor_cambio: 0,
      concepto_id: '',
      concepto_nombre: '',
      observaciones: '',
    });
    try {
      const info = await apiFetch(`/core/propiedades/${p.id}/cambio-medidor-info`);
      setMeterInfo(info);
      setMeterForm((prev) => ({
        ...prev,
        lectura_final_anterior: info?.ultima_lectura?.valor ?? 0,
        valor_cambio: info?.tarifa_medidor ? Number(info.tarifa_medidor.valor) : 0,
        concepto_id: info?.tarifa_medidor ? String(info.tarifa_medidor.concepto_id) : '',
        concepto_nombre: info?.tarifa_medidor?.nombre || '',
      }));
    } catch {
      // mantiene valores editables manualmente si falla consulta auxiliar
    } finally {
      setMeterLoading(false);
    }
  }

  const load = (query = q, nextPage = page, nextLimit = limit) => {
    apiFetch(`/core/propiedades?paginated=1&page=${nextPage}&limit=${nextLimit}&q=${encodeURIComponent(query)}`).then((d) => {
      setRows(d.items || []);
      setTotal(d.total || 0);
      setPage(d.page || nextPage);
    });
    apiFetch('/core/barrios').then(setBarrios);
    apiFetch('/core/estratos').then((d) => setEstratos(Array.isArray(d?.estratos) ? d.estratos : [])).catch(() => {});
  };
  useEffect(() => { load('', 1, 50); }, []);

  const estratoOpciones = estratos.length > 0
    ? estratos.filter((e) => e.activo !== false)
    : [1, 2, 3, 4, 5, 6].map((n) => ({ codigo: n, nombre: `Estrato ${n}` }));

  async function crear(e) {
    e.preventDefault();
    if (!form.propietario_id) {
      notify.warning('Falta propietario', 'Debe buscar y seleccionar un propietario.');
      return;
    }
    try {
      await apiFetch('/core/propiedades', { method: 'POST', body: form, silentToast: true });
      notify.success('Propiedad registrada', `Medidor ${form.numero_medidor} guardado correctamente.`);
      setModalNew(false);
      setForm({ barrio_id: '', propietario_id: '', numero_medidor: '', digitos_medidor: 5, direccion: '', estrato: 1, alto_riesgo: false, coordenadas: '' });
      setPickedPropOwner('');
      load();
    } catch (err) {
      notify.error('No se pudo registrar propiedad', err.message);
    }
  }

  async function cambiarPropietario(e) {
    e.preventDefault();
    if (!ownerForm.nuevo_propietario_id) {
      notify.warning('Falta propietario', 'Debe buscar y seleccionar el nuevo propietario.');
      return;
    }
    try {
      await apiFetch(`/core/propiedades/${modalOwner.id}/cambiar-propietario`, { method: 'POST', body: ownerForm, silentToast: true });
      notify.success('Propietario actualizado', `El predio medidor ${modalOwner.numero_medidor} ahora pertenece a ${pickedNewOwner || 'nuevo titular'}.`);
      setModalOwner(null);
      setPickedNewOwner('');
      load();
    } catch (err) {
      notify.error('No se pudo cambiar propietario', err.message);
    }
  }

  async function cambiarMedidor(e) {
    e.preventDefault();
    try {
      const r = await apiFetch(`/core/propiedades/${modalMeter.id}/cambiar-medidor`, { method: 'POST', body: meterForm, silentToast: true });
      notify.success(
        `Medidor cambiado a ${meterForm.nuevo_numero_medidor}`,
        `Consumo de cierre registrado: ${r.consumo_cierre} m³.${
          meterForm.facturar_cambio && Number(meterForm.valor_cambio) > 0
            ? ` Cargo de ${fmtMoney(meterForm.valor_cambio)} programado para la próxima factura.`
            : ''
        }`
      );
      setModalMeter(null);
      load();
    } catch (err) {
      notify.error('No se pudo cambiar medidor', err.message);
    }
  }

  async function cambiarEstrato(e) {
    e.preventDefault();
    try {
      await apiFetch(`/core/propiedades/${modalEstrato.id}`, {
        method: 'PUT',
        body: { estrato: Number(estratoVal) },
        silentToast: true,
      });
      notify.success('Estrato actualizado', `Predio medidor ${modalEstrato.numero_medidor} asignado a Estrato ${estratoVal}.`);
      setModalEstrato(null);
      load();
    } catch (err) {
      notify.error('No se pudo actualizar estrato', err.message);
    }
  }

  async function guardarGpsPredio(e) {
    e.preventDefault();
    if (!modalGps || !isValidCoord(gpsPick.lat, gpsPick.lng)) {
      notify.warning('Coordenadas inválidas', 'Haz clic en el mapa o captura tu GPS actual para definir coordenadas válidas.');
      return;
    }
    try {
      await apiFetch(`/core/propiedades/${modalGps.id}`, {
        method: 'PUT',
        body: {
          latitud: gpsPick.lat,
          longitud: gpsPick.lng,
          precision_gps: gpsPick.precision_gps ?? null,
        },
        silentToast: true,
      });
      notify.success('Ubicación GPS guardada', `Coordenadas actualizadas para medidor ${modalGps.numero_medidor}.`);
      setModalGps(null);
      load();
    } catch (err) {
      notify.error('No se pudo guardar ubicación GPS', err.message);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">
            Propiedades, Predios y Medidores
            <span className="ml-2 text-xs font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-800 align-middle">
              {total.toLocaleString('es-CO')} registrados
            </span>
          </h2>
          <p className="text-sm text-slate-500">Administra predios, cambios de propietario y cambios de medidor con trazabilidad.</p>
        </div>
        <button onClick={() => setModalNew(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Registrar Propiedad
        </button>
      </div>

      <div className="card flex gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por ID suscripción, medidor, propietario, apellido, cédula, finca o vereda..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q, 1, limit)} />
        </div>
        <button onClick={() => load(q, 1, limit)} className="btn-secondary">Buscar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Medidor</th>
              <th className="py-2.5">Propietario</th>
              <th className="py-2.5">Dirección / Sector</th>
              <th className="py-2.5">Estrato / GPS</th>
              <th className="py-2.5 text-right">Operaciones</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((p) => (
              <tr key={p.id} className="hover:bg-slate-50">
                <td className="py-3 font-mono font-bold text-sky-700">{p.numero_medidor}</td>
                <td className="py-3">
                  <p className="font-bold text-slate-800">{p.propietario_nombre}</p>
                  <p className="text-xs text-slate-500">Doc: {p.propietario_documento}</p>
                </td>
                <td className="py-3">
                  <p className="font-medium text-slate-800">{p.direccion}</p>
                  <p className="text-xs text-slate-500">{p.barrio_nombre || 'Sin sector'}</p>
                </td>
                <td className="py-3 space-y-1">
                  <div><span className="badge bg-slate-100 text-slate-700">Estrato {p.estrato}</span></div>
                  {isValidCoord(p.latitud, p.longitud) ? (
                    <p className="text-[10px] font-mono text-emerald-700 font-semibold">
                      {Number(p.latitud).toFixed(5)}, {Number(p.longitud).toFixed(5)}
                    </p>
                  ) : (
                    <p className="text-[10px] text-slate-400">Sin GPS</p>
                  )}
                </td>
                <td className="py-3 text-right space-x-2 whitespace-nowrap">
                  <button
                    onClick={() => {
                      setModalGps(p);
                      setGpsPick({
                        lat: p.latitud != null ? Number(p.latitud) : null,
                        lng: p.longitud != null ? Number(p.longitud) : null,
                        precision_gps: p.precision_gps || null,
                      });
                    }}
                    className={`btn-secondary text-xs py-1 px-2.5 ${isValidCoord(p.latitud, p.longitud) ? 'text-emerald-700 border-emerald-200 bg-emerald-50' : ''}`}
                    title="Ver o ubicar coordenadas GPS en el mapa"
                  >
                    <MapPin className="w-3.5 h-3.5" /> GPS
                  </button>
                  <button
                    onClick={() => { setModalEstrato(p); setEstratoVal(Number(p.estrato || 1)); }}
                    className="btn-secondary text-xs py-1 px-2.5"
                    title="Actualizar estrato del predio"
                  >
                    <Layers className="w-3.5 h-3.5" /> Estrato
                  </button>
                  <button
                    onClick={() => { setModalOwner(p); setOwnerForm({ nuevo_propietario_id: '', observaciones: '' }); setPickedNewOwner(''); }}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    <UserCheck className="w-3.5 h-3.5" /> Cambiar Propietario
                  </button>
                  <button
                    onClick={() => openCambioMedidor(p)}
                    className="btn-primary text-xs py-1 px-2.5"
                  >
                    <Gauge className="w-3.5 h-3.5" /> Cambiar Medidor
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

      {/* Modal Nueva Propiedad */}
      {modalNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crear} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Registrar Propiedad / Predio</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Núm. Medidor *</label>
                <input className="input" required value={form.numero_medidor} onChange={(e) => setForm({ ...form, numero_medidor: e.target.value })} />
              </div>
              <div>
                <label className="label">Cant. Dígitos</label>
                <input className="input" type="number" value={form.digitos_medidor} onChange={(e) => setForm({ ...form, digitos_medidor: e.target.value })} />
              </div>
              <div className="col-span-2">
                <label className="label">Propietario (Buscar por nombre, apellido o cédula) *</label>
                <SearchableSelect
                  endpoint="/core/terceros"
                  placeholder="Escriba nombre, apellido o cédula..."
                  value={form.propietario_id}
                  selectedLabel={pickedPropOwner}
                  getLabel={(t) => `${t.documento} — ${t.nombres} ${t.apellidos}`}
                  onSelect={(t) => {
                    setForm({ ...form, propietario_id: t ? t.id : '' });
                    setPickedPropOwner(t ? `${t.documento} — ${t.nombres} ${t.apellidos}` : '');
                  }}
                  renderOption={(t) => (
                    <div>
                      <p className="font-bold text-slate-900 text-xs">{t.nombres} {t.apellidos}</p>
                      <p className="text-[11px] text-slate-500">Doc: {t.documento}</p>
                    </div>
                  )}
                  required
                />
              </div>
              <div>
                <label className="label">Sector / Vereda</label>
                <select className="input" value={form.barrio_id} onChange={(e) => setForm({ ...form, barrio_id: e.target.value })}>
                  <option value="">Sin sector</option>
                  {barrios.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Estrato</label>
                <select className="input" value={form.estrato} onChange={(e) => setForm({ ...form, estrato: Number(e.target.value) })}>
                  {estratoOpciones.map((est) => <option key={est.codigo} value={est.codigo}>{est.nombre}</option>)}
                </select>
              </div>
              <div className="col-span-2">
                <label className="label">Dirección / Nombre Finca *</label>
                <input className="input" required value={form.direccion} onChange={(e) => setForm({ ...form, direccion: e.target.value })} />
              </div>
              <div className="col-span-2">
                <label className="label">Coordenadas GPS (Opcional, ej. 5.0254, -73.9987)</label>
                <input className="input font-mono text-xs" value={form.coordenadas} onChange={(e) => setForm({ ...form, coordenadas: e.target.value })} placeholder="Se captura automático desde la App Móvil o en Mapa GPS" />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Cambio Propietario */}
      {modalOwner && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={cambiarPropietario} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Cambio de Propietario</h3>
            <p className="text-xs text-slate-600">Medidor <b>{modalOwner.numero_medidor}</b> — Actual: <b>{modalOwner.propietario_nombre}</b></p>
            <div>
              <label className="label">Nuevo Propietario (Buscar por nombre o cédula) *</label>
              <SearchableSelect
                endpoint="/core/terceros"
                placeholder="Escriba nombre, apellido o cédula..."
                value={ownerForm.nuevo_propietario_id}
                selectedLabel={pickedNewOwner}
                getLabel={(t) => `${t.documento} — ${t.nombres} ${t.apellidos}`}
                onSelect={(t) => {
                  setOwnerForm({ ...ownerForm, nuevo_propietario_id: t ? t.id : '' });
                  setPickedNewOwner(t ? `${t.documento} — ${t.nombres} ${t.apellidos}` : '');
                }}
                renderOption={(t) => (
                  <div>
                    <p className="font-bold text-slate-900 text-xs">{t.nombres} {t.apellidos}</p>
                    <p className="text-[11px] text-slate-500">Doc: {t.documento}</p>
                  </div>
                )}
                required
              />
            </div>
            <div>
              <label className="label">Observaciones</label>
              <input className="input" value={ownerForm.observaciones} onChange={(e) => setOwnerForm({ ...ownerForm, observaciones: e.target.value })} placeholder="Ej. Compraventa escritura #..." />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalOwner(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Confirmar Cambio</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Cambio Medidor */}
      {modalMeter && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={cambiarMedidor} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto shadow-2xl">
            <h3 className="font-bold text-lg">Cambio de Medidor</h3>
            <p className="text-xs text-slate-600">
              Medidor actual: <b>{modalMeter.numero_medidor}</b> ({modalMeter.direccion})
              {meterInfo?.codigo_suscripcion ? ` • Suscr #${meterInfo.codigo_suscripcion}` : ''}
            </p>

            {meterLoading ? (
              <div className="p-3 rounded-xl bg-slate-50 border text-xs text-slate-500">
                Consultando última lectura registrada y tarifa del medidor...
              </div>
            ) : meterInfo?.ultima_lectura && (
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                <div className="flex flex-wrap justify-between gap-2">
                  <span>
                    Última lectura registrada: <b>{meterInfo.ultima_lectura.valor} m³</b>
                    {meterInfo.ultima_lectura.periodo_nombre ? ` (${meterInfo.ultima_lectura.periodo_nombre})` : ''}
                  </span>
                  {meterInfo.ultima_lectura.fecha_lectura && (
                    <span className="text-[11px] text-sky-700">{fmtDate(meterInfo.ultima_lectura.fecha_lectura)}</span>
                  )}
                </div>
                <p className="text-[11px] text-sky-800">
                  Lectura anterior período activo: <b>{meterInfo.ultima_lectura.lectura_anterior_activa} m³</b> • Consumo de cierre estimado:{' '}
                  <b>{Math.max(0, Number(meterForm.lectura_final_anterior || 0) - Number(meterInfo.ultima_lectura.lectura_anterior_activa || 0))} m³</b>
                </p>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Lectura Final Viejo *</label>
                <input className="input" type="number" required value={meterForm.lectura_final_anterior} onChange={(e) => setMeterForm({ ...meterForm, lectura_final_anterior: e.target.value })} />
              </div>
              <div>
                <label className="label">Nuevo Medidor *</label>
                <input className="input" required value={meterForm.nuevo_numero_medidor} onChange={(e) => setMeterForm({ ...meterForm, nuevo_numero_medidor: e.target.value })} />
              </div>
              <div>
                <label className="label">Lectura Inicial Nuevo</label>
                <input className="input" type="number" value={meterForm.lectura_inicial_nuevo} onChange={(e) => setMeterForm({ ...meterForm, lectura_inicial_nuevo: e.target.value })} />
              </div>
              <div>
                <label className="label">Dígitos Nuevo</label>
                <input className="input" type="number" value={meterForm.digitos_medidor} onChange={(e) => setMeterForm({ ...meterForm, digitos_medidor: e.target.value })} />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <label className="flex items-start gap-2.5 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={meterForm.facturar_cambio}
                  onChange={(e) => setMeterForm({ ...meterForm, facturar_cambio: e.target.checked })}
                />
                <span>
                  <b>Facturar costo de cambio de medidor en próxima factura</b>
                  {meterInfo?.tarifa_medidor ? (
                    <span className="block text-xs text-emerald-700 font-semibold">
                      Tarifa detectada ({meterInfo.tarifa_medidor.nombre}): {fmtMoney(meterInfo.tarifa_medidor.valor)}
                    </span>
                  ) : (
                    <span className="block text-[11px] text-slate-500">
                      Si marcas esta casilla puedes elegir un concepto de Tarifas o digitar el valor manual.
                    </span>
                  )}
                </span>
              </label>

              {meterForm.facturar_cambio && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  {meterInfo?.conceptos_tarifa?.length > 0 && (
                    <div>
                      <label className="label">Concepto en Tarifas</label>
                      <select
                        className="input text-xs"
                        value={meterForm.concepto_id}
                        onChange={(e) => {
                          const cid = e.target.value;
                          const picked = meterInfo.conceptos_tarifa.find((c) => String(c.concepto_id) === cid);
                          setMeterForm({
                            ...meterForm,
                            concepto_id: cid,
                            concepto_nombre: picked ? picked.nombre : '',
                            valor_cambio: picked ? Number(picked.valor) : meterForm.valor_cambio,
                          });
                        }}
                      >
                        <option value="">Valor manual / personalizado</option>
                        {meterInfo.conceptos_tarifa.map((c) => (
                          <option key={c.concepto_id} value={c.concepto_id}>
                            {c.nombre} ({fmtMoney(c.valor)}){c.activo ? '' : ' [Histórico]'}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  <div className={meterInfo?.conceptos_tarifa?.length > 0 ? '' : 'sm:col-span-2'}>
                    <label className="label">Valor a Cobrar (COP)</label>
                    <input
                      className="input font-bold"
                      type="number"
                      min={0}
                      required={meterForm.facturar_cambio}
                      value={meterForm.valor_cambio}
                      onChange={(e) => setMeterForm({ ...meterForm, valor_cambio: e.target.value })}
                    />
                  </div>
                </div>
              )}
            </div>

            <div>
              <label className="label">Observaciones (Motivo del cambio)</label>
              <input
                className="input text-xs"
                value={meterForm.observaciones}
                onChange={(e) => setMeterForm({ ...meterForm, observaciones: e.target.value })}
                placeholder="Ej. Medidor detenido / vidrio roto / reposición por garantía"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalMeter(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Aplicar Cambio</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Cambio de Estrato */}
      {modalEstrato && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={cambiarEstrato} className="bg-white rounded-2xl max-w-sm w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Actualizar Estrato del Predio</h3>
            <p className="text-xs text-slate-600">
              Medidor <b>{modalEstrato.numero_medidor}</b> — {modalEstrato.direccion}
            </p>
            <div>
              <label className="label">Nuevo Estrato / Categoría</label>
              <select className="input" value={estratoVal} onChange={(e) => setEstratoVal(Number(e.target.value))}>
                {estratoOpciones.map((est) => (
                  <option key={est.codigo} value={est.codigo}>{est.nombre}</option>
                ))}
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalEstrato(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Estrato</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Ubicación GPS en Mapa */}
      {modalGps && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={guardarGpsPredio} className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-bold text-lg flex items-center gap-2">
                  <MapPin className="w-5 h-5 text-sky-600" /> Ubicación GPS del Medidor {modalGps.numero_medidor}
                </h3>
                <p className="text-xs text-slate-500">{modalGps.propietario_nombre} — {modalGps.direccion}</p>
              </div>
              <button type="button" onClick={() => setModalGps(null)} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>

            <LeafletMap
              selectable
              selectedPos={{ lat: gpsPick.lat, lng: gpsPick.lng }}
              onPick={(pt) => setGpsPick({ lat: pt.lat, lng: pt.lng, precision_gps: pt.precision_gps ?? null })}
              height="360px"
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Latitud</label>
                <input
                  className="input font-mono text-xs"
                  value={gpsPick.lat ?? ''}
                  onChange={(e) => setGpsPick({ ...gpsPick, lat: e.target.value })}
                  placeholder="Ej. 5.0254321"
                />
              </div>
              <div>
                <label className="label">Longitud</label>
                <input
                  className="input font-mono text-xs"
                  value={gpsPick.lng ?? ''}
                  onChange={(e) => setGpsPick({ ...gpsPick, lng: e.target.value })}
                  placeholder="Ej. -73.9987654"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalGps(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Coordenadas</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
