import React, { useEffect, useState } from 'react';
import { Play, Plus, ShieldOff, Edit3, Trash2, Calendar, CheckCircle2, AlertCircle, Clock } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';

const EMPTY_FORM = {
  nombre: '',
  dias_despues_vencimiento: 1,
  valor_multa: 0,
  porcentaje_multa: 0,
  reemplaza_regla_id: '',
  ejecucion_automatica: true,
  activa: true,
  fecha_inicio: '',
  fecha_fin: '',
};

function toDateInput(val) {
  if (!val) return '';
  return String(val).slice(0, 10);
}

export default function MultasPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const isAdmin = user?.rol === 'SUPERADMIN' || user?.rol === 'TENANT_ADMIN';

  const [data, setData] = useState({ reglas: [], aplicadas: [] });
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState('');
  const [errMsg, setErrMsg] = useState('');

  const load = async () => {
    try {
      const d = await apiFetch('/op/multas');
      setData(d);
    } catch (err) {
      setErrMsg(err.message);
    }
  };
  useEffect(() => { load(); }, []);

  function openNew() {
    setErrMsg('');
    setEditingId(null);
    setForm({ ...EMPTY_FORM, dias_despues_vencimiento: 15, valor_multa: 15000 });
    setModalOpen(true);
  }

  function openEdit(r) {
    setErrMsg('');
    setEditingId(r.id);
    setForm({
      nombre: r.nombre || '',
      dias_despues_vencimiento: Number(r.dias_despues_vencimiento ?? 1),
      valor_multa: Number(r.valor_multa ?? 0),
      porcentaje_multa: Number(r.porcentaje_multa ?? 0),
      reemplaza_regla_id: r.reemplaza_regla_id ? String(r.reemplaza_regla_id) : '',
      ejecucion_automatica: r.ejecucion_automatica !== false,
      activa: r.activa !== false,
      fecha_inicio: toDateInput(r.fecha_inicio),
      fecha_fin: toDateInput(r.fecha_fin),
    });
    setModalOpen(true);
  }

  async function guardarRegla(e) {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    setBanner('');
    try {
      if (form.fecha_inicio && form.fecha_fin && form.fecha_fin < form.fecha_inicio) {
        throw new Error('La fecha fin de vigencia no puede ser anterior a la fecha inicio.');
      }
      const payload = {
        ...form,
        dias_despues_vencimiento: Number(form.dias_despues_vencimiento),
        valor_multa: Number(form.valor_multa || 0),
        porcentaje_multa: Number(form.porcentaje_multa || 0),
        reemplaza_regla_id: form.reemplaza_regla_id ? Number(form.reemplaza_regla_id) : null,
        fecha_inicio: form.fecha_inicio || null,
        fecha_fin: form.fecha_fin || null,
      };
      if (editingId) {
        await apiFetch(`/op/multas/reglas/${editingId}`, { method: 'PUT', body: payload, silentToast: true });
        const msg = `Regla "${payload.nombre}" actualizada correctamente.`;
        setBanner(msg);
        notify.success('Regla de multa actualizada', msg);
      } else {
        await apiFetch('/op/multas/reglas', { method: 'POST', body: payload, silentToast: true });
        const msg = `Regla "${payload.nombre}" creada correctamente.`;
        setBanner(msg);
        notify.success('Regla de multa creada', msg);
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setErrMsg(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function eliminarRegla(r) {
    if (!confirm(`¿Eliminar la regla "${r.nombre}"? Las multas ya aplicadas históricamente se conservarán en el historial.`)) return;
    setErrMsg('');
    setBanner('');
    try {
      await apiFetch(`/op/multas/reglas/${r.id}`, { method: 'DELETE', silentToast: true });
      const msg = `Regla "${r.nombre}" eliminada.`;
      setBanner(msg);
      notify.success('Regla eliminada', msg);
      await load();
    } catch (err) {
      setErrMsg(err.message);
    }
  }

  async function ejecutarAhora() {
    setErrMsg('');
    setBanner('');
    try {
      const r = await apiFetch('/op/multas/ejecutar', { method: 'POST', silentToast: true });
      const item = r.resumen?.[0];
      const ap = Number(item?.aplicadas || 0);
      const rep = Number(item?.reemplazadas || 0);
      const msg = `Proceso ejecutado. Multas aplicadas: ${ap}, Reemplazadas: ${rep}`;
      setBanner(msg);
      if (ap === 0 && rep === 0) {
        notify.warning('Multas ya aplicadas / al día', 'No hay facturas vencidas nuevas por sancionar en este momento.');
      } else {
        notify.success('Multas ejecutadas correctamente', msg);
      }
      await load();
    } catch (err) {
      setErrMsg(err.message);
    }
  }

  async function exonerar(id, reliquidar = false) {
    const motivo = prompt('Motivo de exoneración (ej. Usuario consignó a tiempo pero no reportó):', 'Consignación comprobada a tiempo');
    if (!motivo) return;
    try {
      const endpoint = reliquidar ? `/op/multas/${id}/exonerar-reliquidar` : `/op/multas/${id}/exonerar`;
      const r = await apiFetch(endpoint, { method: 'POST', body: { motivo_exoneracion: motivo }, silentToast: true });
      if (reliquidar) {
        const msg = r.nueva_factura
          ? `Multa exonerada. Se anuló Fac #${r.factura_anulada} y se generó nueva Fac #${r.nueva_factura.numero_factura} sin la multa.`
          : 'Multa exonerada correctamente.';
        setBanner(msg);
        notify.success('Multa exonerada y factura actualizada', msg);
      } else {
        setBanner('Multa exonerada correctamente.');
        notify.success('Multa exonerada correctamente', `Motivo: ${motivo}`);
      }
      await load();
    } catch (err) {
      setErrMsg(err.message);
    }
  }

  const getReglaNombre = (id) => data.reglas.find((x) => Number(x.id) === Number(id))?.nombre || `regla #${id}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Multas Programadas por Mora</h2>
          <p className="text-sm text-slate-500">
            Automatiza el cobro escalonado de multas, edita montos, días del temporizador o fechas de vigencia y realiza exoneraciones manuales.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={ejecutarAhora} className="btn-success"><Play className="w-4 h-4" /> Ejecutar Multas Ahora</button>
          <button onClick={openNew} className="btn-primary"><Plus className="w-4 h-4" /> Nueva Regla</button>
        </div>
      </div>

      {banner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" /> {banner}
        </div>
      )}

      {errMsg && !modalOpen && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" /> {errMsg}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {data.reglas.map((r) => (
          <div key={r.id} className={`card flex flex-col justify-between gap-3 ${r.activa === false ? 'opacity-65 bg-slate-50' : ''}`}>
            <div className="flex justify-between items-start gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 mb-1">
                  <span className={`badge ${r.activa !== false ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-200 text-slate-600'}`}>
                    {r.activa !== false ? 'Activa' : 'Pausada'}
                  </span>
                  <span className="badge bg-sky-100 text-sky-700">
                    {r.ejecucion_automatica !== false ? 'Automática (Cron Diario)' : 'Solo Manual'}
                  </span>
                </div>
                <h3 className="font-bold text-slate-900">{r.nombre}</h3>
                <p className="text-xs text-slate-500 flex items-center gap-1 mt-0.5">
                  <Clock className="w-3.5 h-3.5 text-slate-400" />
                  Se aplica a los <b>{r.dias_despues_vencimiento} días</b> de vencida la factura
                </p>
                {(r.fecha_inicio || r.fecha_fin) && (
                  <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Vigencia: {r.fecha_inicio ? fmtDate(r.fecha_inicio) : 'Sin inicio'} → {r.fecha_fin ? fmtDate(r.fecha_fin) : 'Indefinida'}
                  </p>
                )}
              </div>
              <div className="text-right shrink-0">
                <span className="text-lg font-extrabold text-rose-600">
                  {Number(r.valor_multa) > 0 ? fmtMoney(r.valor_multa) : `${Number(r.porcentaje_multa || 0)}%`}
                </span>
                {Number(r.valor_multa) <= 0 && Number(r.porcentaje_multa) > 0 && (
                  <p className="text-[10px] text-slate-400">sobre saldo</p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
              <div className="flex flex-wrap gap-1.5 text-xs">
                {r.reemplaza_regla_id ? (
                  <span className="badge bg-amber-100 text-amber-800">Reemplaza: {getReglaNombre(r.reemplaza_regla_id)}</span>
                ) : (
                  <span className="text-[11px] text-slate-400">Regla #{r.id}</span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" onClick={() => openEdit(r)} className="btn-secondary text-xs py-1 px-2.5">
                  <Edit3 className="w-3.5 h-3.5" /> Editar
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => eliminarRegla(r)}
                    className="p-1.5 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition"
                    title="Eliminar regla"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <h3 className="font-bold text-slate-800 mb-3">Multas Aplicadas</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2">Fecha</th>
              <th className="py-2">Suscriptor</th>
              <th className="py-2">Descripción</th>
              <th className="py-2">Valor</th>
              <th className="py-2">Estado</th>
              <th className="py-2 text-right">Exonerar</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {data.aplicadas.length === 0 ? (
              <tr><td colSpan={6} className="py-6 text-center text-slate-400">No hay multas aplicadas aún.</td></tr>
            ) : data.aplicadas.map((m) => (
              <tr key={m.id}>
                <td className="py-2.5 text-xs">{fmtDate(m.fecha_aplicacion)}</td>
                <td className="py-2.5 font-bold">{m.tercero_nombre} (#{m.codigo_suscripcion})</td>
                <td className="py-2.5 text-xs">{m.descripcion}</td>
                <td className="py-2.5 font-bold text-rose-600">{fmtMoney(m.valor)}</td>
                <td className="py-2.5"><span className="badge bg-slate-100">{m.estado}</span></td>
                <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                  {(m.estado === 'ACTIVA' || m.estado === 'FACTURADA') && (
                    <>
                      <button onClick={() => exonerar(m.id, false)} className="btn-secondary text-xs py-1 px-2">
                        <ShieldOff className="w-3.5 h-3.5" /> Quitar Multa
                      </button>
                      <button onClick={() => exonerar(m.id, true)} className="btn-primary text-xs py-1 px-2">
                        Exonerar y Reliquidar Factura
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={guardarRegla} className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
            <h3 className="font-bold text-lg text-slate-900">
              {editingId ? `Editar Regla de Multa #${editingId}` : 'Nueva Regla de Multa'}
            </h3>

            {errMsg && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {errMsg}
              </div>
            )}

            <div>
              <label className="label">Nombre *</label>
              <input
                className="input"
                required
                value={form.nombre}
                onChange={(e) => setForm({ ...form, nombre: e.target.value })}
                placeholder="Ej. Sanción 1 por Mora"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="label">Días tras Vencimiento *</label>
                <input
                  className="input font-bold"
                  type="number"
                  min="0"
                  required
                  value={form.dias_despues_vencimiento}
                  onChange={(e) => setForm({ ...form, dias_despues_vencimiento: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Valor Fijo (COP)</label>
                <input
                  className="input font-bold"
                  type="number"
                  min="0"
                  value={form.valor_multa}
                  onChange={(e) => setForm({ ...form, valor_multa: e.target.value })}
                />
              </div>
              <div>
                <label className="label">o Porcentaje (%)</label>
                <input
                  className="input"
                  type="number"
                  min="0"
                  step="0.1"
                  value={form.porcentaje_multa}
                  onChange={(e) => setForm({ ...form, porcentaje_multa: e.target.value })}
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-500 -mt-2">
              Si el Valor Fijo es mayor a 0 se aplica ese monto; si es 0, se calcula con el porcentaje sobre el saldo vencido.
            </p>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Vigencia Desde (Opcional)</label>
                <input
                  className="input text-xs"
                  type="date"
                  value={form.fecha_inicio}
                  onChange={(e) => setForm({ ...form, fecha_inicio: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Vigencia Hasta (Opcional)</label>
                <input
                  className="input text-xs"
                  type="date"
                  value={form.fecha_fin}
                  onChange={(e) => setForm({ ...form, fecha_fin: e.target.value })}
                />
              </div>
            </div>

            <div>
              <label className="label">Reemplaza Regla Anterior (Opcional)</label>
              <select
                className="input"
                value={form.reemplaza_regla_id}
                onChange={(e) => setForm({ ...form, reemplaza_regla_id: e.target.value })}
              >
                <option value="">No reemplaza ninguna</option>
                {data.reglas
                  .filter((r) => Number(r.id) !== Number(editingId))
                  .map((r) => <option key={r.id} value={r.id}>{r.nombre}</option>)}
              </select>
            </div>

            <div className="flex flex-wrap gap-5 pt-1 text-sm">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-sky-600"
                  checked={form.ejecucion_automatica}
                  onChange={(e) => setForm({ ...form, ejecucion_automatica: e.target.checked })}
                />
                <span>Ejecución automática diaria (Cron 2:00 AM)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-emerald-600"
                  checked={form.activa}
                  onChange={(e) => setForm({ ...form, activa: e.target.checked })}
                />
                <span>Regla Activa</span>
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button type="button" onClick={() => setModalOpen(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" disabled={saving} className="btn-primary">
                {saving ? 'Guardando...' : editingId ? 'Guardar Cambios' : 'Guardar Regla'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
