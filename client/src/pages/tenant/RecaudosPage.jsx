import React, { useEffect, useState, useRef } from 'react';
import { Upload, FileSpreadsheet, CheckCircle2, XCircle, Ban, Search, Download } from 'lucide-react';
import { apiFetch, apiDownload, fmtMoney, fmtDate } from '../../api/client';
import { useToast } from '../../context/ToastContext';
import SearchableSelect from '../../components/SearchableSelect';
import PaginationBar from '../../components/PaginationBar';

export default function RecaudosPage() {
  const { notify } = useToast();
  const [tab, setTab] = useState('CAJA');
  const [recaudos, setRecaudos] = useState([]);
  const [totalRecaudos, setTotalRecaudos] = useState(0);
  const [pageRecaudos, setPageRecaudos] = useState(1);
  const [limitRecaudos, setLimitRecaudos] = useState(50);
  const [comprobantes, setComprobantes] = useState([]);
  const [qRecaudos, setQRecaudos] = useState('');
  const [selectedFac, setSelectedFac] = useState(null);
  const [caja, setCaja] = useState({ valor_pagado: '', valor_recibido: '', medio_pago: 'EFECTIVO', referencia_pago: '' });
  const [excelFile, setExcelFile] = useState(null);
  const [excelRes, setExcelRes] = useState(null);
  const [busyExcel, setBusyExcel] = useState(false);
  const excelInputRef = useRef(null);

  const load = (q = qRecaudos, nextPage = pageRecaudos, nextLimit = limitRecaudos) => {
    apiFetch(`/op/recaudos?paginated=1&page=${nextPage}&limit=${nextLimit}&q=${encodeURIComponent(q)}`).then((d) => {
      setRecaudos(d.items || []);
      setTotalRecaudos(d.total || 0);
      setPageRecaudos(d.page || nextPage);
    });
    apiFetch('/op/comprobantes-portal').then(setComprobantes);
  };
  useEffect(() => { load('', 1, 50); }, []);

  async function registrarPago(e) {
    e.preventDefault();
    if (!selectedFac) {
      notify.warning('Falta factura', 'Seleccione una factura pendiente usando el buscador.');
      return;
    }
    try {
      const r = await apiFetch('/op/recaudos', {
        method: 'POST',
        body: {
          factura_id: selectedFac.id,
          valor_pagado: Number(caja.valor_pagado || selectedFac.saldo),
          valor_recibido: Number(caja.valor_recibido || caja.valor_pagado || selectedFac.saldo),
          medio_pago: caja.medio_pago,
          referencia_pago: caja.referencia_pago,
        },
        silentToast: true,
      });
      notify.success(
        `¡Recaudo #${r.numero_recibo} registrado!`,
        `Valor aplicado: ${fmtMoney(r.valor_pagado)}${Number(r.valor_cambio) > 0 ? ` • Cambio: ${fmtMoney(r.valor_cambio)}` : ''}`
      );
      setSelectedFac(null);
      setCaja({ valor_pagado: '', valor_recibido: '', medio_pago: 'EFECTIVO', referencia_pago: '' });
      load();
    } catch (err) {
      notify.error('No se pudo registrar pago', err.message);
    }
  }

  async function anular(id) {
    const motivo = prompt('Motivo de anulación del recaudo:', 'Error en registro de caja');
    if (!motivo) return;
    await apiFetch(`/op/recaudos/${id}/anular`, { method: 'POST', body: { motivo_anulacion: motivo } });
    load();
  }

  async function subirExcel(e) {
    e.preventDefault();
    if (!excelFile || busyExcel) return;
    setBusyExcel(true);
    const fd = new FormData();
    fd.append('archivo', excelFile);
    try {
      const r = await apiFetch('/op/recaudos/cargar-excel', { method: 'POST', body: fd, silentToast: true, silentErrorToast: true });
      setExcelRes(r);
      setExcelFile(null);
      if (excelInputRef.current) excelInputRef.current.value = '';
      if (r.aplicados > 0) {
        notify.success(
          `Carga bancaria completada: ${r.aplicados} pago(s) aplicados`,
          `Filas leídas: ${r.total_filas}${r.omitidas_sin_valor ? ` • Omitidas sin valor: ${r.omitidas_sin_valor}` : ''}${r.errores?.length ? ` • Errores: ${r.errores.length}` : ''}`
        );
      } else if (r.errores?.length > 0) {
        notify.warning('No se aplicaron pagos', `Se encontraron ${r.errores.length} fila(s) con error o facturas ya pagadas.`);
      } else {
        notify.info('Sin pagos por aplicar', 'El archivo no contenía filas con valor mayor a cero.');
      }
      load();
    } catch (err) {
      notify.error('Error procesando archivo Excel', err.message);
    } finally {
      setBusyExcel(false);
    }
  }

  async function revisarComprobante(id, accion) {
    const obs = accion === 'RECHAZAR' ? prompt('Motivo del rechazo:') : 'Aprobado y aplicado';
    if (accion === 'RECHAZAR' && obs === null) return;
    await apiFetch(`/op/comprobantes-portal/${id}/revisar`, { method: 'POST', body: { accion, observaciones_admin: obs } });
    load();
  }

  const pendientes = comprobantes.filter((c) => c.estado === 'PENDIENTE').length;
  const cambioCalc = selectedFac && caja.valor_recibido
    ? Math.max(0, Number(caja.valor_recibido) - Number(caja.valor_pagado || selectedFac.saldo))
    : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Recaudos, Cartera y Reportes</h2>
          <p className="text-sm text-slate-500">Busca por código de barras, ID suscripción, nombre, cédula o medidor; carga pagos bancarios Excel y valida soportes.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => setTab('CAJA')} className={tab === 'CAJA' ? 'btn-primary' : 'btn-secondary'}>Caja / Historial</button>
          <button onClick={() => setTab('EXCEL')} className={tab === 'EXCEL' ? 'btn-primary' : 'btn-secondary'}>Carga Excel Bancos</button>
          <button onClick={() => setTab('PORTAL')} className={tab === 'PORTAL' ? 'btn-primary' : 'btn-secondary'}>
            Soportes Portal {pendientes > 0 && <span className="ml-1 badge bg-amber-400 text-slate-950">{pendientes}</span>}
          </button>
        </div>
      </div>

      {/* Botones de exportación rápida Excel */}
      <div className="flex flex-wrap gap-2">
        <button onClick={() => apiDownload('/op/reportes/excel/cartera', 'reporte_cartera.xlsx')} className="btn-secondary text-xs">
          <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Excel Cartera / Mora
        </button>
        <button onClick={() => apiDownload('/op/reportes/excel/recaudos', 'reporte_recaudos.xlsx')} className="btn-secondary text-xs">
          <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Excel Recaudos
        </button>
        <button onClick={() => apiDownload('/op/reportes/excel/facturado_vs_recaudado', 'facturado_vs_recaudado.xlsx')} className="btn-secondary text-xs">
          <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Excel Facturado vs Recaudado
        </button>
      </div>

      {tab === 'CAJA' && (
        <div className="space-y-5">
          <form onSubmit={registrarPago} className="card bg-emerald-50/60 border-emerald-200 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <label className="label">Buscar Factura Pendiente (Barras, ID Suscripción, Nombre, Cédula, Medidor) *</label>
                <SearchableSelect
                  endpoint="/op/recaudos/buscar-pendiente"
                  placeholder="Escanee barras o escriba #ID suscr, # factura, nombre, apellido, cédula, medidor o finca..."
                  value={selectedFac?.id || ''}
                  selectedLabel={selectedFac ? `Fac #${selectedFac.numero_factura} • Suscr #${selectedFac.codigo_suscripcion} • ${selectedFac.tercero_nombre} (Saldo ${fmtMoney(selectedFac.saldo)})` : ''}
                  getLabel={(f) => `Fac #${f.numero_factura} • Suscr #${f.codigo_suscripcion} • ${f.tercero_nombre} (Saldo ${fmtMoney(f.saldo)})`}
                  onSelect={(f) => {
                    setSelectedFac(f);
                    setCaja((prev) => ({ ...prev, valor_pagado: f ? String(f.saldo) : '', valor_recibido: '' }));
                  }}
                  renderOption={(f) => (
                    <div className="flex justify-between items-center gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 text-xs truncate">
                          Suscr #{f.codigo_suscripcion} — {f.tercero_nombre}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">
                          Fac #{f.numero_factura} • Doc: {f.tercero_documento} • Med: {f.numero_medidor} • {f.direccion}
                        </p>
                      </div>
                      <span className="font-extrabold text-rose-600 text-xs shrink-0">{fmtMoney(f.saldo)}</span>
                    </div>
                  )}
                  required
                />
              </div>

              <div className="md:col-span-2">
                <label className="label">Medio de Pago</label>
                <select className="input" value={caja.medio_pago} onChange={(e) => setCaja({ ...caja, medio_pago: e.target.value })}>
                  <option value="EFECTIVO">Efectivo</option>
                  <option value="CONSIGNACION_BANCO">Consignación</option>
                  <option value="TRANSFERENCIA">Transferencia / Nequi</option>
                  <option value="PAGO_ELECTRONICO">Pago Electrónico</option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="label">Valor a Pagar</label>
                <input className="input font-bold" type="number" value={caja.valor_pagado} onChange={(e) => setCaja({ ...caja, valor_pagado: e.target.value })} placeholder="Saldo total" />
              </div>

              <div className="md:col-span-2">
                <label className="label">Recibido (Cambio)</label>
                <input className="input" type="number" value={caja.valor_recibido} onChange={(e) => setCaja({ ...caja, valor_recibido: e.target.value })} placeholder="Opcional" />
              </div>

              <div className="md:col-span-1">
                <button type="submit" className="btn-success w-full">Pagar</button>
              </div>
            </div>

            {selectedFac && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs bg-white/90 px-3.5 py-2.5 rounded-xl border border-emerald-200">
                <span>
                  <b>{selectedFac.tercero_nombre}</b> (Suscr #{selectedFac.codigo_suscripcion} • {selectedFac.direccion} • {selectedFac.periodo_nombre})
                </span>
                <div className="flex gap-4">
                  <span>Saldo Factura: <b className="text-rose-600">{fmtMoney(selectedFac.saldo)}</b></span>
                  {cambioCalc > 0 && <span>Cambio a devolver: <b className="text-emerald-700">{fmtMoney(cambioCalc)}</b></span>}
                </div>
              </div>
            )}
          </form>

          {/* Buscador del historial de recaudos */}
          <div className="card flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
              <input
                className="input pl-10"
                placeholder="Buscar recaudos por #ID suscripción, # recibo, # factura, medidor, nombre, apellido, cédula, referencia o finca..."
                value={qRecaudos}
                onChange={(e) => setQRecaudos(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && load(qRecaudos, 1, limitRecaudos)}
              />
            </div>
            <button onClick={() => load(qRecaudos, 1, limitRecaudos)} className="btn-secondary">Buscar</button>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800">
              {totalRecaudos.toLocaleString('es-CO')} recaudos
            </span>
          </div>

          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-slate-500 uppercase">
                  <th className="py-2.5">Recibo</th>
                  <th className="py-2.5">Fecha</th>
                  <th className="py-2.5">Suscriptor / Factura</th>
                  <th className="py-2.5">Medio</th>
                  <th className="py-2.5">Valor</th>
                  <th className="py-2.5">Estado</th>
                  <th className="py-2.5 text-right">Anular</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {recaudos.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="py-3 font-bold text-slate-900">#{r.numero_recibo}</td>
                    <td className="py-3 text-xs">{fmtDate(r.fecha_pago)}</td>
                    <td className="py-3">
                      <p className="font-bold text-slate-800">{r.tercero_nombre}</p>
                      <p className="text-xs text-slate-500">Suscr #{r.codigo_suscripcion} • Fac #{r.numero_factura} • Doc: {r.documento}</p>
                    </td>
                    <td className="py-3 text-xs">{r.medio_pago}</td>
                    <td className="py-3 font-bold text-emerald-700">{fmtMoney(r.valor_pagado)}</td>
                    <td className="py-3">
                      <span className={`badge ${r.estado === 'ACTIVO' ? 'bg-emerald-100 text-emerald-700' : 'bg-rose-100 text-rose-700'}`}>
                        {r.estado}
                      </span>
                    </td>
                    <td className="py-3 text-right">
                      {r.estado === 'ACTIVO' && (
                        <button onClick={() => anular(r.id)} className="btn-danger text-xs py-1 px-2">
                          <Ban className="w-3.5 h-3.5" /> Anular
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <PaginationBar
              page={pageRecaudos}
              limit={limitRecaudos}
              total={totalRecaudos}
              onPageChange={(p) => load(qRecaudos, p, limitRecaudos)}
              onLimitChange={(lim) => { setLimitRecaudos(lim); load(qRecaudos, 1, lim); }}
            />
          </div>
        </div>
      )}

      {tab === 'EXCEL' && (
        <div className="space-y-4 max-w-2xl">
          {/* Bloque Descarga de Plantillas */}
          <div className="card bg-sky-50/70 border-sky-200 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-bold text-base text-slate-900">1. Descargar Plantilla Excel para Pagos en Banco</h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  Descarga la plantilla oficial para que sea diligenciada con las consignaciones o transferencias bancarias y luego súbela abajo.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={() => apiDownload('/op/recaudos/plantilla-excel', 'plantilla_pagos_banco.xlsx')}
                className="btn-primary text-xs"
              >
                <Download className="w-4 h-4" /> Descargar Plantilla Excel (En Blanco)
              </button>
              <button
                type="button"
                onClick={() => apiDownload('/op/recaudos/plantilla-excel?con_pendientes=1', 'plantilla_pagos_pendientes.xlsx')}
                className="btn-secondary text-xs border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                title="Genera el Excel precargado con las facturas que tienen saldo pendiente para que solo digites el valor de quienes pagaron"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" /> Descargar con Cartera Pendiente
              </button>
            </div>
            <div className="bg-white/85 rounded-xl border border-sky-200 p-3 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-slate-900">Columnas de la plantilla (<code className="text-sky-700">Pagos_Banco</code>):</p>
              <p>
                • <b>Obligatorias:</b> <code>numero_factura</code> (o <code>codigo_suscripcion</code>) y <code>valor</code> (sin símbolos o en pesos COP).
              </p>
              <p>
                • <b>Opcionales:</b> <code>fecha_pago</code> (<code>YYYY-MM-DD</code> o <code>DD/MM/YYYY</code>), <code>banco</code>, <code>referencia</code> y <code>observaciones</code>.
              </p>
              <p className="text-[11px] text-slate-500">
                La hoja <b>Instrucciones</b> dentro del mismo Excel incluye ejemplos de diligenciamiento. Si usas la plantilla con cartera pendiente, digita el monto solo en los usuarios que pagaron y deja vacío el valor de los demás.
              </p>
            </div>
          </div>

          {/* Formulario Carga Masiva */}
          <form onSubmit={subirExcel} className="card space-y-4">
            <h3 className="font-bold text-base text-slate-900">2. Subir Plantilla Diligenciada (Excel / CSV)</h3>
            <input
              ref={excelInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={(e) => setExcelFile(e.target.files[0])}
              required
              className="text-sm block w-full"
            />
            <button type="submit" disabled={busyExcel || !excelFile} className="btn-primary">
              <Upload className="w-4 h-4" /> {busyExcel ? 'Procesando Pagos...' : 'Procesar y Aplicar Pagos'}
            </button>
            {excelRes && (
              <div className="p-4 rounded-xl bg-slate-50 border text-sm space-y-1.5">
                <p><b>Filas leídas:</b> {excelRes.total_filas}</p>
                <p className="text-emerald-700"><b>Pagos aplicados:</b> {excelRes.aplicados}</p>
                {Number(excelRes.omitidas_sin_valor || 0) > 0 && (
                  <p className="text-slate-600"><b>Filas omitidas sin valor:</b> {excelRes.omitidas_sin_valor}</p>
                )}
                {excelRes.errores?.length > 0 && (
                  <div className="text-rose-700 text-xs pt-1 space-y-0.5">
                    <p className="font-bold">Observaciones / Errores ({excelRes.errores.length}):</p>
                    <ul className="list-disc pl-5 space-y-0.5 max-h-40 overflow-y-auto">
                      {excelRes.errores.map((er, idx) => (
                        <li key={idx}>Fila {er.fila}: {er.error}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {tab === 'PORTAL' && (
        <div className="card overflow-x-auto">
          <h3 className="font-bold text-slate-900 mb-3">Comprobantes de Consignación Enviados por Suscriptores</h3>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-slate-500 uppercase">
                <th className="py-2">Suscriptor</th>
                <th className="py-2">Factura</th>
                <th className="py-2">Banco / Ref</th>
                <th className="py-2">Valor</th>
                <th className="py-2">Soporte</th>
                <th className="py-2">Estado</th>
                <th className="py-2 text-right">Validar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comprobantes.length === 0 ? (
                <tr><td colSpan={7} className="py-6 text-center text-slate-400">No hay comprobantes reportados desde el portal.</td></tr>
              ) : comprobantes.map((c) => (
                <tr key={c.id}>
                  <td className="py-3 font-bold">{c.tercero_nombre} (#{c.codigo_suscripcion})</td>
                  <td className="py-3">#{c.numero_factura || '-'}</td>
                  <td className="py-3 text-xs">{c.banco} • Ref: {c.referencia}</td>
                  <td className="py-3 font-bold">{fmtMoney(c.valor_reportado)}</td>
                  <td className="py-3">
                    {c.archivo_url ? <a href={c.archivo_url} target="_blank" rel="noreferrer" className="text-sky-600 underline text-xs">Ver adjunto</a> : '-'}
                  </td>
                  <td className="py-3"><span className="badge bg-slate-100">{c.estado}</span></td>
                  <td className="py-3 text-right space-x-1.5">
                    {c.estado === 'PENDIENTE' && (
                      <>
                        <button onClick={() => revisarComprobante(c.id, 'APROBAR')} className="btn-success text-xs py-1 px-2">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Aprobar
                        </button>
                        <button onClick={() => revisarComprobante(c.id, 'RECHAZAR')} className="btn-danger text-xs py-1 px-2">
                          <XCircle className="w-3.5 h-3.5" /> Rechazar
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
