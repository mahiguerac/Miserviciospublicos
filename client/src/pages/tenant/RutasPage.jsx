import React, { useEffect, useState } from 'react';
import { Plus, ArrowUp, ArrowDown, Save, Trash2 } from 'lucide-react';
import { apiFetch } from '../../api/client';
import SearchableSelect from '../../components/SearchableSelect';

export default function RutasPage() {
  const [rutas, setRutas] = useState([]);
  const [ciclos, setCiclos] = useState([]);
  const [selectedRuta, setSelectedRuta] = useState(null);
  const [detalle, setDetalle] = useState([]);
  const [pickedSus, setPickedSus] = useState(null);
  const [modalNew, setModalNew] = useState(false);
  const [newForm, setNewForm] = useState({ ciclo_id: '', nombre: '' });

  const load = () => {
    apiFetch('/core/rutas').then((r) => {
      setRutas(r);
      if (r.length > 0 && !selectedRuta) selectRuta(r[0]);
    });
    apiFetch('/core/ciclos').then((d) => setCiclos(d.ciclos));
  };
  useEffect(() => { load(); }, []);

  async function selectRuta(r) {
    setSelectedRuta(r);
    const det = await apiFetch(`/core/rutas/${r.id}/detalle`);
    setDetalle(det);
  }

  function move(idx, dir) {
    const next = [...detalle];
    const target = idx + dir;
    if (target < 0 || target >= next.length) return;
    [next[idx], next[target]] = [next[target], next[idx]];
    setDetalle(next);
  }

  function agregarSuscripcion() {
    if (!pickedSus) return;
    if (detalle.some((d) => String(d.suscripcion_id) === String(pickedSus.id))) {
      return alert('Esta suscripción ya está en la ruta.');
    }
    setDetalle([...detalle, {
      suscripcion_id: pickedSus.id,
      codigo_suscripcion: pickedSus.codigo_suscripcion,
      tercero_nombre: pickedSus.tercero_nombre,
      direccion: pickedSus.direccion,
      numero_medidor: pickedSus.numero_medidor,
    }]);
    setPickedSus(null);
  }

  async function guardarOrden() {
    await apiFetch(`/core/rutas/${selectedRuta.id}/orden`, {
      method: 'PUT',
      body: { items: detalle.map((d, i) => ({ suscripcion_id: d.suscripcion_id, orden: i + 1 })) },
    });
    alert('Orden de ruta guardado correctamente. Listo para descargar en la App Móvil.');
    load();
  }

  async function crearRuta(e) {
    e.preventDefault();
    await apiFetch('/core/rutas', { method: 'POST', body: newForm });
    setModalNew(false);
    load();
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Rutas de Lectura y Recorrido</h2>
          <p className="text-sm text-slate-500">Define el orden exacto de visita para los recorredores de la app móvil e inserta usuarios nuevos.</p>
        </div>
        <button onClick={() => setModalNew(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Nueva Ruta
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="card space-y-2">
          <h3 className="font-bold text-slate-800 mb-2">Rutas Configuradas</h3>
          {rutas.map((r) => (
            <button
              key={r.id}
              onClick={() => selectRuta(r)}
              className={`w-full text-left p-3 rounded-xl border transition ${
                selectedRuta?.id === r.id ? 'bg-sky-50 border-sky-400' : 'bg-white border-slate-200 hover:bg-slate-50'
              }`}
            >
              <p className="font-bold text-slate-900 text-sm">{r.nombre}</p>
              <p className="text-xs text-slate-500">{r.ciclo_nombre} • {r.cant_suscripciones} suscripciones</p>
            </button>
          ))}
        </div>

        <div className="card lg:col-span-2 space-y-4">
          {selectedRuta ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-3">
                <div>
                  <h3 className="font-bold text-slate-900">{selectedRuta.nombre}</h3>
                  <p className="text-xs text-slate-500">{detalle.length} predios en el recorrido</p>
                </div>
                <button onClick={guardarOrden} className="btn-success text-xs">
                  <Save className="w-4 h-4" /> Guardar Orden
                </button>
              </div>

              <div className="flex gap-2 items-center">
                <div className="flex-1">
                  <SearchableSelect
                    endpoint="/core/suscripciones"
                    placeholder="Buscar suscripción por ID, nombre, cédula, medidor o finca..."
                    value={pickedSus?.id || ''}
                    selectedLabel={pickedSus ? `#${pickedSus.codigo_suscripcion} — ${pickedSus.tercero_nombre} (${pickedSus.direccion})` : ''}
                    getLabel={(s) => `#${s.codigo_suscripcion} — ${s.tercero_nombre} (${s.direccion})`}
                    onSelect={setPickedSus}
                    renderOption={(s) => (
                      <div>
                        <p className="font-bold text-slate-900 text-xs">#{s.codigo_suscripcion} — {s.tercero_nombre}</p>
                        <p className="text-[11px] text-slate-500">Doc: {s.tercero_documento} • Med: {s.numero_medidor} • {s.direccion}</p>
                      </div>
                    )}
                  />
                </div>
                <button onClick={agregarSuscripcion} className="btn-primary text-xs shrink-0">Agregar</button>
              </div>

              <div className="space-y-2 max-h-[500px] overflow-y-auto">
                {detalle.map((d, idx) => (
                  <div key={d.suscripcion_id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/70">
                    <div className="flex items-center gap-3">
                      <span className="w-8 h-8 rounded-lg bg-sky-600 text-white font-bold text-xs flex items-center justify-center">{idx + 1}</span>
                      <div>
                        <p className="font-bold text-slate-800 text-sm">#{d.codigo_suscripcion} — {d.tercero_nombre}</p>
                        <p className="text-xs text-slate-500">{d.direccion} • Medidor: {d.numero_medidor}</p>
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <button onClick={() => move(idx, -1)} className="btn-secondary p-1.5" title="Subir"><ArrowUp className="w-3.5 h-3.5" /></button>
                      <button onClick={() => move(idx, 1)} className="btn-secondary p-1.5" title="Bajar"><ArrowDown className="w-3.5 h-3.5" /></button>
                      <button onClick={() => setDetalle(detalle.filter((_, i) => i !== idx))} className="btn-danger p-1.5" title="Quitar"><Trash2 className="w-3.5 h-3.5" /></button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-slate-400 text-sm">Seleccione una ruta para ver y organizar sus predios.</p>
          )}
        </div>
      </div>

      {modalNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearRuta} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Nueva Ruta</h3>
            <div>
              <label className="label">Ciclo *</label>
              <select className="input" required value={newForm.ciclo_id} onChange={(e) => setNewForm({ ...newForm, ciclo_id: e.target.value })}>
                <option value="">Seleccione...</option>
                {ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Nombre de la Ruta *</label>
              <input className="input" required value={newForm.nombre} onChange={(e) => setNewForm({ ...newForm, nombre: e.target.value })} placeholder="Ej. Ruta 2 - Sector Los Pinos" />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setModalNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Ruta</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
