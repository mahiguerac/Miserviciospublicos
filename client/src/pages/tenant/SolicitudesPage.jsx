import React, { useEffect, useState } from 'react';
import { Plus, Wrench, MessageSquarePlus, Search } from 'lucide-react';
import { apiFetch, fmtDate } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import SearchableSelect from '../../components/SearchableSelect';

const CATEGORIAS = [
  { value: 'TUBERIA_ROTA', label: 'Ruptura / Daño de Tubería' },
  { value: 'CAMBIO_MEDIDOR', label: 'Cambio / Instalación Medidor' },
  { value: 'MANTENIMIENTO_TANQUE', label: 'Mantenimiento Tanques / Bocatoma' },
  { value: 'FUGA_RED', label: 'Fuga en Red / Acometida' },
  { value: 'RECONEXION_CORTE', label: 'Suspensión / Reconexión' },
  { value: 'RECLAMO_FACTURA', label: 'Reclamo Factura / Revisión Lectura' },
  { value: 'OTRO', label: 'Otro Servicio / Mantenimiento' },
];

const emptyForm = { suscripcion_id: '', categoria: 'TUBERIA_ROTA', prioridad: 'MEDIA', titulo: '', descripcion: '', ubicacion: '', asignado_a: '' };

export default function SolicitudesPage() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [operadores, setOperadores] = useState([]);
  const [estadoFiltro, setEstadoFiltro] = useState('');
  const [q, setQ] = useState('');
  const [modalNew, setModalNew] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [pickedSusLabel, setPickedSusLabel] = useState('');
  const [detalle, setDetalle] = useState(null);
  const [comentario, setComentario] = useState('');
  const [estadoNuevo, setEstadoNuevo] = useState('');

  const canManage = ['SUPERADMIN', 'TENANT_ADMIN', 'GESTOR', 'OPERADOR_CAJA'].includes(user?.rol);

  const load = (est = estadoFiltro, query = q) => {
    apiFetch(`/solicitudes?estado=${est}&q=${encodeURIComponent(query)}`).then(setRows);
    apiFetch('/solicitudes/operadores').then(setOperadores);
  };
  useEffect(() => { load('', ''); }, []);

  async function crear(e) {
    e.preventDefault();
    try {
      await apiFetch('/solicitudes', { method: 'POST', body: form });
      setModalNew(false);
      setForm(emptyForm);
      setPickedSusLabel('');
      load();
    } catch (err) { alert(err.message); }
  }

  async function abrirDetalle(id) {
    const data = await apiFetch(`/solicitudes/${id}`);
    setDetalle(data);
    setComentario('');
    setEstadoNuevo('');
  }

  async function agregarSeguimiento(e) {
    e.preventDefault();
    if (!comentario.trim()) return;
    try {
      await apiFetch(`/solicitudes/${detalle.solicitud.id}/seguimientos`, {
        method: 'POST',
        body: { comentario, estado_nuevo: estadoNuevo || undefined },
      });
      await abrirDetalle(detalle.solicitud.id);
      load();
    } catch (err) { alert(err.message); }
  }

  async function cambiarAsignado(asignado_a) {
    await apiFetch(`/solicitudes/${detalle.solicitud.id}`, { method: 'PUT', body: { asignado_a } });
    await abrirDetalle(detalle.solicitud.id);
    load();
  }

  const catLabel = (v) => CATEGORIAS.find((c) => c.value === v)?.label || v;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Solicitudes de Servicio y Mantenimiento</h2>
          <p className="text-sm text-slate-500">Gestiona daños de tubería, cambios de medidor, mantenimiento de tanques, fugas y reportes de campo.</p>
        </div>
        <button onClick={() => setModalNew(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Nueva Solicitud / Caso
        </button>
      </div>

      <div className="card flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
          <input className="input pl-10" placeholder="Buscar por # ticket, #ID suscripción, nombre, cédula, medidor, título o ubicación..." value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && load(estadoFiltro, q)} />
        </div>
        <select className="input w-44" value={estadoFiltro} onChange={(e) => { setEstadoFiltro(e.target.value); load(e.target.value, q); }}>
          <option value="">Todos los estados</option>
          <option value="ABIERTA">Abiertas</option>
          <option value="EN_PROCESO">En Proceso</option>
          <option value="RESUELTA">Resueltas</option>
          <option value="CERRADA">Cerradas</option>
        </select>
        <button onClick={() => load(estadoFiltro, q)} className="btn-secondary">Filtrar</button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Ticket</th>
              <th className="py-2.5">Caso / Categoría</th>
              <th className="py-2.5">Suscriptor / Ubicación</th>
              <th className="py-2.5">Prioridad</th>
              <th className="py-2.5">Asignado</th>
              <th className="py-2.5">Estado</th>
              <th className="py-2.5 text-right">Seguimiento</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 ? (
              <tr><td colSpan={7} className="py-8 text-center text-slate-400">No hay solicitudes registradas aún.</td></tr>
            ) : rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="py-3 font-extrabold text-sky-700">#{r.numero_ticket}</td>
                <td className="py-3">
                  <p className="font-bold text-slate-900">{r.titulo}</p>
                  <p className="text-xs text-slate-500">{catLabel(r.categoria)} • {fmtDate(r.created_at)}</p>
                </td>
                <td className="py-3 text-xs">
                  {r.codigo_suscripcion ? (
                    <>
                      <p className="font-semibold text-slate-800">Suscr #{r.codigo_suscripcion} — {r.tercero_nombre}</p>
                      <p className="text-slate-500">{r.ubicacion || r.propiedad_direccion}</p>
                    </>
                  ) : (
                    <p className="text-slate-600">{r.ubicacion || 'General Acueducto (Red / Tanques)'}</p>
                  )}
                </td>
                <td className="py-3">
                  <span className={`badge ${
                    r.prioridad === 'URGENTE' ? 'bg-rose-100 text-rose-700' :
                    r.prioridad === 'ALTA' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-700'
                  }`}>{r.prioridad}</span>
                </td>
                <td className="py-3 text-xs text-slate-600">{r.asignado_nombre || 'Sin asignar'}</td>
                <td className="py-3">
                  <span className={`badge ${
                    r.estado === 'ABIERTA' ? 'bg-rose-100 text-rose-700' :
                    r.estado === 'EN_PROCESO' ? 'bg-sky-100 text-sky-700' :
                    'bg-emerald-100 text-emerald-700'
                  }`}>{r.estado}</span>
                </td>
                <td className="py-3 text-right">
                  <button onClick={() => abrirDetalle(r.id)} className="btn-secondary text-xs py-1 px-2.5">
                    <Wrench className="w-3.5 h-3.5" /> Gestionar ({r.total_seguimientos})
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Modal Nueva Solicitud */}
      {modalNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crear} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-lg">Registrar Solicitud de Servicio / Daño</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Categoría *</label>
                <select className="input" value={form.categoria} onChange={(e) => setForm({ ...form, categoria: e.target.value })}>
                  {CATEGORIAS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Prioridad</label>
                <select className="input" value={form.prioridad} onChange={(e) => setForm({ ...form, prioridad: e.target.value })}>
                  <option value="BAJA">Baja</option>
                  <option value="MEDIA">Media</option>
                  <option value="ALTA">Alta</option>
                  <option value="URGENTE">Urgente</option>
                </select>
              </div>
              <div className="col-span-2">
                <label className="label">Suscripción Relacionada (Opcional — dejar vacío si es red/tanques)</label>
                <SearchableSelect
                  endpoint="/core/suscripciones"
                  placeholder="Buscar por ID suscripción, nombre, cédula, medidor o finca..."
                  value={form.suscripcion_id}
                  selectedLabel={pickedSusLabel}
                  getLabel={(s) => `#${s.codigo_suscripcion} — ${s.tercero_nombre} (${s.direccion})`}
                  onSelect={(s) => {
                    setForm({ ...form, suscripcion_id: s ? s.id : '', ubicacion: s ? s.direccion : form.ubicacion });
                    setPickedSusLabel(s ? `#${s.codigo_suscripcion} — ${s.tercero_nombre} (${s.direccion})` : '');
                  }}
                  renderOption={(s) => (
                    <div>
                      <p className="font-bold text-xs text-slate-900">#{s.codigo_suscripcion} — {s.tercero_nombre}</p>
                      <p className="text-[11px] text-slate-500">Med: {s.numero_medidor} • {s.direccion}</p>
                    </div>
                  )}
                />
              </div>
              <div className="col-span-2">
                <label className="label">Título / Resumen del Caso *</label>
                <input className="input" required value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} placeholder="Ej. Tubería rota entrada vereda Barro Blanco" />
              </div>
              <div className="col-span-2">
                <label className="label">Ubicación / Sector</label>
                <input className="input" value={form.ubicacion} onChange={(e) => setForm({ ...form, ubicacion: e.target.value })} placeholder="Ej. Tanque almacenamiento #2 / Finca La Esperanza" />
              </div>
              <div className="col-span-2">
                <label className="label">Descripción Detallada *</label>
                <textarea className="input" rows={3} required value={form.descripcion} onChange={(e) => setForm({ ...form, descripcion: e.target.value })} />
              </div>
              {canManage && (
                <div className="col-span-2">
                  <label className="label">Asignar Técnico / Recorredor</label>
                  <select className="input" value={form.asignado_a} onChange={(e) => setForm({ ...form, asignado_a: e.target.value })}>
                    <option value="">Sin asignar</option>
                    {operadores.map((o) => <option key={o.id} value={o.id}>{o.nombre} ({o.rol})</option>)}
                  </select>
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setModalNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Solicitud</button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Detalle y Bitácora de Campo */}
      {detalle && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-extrabold text-sky-700">Ticket #{detalle.solicitud.numero_ticket}</span>
                  <span className="badge bg-slate-100">{catLabel(detalle.solicitud.categoria)}</span>
                  <span className="badge bg-sky-100 text-sky-800">{detalle.solicitud.estado}</span>
                </div>
                <h3 className="font-bold text-lg text-slate-900 mt-1">{detalle.solicitud.titulo}</h3>
                <p className="text-xs text-slate-500">
                  Creado por {detalle.solicitud.creado_por_nombre} • {fmtDate(detalle.solicitud.created_at)}
                  {detalle.solicitud.codigo_suscripcion ? ` • Suscr #${detalle.solicitud.codigo_suscripcion} (${detalle.solicitud.tercero_nombre})` : ''}
                </p>
              </div>
              <button onClick={() => setDetalle(null)} className="btn-secondary text-xs">Cerrar</button>
            </div>

            <div className="bg-slate-50 p-3.5 rounded-xl text-sm text-slate-700 space-y-1">
              <p>{detalle.solicitud.descripcion}</p>
              {detalle.solicitud.ubicacion && <p className="text-xs text-slate-500"><b>Ubicación:</b> {detalle.solicitud.ubicacion}</p>}
            </div>

            {canManage && (
              <div className="flex items-center gap-3 text-xs">
                <span className="font-bold text-slate-600">Responsable:</span>
                <select className="input w-64 text-xs" value={detalle.solicitud.asignado_a || ''} onChange={(e) => cambiarAsignado(e.target.value)}>
                  <option value="">Sin asignar</option>
                  {operadores.map((o) => <option key={o.id} value={o.id}>{o.nombre} ({o.rol})</option>)}
                </select>
              </div>
            )}

            <div className="space-y-2">
              <h4 className="font-bold text-sm text-slate-800">Bitácora de Avances y Notas de Campo</h4>
              {detalle.seguimientos.length === 0 ? (
                <p className="text-xs text-slate-400">Sin avances registrados todavía.</p>
              ) : detalle.seguimientos.map((s) => (
                <div key={s.id} className="p-3 rounded-xl border border-slate-200 bg-white text-xs space-y-1">
                  <div className="flex justify-between text-slate-500">
                    <span><b>{s.usuario_nombre}</b> ({s.usuario_rol})</span>
                    <span>{new Date(s.created_at).toLocaleString('es-CO')}</span>
                  </div>
                  <p className="text-slate-800 text-sm">{s.comentario}</p>
                  {s.estado_nuevo && <span className="badge bg-emerald-100 text-emerald-700">Estado → {s.estado_nuevo}</span>}
                </div>
              ))}
            </div>

            <form onSubmit={agregarSeguimiento} className="border-t pt-4 space-y-3">
              <label className="label">Agregar Información / Avance de Campo</label>
              <textarea className="input" rows={2} required value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Describe el trabajo realizado, materiales usados o hallazgos en sitio..." />
              <div className="flex flex-wrap justify-between items-center gap-2">
                <select className="input w-48 text-xs" value={estadoNuevo} onChange={(e) => setEstadoNuevo(e.target.value)}>
                  <option value="">Mantener estado actual</option>
                  <option value="EN_PROCESO">Pasar a EN PROCESO</option>
                  <option value="RESUELTA">Marcar RESUELTA</option>
                  {canManage && <option value="CERRADA">Cerrar Caso</option>}
                </select>
                <button type="submit" className="btn-primary text-xs">
                  <MessageSquarePlus className="w-4 h-4" /> Guardar Avance
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
