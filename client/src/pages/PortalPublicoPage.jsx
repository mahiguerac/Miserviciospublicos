import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Droplets, Search, FileDown, Upload, CreditCard, CheckCircle2, ArrowLeft } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../api/client';

export default function PortalPublicoPage() {
  const [acueductos, setAcueductos] = useState([]);
  const [tenantId, setTenantId] = useState('');
  const [documento, setDocumento] = useState('');
  const [codigoSuscripcion, setCodigoSuscripcion] = useState('');
  const [resultado, setResultado] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // Estado formulario soporte de pago
  const [soporteModal, setSoporteModal] = useState(null);
  const [banco, setBanco] = useState('Bancolombia');
  const [referencia, setReferencia] = useState('');
  const [valorReportado, setValorReportado] = useState('');
  const [archivo, setArchivo] = useState(null);
  const [soporteOk, setSoporteOk] = useState('');

  useEffect(() => {
    apiFetch('/portal/acueductos').then((rows) => {
      setAcueductos(rows);
      if (rows.length > 0) setTenantId(String(rows[0].id));
    });
  }, []);

  async function consultar(e) {
    e.preventDefault();
    setError('');
    setSoporteOk('');
    setLoading(true);
    try {
      const data = await apiFetch('/portal/consultar', {
        method: 'POST',
        body: { tenant_id: Number(tenantId), documento, codigo_suscripcion: Number(codigoSuscripcion) },
      });
      setResultado(data);
    } catch (err) {
      setResultado(null);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function enviarSoporte(e) {
    e.preventDefault();
    const fd = new FormData();
    fd.append('tenant_id', String(resultado.tenant.id));
    fd.append('suscripcion_id', String(resultado.suscripcion.id));
    if (soporteModal?.id) fd.append('factura_id', String(soporteModal.id));
    fd.append('banco', banco);
    fd.append('referencia', referencia);
    fd.append('valor_reportado', valorReportado);
    if (archivo) fd.append('archivo', archivo);

    try {
      await apiFetch('/portal/comprobante', { method: 'POST', body: fd });
      setSoporteModal(null);
      setSoporteOk('¡Soporte enviado! El administrador del acueducto lo revisará y aplicará el pago a tu factura.');
      setReferencia('');
      setArchivo(null);
    } catch (err) {
      alert(err.message);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="bg-gradient-to-r from-sky-700 to-blue-800 text-white">
        <div className="max-w-5xl mx-auto px-4 py-6 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center">
              <Droplets className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl font-bold">Portal de Suscriptores</h1>
              <p className="text-xs text-sky-100">Consulta tu factura, descarga copia PDF o reporta tu consignación</p>
            </div>
          </div>
          <Link to="/login" className="inline-flex items-center gap-1.5 text-xs font-semibold bg-white/15 hover:bg-white/25 px-3 py-2 rounded-xl">
            <ArrowLeft className="w-3.5 h-3.5" /> Acceso Administrativo
          </Link>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
        <form onSubmit={consultar} className="card grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
          <div className="md:col-span-2">
            <label className="label">Acueducto / Empresa</label>
            <select className="input" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required>
              {acueductos.map((a) => (
                <option key={a.id} value={a.id}>{a.nombre} ({a.municipio})</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Documento Identidad</label>
            <input className="input" required value={documento} onChange={(e) => setDocumento(e.target.value)} placeholder="Ej. 3266574" />
          </div>
          <div>
            <label className="label">ID Suscripción</label>
            <input className="input" type="number" required value={codigoSuscripcion} onChange={(e) => setCodigoSuscripcion(e.target.value)} placeholder="Ej. 3" />
          </div>
          <div className="md:col-span-4 flex justify-end">
            <button type="submit" disabled={loading} className="btn-primary">
              <Search className="w-4 h-4" /> {loading ? 'Consultando...' : 'Consultar mis Facturas'}
            </button>
          </div>
        </form>

        {error && <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-sm">{error}</div>}
        {soporteOk && (
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5" /> {soporteOk}
          </div>
        )}

        {resultado && (
          <div className="space-y-6">
            <div className="card bg-gradient-to-r from-sky-50 to-white border-sky-200">
              <div className="flex flex-wrap justify-between items-center gap-4">
                <div className="flex items-center gap-3">
                  {resultado.tenant.logo_url && (
                    <img src={resultado.tenant.logo_url} alt="Logo" className="w-14 h-14 object-contain rounded-xl bg-white border p-1" />
                  )}
                  <div>
                    <p className="text-xs font-semibold text-sky-700 uppercase">{resultado.tenant.nombre}</p>
                    <h2 className="text-xl font-bold text-slate-900 mt-0.5">{resultado.suscripcion.tercero_nombre}</h2>
                    <p className="text-sm text-slate-600">
                      Suscripción #{resultado.suscripcion.codigo_suscripcion} • Medidor: {resultado.suscripcion.numero_medidor} • {resultado.suscripcion.direccion}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  {resultado.tenant.qr_habilitado && (
                    <div className="bg-white p-3 rounded-2xl border border-slate-200 text-center shadow-sm">
                      <img
                        src={resultado.tenant.qr_pago_url || `/api/portal/qr/${resultado.tenant.id}`}
                        alt="QR de Pago"
                        className="w-44 h-44 object-contain mx-auto"
                      />
                      <p className="text-[11px] font-bold text-sky-800 mt-1.5 max-w-[176px] mx-auto">
                        {resultado.tenant.qr_pago_etiqueta}
                      </p>
                    </div>
                  )}
                  {resultado.tenant.cuentas_bancarias && (
                    <div className="max-w-xs bg-white p-3 rounded-xl border border-slate-200 text-xs text-slate-600 space-y-2">
                      <div>
                        <p className="font-bold text-slate-800 mb-1">Información de Pago:</p>
                        <p>{resultado.tenant.cuentas_bancarias}</p>
                      </div>
                      {!resultado.tenant.pago_electronico_activo && (
                        <button
                          type="button"
                          onClick={() => {
                            const pendiente = resultado.facturas.find((x) => Number(x.saldo) > 0) || resultado.facturas[0];
                            setSoporteModal(pendiente || { id: null, numero_factura: 'Abono' });
                            setValorReportado(pendiente ? String(pendiente.saldo) : '');
                          }}
                          className="btn-primary w-full text-xs py-1.5"
                        >
                          <Upload className="w-3.5 h-3.5" /> Reportar Pago / Consignación
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="card overflow-x-auto">
              <h3 className="font-bold text-slate-800 mb-4">Historial de Facturas</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500 uppercase">
                    <th className="py-2.5 pr-4">Factura</th>
                    <th className="py-2.5 pr-4">Período</th>
                    <th className="py-2.5 pr-4">Vencimiento</th>
                    <th className="py-2.5 pr-4">Consumo</th>
                    <th className="py-2.5 pr-4">Valor</th>
                    <th className="py-2.5 pr-4">Saldo</th>
                    <th className="py-2.5 pr-4">Estado</th>
                    <th className="py-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {resultado.facturas.map((f) => (
                    <tr key={f.id} className="hover:bg-slate-50">
                      <td className="py-3 pr-4 font-bold text-slate-900">#{f.numero_factura}</td>
                      <td className="py-3 pr-4">{f.periodo_nombre}</td>
                      <td className="py-3 pr-4">{fmtDate(f.fecha_vencimiento)}</td>
                      <td className="py-3 pr-4">{f.consumo} m³</td>
                      <td className="py-3 pr-4 font-medium">{fmtMoney(f.valor_actual)}</td>
                      <td className="py-3 pr-4 font-bold text-rose-700">{fmtMoney(f.saldo)}</td>
                      <td className="py-3 pr-4">
                        <span className={`badge ${f.estado === 'PAGADA' ? 'bg-emerald-100 text-emerald-700' : f.estado === 'VENCIDA' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>
                          {f.estado}
                        </span>
                      </td>
                      <td className="py-3 text-right space-x-2 whitespace-nowrap">
                        <a
                          href={`/api/portal/factura/${f.id}/pdf?documento=${encodeURIComponent(documento)}&codigo_suscripcion=${codigoSuscripcion}`}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-secondary text-xs py-1.5 px-2.5"
                        >
                          <FileDown className="w-3.5 h-3.5" /> PDF
                        </a>
                        {Number(f.saldo) > 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setSoporteModal(f);
                                setValorReportado(String(f.saldo));
                              }}
                              className="btn-primary text-xs py-1.5 px-2.5"
                            >
                              <Upload className="w-3.5 h-3.5" /> Subir Soporte
                            </button>
                            {resultado.tenant.pago_electronico_activo && resultado.tenant.pasarela_url && (
                              <a
                                href={resultado.tenant.pasarela_url}
                                target="_blank"
                                rel="noreferrer"
                                className="btn-success text-xs py-1.5 px-2.5"
                              >
                                <CreditCard className="w-3.5 h-3.5" /> Pagar en Línea
                              </a>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Modal subir soporte de pago */}
        {soporteModal && (
          <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
            <form onSubmit={enviarSoporte} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
              <h3 className="font-bold text-lg text-slate-900">Reportar Consignación — Factura #{soporteModal.numero_factura}</h3>
              <div>
                <label className="label">Banco / Medio</label>
                <input className="input" value={banco} onChange={(e) => setBanco(e.target.value)} required />
              </div>
              <div>
                <label className="label">Número de Referencia / Comprobante</label>
                <input className="input" value={referencia} onChange={(e) => setReferencia(e.target.value)} required placeholder="Ej. 88901234" />
              </div>
              <div>
                <label className="label">Valor Consignado</label>
                <input className="input" type="number" value={valorReportado} onChange={(e) => setValorReportado(e.target.value)} required />
              </div>
              <div>
                <label className="label">Foto o PDF del Comprobante</label>
                <input type="file" accept="image/*,.pdf" onChange={(e) => setArchivo(e.target.files[0])} className="text-xs" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setSoporteModal(null)} className="btn-secondary">Cancelar</button>
                <button type="submit" className="btn-primary">Enviar Soporte</button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
