import React, { useEffect, useState } from 'react';
import { Lock, RefreshCw, Plus, Edit3, Clock, Undo2, AlertTriangle, Smartphone } from 'lucide-react';
import { apiFetch, fmtDate } from '../../api/client';
import { useToast } from '../../context/ToastContext';

export default function CiclosPage() {
  const { notify } = useToast();
  const [data, setData] = useState({ ciclos: [], periodos: [], resumen_ciclos: {} });
  const [busyKey, setBusyKey] = useState('');
  const [showPer, setShowPer] = useState(false);
  const [showCiclo, setShowCiclo] = useState(false);
  const [editingCiclo, setEditingCiclo] = useState(null);
  const [cForm, setCForm] = useState({
    nombre: '', frecuencia_meses: 2, dia_inicio: 1, dia_fin: 15, dias_lectura: 15,
    dias_vencimiento: 30, dias_suspension: 40, dias_gracia_multa: 1, cierre_automatico: false, mensaje_factura: '',
  });
  const [pForm, setPForm] = useState({ ciclo_id: '', nombre: '', fecha_inicial: '', fecha_final: '', fecha_vencimiento: '', fecha_suspension: '', activar: false });

  const load = () => apiFetch('/core/ciclos').then(setData);
  useEffect(() => { load(); }, []);

  async function cerrarLecturas(cicloId) {
    const resCiclo = data.resumen_ciclos?.[cicloId] || {};
    if (resCiclo.periodo_lecturas_cerradas) {
      notify.warning(
        'Lecturas ya cerradas',
        `Las lecturas de "${resCiclo.periodo_lecturas_cerradas.nombre}" ya fueron cerradas anteriormente. Pulsa "Cerrar Período Manualmente" para activar el siguiente período.`
      );
      return;
    }
    if (!resCiclo.periodo_activo) {
      notify.info('Sin período activo', 'No hay un período ACTIVO abierto para cerrar lecturas en este ciclo.');
      return;
    }
    if (!confirm('¿Cerrar las lecturas del período activo y bloquear nuevas capturas de lectura?')) return;
    setBusyKey(`lec-${cicloId}`);
    try {
      const r = await apiFetch(`/core/ciclos/${cicloId}/cerrar-lecturas`, {
        method: 'POST',
        silentToast: true,
        silentErrorToast: true,
      });
      notify.success(
        'Lecturas cerradas correctamente',
        `Período cerrado en lecturas: "${r.periodo || resCiclo.periodo_activo.nombre}". Lecturas cerradas: ${r.lecturas_cerradas || 0}. Ahora pulsa "Cerrar Período Manualmente" para habilitar el siguiente período.`
      );
      load();
    } catch (err) {
      notify.error('No se pudieron cerrar lecturas', err.message);
    } finally {
      setBusyKey('');
    }
  }

  async function cerrarCiclo(cicloId) {
    const resCiclo = data.resumen_ciclos?.[cicloId] || {};
    if (!resCiclo.periodo_activo && !resCiclo.periodo_lecturas_cerradas) {
      notify.warning(
        'Período ya cerrado',
        'Este ciclo no tiene un período abierto pendiente por cerrar. Programa un período nuevo si lo requieres.'
      );
      return;
    }
    if (
      resCiclo.periodo_activo &&
      Number(resCiclo.lecturas_realizadas || 0) === 0 &&
      Number(resCiclo.facturas_vigentes || 0) === 0
    ) {
      const okEmpty = confirm(
        `El período activo "${resCiclo.periodo_activo.nombre}" tiene 0 lecturas y 0 facturas (ya está listo para descargar en la App Móvil).\n\n¿Seguro deseas cerrarlo igualmente y pasar al siguiente período?`
      );
      if (!okEmpty) return;
    } else if (!confirm('¿Cerrar definitivamente el período actual y activar el siguiente? Ya no se podrán registrar lecturas, facturas ni pagos sobre el período cerrado.')) {
      return;
    }
    setBusyKey(`cic-${cicloId}`);
    try {
      const r = await apiFetch(`/core/ciclos/${cicloId}/cerrar-ciclo`, {
        method: 'POST',
        silentToast: true,
        silentErrorToast: true,
      });
      notify.success(
        'Período cerrado y habilitado para App Móvil',
        `Cerrado: "${r.periodo_cerrado}". Nuevo período activo: "${r.periodo_activado?.nombre || 'Ninguno'}". Ya puedes descargar la ruta en la App Móvil.`
      );
      load();
    } catch (err) {
      notify.error('No se pudo cerrar el período', err.message);
    } finally {
      setBusyKey('');
    }
  }

  async function reversarCierre(cicloId) {
    const resCiclo = data.resumen_ciclos?.[cicloId] || {};
    if (!resCiclo.puede_reversar) {
      notify.warning('Reversión ya aplicada o no disponible', 'No hay un cierre reciente pendiente por reversar en este ciclo.');
      return;
    }
    const tieneFacturas = Number(resCiclo.facturas_vigentes || 0) > 0;
    const msg = resCiclo.periodo_lecturas_cerradas
      ? `¿Reversar el cierre de lecturas de "${resCiclo.periodo_lecturas_cerradas.nombre}" para volver a abrirlo como ACTIVO?`
      : tieneFacturas
      ? `El período activo "${resCiclo.periodo_activo?.nombre}" tiene ${resCiclo.facturas_vigentes} factura(s) emitidas.\n\n¿Deseas REVERSAR el último cierre de período? Se eliminarán las facturas SIN pago y lecturas del período actual, y volverá a quedar ACTIVO "${resCiclo.periodo_cerrado_reciente?.nombre}".`
      : `¿Reversar el cierre y reabrir como ACTIVO el período anterior "${resCiclo.periodo_cerrado_reciente?.nombre || ''}"?`;
    if (!confirm(msg)) return;
    setBusyKey(`rev-${cicloId}`);
    try {
      const r = await apiFetch(`/core/ciclos/${cicloId}/reversar-cierre`, {
        method: 'POST',
        body: { eliminar_facturas_sin_pago: tieneFacturas },
        silentToast: true,
        silentErrorToast: true,
      });
      notify.success(
        'Cierre reversado correctamente',
        `Período reabierto en estado ACTIVO: "${r.periodo_reabierto?.nombre}" • Lecturas reabiertas: ${r.lecturas_reabiertas || 0}${
          r.facturas_eliminadas ? ` • Facturas sin pago eliminadas: ${r.facturas_eliminadas}` : ''
        }`
      );
      load();
    } catch (err) {
      notify.error('No se pudo reversar el cierre', err.message);
    } finally {
      setBusyKey('');
    }
  }

  async function ejecutarCierresAuto() {
    setBusyKey('auto');
    try {
      const r = await apiFetch('/core/ciclos/ejecutar-cierres-programados', {
        method: 'POST',
        silentToast: true,
        silentErrorToast: true,
      });
      if (r.cerrados > 0) {
        notify.success('Cierres automáticos ejecutados', `Se cerraron automáticamente ${r.cerrados} período(s) vencido(s).`);
      } else {
        notify.info('Sin cierres programados pendientes', 'Todos los períodos automáticos se encuentran al día.');
      }
      load();
    } catch (err) {
      notify.error('Error verificando cierres programados', err.message);
    } finally {
      setBusyKey('');
    }
  }

  function openEditCiclo(c) {
    setEditingCiclo(c);
    setCForm({
      nombre: c.nombre || '',
      frecuencia_meses: c.frecuencia_meses ?? 2,
      dia_inicio: c.dia_inicio ?? 1,
      dia_fin: c.dia_fin ?? 15,
      dias_lectura: c.dias_lectura ?? 15,
      dias_vencimiento: c.dias_vencimiento ?? 30,
      dias_suspension: c.dias_suspension ?? 40,
      dias_gracia_multa: c.dias_gracia_multa ?? 1,
      cierre_automatico: Boolean(c.cierre_automatico),
      mensaje_factura: c.mensaje_factura || '',
    });
    setShowCiclo(true);
  }

  async function guardarCiclo(e) {
    e.preventDefault();
    try {
      if (editingCiclo) {
        await apiFetch(`/core/ciclos/${editingCiclo.id}`, { method: 'PUT', body: cForm, silentToast: true });
        notify.success('Ciclo actualizado', `Se guardó la configuración del ciclo "${cForm.nombre}".`);
      } else {
        await apiFetch('/core/ciclos', { method: 'POST', body: cForm, silentToast: true });
        notify.success('Ciclo creado', `Ciclo "${cForm.nombre}" registrado correctamente.`);
      }
      setShowCiclo(false);
      setEditingCiclo(null);
      load();
    } catch (err) {
      notify.error('No se pudo guardar el ciclo', err.message);
    }
  }

  async function crearPeriodo(e) {
    e.preventDefault();
    try {
      await apiFetch('/core/periodos', { method: 'POST', body: pForm, silentToast: true });
      notify.success('Período programado', `Período "${pForm.nombre || 'Nuevo período'}" creado correctamente.`);
      setShowPer(false);
      load();
    } catch (err) {
      notify.error('No se pudo crear el período', err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Ciclos, Períodos y Programación de Cierres</h2>
          <p className="text-sm text-slate-500">
            Configura múltiples ciclos (por zona o mes), plazos de pago oportuno, mensajes por ciclo y cierre automático o manual de lecturas y períodos.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={ejecutarCierresAuto} disabled={busyKey === 'auto'} className="btn-secondary text-xs">
            <Clock className="w-4 h-4" /> {busyKey === 'auto' ? 'Verificando...' : 'Verificar Cierres Programados'}
          </button>
          <button onClick={() => { setEditingCiclo(null); setCForm({ nombre: '', frecuencia_meses: 2, dia_inicio: 1, dia_fin: 15, dias_lectura: 15, dias_vencimiento: 30, dias_suspension: 40, dias_gracia_multa: 1, cierre_automatico: false, mensaje_factura: '' }); setShowCiclo(true); }} className="btn-secondary text-xs">
            <Plus className="w-4 h-4" /> Nuevo Ciclo
          </button>
          <button onClick={() => setShowPer(true)} className="btn-primary text-xs"><Plus className="w-4 h-4" /> Programar Período</button>
        </div>
      </div>

      {/* Guía Paso a Paso Cierre -> Facturación en Sitio */}
      <div className="card bg-sky-50/70 border-sky-200 space-y-2.5">
        <p className="text-xs font-extrabold text-sky-900 uppercase tracking-wide">
          Guía Paso a Paso: Cierre de Período → Facturación en Sitio (App Móvil)
        </p>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 text-xs">
          <div className="bg-white rounded-xl border border-sky-200 p-2.5">
            <p className="font-bold text-slate-900">1. Cerrar Lecturas</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Bloquea nuevas lecturas del período saliente y prepara los promedios.</p>
          </div>
          <div className="bg-white rounded-xl border border-sky-200 p-2.5">
            <p className="font-bold text-slate-900">2. Cerrar Período Manualmente</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Traslada saldos a mora y deja en estado <b>ACTIVO</b> el período nuevo.</p>
          </div>
          <div className="bg-white rounded-xl border border-sky-200 p-2.5">
            <p className="font-bold text-slate-900">3. Descargar en App Móvil</p>
            <p className="text-[11px] text-slate-600 mt-0.5">No preliquides en oficina: abre la App Móvil y pulsa <b>Actualizar</b> para bajar la ruta.</p>
          </div>
          <div className="bg-white rounded-xl border border-sky-200 p-2.5">
            <p className="font-bold text-slate-900">4. ¿Error? Reversar Cierre</p>
            <p className="text-[11px] text-slate-600 mt-0.5">Usa <b>Reversar Último Cierre</b> si necesitas corregir datos del período recién cerrado.</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.ciclos.map((c) => {
          const resC = data.resumen_ciclos?.[c.id] || {};
          return (
          <div key={c.id} className="card space-y-3">
            <div className="flex justify-between items-start gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base text-slate-900">{c.nombre}</h3>
                  <span className={`badge ${c.cierre_automatico ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                    {c.cierre_automatico ? 'Cierre Auto ON' : 'Cierre Manual'}
                  </span>
                </div>
                <p className="text-xs text-slate-500 mt-0.5">
                  Cada {c.frecuencia_meses} mes(es) • Lecturas: {c.dias_lectura || 15}d • Pago oportuno: +{c.dias_vencimiento}d • Suspensión: +{c.dias_suspension}d
                </p>
                {c.mensaje_factura && (
                  <p className="text-xs text-sky-700 mt-1 line-clamp-2">Mensaje ciclo: "{c.mensaje_factura}"</p>
                )}
              </div>
              <button onClick={() => openEditCiclo(c)} className="btn-secondary text-xs py-1 px-2.5 shrink-0">
                <Edit3 className="w-3.5 h-3.5" /> Configurar
              </button>
            </div>

            {/* Estado operativo para App Móvil y Facturación */}
            {resC.periodo_lecturas_cerradas ? (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  Lecturas cerradas en <b>{resC.periodo_lecturas_cerradas.nombre}</b>. Pulsa <b>"Cerrar Período Manualmente"</b> para activar el siguiente período y habilitarlo en la App Móvil.
                </span>
              </div>
            ) : resC.periodo_activo ? (
              <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Smartphone className="w-3.5 h-3.5 text-sky-600" />
                  Período Activo: <b>{resC.periodo_activo.nombre}</b>
                </span>
                <span className="font-mono text-[11px]">
                  <b>{resC.pendientes_app_movil || 0}</b> pendientes App Móvil • <b>{resC.facturas_vigentes || 0}</b> facturadas
                </span>
              </div>
            ) : null}

            <div className="flex flex-wrap gap-2 pt-2 border-t">
              <button onClick={() => cerrarLecturas(c.id)} disabled={Boolean(busyKey)} className="btn-secondary text-xs">
                <RefreshCw className="w-3.5 h-3.5" /> {busyKey === `lec-${c.id}` ? 'Cerrando...' : 'Cerrar Lecturas'}
              </button>
              <button onClick={() => cerrarCiclo(c.id)} disabled={Boolean(busyKey)} className="btn-primary text-xs">
                <Lock className="w-3.5 h-3.5" /> {busyKey === `cic-${c.id}` ? 'Cerrando...' : 'Cerrar Período Manualmente'}
              </button>
              {resC.puede_reversar && (
                <button
                  type="button"
                  disabled={Boolean(busyKey)}
                  onClick={() => reversarCierre(c.id)}
                  className="btn-secondary text-xs text-amber-800 bg-amber-50 border-amber-300 hover:bg-amber-100"
                  title="Reversar el último cierre de lecturas o cierre de período"
                >
                  <Undo2 className="w-3.5 h-3.5" /> {busyKey === `rev-${c.id}` ? 'Reversando...' : 'Reversar Último Cierre'}
                </button>
              )}
            </div>
          </div>
          );
        })}
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-3">Historial de Períodos</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">#</th>
              <th className="py-2">Período / Ciclo</th>
              <th className="py-2">Rango Consumo</th>
              <th className="py-2">Pago Oportuno</th>
              <th className="py-2">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.periodos.map((p) => (
              <tr key={p.id}>
                <td className="py-2.5 font-bold">{p.numero_periodo}</td>
                <td className="py-2.5">
                  <p className="font-bold text-slate-800">{p.nombre}</p>
                  <p className="text-xs text-slate-500">{p.ciclo_nombre}</p>
                </td>
                <td className="py-2.5 text-xs">{fmtDate(p.fecha_inicial)} — {fmtDate(p.fecha_final)}</td>
                <td className="py-2.5 text-xs font-semibold text-rose-700">{fmtDate(p.fecha_vencimiento)}</td>
                <td className="py-2.5">
                  <span className={`badge ${p.estado === 'ACTIVO' ? 'bg-emerald-100 text-emerald-700' : p.estado === 'CERRADO' ? 'bg-slate-200 text-slate-600' : 'bg-sky-100 text-sky-700'}`}>
                    {p.estado}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showCiclo && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={guardarCiclo} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-lg">{editingCiclo ? `Configurar Ciclo: ${editingCiclo.nombre}` : 'Crear Nuevo Ciclo'}</h3>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="label">Nombre del Ciclo / Zona *</label>
                <input className="input" required value={cForm.nombre} onChange={(e) => setCForm({ ...cForm, nombre: e.target.value })} placeholder="Ej. Zona Norte Bimensual" />
              </div>
              <div>
                <label className="label">Frecuencia (meses)</label>
                <select className="input" value={cForm.frecuencia_meses} onChange={(e) => setCForm({ ...cForm, frecuencia_meses: Number(e.target.value) })}>
                  <option value={1}>Mensual (1 mes)</option>
                  <option value={2}>Bimensual (2 meses)</option>
                  <option value={4}>Cuatrimestral (4 meses)</option>
                </select>
              </div>
              <div>
                <label className="label">Días Toma Lectura</label>
                <input className="input" type="number" value={cForm.dias_lectura} onChange={(e) => setCForm({ ...cForm, dias_lectura: Number(e.target.value) })} />
              </div>
              <div>
                <label className="label">Plazo Pago Oportuno (días)</label>
                <input className="input" type="number" value={cForm.dias_vencimiento} onChange={(e) => setCForm({ ...cForm, dias_vencimiento: Number(e.target.value) })} />
              </div>
              <div>
                <label className="label">Días para Suspensión</label>
                <input className="input" type="number" value={cForm.dias_suspension} onChange={(e) => setCForm({ ...cForm, dias_suspension: Number(e.target.value) })} />
              </div>
              <div className="col-span-2">
                <label className="label">Mensaje Personalizado en Facturas de este Ciclo</label>
                <textarea className="input" rows={2} value={cForm.mensaje_factura} onChange={(e) => setCForm({ ...cForm, mensaje_factura: e.target.value })} placeholder="Mensaje impreso para los usuarios de este ciclo..." />
              </div>
              <label className="col-span-2 flex items-center gap-2 text-sm bg-sky-50 p-3 rounded-xl border border-sky-200">
                <input type="checkbox" checked={cForm.cierre_automatico} onChange={(e) => setCForm({ ...cForm, cierre_automatico: e.target.checked })} />
                <span>Activar <b>cierre automático</b> de lecturas y período al vencer la fecha final</span>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCiclo(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar Ciclo</button>
            </div>
          </form>
        </div>
      )}

      {showPer && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearPeriodo} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Programar Nuevo Período</h3>
            <div>
              <label className="label">Ciclo *</label>
              <select className="input" required value={pForm.ciclo_id} onChange={(e) => setPForm({ ...pForm, ciclo_id: e.target.value })}>
                <option value="">Seleccione...</option>
                {data.ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <div><label className="label">Nombre</label><input className="input" value={pForm.nombre} onChange={(e) => setPForm({ ...pForm, nombre: e.target.value })} placeholder="Ej. Período 50 (Mar-Abr)" /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Fecha Inicial *</label><input className="input" type="date" required value={pForm.fecha_inicial} onChange={(e) => setPForm({ ...pForm, fecha_inicial: e.target.value })} /></div>
              <div><label className="label">Fecha Final *</label><input className="input" type="date" required value={pForm.fecha_final} onChange={(e) => setPForm({ ...pForm, fecha_final: e.target.value })} /></div>
              <div><label className="label">Vencimiento *</label><input className="input" type="date" required value={pForm.fecha_vencimiento} onChange={(e) => setPForm({ ...pForm, fecha_vencimiento: e.target.value })} /></div>
              <div><label className="label">Suspensión *</label><input className="input" type="date" required value={pForm.fecha_suspension} onChange={(e) => setPForm({ ...pForm, fecha_suspension: e.target.value })} /></div>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowPer(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Guardar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
