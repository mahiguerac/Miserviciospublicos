import React, { useEffect, useState } from 'react';
import { Plus, Edit3 } from 'lucide-react';
import { apiFetch, fmtMoney } from '../../api/client';

export default function TarifasPage() {
  const [data, setData] = useState({ conceptos: [], liquidaciones: [] });
  const [editing, setEditing] = useState(null);
  const [editRangos, setEditRangos] = useState([]);
  const [editFijo, setEditFijo] = useState(0);
  const [editPct, setEditPct] = useState(0);
  const [showNewCon, setShowNewCon] = useState(false);
  const [newCon, setNewCon] = useState({ codigo: '', nombre: '', servicio: 'ACUEDUCTO', tipo_calculo: 'FIJO', valor_fijo: 0, porcentaje: 0, usa_estrato: false, cuenta_puc_ingreso: '414505' });

  const load = () => apiFetch('/core/tarifas').then(setData);
  useEffect(() => { load(); }, []);

  function openEdit(c) {
    setEditing(c);
    setEditFijo(c.valor_fijo);
    setEditPct(c.porcentaje);
    setEditRangos(c.rangos.map((r) => ({ ...r })));
  }

  async function saveEdit(e) {
    e.preventDefault();
    await apiFetch(`/core/conceptos/${editing.id}`, {
      method: 'PUT',
      body: { valor_fijo: Number(editFijo), porcentaje: Number(editPct), rangos: editRangos },
    });
    setEditing(null);
    load();
  }

  async function crearConcepto(e) {
    e.preventDefault();
    await apiFetch('/core/conceptos', { method: 'POST', body: newCon });
    setShowNewCon(false);
    load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Conceptos, Tarifas y Liquidaciones</h2>
          <p className="text-sm text-slate-500">Configura cargos fijos, tramos de consumo (m³), estratos y servicios adicionales (alcantarillado, aseo).</p>
        </div>
        <button onClick={() => setShowNewCon(true)} className="btn-primary"><Plus className="w-4 h-4" /> Nuevo Concepto</button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {data.conceptos.map((c) => (
          <div key={c.id} className="card space-y-3">
            <div className="flex justify-between items-start">
              <div>
                <div className="flex items-center gap-2">
                  <span className="badge bg-sky-100 text-sky-700">{c.servicio}</span>
                  <span className="badge bg-slate-100 text-slate-700">{c.tipo_calculo}</span>
                  {c.usa_estrato && <span className="badge bg-indigo-100 text-indigo-700">Por Estrato</span>}
                </div>
                <h3 className="font-bold text-slate-900 mt-1">{c.nombre}</h3>
                <p className="text-xs text-slate-500">Código: {c.codigo} • PUC Ingreso: {c.cuenta_puc_ingreso}</p>
              </div>
              <button onClick={() => openEdit(c)} className="btn-secondary text-xs py-1 px-2.5">
                <Edit3 className="w-3.5 h-3.5" /> Ajustar Tarifa
              </button>
            </div>

            {c.rangos.length > 0 ? (
              <div className="bg-slate-50 rounded-xl p-3 text-xs space-y-1">
                {c.rangos.map((r) => (
                  <div key={r.id} className="flex justify-between">
                    <span>{r.estrato ? `Est. ${r.estrato} • ` : ''}{r.etiqueta || `${r.rango_desde} - ${r.rango_hasta} m³`}</span>
                    <span className="font-bold text-slate-900">{fmtMoney(r.valor_unitario || r.valor_fijo)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="bg-slate-50 rounded-xl p-3 text-sm font-bold text-slate-800">
                {c.tipo_calculo === 'PORCENTAJE_ACUEDUCTO' ? `${c.porcentaje}% sobre valor Acueducto` : fmtMoney(c.valor_fijo)}
              </div>
            )}
          </div>
        ))}
      </div>

      {editing && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={saveEdit} className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto">
            <h3 className="font-bold text-lg">Ajustar Tarifa: {editing.nombre}</h3>
            {editing.rangos.length === 0 ? (
              editing.tipo_calculo === 'PORCENTAJE_ACUEDUCTO' ? (
                <div>
                  <label className="label">Porcentaje (%)</label>
                  <input className="input" type="number" step="0.1" value={editPct} onChange={(e) => setEditPct(e.target.value)} />
                </div>
              ) : (
                <div>
                  <label className="label">Valor Fijo (COP)</label>
                  <input className="input" type="number" value={editFijo} onChange={(e) => setEditFijo(e.target.value)} />
                </div>
              )
            ) : (
              <div className="space-y-2">
                <p className="text-xs font-bold text-slate-600 uppercase">Valores por Rango / Estrato</p>
                {editRangos.map((r, idx) => (
                  <div key={idx} className="grid grid-cols-3 gap-2 items-center bg-slate-50 p-2 rounded-xl">
                    <span className="text-xs font-semibold">{r.estrato ? `Est.${r.estrato} ` : ''}{r.etiqueta || `${r.rango_desde}-${r.rango_hasta}`}</span>
                    <input
                      className="input text-xs col-span-2"
                      type="number"
                      value={editing.tipo_calculo === 'FIJO' ? r.valor_fijo : r.valor_unitario}
                      onChange={(e) => {
                        const copy = [...editRangos];
                        if (editing.tipo_calculo === 'FIJO') copy[idx].valor_fijo = Number(e.target.value);
                        else copy[idx].valor_unitario = Number(e.target.value);
                        setEditRangos(copy);
                      }}
                    />
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Tarifas</button>
            </div>
          </form>
        </div>
      )}

      {showNewCon && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearConcepto} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Nuevo Concepto Tarifario</h3>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Código *</label><input className="input" required value={newCon.codigo} onChange={(e) => setNewCon({ ...newCon, codigo: e.target.value })} /></div>
              <div>
                <label className="label">Servicio</label>
                <select className="input" value={newCon.servicio} onChange={(e) => setNewCon({ ...newCon, servicio: e.target.value })}>
                  <option value="ACUEDUCTO">Acueducto</option>
                  <option value="ALCANTARILLADO">Alcantarillado</option>
                  <option value="ASEO">Aseo / Basuras</option>
                  <option value="OTRO">Otro</option>
                </select>
              </div>
              <div className="col-span-2"><label className="label">Nombre *</label><input className="input" required value={newCon.nombre} onChange={(e) => setNewCon({ ...newCon, nombre: e.target.value })} /></div>
              <div>
                <label className="label">Tipo Cálculo</label>
                <select className="input" value={newCon.tipo_calculo} onChange={(e) => setNewCon({ ...newCon, tipo_calculo: e.target.value })}>
                  <option value="FIJO">Valor Fijo</option>
                  <option value="PORCENTAJE_ACUEDUCTO">% sobre Acueducto</option>
                  <option value="CONSUMO_TRAMOS">Consumo por Tramos</option>
                </select>
              </div>
              <div><label className="label">Valor Fijo / %</label><input className="input" type="number" value={newCon.tipo_calculo === 'PORCENTAJE_ACUEDUCTO' ? newCon.porcentaje : newCon.valor_fijo} onChange={(e) => newCon.tipo_calculo === 'PORCENTAJE_ACUEDUCTO' ? setNewCon({ ...newCon, porcentaje: e.target.value }) : setNewCon({ ...newCon, valor_fijo: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowNewCon(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Concepto</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
