import React, { useEffect, useState } from 'react';
import {
  Plus, Edit3, Trash2, Layers, Sliders, CheckCircle2, AlertCircle, Sparkles, FileCheck2
} from 'lucide-react';
import { apiFetch, fmtMoney } from '../../api/client';

const SERVICIOS = ['ACUEDUCTO', 'ALCANTARILLADO', 'ASEO', 'MULTA', 'FINANCIACION', 'OTRO'];
const TIPOS_USO = ['RESIDENCIAL', 'COMERCIAL', 'INDUSTRIAL', 'OFICIAL', 'ESPECIAL'];

const EMPTY_CONCEPTO = {
  id: null,
  codigo: '',
  nombre: '',
  servicio: 'ACUEDUCTO',
  tipo_calculo: 'FIJO',
  operacion: 'SUMA',
  usa_estrato: false,
  valor_fijo: 0,
  porcentaje: 0,
  cuenta_puc_ingreso: '414505',
  orden_impresion: 10,
  activo: true,
  rangos: [],
};

const EMPTY_LIQ = {
  id: null,
  nombre: '',
  descripcion: '',
  tipo_uso: 'RESIDENCIAL',
  activa: true,
  concepto_ids: [],
};

export default function TarifasPage({ onGoToEstratos }) {
  const [data, setData] = useState({ conceptos: [], liquidaciones: [], usa_estratos: false, estratos: [] });
  const [loading, setLoading] = useState(true);
  const [showInactivos, setShowInactivos] = useState(false);
  const [banner, setBanner] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Modal Concepto / Tarifa
  const [conModal, setConModal] = useState(false);
  const [conForm, setConForm] = useState(EMPTY_CONCEPTO);
  const [savingCon, setSavingCon] = useState(false);

  // Modal Plan de Liquidación
  const [liqModal, setLiqModal] = useState(false);
  const [liqForm, setLiqForm] = useState(EMPTY_LIQ);
  const [savingLiq, setSavingLiq] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch('/core/tarifas');
      setData(res);
    } catch (e) {
      setErrorMsg(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  const estratosList = Array.isArray(data.estratos) ? data.estratos : [];
  const estratosActivos = estratosList.filter((e) => e.activo !== false);
  const activeConceptos = data.conceptos.filter((c) => c.activo);
  const inactiveCount = data.conceptos.length - activeConceptos.length;
  const visibleConceptos = showInactivos ? data.conceptos : activeConceptos;
  const tieneLimpieza = activeConceptos.some((c) => c.codigo === 'LIMPIEZA_MEDIDOR');

  function getEstratoLabel(cod) {
    const found = estratosList.find((e) => Number(e.codigo) === Number(cod));
    return found ? found.nombre : `Estrato ${cod}`;
  }

  function openNewConcepto() {
    setErrorMsg('');
    setConForm({
      ...EMPTY_CONCEPTO,
      usa_estrato: Boolean(data.usa_estratos),
      rangos: [],
    });
    setConModal(true);
  }

  function openEditConcepto(c) {
    setErrorMsg('');
    setConForm({
      id: c.id,
      codigo: c.codigo,
      nombre: c.nombre,
      servicio: c.servicio || 'ACUEDUCTO',
      tipo_calculo: c.tipo_calculo || 'FIJO',
      operacion: c.operacion || 'SUMA',
      usa_estrato: Boolean(c.usa_estrato),
      valor_fijo: Number(c.valor_fijo || 0),
      porcentaje: Number(c.porcentaje || 0),
      cuenta_puc_ingreso: c.cuenta_puc_ingreso || '414505',
      orden_impresion: Number(c.orden_impresion || 10),
      activo: c.activo !== false,
      rangos: (c.rangos || []).map((r) => ({
        estrato: r.estrato ? Number(r.estrato) : (estratosActivos[0]?.codigo || 1),
        rango_desde: Number(r.rango_desde || 0),
        rango_hasta: Number(r.rango_hasta || 999999),
        valor_unitario: Number(r.valor_unitario || 0),
        valor_fijo: Number(r.valor_fijo || 0),
        etiqueta: r.etiqueta || '',
      })),
    });
    setConModal(true);
  }

  function addRangoRow() {
    const defaultEst = estratosActivos[0]?.codigo || 1;
    const isFijo = conForm.tipo_calculo === 'FIJO';
    const lastHasta = conForm.rangos.length > 0 ? Number(conForm.rangos[conForm.rangos.length - 1].rango_hasta || 0) : -1;
    const nextDesde = isFijo ? 0 : (lastHasta >= 999999 ? 0 : lastHasta + 1);
    setConForm((prev) => ({
      ...prev,
      rangos: [
        ...prev.rangos,
        {
          estrato: prev.usa_estrato ? defaultEst : null,
          rango_desde: nextDesde,
          rango_hasta: isFijo ? 999999 : (nextDesde === 0 ? 40 : 999999),
          valor_unitario: 0,
          valor_fijo: isFijo ? Number(prev.valor_fijo || 0) : 0,
          etiqueta: isFijo ? `Cargo Fijo` : '',
        },
      ],
    }));
  }

  function updateRango(idx, key, val) {
    setConForm((prev) => ({
      ...prev,
      rangos: prev.rangos.map((r, i) => (i === idx ? { ...r, [key]: val } : r)),
    }));
  }

  function removeRango(idx) {
    setConForm((prev) => ({
      ...prev,
      rangos: prev.rangos.filter((_, i) => i !== idx),
    }));
  }

  function generarBasePorEstratos() {
    const baseEsts = estratosActivos.length > 0 ? estratosActivos : [{ codigo: 1, nombre: 'Estrato 1' }];
    if (conForm.tipo_calculo === 'FIJO') {
      const existingByEst = new Map(conForm.rangos.map((r) => [Number(r.estrato), r]));
      const rows = baseEsts.map((e) => existingByEst.get(Number(e.codigo)) || {
        estrato: Number(e.codigo),
        rango_desde: 0,
        rango_hasta: 999999,
        valor_unitario: 0,
        valor_fijo: Number(conForm.valor_fijo || 0),
        etiqueta: `Cargo Fijo ${e.nombre}`,
      });
      setConForm((prev) => ({ ...prev, usa_estrato: true, rangos: rows }));
    } else if (conForm.tipo_calculo === 'CONSUMO_TRAMOS') {
      const rows = [];
      for (const e of baseEsts) {
        const existing = conForm.rangos.filter((r) => Number(r.estrato) === Number(e.codigo));
        if (existing.length > 0) {
          rows.push(...existing);
        } else {
          rows.push(
            {
              estrato: Number(e.codigo),
              rango_desde: 0,
              rango_hasta: 40,
              valor_unitario: 0,
              valor_fijo: 0,
              etiqueta: `Consumo Básico ${e.nombre} (0-40 m³)`,
            },
            {
              estrato: Number(e.codigo),
              rango_desde: 41,
              rango_hasta: 999999,
              valor_unitario: 0,
              valor_fijo: 0,
              etiqueta: `Consumo Suntuario ${e.nombre} (41+ m³)`,
            }
          );
        }
      }
      setConForm((prev) => ({ ...prev, usa_estrato: true, rangos: rows }));
    }
  }

  async function saveConcepto(e) {
    e.preventDefault();
    setSavingCon(true);
    setErrorMsg('');
    try {
      const isFijo = conForm.tipo_calculo === 'FIJO';
      const isTramos = conForm.tipo_calculo === 'CONSUMO_TRAMOS';
      const usaEst = (isFijo || isTramos) && Boolean(conForm.usa_estrato);

      if (isTramos && conForm.rangos.length === 0) {
        throw new Error('Los conceptos de Consumo por Tramos requieren al menos un tramo de m³.');
      }
      if (isFijo && usaEst && conForm.rangos.length === 0) {
        throw new Error('Activaste tarifa por estrato: agrega al menos una fila de estrato o usa "Generar para estratos activos".');
      }

      const rangosPayload = (isTramos || (isFijo && usaEst))
        ? conForm.rangos.map((r) => ({
            estrato: usaEst ? Number(r.estrato || 1) : null,
            rango_desde: isFijo ? 0 : Number(r.rango_desde || 0),
            rango_hasta: isFijo ? 999999 : Number(r.rango_hasta || 999999),
            valor_unitario: isFijo ? 0 : Number(r.valor_unitario || 0),
            valor_fijo: isFijo ? Number(r.valor_fijo || 0) : 0,
            etiqueta: String(r.etiqueta || '').trim(),
          }))
        : [];

      const payload = {
        codigo: conForm.codigo,
        nombre: conForm.nombre,
        servicio: conForm.servicio,
        tipo_calculo: conForm.tipo_calculo,
        operacion: conForm.operacion,
        usa_estrato: usaEst,
        valor_fijo: Number(conForm.valor_fijo || 0),
        porcentaje: Number(conForm.porcentaje || 0),
        cuenta_puc_ingreso: conForm.cuenta_puc_ingreso || '414505',
        orden_impresion: Number(conForm.orden_impresion || 10),
        activo: Boolean(conForm.activo),
        rangos: rangosPayload,
      };

      if (conForm.id) {
        await apiFetch(`/core/conceptos/${conForm.id}`, { method: 'PUT', body: payload });
        setBanner(`Tarifa "${conForm.nombre}" actualizada correctamente.`);
      } else {
        await apiFetch('/core/conceptos', { method: 'POST', body: payload });
        setBanner(`Concepto "${conForm.nombre}" creado correctamente.`);
      }
      setConModal(false);
      await load();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSavingCon(false);
    }
  }

  async function activarLimpiezaMedidor() {
    const val = prompt('Valor a cobrar por Limpieza de Medidor en campo (COP):', '8000');
    if (!val) return;
    await apiFetch('/core/conceptos', {
      method: 'POST',
      body: { codigo: 'LIMPIEZA_MEDIDOR', nombre: 'Limpieza de Medidor en Campo', servicio: 'OTRO', tipo_calculo: 'MANUAL', valor_fijo: Number(val), usa_estrato: false },
    });
    setBanner('Concepto Limpieza de Medidor habilitado.');
    load();
  }

  function openNewLiq() {
    setErrorMsg('');
    setLiqForm({
      ...EMPTY_LIQ,
      concepto_ids: activeConceptos.filter((c) => c.tipo_calculo !== 'MANUAL').map((c) => c.id),
    });
    setLiqModal(true);
  }

  function openEditLiq(l) {
    setErrorMsg('');
    setLiqForm({
      id: l.id,
      nombre: l.nombre,
      descripcion: l.descripcion || '',
      tipo_uso: l.tipo_uso || 'RESIDENCIAL',
      activa: l.activa !== false,
      concepto_ids: Array.isArray(l.concepto_ids) ? [...l.concepto_ids] : [],
    });
    setLiqModal(true);
  }

  function toggleLiqConcepto(conId) {
    setLiqForm((prev) => {
      const exists = prev.concepto_ids.includes(conId);
      return {
        ...prev,
        concepto_ids: exists
          ? prev.concepto_ids.filter((id) => id !== conId)
          : [...prev.concepto_ids, conId],
      };
    });
  }

  async function saveLiq(e) {
    e.preventDefault();
    setSavingLiq(true);
    setErrorMsg('');
    try {
      if (liqForm.id) {
        await apiFetch(`/core/liquidaciones/${liqForm.id}`, { method: 'PUT', body: liqForm });
        setBanner(`Plan de liquidación "${liqForm.nombre}" actualizado.`);
      } else {
        await apiFetch('/core/liquidaciones', { method: 'POST', body: liqForm });
        setBanner(`Plan de liquidación "${liqForm.nombre}" creado.`);
      }
      setLiqModal(false);
      await load();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSavingLiq(false);
    }
  }

  if (loading && data.conceptos.length === 0) {
    return <div className="p-6 text-sm text-slate-500">Cargando tarifas y planes de liquidación...</div>;
  }

  const showRangosTable = conForm.tipo_calculo === 'CONSUMO_TRAMOS' || (conForm.tipo_calculo === 'FIJO' && conForm.usa_estrato);

  return (
    <div className="space-y-6">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Conceptos, Tarifas y Planes de Liquidación</h2>
          <p className="text-sm text-slate-500">
            Configura cargos fijos, tramos de consumo (m³), valores por estrato, alcantarillado/aseo y planes asignables a las suscripciones.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!tieneLimpieza && (
            <button onClick={activarLimpiezaMedidor} className="btn-secondary text-xs">
              + Habilitar Limpieza Medidor (App Móvil)
            </button>
          )}
          <button onClick={openNewLiq} className="btn-secondary text-xs">
            <Plus className="w-4 h-4" /> Nuevo Plan de Liquidación
          </button>
          <button onClick={openNewConcepto} className="btn-primary text-xs">
            <Plus className="w-4 h-4" /> Nuevo Concepto / Tarifa
          </button>
        </div>
      </div>

      {/* Estado de Estratos del Acueducto */}
      <div className={`card flex flex-wrap items-center justify-between gap-3 ${data.usa_estratos ? 'bg-indigo-50/70 border-indigo-200' : 'bg-slate-50 border-slate-200'}`}>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Layers className={`w-4 h-4 ${data.usa_estratos ? 'text-indigo-600' : 'text-slate-500'}`} />
          <span className="font-bold text-slate-800">
            {data.usa_estratos ? 'Tarifación diferenciada por Estrato ACTIVA:' : 'Tarifación Única (sin diferenciación por estrato):'}
          </span>
          {data.usa_estratos ? (
            estratosActivos.map((e) => (
              <span key={e.codigo} className="badge bg-indigo-100 text-indigo-800">
                Est. {e.codigo} ({e.predios_count} predios)
              </span>
            ))
          ) : (
            <span className="text-slate-600">Todos los usuarios comparten los mismos tramos o tarifa base.</span>
          )}
        </div>
        {onGoToEstratos && (
          <button type="button" onClick={onGoToEstratos} className="btn-secondary text-xs py-1.5 px-3">
            Configurar Estratos →
          </button>
        )}
      </div>

      {banner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {banner}
        </div>
      )}

      {errorMsg && !conModal && !liqModal && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {errorMsg}
        </div>
      )}

      {/* SECCIÓN 1: CONCEPTOS Y TARIFAS */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-bold text-slate-900 flex items-center gap-2">
            <Sliders className="w-4 h-4 text-sky-600" /> Conceptos Tarifarios ({visibleConceptos.length})
          </h3>
          {inactiveCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={showInactivos}
                onChange={(e) => setShowInactivos(e.target.checked)}
              />
              Mostrar conceptos históricos / inactivos ({inactiveCount})
            </label>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {visibleConceptos.map((c) => (
            <div key={c.id} className={`card space-y-3 ${!c.activo ? 'opacity-65 bg-slate-50/70' : ''}`}>
              <div className="flex justify-between items-start gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="badge bg-sky-100 text-sky-700">{c.servicio}</span>
                    <span className="badge bg-slate-100 text-slate-700">{c.tipo_calculo}</span>
                    {c.usa_estrato && <span className="badge bg-indigo-100 text-indigo-700">Por Estrato</span>}
                    {c.operacion === 'DESCUENTO' && <span className="badge bg-amber-100 text-amber-800">Descuento</span>}
                    {!c.activo && <span className="badge bg-rose-100 text-rose-700">Inactivo</span>}
                  </div>
                  <h4 className="font-bold text-slate-900 mt-1.5">{c.nombre}</h4>
                  <p className="text-xs text-slate-500">
                    Código: <span className="font-mono">{c.codigo}</span> • PUC Ingreso: {c.cuenta_puc_ingreso}
                  </p>
                </div>
                <button onClick={() => openEditConcepto(c)} className="btn-secondary text-xs py-1.5 px-3 shrink-0">
                  <Edit3 className="w-3.5 h-3.5" /> Configurar Tarifa
                </button>
              </div>

              {c.rangos.length > 0 ? (
                <div className="bg-slate-50 rounded-xl p-3 text-xs space-y-1.5 border border-slate-100">
                  {c.rangos.map((r) => (
                    <div key={r.id} className="flex justify-between items-center gap-2">
                      <span className="text-slate-700">
                        {r.estrato ? <b className="text-indigo-700">Est. {r.estrato} • </b> : ''}
                        {r.etiqueta || (c.tipo_calculo === 'FIJO' ? 'Cargo fijo' : `${Number(r.rango_desde)} - ${Number(r.rango_hasta) >= 999999 ? '∞' : Number(r.rango_hasta)} m³`)}
                      </span>
                      <span className="font-bold text-slate-900 shrink-0">
                        {c.tipo_calculo === 'FIJO' ? fmtMoney(r.valor_fijo || r.valor_unitario) : `${fmtMoney(r.valor_unitario)} / m³`}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="bg-slate-50 rounded-xl p-3 text-sm font-bold text-slate-800 border border-slate-100">
                  {c.tipo_calculo === 'PORCENTAJE_ACUEDUCTO'
                    ? `${c.porcentaje}% sobre valor Acueducto`
                    : c.tipo_calculo === 'CONSUMO_TRAMOS'
                      ? 'Sin tramos configurados (haz clic en Configurar Tarifa)'
                      : fmtMoney(c.valor_fijo)}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* SECCIÓN 2: PLANES DE LIQUIDACIÓN */}
      <div className="space-y-3 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-slate-900 flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-600" /> Planes de Liquidación ({data.liquidaciones.length})
            </h3>
            <p className="text-xs text-slate-500">
              Agrupan los conceptos tarifarios que se aplican al crear o facturar una suscripción.
            </p>
          </div>
          <button onClick={openNewLiq} className="btn-secondary text-xs">
            <Plus className="w-4 h-4" /> Crear Plan
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {data.liquidaciones.map((l) => {
            const conNames = (l.concepto_ids || [])
              .map((cid) => data.conceptos.find((c) => c.id === cid))
              .filter(Boolean);
            return (
              <div key={l.id} className={`card space-y-2.5 ${!l.activa ? 'opacity-70 bg-slate-50' : ''}`}>
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`badge ${l.activa ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                        {l.activa ? 'Activa' : 'Inactiva'}
                      </span>
                      <span className="badge bg-sky-100 text-sky-800">{l.tipo_uso}</span>
                      <span className="badge bg-slate-100 text-slate-700">
                        {Number(l.cant_suscripciones || 0).toLocaleString('es-CO')} suscripciones
                      </span>
                    </div>
                    <h4 className="font-bold text-slate-900 mt-1">{l.nombre}</h4>
                    {l.descripcion && <p className="text-xs text-slate-500">{l.descripcion}</p>}
                  </div>
                  <button onClick={() => openEditLiq(l)} className="btn-secondary text-xs py-1 px-2.5 shrink-0">
                    <Edit3 className="w-3.5 h-3.5" /> Editar Plan
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {conNames.length > 0 ? (
                    conNames.map((con) => (
                      <span key={con.id} className="text-[11px] px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700 font-medium">
                        {con.nombre}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-amber-700">Sin conceptos asociados</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* MODAL CREAR / EDITAR CONCEPTO Y TARIFAS */}
      {conModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={saveConcepto} className="bg-white rounded-2xl max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-900">
                {conForm.id ? `Configurar Tarifa: ${conForm.nombre}` : 'Nuevo Concepto Tarifario'}
              </h3>
              {conForm.id && (
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={conForm.activo}
                    onChange={(e) => setConForm({ ...conForm, activo: e.target.checked })}
                  />
                  Concepto Activo
                </label>
              )}
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="label">Código *</label>
                <input
                  className="input font-mono text-xs"
                  required
                  disabled={Boolean(conForm.id)}
                  placeholder="Ej. CARGO_FIJO"
                  value={conForm.codigo}
                  onChange={(e) => setConForm({ ...conForm, codigo: e.target.value })}
                />
              </div>
              <div className="sm:col-span-2">
                <label className="label">Nombre del Concepto *</label>
                <input
                  className="input"
                  required
                  placeholder="Ej. Consumo de Agua por Estrato"
                  value={conForm.nombre}
                  onChange={(e) => setConForm({ ...conForm, nombre: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Servicio</label>
                <select className="input" value={conForm.servicio} onChange={(e) => setConForm({ ...conForm, servicio: e.target.value })}>
                  {SERVICIOS.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Tipo de Cálculo</label>
                <select
                  className="input"
                  value={conForm.tipo_calculo}
                  onChange={(e) => setConForm({ ...conForm, tipo_calculo: e.target.value })}
                >
                  <option value="FIJO">Valor Fijo</option>
                  <option value="CONSUMO_TRAMOS">Consumo por Tramos (m³)</option>
                  <option value="PORCENTAJE_ACUEDUCTO">% sobre Acueducto</option>
                  <option value="MANUAL">Manual (App / Cargo)</option>
                </select>
              </div>
              <div>
                <label className="label">Operación / PUC Ingreso</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <select className="input text-xs" value={conForm.operacion} onChange={(e) => setConForm({ ...conForm, operacion: e.target.value })}>
                    <option value="SUMA">SUMA</option>
                    <option value="DESCUENTO">DESCUENTO</option>
                    <option value="INFORMATIVO">INFO</option>
                  </select>
                  <input
                    className="input text-xs font-mono"
                    value={conForm.cuenta_puc_ingreso}
                    onChange={(e) => setConForm({ ...conForm, cuenta_puc_ingreso: e.target.value })}
                    title="Cuenta PUC de Ingreso"
                  />
                </div>
              </div>
            </div>

            {(conForm.tipo_calculo === 'FIJO' || conForm.tipo_calculo === 'CONSUMO_TRAMOS') && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
                <label className="flex items-center gap-2 text-xs font-bold text-indigo-950 cursor-pointer">
                  <input
                    type="checkbox"
                    className="w-4 h-4 accent-indigo-600"
                    checked={conForm.usa_estrato}
                    onChange={(e) => setConForm({ ...conForm, usa_estrato: e.target.checked })}
                  />
                  Diferenciar esta tarifa por Estrato socioeconómico
                </label>
                {conForm.usa_estrato && !data.usa_estratos && (
                  <span className="text-[11px] text-amber-800 font-semibold">
                    Recuerda activar "Modo Estratos" en la pestaña Estratos para aplicarlo al facturar.
                  </span>
                )}
              </div>
            )}

            {/* Sección de valores según tipo de cálculo */}
            {conForm.tipo_calculo === 'PORCENTAJE_ACUEDUCTO' && (
              <div className="max-w-xs">
                <label className="label">Porcentaje sobre valor Acueducto (%)</label>
                <input
                  className="input"
                  type="number"
                  step="0.1"
                  value={conForm.porcentaje}
                  onChange={(e) => setConForm({ ...conForm, porcentaje: e.target.value })}
                />
              </div>
            )}

            {(conForm.tipo_calculo === 'MANUAL' || (conForm.tipo_calculo === 'FIJO' && !conForm.usa_estrato)) && (
              <div className="max-w-xs">
                <label className="label">Valor Fijo (COP)</label>
                <input
                  className="input font-bold"
                  type="number"
                  value={conForm.valor_fijo}
                  onChange={(e) => setConForm({ ...conForm, valor_fijo: e.target.value })}
                />
              </div>
            )}

            {showRangosTable && (
              <div className="space-y-3 border border-slate-200 rounded-2xl p-4 bg-slate-50/60">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-700 uppercase">
                    {conForm.tipo_calculo === 'FIJO' ? 'Cargos Fijos por Estrato' : 'Tramos de Consumo (m³)'}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {conForm.usa_estrato && (
                      <button type="button" onClick={generarBasePorEstratos} className="btn-secondary text-xs py-1 px-2.5">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" /> Generar para estratos activos
                      </button>
                    )}
                    <button type="button" onClick={addRangoRow} className="btn-secondary text-xs py-1 px-2.5">
                      <Plus className="w-3.5 h-3.5" /> {conForm.tipo_calculo === 'FIJO' ? 'Agregar Estrato' : 'Agregar Tramo'}
                    </button>
                  </div>
                </div>

                {conForm.rangos.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3 text-center">
                    No hay filas configuradas todavía. Haz clic en "+ Agregar" o en "Generar para estratos activos".
                  </p>
                ) : (
                  <div className="space-y-2">
                    {conForm.rangos.map((r, idx) => (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2.5 rounded-xl border border-slate-200">
                        {conForm.usa_estrato && (
                          <div className="col-span-12 sm:col-span-3">
                            <label className="text-[10px] font-bold text-slate-500 uppercase">Estrato</label>
                            <select
                              className="input py-1.5 text-xs"
                              value={r.estrato || 1}
                              onChange={(e) => updateRango(idx, 'estrato', Number(e.target.value))}
                            >
                              {(estratosList.length > 0 ? estratosList : [{ codigo: 1, nombre: 'Estrato 1' }]).map((est) => (
                                <option key={est.codigo} value={est.codigo}>
                                  {getEstratoLabel(est.codigo)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        {conForm.tipo_calculo === 'CONSUMO_TRAMOS' && (
                          <>
                            <div className="col-span-6 sm:col-span-2">
                              <label className="text-[10px] font-bold text-slate-500 uppercase">Desde m³</label>
                              <input
                                className="input py-1.5 text-xs"
                                type="number"
                                value={r.rango_desde}
                                onChange={(e) => updateRango(idx, 'rango_desde', Number(e.target.value))}
                              />
                            </div>
                            <div className="col-span-6 sm:col-span-2">
                              <label className="text-[10px] font-bold text-slate-500 uppercase">Hasta m³</label>
                              <input
                                className="input py-1.5 text-xs"
                                type="number"
                                value={r.rango_hasta}
                                onChange={(e) => updateRango(idx, 'rango_hasta', Number(e.target.value))}
                              />
                            </div>
                          </>
                        )}

                        <div className={conForm.tipo_calculo === 'FIJO' ? 'col-span-6 sm:col-span-4' : 'col-span-6 sm:col-span-2'}>
                          <label className="text-[10px] font-bold text-slate-500 uppercase">
                            {conForm.tipo_calculo === 'FIJO' ? 'Valor Fijo (COP)' : 'Valor m³ (COP)'}
                          </label>
                          <input
                            className="input py-1.5 text-xs font-bold"
                            type="number"
                            value={conForm.tipo_calculo === 'FIJO' ? r.valor_fijo : r.valor_unitario}
                            onChange={(e) =>
                              updateRango(
                                idx,
                                conForm.tipo_calculo === 'FIJO' ? 'valor_fijo' : 'valor_unitario',
                                Number(e.target.value)
                              )
                            }
                          />
                        </div>

                        <div className={conForm.tipo_calculo === 'FIJO' ? 'col-span-5 sm:col-span-4' : (conForm.usa_estrato ? 'col-span-5 sm:col-span-2' : 'col-span-10 sm:col-span-5')}>
                          <label className="text-[10px] font-bold text-slate-500 uppercase">Etiqueta en Factura</label>
                          <input
                            className="input py-1.5 text-xs"
                            placeholder="Ej. Consumo Básico"
                            value={r.etiqueta || ''}
                            onChange={(e) => updateRango(idx, 'etiqueta', e.target.value)}
                          />
                        </div>

                        <div className="col-span-1 flex justify-end pt-4">
                          <button
                            type="button"
                            onClick={() => removeRango(idx)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                            title="Eliminar fila"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setConModal(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" disabled={savingCon} className="btn-primary">
                {savingCon ? 'Guardando...' : 'Guardar Tarifa'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL CREAR / EDITAR PLAN DE LIQUIDACIÓN */}
      {liqModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={saveLiq} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-lg text-slate-900">
                {liqForm.id ? 'Editar Plan de Liquidación' : 'Nuevo Plan de Liquidación'}
              </h3>
              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={liqForm.activa}
                  onChange={(e) => setLiqForm({ ...liqForm, activa: e.target.checked })}
                />
                Activa
              </label>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {errorMsg}
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label className="label">Nombre del Plan *</label>
                <input
                  className="input"
                  required
                  placeholder="Ej. Residencial Estratos 1–6"
                  value={liqForm.nombre}
                  onChange={(e) => setLiqForm({ ...liqForm, nombre: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Tipo de Uso</label>
                <select className="input" value={liqForm.tipo_uso} onChange={(e) => setLiqForm({ ...liqForm, tipo_uso: e.target.value })}>
                  {TIPOS_USO.map((tu) => <option key={tu} value={tu}>{tu}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Descripción</label>
                <input
                  className="input"
                  placeholder="Opcional"
                  value={liqForm.descripcion}
                  onChange={(e) => setLiqForm({ ...liqForm, descripcion: e.target.value })}
                />
              </div>

              <div>
                <label className="label mb-1">Conceptos incluidos en este plan</label>
                <div className="border border-slate-200 rounded-xl p-3 max-h-52 overflow-y-auto space-y-2 bg-slate-50">
                  {activeConceptos.map((c) => (
                    <label key={c.id} className="flex items-center justify-between gap-2 text-xs cursor-pointer hover:bg-white p-1.5 rounded-lg">
                      <span className="flex items-center gap-2 font-semibold text-slate-800">
                        <input
                          type="checkbox"
                          className="accent-sky-600"
                          checked={liqForm.concepto_ids.includes(c.id)}
                          onChange={() => toggleLiqConcepto(c.id)}
                        />
                        {c.nombre}
                      </span>
                      <span className="text-[11px] text-slate-500">{c.servicio} • {c.tipo_calculo}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setLiqModal(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" disabled={savingLiq} className="btn-primary">
                {savingLiq ? 'Guardando...' : 'Guardar Plan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
