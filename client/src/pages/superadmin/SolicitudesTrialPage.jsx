import React, { useEffect, useState } from 'react';
import {
  ClipboardCheck, CheckCircle2, XCircle, Eye, FileText,
  Search, Building2, User, Phone, Mail, Calendar, Sparkles, AlertCircle
} from 'lucide-react';
import { apiFetch, getToken, fmtDate } from '../../api/client';

const ESTADO_BADGES = {
  PENDIENTE: 'bg-amber-100 text-amber-800 border-amber-300',
  APROBADA: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  RECHAZADA: 'bg-rose-100 text-rose-800 border-rose-300',
};

export default function SolicitudesTrialPage() {
  const [data, setData] = useState({ resumen: {}, solicitudes: [] });
  const [loading, setLoading] = useState(true);
  const [filtroEstado, setFiltroEstado] = useState('TODAS');
  const [q, setQ] = useState('');
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // Modal aprobación
  const [aprobarTarget, setAprobarTarget] = useState(null);
  const [diasTrial, setDiasTrial] = useState('30');
  const [codigoCustom, setCodigoCustom] = useState('');
  const [obsAprobacion, setObsAprobacion] = useState('');
  const [processing, setProcessing] = useState(false);

  // Modal rechazo
  const [rechazarTarget, setRechazarTarget] = useState(null);
  const [motivoRechazo, setMotivoRechazo] = useState('');

  async function load() {
    setLoading(true);
    try {
      const res = await apiFetch('/superadmin/solicitudes-trial');
      setData(res);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  function openAprobar(sol) {
    setAprobarTarget(sol);
    setDiasTrial('30');
    setCodigoCustom(sol.codigo_sugerido || '');
    setObsAprobacion('');
  }

  async function confirmarAprobacion(e) {
    e.preventDefault();
    if (!aprobarTarget) return;
    setProcessing(true);
    setError('');
    setMsg('');
    try {
      const res = await apiFetch(`/superadmin/solicitudes-trial/${aprobarTarget.id}/aprobar`, {
        method: 'POST',
        body: {
          dias_trial: Number(diasTrial || 30),
          codigo_tenant: codigoCustom,
          observaciones_aprobacion: obsAprobacion,
        },
      });
      setMsg(
        `¡Acueducto "${res.tenant.nombre}" (${res.tenant.codigo}) aprobado con Plan Gratis por ${res.dias_trial} días hasta ${res.trial_fin}! Admin habilitado: ${res.admin_username}`
      );
      setAprobarTarget(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcessing(false);
    }
  }

  async function confirmarRechazo(e) {
    e.preventDefault();
    if (!rechazarTarget) return;
    setProcessing(true);
    setError('');
    setMsg('');
    try {
      await apiFetch(`/superadmin/solicitudes-trial/${rechazarTarget.id}/rechazar`, {
        method: 'POST',
        body: { motivo_rechazo: motivoRechazo },
      });
      setMsg(`Solicitud ${rechazarTarget.codigo_seguimiento} rechazada correctamente.`);
      setRechazarTarget(null);
      setMotivoRechazo('');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setProcessing(false);
    }
  }

  const token = getToken();
  const filtered = (data.solicitudes || []).filter((s) => {
    if (filtroEstado !== 'TODAS' && s.estado !== filtroEstado) return false;
    if (!q.trim()) return true;
    const term = q.trim().toLowerCase();
    return (
      (s.nombre_acueducto || '').toLowerCase().includes(term) ||
      (s.nit || '').toLowerCase().includes(term) ||
      (s.codigo_seguimiento || '').toLowerCase().includes(term) ||
      (s.representante_nombre || '').toLowerCase().includes(term) ||
      (s.email || '').toLowerCase().includes(term)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
            <ClipboardCheck className="w-6 h-6 text-emerald-600" /> Solicitudes Plan Gratis 30 Días
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Valida las evidencias cargadas por cada acueducto antes de aprobar su entorno gratuito de 30 días con todo habilitado.
          </p>
        </div>
        <button onClick={load} className="btn-secondary text-xs">Actualizar</button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-4 border-l-4 border-amber-500">
          <p className="text-xs text-slate-500 font-medium">Pendientes de Revisión</p>
          <p className="text-2xl font-extrabold text-amber-600 mt-1">{data.resumen?.pendientes || 0}</p>
        </div>
        <div className="card p-4 border-l-4 border-emerald-500">
          <p className="text-xs text-slate-500 font-medium">Aprobadas (Trial Activo)</p>
          <p className="text-2xl font-extrabold text-emerald-600 mt-1">{data.resumen?.aprobadas || 0}</p>
        </div>
        <div className="card p-4 border-l-4 border-rose-500">
          <p className="text-xs text-slate-500 font-medium">Rechazadas</p>
          <p className="text-2xl font-extrabold text-rose-600 mt-1">{data.resumen?.rechazadas || 0}</p>
        </div>
        <div className="card p-4 border-l-4 border-sky-500">
          <p className="text-xs text-slate-500 font-medium">Total Solicitudes</p>
          <p className="text-2xl font-extrabold text-slate-800 mt-1">{data.resumen?.total || 0}</p>
        </div>
      </div>

      {msg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-medium flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{msg}</span>
        </div>
      )}
      {error && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-medium flex items-center gap-2">
          <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filtros */}
      <div className="card p-4 flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex flex-wrap gap-2">
          {['TODAS', 'PENDIENTE', 'APROBADA', 'RECHAZADA'].map((est) => (
            <button
              key={est}
              onClick={() => setFiltroEstado(est)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                filtroEstado === est ? 'bg-sky-600 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {est}
            </button>
          ))}
        </div>
        <div className="relative sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            className="input pl-9 text-xs"
            placeholder="Buscar acueducto, NIT, código..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {/* Listado */}
      {loading ? (
        <div className="card p-8 text-center text-sm text-slate-500">Cargando solicitudes...</div>
      ) : filtered.length === 0 ? (
        <div className="card p-8 text-center text-sm text-slate-500">
          No hay solicitudes para mostrar con el filtro actual.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((sol) => {
            const evidencias = Array.isArray(sol.evidencias) ? sol.evidencias : [];
            const servicios = Array.isArray(sol.servicios) ? sol.servicios : ['ACUEDUCTO'];
            return (
              <div key={sol.id} className="card p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-sky-700 bg-sky-50 px-2.5 py-1 rounded-lg">
                        {sol.codigo_seguimiento}
                      </span>
                      <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${ESTADO_BADGES[sol.estado] || ''}`}>
                        {sol.estado}
                      </span>
                      <span className="text-xs text-slate-400 flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5" /> {fmtDate(sol.created_at)}
                      </span>
                    </div>
                    <h3 className="text-base font-extrabold text-slate-900 mt-1.5 flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-sky-600" /> {sol.nombre_acueducto}
                    </h3>
                    <p className="text-xs text-slate-500">
                      NIT: <strong className="text-slate-700">{sol.nit}</strong> • {sol.tipo_entidad} •{' '}
                      {[sol.municipio, sol.departamento].filter(Boolean).join(', ') || 'Ubicación no especificada'} •{' '}
                      ~{sol.suscriptores_estimados || 0} suscriptores
                    </p>
                  </div>

                  {sol.estado === 'PENDIENTE' && (
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={() => openAprobar(sol)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition"
                      >
                        <CheckCircle2 className="w-4 h-4" /> Aprobar Plan 30 Días
                      </button>
                      <button
                        onClick={() => { setRechazarTarget(sol); setMotivoRechazo(''); }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition"
                      >
                        <XCircle className="w-4 h-4" /> Rechazar
                      </button>
                    </div>
                  )}

                  {sol.estado === 'APROBADA' && (
                    <div className="text-right text-xs">
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-bold">
                        <Sparkles className="w-4 h-4" /> Tenant creado: {sol.tenant_codigo}
                      </span>
                      <p className="text-slate-500">Revisado: {fmtDate(sol.fecha_revision)} por {sol.revisado_por_nombre || 'Superadmin'}</p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5 bg-slate-50 p-3.5 rounded-2xl">
                    <p className="font-bold text-slate-700 uppercase text-[11px]">Representante y Acceso Solicitado</p>
                    <p className="flex items-center gap-1.5 text-slate-700">
                      <User className="w-3.5 h-3.5 text-slate-400" />
                      <strong>{sol.representante_nombre}</strong> (Doc: {sol.representante_documento})
                    </p>
                    <p className="flex items-center gap-1.5 text-slate-600">
                      <Mail className="w-3.5 h-3.5 text-slate-400" /> {sol.email}
                    </p>
                    <p className="flex items-center gap-1.5 text-slate-600">
                      <Phone className="w-3.5 h-3.5 text-slate-400" /> Tel: {sol.telefono} • WA: {sol.whatsapp || '-'}
                    </p>
                    <p className="text-slate-600">
                      Usuario Admin: <span className="font-mono font-bold text-sky-700">{sol.admin_username}</span> •
                      Servicios: <strong>{servicios.join(', ')}</strong>
                    </p>
                    {sol.observaciones && (
                      <p className="text-slate-500 italic pt-1">Obs: {sol.observaciones}</p>
                    )}
                    {sol.motivo_rechazo && (
                      <p className="text-rose-700 font-semibold pt-1">Motivo rechazo: {sol.motivo_rechazo}</p>
                    )}
                  </div>

                  {/* Evidencias */}
                  <div className="space-y-2 bg-slate-50 p-3.5 rounded-2xl">
                    <p className="font-bold text-slate-700 uppercase text-[11px]">
                      Evidencias Cargadas ({evidencias.length}) — Validar antes de aprobar
                    </p>
                    {evidencias.length === 0 ? (
                      <p className="text-rose-600">Sin evidencias registradas.</p>
                    ) : (
                      <div className="space-y-1.5">
                        {evidencias.map((ev, i) => (
                          <div key={i} className="flex items-center justify-between gap-2 bg-white px-3 py-2 rounded-xl border border-slate-200">
                            <div className="flex items-center gap-2 min-w-0">
                              <FileText className="w-4 h-4 text-sky-600 shrink-0" />
                              <div className="min-w-0">
                                <p className="font-semibold text-slate-800 truncate">{ev.original_name || ev.filename}</p>
                                <p className="text-[10px] text-slate-500">
                                  {ev.tipo_evidencia || 'Soporte'} • {Math.round((ev.size_bytes || 0) / 1024)} KB
                                </p>
                              </div>
                            </div>
                            <a
                              href={`/api/superadmin/solicitudes-trial/${sol.id}/evidencia/${encodeURIComponent(ev.filename)}?token=${encodeURIComponent(token || '')}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-bold text-[11px] shrink-0"
                            >
                              <Eye className="w-3.5 h-3.5" /> Ver
                            </a>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal Aprobar */}
      {aprobarTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={confirmarAprobacion} className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-emerald-600" /> Aprobar Plan Gratis 30 Días
            </h3>
            <p className="text-xs text-slate-600">
              Se creará automáticamente el acueducto <strong>{aprobarTarget.nombre_acueducto}</strong> con todos los
              módulos habilitados, ciclo único, período activo, tarifa inicial editable y el administrador{' '}
              <span className="font-mono font-bold text-sky-700">{aprobarTarget.admin_username}</span>.
            </p>
            <div>
              <label className="label">Código Único del Acueducto</label>
              <input
                required
                className="input font-mono uppercase"
                value={codigoCustom}
                onChange={(e) => setCodigoCustom(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
              />
            </div>
            <div>
              <label className="label">Días de Prueba Gratis</label>
              <input
                type="number"
                min="1"
                max="90"
                required
                className="input"
                value={diasTrial}
                onChange={(e) => setDiasTrial(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Nota de aprobación (opcional)</label>
              <input
                className="input"
                value={obsAprobacion}
                onChange={(e) => setObsAprobacion(e.target.value)}
                placeholder="Ej. RUT y Personería Jurídica validados"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setAprobarTarget(null)} className="btn-secondary">
                Cancelar
              </button>
              <button type="submit" disabled={processing} className="btn-primary bg-emerald-600 hover:bg-emerald-700">
                {processing ? 'Creando acueducto...' : 'Confirmar y Activar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Rechazar */}
      {rechazarTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <form onSubmit={confirmarRechazo} className="bg-white rounded-3xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-lg font-extrabold text-rose-700 flex items-center gap-2">
              <XCircle className="w-5 h-5" /> Rechazar Solicitud
            </h3>
            <p className="text-xs text-slate-600">
              Indica el motivo del rechazo para <strong>{rechazarTarget.nombre_acueducto}</strong> ({rechazarTarget.codigo_seguimiento}).
            </p>
            <div>
              <label className="label">Motivo del rechazo *</label>
              <textarea
                required
                rows={3}
                className="input"
                value={motivoRechazo}
                onChange={(e) => setMotivoRechazo(e.target.value)}
                placeholder="Ej. El RUT adjunto es ilegible o no corresponde a una entidad prestadora."
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setRechazarTarget(null)} className="btn-secondary">
                Cancelar
              </button>
              <button type="submit" disabled={processing} className="btn-primary bg-rose-600 hover:bg-rose-700">
                {processing ? 'Guardando...' : 'Confirmar Rechazo'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
