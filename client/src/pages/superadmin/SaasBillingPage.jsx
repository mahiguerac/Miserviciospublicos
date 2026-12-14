import React, { useEffect, useState } from 'react';
import { Receipt, CheckCircle2, Zap, Plus, Bell } from 'lucide-react';
import { apiFetch, fmtMoney, fmtDate } from '../../api/client';

export default function SaasBillingPage() {
  const [facturas, setFacturas] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [periodoLabel, setPeriodoLabel] = useState('Diciembre 2026');
  const [fechaVenc, setFechaVenc] = useState('2026-12-20');
  const [showNew, setShowNew] = useState(false);
  const [newForm, setNewForm] = useState({ tenant_id: '', periodo_label: 'Diciembre 2026', concepto: 'Suscripción mensual plataforma', valor: '', fecha_vencimiento: '2026-12-20' });

  const load = () => {
    apiFetch('/superadmin/saas-facturas').then(setFacturas);
    apiFetch('/superadmin/tenants').then(setTenants);
  };
  useEffect(() => { load(); }, []);

  async function generarMasivo() {
    if (!confirm(`¿Generar facturas mensuales para todos los acueductos activos del período "${periodoLabel}"?`)) return;
    const r = await apiFetch('/superadmin/saas-facturas/generar-masivo', {
      method: 'POST',
      body: { periodo_label: periodoLabel, fecha_vencimiento: fechaVenc },
    });
    alert(`Se generaron ${r.generadas} facturas SaaS.`);
    load();
  }

  async function marcarPagada(f) {
    const ref = prompt(`Ingrese la referencia de pago para ${f.numero_factura} (${f.tenant_codigo}):`, 'TRF-');
    if (ref === null) return;
    await apiFetch(`/superadmin/saas-facturas/${f.id}/pagar`, {
      method: 'PUT',
      body: { referencia_pago: ref },
    });
    load();
  }

  async function crearIndividual(e) {
    e.preventDefault();
    await apiFetch('/superadmin/saas-facturas', { method: 'POST', body: newForm });
    setShowNew(false);
    load();
  }

  async function notificarFactura(f) {
    try {
      const res = await apiFetch(`/superadmin/saas-facturas/${f.id}/notificar`, { method: 'POST' });
      alert(`Notificación registrada (${res.estado_envio}) para ${f.tenant_codigo}.`);
    } catch (err) {
      alert(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Facturación de la Plataforma (SaaS)</h2>
          <p className="text-sm text-slate-500">Controla lo que paga cada acueducto por el servicio de MiServiciosPúblicos.</p>
        </div>
        <button onClick={() => setShowNew(true)} className="btn-primary">
          <Plus className="w-4 h-4" /> Nueva Factura Manual
        </button>
      </div>

      <div className="card bg-sky-50/70 border-sky-200 flex flex-wrap items-end gap-4">
        <div>
          <label className="label">Período a Facturar</label>
          <input className="input" value={periodoLabel} onChange={(e) => setPeriodoLabel(e.target.value)} />
        </div>
        <div>
          <label className="label">Fecha Vencimiento</label>
          <input className="input" type="date" value={fechaVenc} onChange={(e) => setFechaVenc(e.target.value)} />
        </div>
        <button onClick={generarMasivo} className="btn-primary">
          <Zap className="w-4 h-4" /> Generar Facturación Mensual Masiva
        </button>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Factura</th>
              <th className="py-2.5">Acueducto</th>
              <th className="py-2.5">Período</th>
              <th className="py-2.5">Vencimiento</th>
              <th className="py-2.5">Valor</th>
              <th className="py-2.5">Estado</th>
              <th className="py-2.5 text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {facturas.map((f) => (
              <tr key={f.id} className="hover:bg-slate-50">
                <td className="py-3 font-bold text-slate-900">{f.numero_factura}</td>
                <td className="py-3">
                  <p className="font-semibold text-slate-800">{f.tenant_codigo}</p>
                  <p className="text-xs text-slate-500 truncate max-w-[220px]">{f.tenant_nombre}</p>
                </td>
                <td className="py-3">{f.periodo_label}</td>
                <td className="py-3">{fmtDate(f.fecha_vencimiento)}</td>
                <td className="py-3 font-bold">{fmtMoney(f.valor)}</td>
                <td className="py-3">
                  <span className={`badge ${f.estado === 'PAGADA' ? 'bg-emerald-100 text-emerald-700' : f.estado === 'VENCIDA' ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'}`}>
                    {f.estado}
                  </span>
                  {f.referencia_pago && <p className="text-[11px] text-slate-400 mt-0.5">Ref: {f.referencia_pago}</p>}
                </td>
                <td className="py-3 text-right space-x-1.5 whitespace-nowrap">
                  {f.estado !== 'PAGADA' && (
                    <>
                      <button onClick={() => notificarFactura(f)} className="btn-secondary text-xs py-1.5 px-2.5" title="Enviar recordatorio de cobro">
                        <Bell className="w-3.5 h-3.5" /> Notificar
                      </button>
                      <button onClick={() => marcarPagada(f)} className="btn-success text-xs py-1.5 px-3">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Registrar Pago
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showNew && (
        <div className="fixed inset-0 bg-slate-900/50 z-50 flex items-center justify-center p-4">
          <form onSubmit={crearIndividual} className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4">
            <h3 className="font-bold text-lg">Nueva Factura SaaS</h3>
            <div>
              <label className="label">Acueducto</label>
              <select
                className="input"
                required
                value={newForm.tenant_id}
                onChange={(e) => {
                  const t = tenants.find((x) => String(x.id) === e.target.value);
                  setNewForm({ ...newForm, tenant_id: e.target.value, valor: t ? t.valor_mensual_saas : '' });
                }}
              >
                <option value="">Seleccione...</option>
                {tenants.map((t) => <option key={t.id} value={t.id}>{t.codigo} - {t.nombre}</option>)}
              </select>
            </div>
            <div>
              <label className="label">Período</label>
              <input className="input" required value={newForm.periodo_label} onChange={(e) => setNewForm({ ...newForm, periodo_label: e.target.value })} />
            </div>
            <div>
              <label className="label">Concepto</label>
              <input className="input" required value={newForm.concepto} onChange={(e) => setNewForm({ ...newForm, concepto: e.target.value })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label">Valor (COP)</label>
                <input className="input" type="number" required value={newForm.valor} onChange={(e) => setNewForm({ ...newForm, valor: e.target.value })} />
              </div>
              <div>
                <label className="label">Vencimiento</label>
                <input className="input" type="date" required value={newForm.fecha_vencimiento} onChange={(e) => setNewForm({ ...newForm, fecha_vencimiento: e.target.value })} />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowNew(false)} className="btn-secondary">Cancelar</button>
              <button type="submit" className="btn-primary">Crear Factura</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
