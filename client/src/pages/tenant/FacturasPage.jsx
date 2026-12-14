import React, { useEffect, useState } from 'react';
import { Play, CheckCircle2, Trash2, FileDown, RotateCcw, Bell, Search, ShieldOff, Undo2, Smartphone, Eye, AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate, getToken } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import PaginationBar from '../../components/PaginationBar';

export default function FacturasPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.rol === 'SUPERADMIN' || user?.rol === 'TENANT_ADMIN';
  const [busyAction, setBusyAction] = useState('');
  const [facturas, setFacturas] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const [ciclos, setCiclos] = useState([]);
  const [resumenCiclos, setResumenCiclos] = useState({});
  const [barrios, setBarrios] = useState([]);
  const [notifs, setNotifs] = useState([]);
  const [cicloId, setCicloId] = useState('');
  const [q, setQ] = useState('');
  const [reliquidarModal, setReliquidarModal] = useState(null);
  const [relForm, setRelForm] = useState({ reliquidar: true, nueva_lectura_anterior: '', nueva_lectura_actual: '' });
  const [notifForm, setNotifForm] = useState({ alcance: 'TODOS', barrio_id: '', mensaje: '' });
  const [tab, setTab] = useState('FACTURAS'); // FACTURAS | CONTINGENCIA | NOTIFICACIONES
  const [showGuia, setShowGuia] = useState(false);
  const [detalleModal, setDetalleModal] = useState(null);
  const [detalleLoading, setDetalleLoading] = useState(false);

  async function verDetalleFactura(f) {
    setDetalleLoading(true);
    setDetalleModal({ factura: f, detalles: [] });
    try {
      const d = await apiFetch(`/op/facturas/${f.id}/detalle`, { silentErrorToast: true });
      setDetalleModal(d);
    } catch (err) {
      notify.error('No se pudo cargar el detalle', err.message);
      setDetalleModal(null);
    } finally {
      setDetalleLoading(false);
    }
  }

  const load = (query = q, nextPage = page, nextLimit = limit) => {
    apiFetch(`/op/facturas?paginated=1&page=${nextPage}&limit=${nextLimit}&q=${encodeURIComponent(query)}`).then((d) => {
      setFacturas(d.items || []);
      setTotal(d.total || 0);
      setPage(d.page || nextPage);
    });
    apiFetch('/core/ciclos').then((d) => {
      setCiclos(d.ciclos || []);
      setResumenCiclos(d.resumen_ciclos || {});
      if (d.ciclos?.length > 0 && !cicloId) setCicloId(String(d.ciclos[0].id));
    });
    apiFetch('/core/barrios').then(setBarrios);
    apiFetch('/op/notificaciones-factura').then(setNotifs);
  };
  useEffect(() => { load('', 1, 50); }, []);

  const cicloResumen = resumenCiclos?.[cicloId] || null;

  async function preliquidar() {
    if (cicloResumen && Number(cicloResumen.lecturas_realizadas || 0) === 0) {
      const seguir = confirm(
        `ATENCIÓN: Hay 0 lecturas registradas en el período activo "${cicloResumen.periodo_activo?.nombre || ''}".\n\nSi los recorredores van a facturar en campo con la App Móvil, NO debes preliquidar aquí (la App Móvil solo descarga suscriptores que aún NO tienen factura en el período).\n\n¿Deseas continuar de todas formas y preliquidar en oficina con cargo básico?`
      );
      if (!seguir) return;
    }
    setBusyAction('preliquidar');
    try {
      const r = await apiFetch('/op/facturas/preliquidar', {
        method: 'POST',
        body: { ciclo_id: Number(cicloId) },
        silentToast: true,
        silentErrorToast: true,
      });
      if (r.creadas === 0 && r.omitidas > 0) {
        notify.warning(
          'Facturación ya ejecutada',
          `Las ${r.omitidas} suscripciones activas de este período ya tenían factura generada. No se crearon duplicados.`
        );
      } else if (r.creadas === 0 && r.omitidas === 0) {
        notify.info('Sin suscripciones pendientes', 'No hay suscripciones activas disponibles para facturar en este ciclo.');
      } else {
        notify.success(
          'Preliquidación completada',
          `${r.creadas} borrador(es) creado(s)${r.omitidas > 0 ? ` • ${r.omitidas} ya facturadas omitidas` : ''}.`
        );
      }
      load();
    } catch (err) {
      notify.error('No se pudo preliquidar', err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function reversarFacturacionPeriodo() {
    if (Number(cicloResumen?.facturas_vigentes || 0) === 0) {
      notify.warning(
        'Período ya limpio / sin facturas',
        'No hay facturas vigentes por reversar; la ruta ya se encuentra disponible para descargar en la App Móvil.'
      );
      return;
    }
    const perNombre = cicloResumen?.periodo_activo?.nombre || 'período activo';
    const motivo = prompt(
      `¿Reversar las facturas SIN pago emitidas/borradores del "${perNombre}"?\nEsto liberará las lecturas y permitirá que la App Móvil descargue todas las suscripciones pendientes o corregir lecturas.\n\nEscribe el motivo para auditoría:`,
      'Reversión para tomar lecturas y facturar en sitio desde la App Móvil'
    );
    if (!motivo) return;
    setBusyAction('reversar');
    try {
      const r = await apiFetch('/op/facturas/reversar-periodo', {
        method: 'POST',
        body: { ciclo_id: Number(cicloId), motivo },
        silentToast: true,
        silentErrorToast: true,
      });
      notify.success(
        'Facturación reversada — Ruta lista para App Móvil',
        `Período "${r.periodo?.nombre}": ${r.facturas_reversadas} factura(s) reversadas • ${r.lecturas_liberadas} lectura(s) habilitadas para App Móvil.${
          r.omitidas_con_pago > 0 ? ` Conservadas por pago/nota: ${r.omitidas_con_pago}.` : ''
        }`
      );
      load();
    } catch (err) {
      notify.error('No se pudo reversar el período', err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function aprobar() {
    setBusyAction('aprobar');
    try {
      const r = await apiFetch('/op/facturas/aprobar-borradores', {
        method: 'POST',
        body: { ciclo_id: Number(cicloId) },
        silentToast: true,
        silentErrorToast: true,
      });
      if (r.aprobadas === 0) {
        notify.warning('Facturas ya aprobadas', 'No quedan borradores pendientes por emitir en este ciclo.');
      } else {
        notify.success('Facturas emitidas en firme', `${r.aprobadas} factura(s) aprobada(s) y lista(s) para recaudo.`);
      }
      load();
    } catch (err) {
      notify.error('Error al aprobar borradores', err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function descartar() {
    if (!confirm('¿Descartar todos los borradores pendientes?')) return;
    setBusyAction('descartar');
    try {
      const r = await apiFetch('/op/facturas/descartar-borradores', {
        method: 'POST',
        body: { ciclo_id: Number(cicloId) },
        silentToast: true,
        silentErrorToast: true,
      });
      if (r.descartadas === 0) {
        notify.warning('Sin borradores activos', 'Los borradores de este ciclo ya habían sido descartados o aprobados.');
      } else {
        notify.success('Borradores descartados', `Se eliminaron ${r.descartadas} borrador(es) pendiente(s).`);
      }
      load();
    } catch (err) {
      notify.error('Error al descartar borradores', err.message);
    } finally {
      setBusyAction('');
    }
  }

  async function ejecutarReliquidacion(e) {
    e.preventDefault();
    try {
      const r = await apiFetch(`/op/facturas/${reliquidarModal.id}/anular-reliquidar`, {
        method: 'POST',
        body: relForm,
        silentToast: true,
        silentErrorToast: true,
      });
      notify.success(
        r.nueva_factura ? `Factura reliquidada como #${r.nueva_factura.numero_factura}` : 'Factura anulada',
        r.nueva_factura
          ? 'La factura anterior fue anulada y se generó la nueva versión corregida.'
          : 'La lectura quedó liberada para volver a facturar en oficina o App Móvil.'
      );
      setReliquidarModal(null);
      load();
    } catch (err) {
      notify.error('No se pudo reliquidar la factura', err.message);
    }
  }

  async function quitarMultaYReliquidar(f) {
    const motivo = prompt(`¿Motivo para exonerar multas y regenerar Factura #${f.numero_factura}?`, 'Cliente pagó oportunamente y no reportó a tiempo');
    if (!motivo) return;
    try {
      const r = await apiFetch(`/op/facturas/${f.id}/quitar-multa-reliquidar`, {
        method: 'POST',
        body: { motivo },
        silentToast: true,
        silentErrorToast: true,
      });
      notify.success(
        `Multas exoneradas — Factura #${r.nueva_factura.numero_factura}`,
        `Nuevo valor sin sanción: ${fmtMoney(r.nueva_factura.valor_actual)}.`
      );
      load();
    } catch (err) {
      notify.error('No se pudo exonerar multa', err.message);
    }
  }

  async function crearNotif(e) {
    e.preventDefault();
    try {
      await apiFetch('/op/notificaciones-factura', { method: 'POST', body: notifForm, silentToast: true });
      notify.success('Notificación programada', 'El mensaje aparecerá impreso en las próximas facturas del alcance seleccionado.');
      setNotifForm({ alcance: 'TODOS', barrio_id: '', ciclo_id: '', mensaje: '' });
      load();
    } catch (err) {
      notify.error('No se pudo guardar notificación', err.message);
    }
  }

  const token = getToken();
  const borradores = facturas.filter((f) => f.estado === 'BORRADOR').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Facturación del Servicio</h2>
          <p className="text-sm text-slate-500">Liquida por ciclo, aprueba borradores, imprime PDF/Tirilla o anula y reliquida facturas erróneas.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setTab('FACTURAS')} className={tab === 'FACTURAS' ? 'btn-primary' : 'btn-secondary'}>
            <Smartphone className="w-4 h-4" /> Facturas y App Móvil
          </button>
          <button
            onClick={() => setTab('CONTINGENCIA')}
            className={tab === 'CONTINGENCIA' ? 'btn-primary bg-amber-600 hover:bg-amber-700' : 'btn-secondary text-amber-800 border-amber-200 bg-amber-50/70 hover:bg-amber-100'}
            title="Opción excepcional para preliquidar manualmente desde oficina cuando no se use la App Móvil"
          >
            <AlertTriangle className="w-4 h-4" /> Contingencia Oficina
            {borradores > 0 && (
              <span className="ml-1 px-1.5 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">{borradores}</span>
            )}
          </button>
          <button onClick={() => setTab('NOTIFICACIONES')} className={tab === 'NOTIFICACIONES' ? 'btn-primary' : 'btn-secondary'}>
            <Bell className="w-4 h-4" /> Notificaciones en Facturas
          </button>
        </div>
      </div>

      {tab === 'FACTURAS' ? (
        <>
          {/* Panel Principal: Facturación en Sitio con App Móvil */}
          <div className="card bg-sky-50/70 border-sky-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="label">Ciclo Activo</label>
                  <select className="input" value={cicloId} onChange={(e) => setCicloId(e.target.value)}>
                    {ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </div>
                <div className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
                  <Smartphone className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>Flujo principal: <b>Facturación en sitio desde App Móvil Android</b></span>
                </div>
                {isAdmin && Number(cicloResumen?.facturas_vigentes || 0) > 0 && (
                  <button
                    type="button"
                    onClick={reversarFacturacionPeriodo}
                    className="btn-secondary text-amber-800 bg-amber-50 border-amber-300 hover:bg-amber-100"
                    title="Elimina facturas sin pago del período activo para volver a facturar en App Móvil o corregir lecturas"
                  >
                    <Undo2 className="w-4 h-4" /> Reversar Facturación del Período
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowGuia((v) => !v)}
                className="btn-secondary text-xs"
              >
                {showGuia ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                Paso a paso: Cierre, Liquidación y Facturación
              </button>
            </div>

            {cicloResumen?.periodo_activo && (
              <div className="text-xs text-slate-700 bg-white/85 border border-sky-200 rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Período activo: <b>{cicloResumen.periodo_activo.nombre}</b> • Lecturas tomadas: <b>{cicloResumen.lecturas_realizadas || 0}/{cicloResumen.lecturas_totales || 0}</b> • Facturas vigentes: <b>{cicloResumen.facturas_vigentes || 0}</b>
                </span>
                <span className="inline-flex items-center gap-1 font-bold text-sky-800">
                  <Smartphone className="w-3.5 h-3.5" /> Pendientes para App Móvil: {cicloResumen.pendientes_app_movil || 0} de {cicloResumen.suscripciones_activas || 0}
                </span>
              </div>
            )}

            {(showGuia || Number(cicloResumen?.facturas_vigentes || 0) === 0) && (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2.5 pt-1">
                {[
                  { n: '1', t: 'Cerrar Período Anterior', d: 'En Configuración > Ciclos, Períodos y Cierres pulsa "Cerrar Lecturas" y luego "Cerrar Período Manualmente" para activar el nuevo período.' },
                  { n: '2', t: 'Descargar Ruta en App', d: 'En la App Móvil Android inicia sesión o pulsa "Actualizar" para bajar suscriptores, lecturas anteriores, saldos y tarifas vigentes.' },
                  { n: '3', t: 'Facturar e Imprimir en Sitio', d: 'Digita la lectura actual, verifica el Detalle de Factura, captura GPS e imprime la tirilla térmica con QR.' },
                  { n: '4', t: 'Sincronización y Reversión', d: 'Al recuperar señal la App sube automáticamente las facturas. Si hubo algún error, usa "Reversar Facturación" o "Reliquidar".' },
                ].map((st) => (
                  <div key={st.n} className="bg-white rounded-xl border border-sky-200 p-3 text-xs space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="w-5 h-5 rounded-full bg-sky-600 text-white font-extrabold text-[11px] flex items-center justify-center shrink-0">{st.n}</span>
                      <p className="font-bold text-slate-900">{st.t}</p>
                    </div>
                    <p className="text-[11px] text-slate-600 leading-snug">{st.d}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input className="input pl-10" placeholder="Buscar por # factura, #ID suscripción, nombre, apellido, cédula, medidor, código barras o finca..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(q, 1, limit)} />
            </div>
            <button onClick={() => load(q, 1, limit)} className="btn-secondary">Buscar</button>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-800">
              {total.toLocaleString('es-CO')} facturas
            </span>
          </div>

          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-slate-500 uppercase">
                  <th className="py-2.5">Factura</th>
                  <th className="py-2.5">Suscriptor</th>
                  <th className="py-2.5">Período / Cons.</th>
                  <th className="py-2.5">Valor / Saldo</th>
                  <th className="py-2.5">Estado</th>
                  <th className="py-2.5 text-right">PDF y Corrección</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {facturas.map((f) => (
                  <tr key={f.id} className="hover:bg-slate-50">
                    <td className="py-3">
                      <p className="font-extrabold text-slate-900">#{f.numero_factura}</p>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="text-[11px] text-slate-400">Vence: {fmtDate(f.fecha_vencimiento)}</p>
                        <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${f.origen === 'APP_MOVIL' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-600'}`}>
                          {f.origen === 'APP_MOVIL' ? 'App Móvil' : (f.origen || 'Oficina')}
                        </span>
                      </div>
                    </td>
                    <td className="py-3">
                      <p className="font-bold text-slate-800">{f.tercero_nombre}</p>
                      <p className="text-xs text-slate-500">Suscr #{f.codigo_suscripcion} • {f.barrio_nombre || f.direccion}</p>
                    </td>
                    <td className="py-3 text-xs">
                      <p>{f.periodo_nombre}</p>
                      <p className="font-semibold text-sky-700">{f.consumo} m³ ({f.lectura_anterior}→{f.lectura_actual})</p>
                    </td>
                    <td className="py-3">
                      <p className="font-bold text-slate-900">{fmtMoney(f.valor_actual)}</p>
                      <p className={`text-xs font-semibold ${Number(f.saldo) > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>
                        Saldo: {fmtMoney(f.saldo)}
                      </p>
                    </td>
                    <td className="py-3">
                      <span className={`badge ${
                        f.estado === 'PAGADA' ? 'bg-emerald-100 text-emerald-700' :
                        f.estado === 'BORRADOR' ? 'bg-sky-100 text-sky-700' :
                        f.estado === 'ANULADA' ? 'bg-slate-200 text-slate-500' :
                        f.estado === 'VENCIDA' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                      }`}>
                        {f.estado}
                      </span>
                    </td>
                    <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => verDetalleFactura(f)}
                        className="btn-secondary text-xs py-1 px-2"
                        title="Ver detalle completo de conceptos facturados"
                      >
                        <Eye className="w-3.5 h-3.5" /> Detalle
                      </button>
                      <a href={`/api/op/facturas/${f.id}/pdf?formato=CARTA&token=${token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs py-1 px-2">
                        <FileDown className="w-3.5 h-3.5" /> Carta
                      </a>
                      <a href={`/api/op/facturas/${f.id}/pdf?formato=80MM&token=${token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs py-1 px-2">
                        80mm
                      </a>
                      {isAdmin && f.estado !== 'ANULADA' && Number(f.valor_pagado) === 0 && (
                        <>
                          <button
                            onClick={() => quitarMultaYReliquidar(f)}
                            className="btn-secondary text-xs py-1 px-2"
                            title="Exonerar multa y regenerar factura para aplicar pago"
                          >
                            <ShieldOff className="w-3.5 h-3.5" /> Quitar Multa
                          </button>
                          <button
                            onClick={() => {
                              setReliquidarModal(f);
                              setRelForm({ reliquidar: true, nueva_lectura_anterior: f.lectura_anterior, nueva_lectura_actual: f.lectura_actual });
                            }}
                            className="btn-danger text-xs py-1 px-2"
                            title="Anular y Reliquidar"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Reliquidar
                          </button>
                        </>
                      )}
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
        </>
      ) : tab === 'CONTINGENCIA' ? (
        <div className="space-y-5">
          <div className="card bg-amber-50 border-amber-300 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-amber-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-sm text-amber-950">
                <h3 className="font-bold text-base">Preliquidación de Contingencia en Oficina (Solo Excepción)</h3>
                <p className="text-xs text-amber-900 leading-relaxed">
                  El flujo normal del acueducto es tomar lecturas y emitir facturas en sitio desde la <b>App Móvil Android</b>.
                  Usa esta pantalla únicamente ante fallas de dispositivos en campo o si necesitas generar facturas masivas desde oficina.
                  <b> Importante:</b> si preliquidas aquí antes del recorrido, esos suscriptores dejarán de aparecer como pendientes en la App Móvil hasta que uses "Reversar Facturación del Período".
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-end justify-between gap-4 pt-2 border-t border-amber-200">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="label">Ciclo a Preliquidar</label>
                  <select className="input" value={cicloId} onChange={(e) => setCicloId(e.target.value)}>
                    {ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                  </select>
                </div>
                <button onClick={preliquidar} disabled={Boolean(busyAction)} className="btn-primary">
                  <Play className="w-4 h-4" /> {busyAction === 'preliquidar' ? 'Preliquidando...' : 'Preliquidar Período Activo'}
                </button>
                {isAdmin && Number(cicloResumen?.facturas_vigentes || 0) > 0 && (
                  <button
                    type="button"
                    disabled={Boolean(busyAction)}
                    onClick={reversarFacturacionPeriodo}
                    className="btn-secondary text-amber-800 bg-white border-amber-300 hover:bg-amber-100"
                  >
                    <Undo2 className="w-4 h-4" /> {busyAction === 'reversar' ? 'Reversando...' : 'Reversar Facturación del Período'}
                  </button>
                )}
              </div>
              {borradores > 0 && (
                <div className="flex gap-2">
                  <button onClick={aprobar} disabled={Boolean(busyAction)} className="btn-success">
                    <CheckCircle2 className="w-4 h-4" /> {busyAction === 'aprobar' ? 'Aprobando...' : `Aprobar Resultados (${borradores})`}
                  </button>
                  <button onClick={descartar} disabled={Boolean(busyAction)} className="btn-danger">
                    <Trash2 className="w-4 h-4" /> {busyAction === 'descartar' ? 'Descartando...' : 'Descartar Borradores'}
                  </button>
                </div>
              )}
            </div>

            {cicloResumen?.periodo_activo && (
              <div className="text-xs text-slate-700 bg-white border border-amber-200 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span>
                  Período activo: <b>{cicloResumen.periodo_activo.nombre}</b> • Lecturas tomadas: <b>{cicloResumen.lecturas_realizadas || 0}/{cicloResumen.lecturas_totales || 0}</b> • Facturas vigentes: <b>{cicloResumen.facturas_vigentes || 0}</b>
                </span>
                <span className="font-bold text-sky-800">
                  Pendientes App Móvil: {cicloResumen.pendientes_app_movil || 0} de {cicloResumen.suscripciones_activas || 0}
                </span>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form onSubmit={crearNotif} className="card space-y-4">
            <h3 className="font-bold text-slate-900">Programar Mensaje Impreso en Facturas</h3>
            <div>
              <label className="label">Alcance</label>
              <select className="input" value={notifForm.alcance} onChange={(e) => setNotifForm({ ...notifForm, alcance: e.target.value })}>
                <option value="TODOS">Todos los suscriptores</option>
                <option value="CICLO">Ciclo de facturación específico</option>
                <option value="SECTOR">Sector / Vereda específico</option>
              </select>
            </div>
            {notifForm.alcance === 'CICLO' && (
              <div>
                <label className="label">Ciclo</label>
                <select className="input" required value={notifForm.ciclo_id || ''} onChange={(e) => setNotifForm({ ...notifForm, ciclo_id: e.target.value })}>
                  <option value="">Seleccione...</option>
                  {ciclos.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </div>
            )}
            {notifForm.alcance === 'SECTOR' && (
              <div>
                <label className="label">Sector / Vereda</label>
                <select className="input" required value={notifForm.barrio_id} onChange={(e) => setNotifForm({ ...notifForm, barrio_id: e.target.value })}>
                  <option value="">Seleccione...</option>
                  {barrios.map((b) => <option key={b.id} value={b.id}>{b.nombre}</option>)}
                </select>
              </div>
            )}
            <div>
              <label className="label">Mensaje *</label>
              <textarea className="input" rows={4} required value={notifForm.mensaje} onChange={(e) => setNotifForm({ ...notifForm, mensaje: e.target.value })} placeholder="Ej. Próxima asamblea general el 24 de enero..." />
            </div>
            <button type="submit" className="btn-primary">Guardar Notificación</button>
          </form>

          <div className="card space-y-3">
            <h3 className="font-bold text-slate-900">Notificaciones Activas</h3>
            {notifs.map((n) => (
              <div key={n.id} className="p-3 rounded-xl bg-slate-50 border text-sm">
                <span className="badge bg-sky-100 text-sky-700 mb-1">{n.alcance} {n.barrio_nombre ? `(${n.barrio_nombre})` : ''}</span>
                <p className="text-slate-700">{n.mensaje}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Modal Anular y Reliquidar */}
      {reliquidarModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={ejecutarReliquidacion} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg text-slate-900">Corregir y Reliquidar Factura #{reliquidarModal.numero_factura}</h3>
            <p className="text-xs text-slate-500">Anula la factura actual (ej. error de lectura en sitio), ajusta la lectura y genera una nueva o la deja libre para descargar en la app móvil.</p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Lectura Anterior</label>
                <input className="input" type="number" value={relForm.nueva_lectura_anterior} onChange={(e) => setRelForm({ ...relForm, nueva_lectura_anterior: e.target.value })} />
              </div>
              <div>
                <label className="label">Lectura Actual</label>
                <input className="input" type="number" value={relForm.nueva_lectura_actual} onChange={(e) => setRelForm({ ...relForm, nueva_lectura_actual: e.target.value })} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={relForm.reliquidar} onChange={(e) => setRelForm({ ...relForm, reliquidar: e.target.checked })} />
              <span>Generar inmediatamente la nueva factura corregida</span>
            </label>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setReliquidarModal(null)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-danger">Confirmar Anulación</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Ver Detalle de Factura */}
      {detalleModal && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-lg text-slate-900">
                  Detalle de Factura #{detalleModal.factura?.numero_factura}
                </h3>
                <p className="text-xs text-slate-500">
                  Suscr #{detalleModal.factura?.codigo_suscripcion} • {detalleModal.factura?.tercero_nombre} • Origen:{' '}
                  <b>{detalleModal.factura?.origen === 'APP_MOVIL' ? 'App Móvil' : detalleModal.factura?.origen}</b>
                </p>
              </div>
              <button type="button" onClick={() => setDetalleModal(null)} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 border rounded-xl p-3 text-xs">
              <div>
                <p className="text-[10px] text-slate-500 uppercase">Lect. Anterior</p>
                <p className="font-bold text-slate-800">{detalleModal.factura?.lectura_anterior}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500 uppercase">Lect. Actual</p>
                <p className="font-bold text-slate-800">{detalleModal.factura?.lectura_actual}</p>
              </div>
              <div>
                <p className="text-[10px] text-slate-500 uppercase">Consumo</p>
                <p className="font-bold text-sky-700">{detalleModal.factura?.consumo} m³</p>
              </div>
            </div>

            <div className="border rounded-xl overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 text-slate-600 uppercase">
                  <tr>
                    <th className="py-2 px-3 text-left">Concepto</th>
                    <th className="py-2 px-2 text-center">Cant.</th>
                    <th className="py-2 px-2 text-right">Vlr. Unit</th>
                    <th className="py-2 px-3 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detalleLoading ? (
                    <tr><td colSpan={4} className="py-6 text-center text-slate-400">Cargando conceptos...</td></tr>
                  ) : (detalleModal.detalles || []).length === 0 ? (
                    <tr><td colSpan={4} className="py-6 text-center text-slate-400">Sin conceptos detallados registrados.</td></tr>
                  ) : (
                    detalleModal.detalles.map((d) => (
                      <tr key={d.id}>
                        <td className="py-2 px-3 font-medium text-slate-800">{d.descripcion}</td>
                        <td className="py-2 px-2 text-center text-slate-600">{Number(d.cantidad)}</td>
                        <td className="py-2 px-2 text-right text-slate-600">{fmtMoney(d.valor_unitario)}</td>
                        <td className="py-2 px-3 text-right font-bold text-slate-900">{fmtMoney(d.valor_actual)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="bg-sky-50 border border-sky-200 rounded-xl p-3 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-600">Valor Período</span>
                <span className="font-semibold">{fmtMoney(detalleModal.factura?.valor_actual)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-600">Saldo Anterior</span>
                <span className="font-semibold">{fmtMoney(detalleModal.factura?.saldo_anterior || 0)}</span>
              </div>
              <div className="flex justify-between text-sm font-extrabold text-sky-900 pt-1 border-t border-sky-200">
                <span>TOTAL A PAGAR</span>
                <span>{fmtMoney(Number(detalleModal.factura?.valor_actual || 0) + Number(detalleModal.factura?.saldo_anterior || 0))}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <a href={`/api/op/facturas/${detalleModal.factura?.id}/pdf?formato=CARTA&token=${token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs">
                <FileDown className="w-3.5 h-3.5" /> PDF Carta
              </a>
              <a href={`/api/op/facturas/${detalleModal.factura?.id}/pdf?formato=80MM&token=${token}`} target="_blank" rel="noreferrer" className="btn-secondary text-xs">
                PDF 80mm
              </a>
              <button type="button" onClick={() => setDetalleModal(null)} className="btn-primary text-xs">Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
