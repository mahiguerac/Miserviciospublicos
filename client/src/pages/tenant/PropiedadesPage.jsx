import React, { useEffect, useState } from 'react';
import { Plus, Search, UserCheck, Gauge } from 'lucide-react';
import { apiFetch } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';

export default function PropiedadesPage() {
  const [rows, setRows] = useState([]);
  const [barrios, setBarrios] = useState([]);
  const [q, setQ] = useState('');
  const [modalNew, setModalNew] = useState(false);
  const [modalOwner, setModalOwner] = useState(null);
  const [modalMeter, setModalMeter] = useState(null);

  const [form, setForm] = useState({ barrio_id: '', propietario_id: '', numero_medidor: '', digitos_medidor: 5, direccion: '', estrato: 1, alto_riesgo: false });
  const [pickedPropOwner, setPickedPropOwner] = useState('');
  const [ownerForm, setOwnerForm] = useState({ nuevo_propietario_id: '', observaciones: '' });
  const [pickedNewOwner, setPickedNewOwner] = useState('');
  const [meterForm, setMeterForm] = useState({ nuevo_numero_medidor: '', digitos_medidor: 5, lectura_final_anterior: '', lectura_inicial_nuevo: 0, facturar_cambio: false, valor_cambio: 0, observaciones: '' });

  const load = (query = q) => {
    apiFetch(`/core/propiedades?q=${encodeURIComponent(query)}`).then(setRows);
    apiFetch('/core/barrios').then(setBarrios);
  };
  useEffect(() => { load(''); }, []);

  async function crear(e) {
    e.preventDefault();
    if (!form.propietario_id) return alert('Debe buscar y seleccionar un propietario.');
    try {
      await apiFetch('/core/propiedades', { method: 'POST', body: form });
      setModalNew(false);
      setForm({ barrio_id: '', propietario_id: '', numero_medidor: '', digitos_medidor: 5, direccion: '', estrato: 1, alto_riesgo: false });
      setPickedPropOwner('');
      load();
    } catch (err) { alert(err.message); }
  }

  async function cambiarPropietario(e) {
    e.preventDefault();
    if (!ownerForm.nuevo_propietario_id) return alert('Debe buscar y seleccionar el nuevo propietario.');
    try {
      await apiFetch(`/core/propiedades/${modalOwner.id}/cambiar-propietario`, { method: 'POST', body: ownerForm });
      setModalOwner(null);
      setPickedNewOwner('');
      load();
    } catch (err) { alert(err.message); }
  }

  async function cambiarMedidor(e) {
    e.preventDefault();
    try {
      const r = await apiFetch(`/core/propiedades/${modalMeter.id}/cambiar-medidor`, { method: 'POST', body: meterForm });
      alert(`Medidor cambiado correctamente. Consumo de cierre registrado: ${r.consumo_cierre} m³`);
      setModalMeter(null);
      load();
    } catch (err) { alert(err.message); }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Propiedades, Predios y Medidores</h2>
          <p className="text-sm text-slate-500">Administra predios, cambios de propietario y cambios de medidor con trazabilidad.</p>
        </div>
        <button onClick={() => setModalNew(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Registrar Propiedad
        </button>
      </div>

      <div className="card flex gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por medidor, propietario, cédula, finca o vereda..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q)} />
        </div>
        <button onClick={() => load(q)} className="btn-secondary">Buscar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Medidor</th>
              <th className="py-2.5">Propietario</th>
              <th className="py-2.5">Dirección / Sector</th>
              <th className="py-2.5">Estrato</th>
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
                <td className="py-3"><span className="badge bg-slate-100 text-slate-700">Estrato {p.estrato}</span></td>
                <td className="py-3 text-right space-x-2 whitespace-nowrap">
                  <button
                    onClick={() => { setModalOwner(p); setOwnerForm({ nuevo_propietario_id: '', observaciones: '' }); setPickedNewOwner(''); }}
                    className="btn-secondary text-xs py-1 px-2.5"
                  >
                    <UserCheck className="w-3.5 h-3.5" /> Cambiar Propietario
                  </button>
                  <button
                    onClick={() => { setModalMeter(p); setMeterForm({ nuevo_numero_medidor: '', digitos_medidor: p.digitos_medidor, lectura_final_anterior: '', lectura_inicial_nuevo: 0, facturar_cambio: false, valor_cambio: 0, observaciones: '' }); }}
                    className="btn-primary text-xs py-1 px-2.5"
                  >
                    <Gauge className="w-3.5 h-3.5" /> Cambiar Medidor
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
                  {[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>Estrato {n}</option>)}
                </select>
              </div>
              <div className="col-span-2">
                <label className="label">Dirección / Nombre Finca *</label>
                <input className="input" required value={form.direccion} onChange={(e) => setForm({ ...form, direccion: e.target.value })} />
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
          <form onSubmit={cambiarMedidor} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Cambio de Medidor</h3>
            <p className="text-xs text-slate-600">Medidor actual: <b>{modalMeter.numero_medidor}</b> ({modalMeter.direccion})</p>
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
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={meterForm.facturar_cambio} onChange={(e) => setMeterForm({ ...meterForm, facturar_cambio: e.target.checked })} />
              <span>Facturar costo de cambio de medidor en próxima factura</span>
            </label>
            {meterForm.facturar_cambio && (
              <div>
                <label className="label">Valor a Cobrar (COP)</label>
                <input className="input" type="number" value={meterForm.valor_cambio} onChange={(e) => setMeterForm({ ...meterForm, valor_cambio: e.target.value })} />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalMeter(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Aplicar Cambio</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
