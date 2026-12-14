import React, { useEffect, useState } from 'react';
import { Layers, Plus, Save, Trash2, ArrowRight, CheckCircle2, AlertCircle } from 'lucide-react';
import { apiFetch } from '../../api/client';

const TIPOS_USO = ['RESIDENCIAL', 'COMERCIAL', 'INDUSTRIAL', 'OFICIAL', 'ESPECIAL'];

export default function EstratosPage({ onGoToTarifas }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [usaEstratos, setUsaEstratos] = useState(false);
  const [estratos, setEstratos] = useState([]);
  const [totalPropiedades, setTotalPropiedades] = useState(0);
  const [msg, setMsg] = useState(null);
  const [err, setErr] = useState('');

  async function load() {
    setLoading(true);
    setErr('');
    try {
      const d = await apiFetch('/core/estratos');
      setUsaEstratos(Boolean(d.usa_estratos));
      setEstratos(Array.isArray(d.estratos) ? d.estratos : []);
      setTotalPropiedades(Number(d.total_propiedades || 0));
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function updateRow(idx, key, val) {
    setMsg(null);
    setEstratos((prev) => prev.map((row, i) => (i === idx ? { ...row, [key]: val } : row)));
  }

  function agregarEstrato() {
    setMsg(null);
    const maxCod = estratos.reduce((m, e) => Math.max(m, Number(e.codigo || 0)), 0);
    const nextCod = maxCod + 1;
    setEstratos((prev) => [
      ...prev,
      {
        codigo: nextCod,
        nombre: nextCod === 7 ? 'Comercial / Especial' : `Estrato / Categoría ${nextCod}`,
        tipo_uso: nextCod >= 7 ? 'COMERCIAL' : 'RESIDENCIAL',
        subsidio_pct: 0,
        activo: true,
        predios_count: 0,
        rangos_count: 0,
      },
    ]);
  }

  function eliminarRow(idx) {
    const row = estratos[idx];
    if (Number(row.predios_count || 0) > 0) {
      return setErr(`No se puede eliminar el estrato #${row.codigo} porque tiene ${row.predios_count} predios asignados. Desactívalo en su lugar.`);
    }
    setErr('');
    setMsg(null);
    setEstratos((prev) => prev.filter((_, i) => i !== idx));
  }

  async function guardar(e) {
    e.preventDefault();
    setSaving(true);
    setErr('');
    setMsg(null);
    try {
      const res = await apiFetch('/core/estratos', {
        method: 'PUT',
        body: { usa_estratos: usaEstratos, estratos },
      });
      setUsaEstratos(Boolean(res.usa_estratos));
      setEstratos(res.estratos || []);
      setTotalPropiedades(Number(res.total_propiedades || 0));
      setMsg('Configuración de estratos guardada correctamente.');
    } catch (error) {
      setErr(error.message);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="p-6 text-sm text-slate-500">Cargando configuración de estratos...</div>;

  return (
    <form onSubmit={guardar} className="space-y-5 max-w-5xl">
      <div className="card bg-gradient-to-r from-sky-50 to-indigo-50 border-sky-200 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 max-w-2xl">
          <div className="flex items-center gap-2 text-sky-900 font-bold text-base">
            <Layers className="w-5 h-5 text-sky-600" />
            Modo Tarifario por Estrato Socioeconómico
          </div>
          <p className="text-xs text-slate-600">
            Activa esta opción si el acueducto cobra cargos fijos o m³ diferenciados por estrato (1–6, Comercial, Oficial).
            Si es un acueducto rural con tarifa única para todos, déjala desactivada (aunque puedes mantener la clasificación estadística de tus {totalPropiedades.toLocaleString('es-CO')} predios).
          </p>
        </div>

        <label className="inline-flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white border border-sky-200 shadow-sm cursor-pointer">
          <input
            type="checkbox"
            className="w-4 h-4 accent-sky-600"
            checked={usaEstratos}
            onChange={(e) => {
              setUsaEstratos(e.target.checked);
              setMsg(null);
            }}
          />
          <span className="text-sm font-bold text-slate-800">
            {usaEstratos ? 'Estratos Activos en Facturación' : 'Tarifa Única (Sin Estratos)'}
          </span>
        </label>
      </div>

      {err && (
        <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {err}
        </div>
      )}

      {msg && (
        <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" /> {msg}
          </span>
          {onGoToTarifas && (
            <button type="button" onClick={onGoToTarifas} className="btn-secondary text-xs py-1 px-2.5">
              Configurar Tarifas ahora <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      <div className="card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-bold text-slate-900 text-base">Catálogo de Estratos y Categorías</h3>
            <p className="text-xs text-slate-500">
              Define los estratos disponibles en Propiedades y en los rangos de Tarifas.
            </p>
          </div>
          <button type="button" onClick={agregarEstrato} className="btn-secondary text-xs">
            <Plus className="w-4 h-4" /> Agregar Estrato / Categoría
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-slate-500 uppercase">
                <th className="py-2 pr-2 w-24">Código</th>
                <th className="py-2 pr-2">Nombre / Descripción</th>
                <th className="py-2 pr-2 w-40">Tipo de Uso</th>
                <th className="py-2 pr-2 w-36">Subsidio(-) / Aporte(+) %</th>
                <th className="py-2 pr-2 text-center w-28">Predios</th>
                <th className="py-2 pr-2 text-center w-20">Activo</th>
                <th className="py-2 text-right w-16">Quitar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {estratos.map((row, idx) => (
                <tr key={idx} className="hover:bg-slate-50/70">
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      min="1"
                      max="99"
                      required
                      disabled={Number(row.predios_count || 0) > 0}
                      className="input py-1.5 text-xs font-bold text-center"
                      value={row.codigo}
                      onChange={(e) => updateRow(idx, 'codigo', e.target.value)}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="text"
                      required
                      className="input py-1.5 text-xs"
                      value={row.nombre}
                      onChange={(e) => updateRow(idx, 'nombre', e.target.value)}
                    />
                  </td>
                  <td className="py-2 pr-2">
                    <select
                      className="input py-1.5 text-xs"
                      value={row.tipo_uso || 'RESIDENCIAL'}
                      onChange={(e) => updateRow(idx, 'tipo_uso', e.target.value)}
                    >
                      {TIPOS_USO.map((tu) => (
                        <option key={tu} value={tu}>{tu}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 pr-2">
                    <input
                      type="number"
                      step="0.1"
                      className="input py-1.5 text-xs text-right"
                      value={row.subsidio_pct ?? 0}
                      onChange={(e) => updateRow(idx, 'subsidio_pct', Number(e.target.value))}
                    />
                  </td>
                  <td className="py-2 pr-2 text-center">
                    <span className={`badge ${Number(row.predios_count) > 0 ? 'bg-sky-100 text-sky-800' : 'bg-slate-100 text-slate-500'}`}>
                      {Number(row.predios_count || 0).toLocaleString('es-CO')}
                    </span>
                  </td>
                  <td className="py-2 pr-2 text-center">
                    <input
                      type="checkbox"
                      className="w-4 h-4 accent-sky-600"
                      checked={row.activo !== false}
                      onChange={(e) => updateRow(idx, 'activo', e.target.checked)}
                    />
                  </td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      onClick={() => eliminarRow(idx)}
                      disabled={Number(row.predios_count || 0) > 0}
                      title={Number(row.predios_count || 0) > 0 ? 'Tiene predios asignados' : 'Eliminar estrato'}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-30 disabled:pointer-events-none"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {onGoToTarifas ? (
            <button type="button" onClick={onGoToTarifas} className="btn-secondary text-xs">
              Ir a Conceptos y Tarifas <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : <span />}
          <button type="submit" disabled={saving} className="btn-primary">
            <Save className="w-4 h-4" /> {saving ? 'Guardando...' : 'Guardar Configuración de Estratos'}
          </button>
        </div>
      </div>
    </form>
  );
}
