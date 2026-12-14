import React, { useEffect, useState } from 'react';
import { Bell, Send, MessageCircle, Mail, CheckCircle2 } from 'lucide-react';
import { apiFetch, fmtDate } from '../../api/client';

const emptyForm = {
  tenant_id: '',
  tipo: 'GENERAL',
  canal: 'PLATAFORMA_EMAIL',
  asunto: '',
  mensaje: '',
};

export default function SaasNotificacionesPage() {
  const [notifs, setNotifs] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [form, setForm] = useState(emptyForm);
  const [busy, setBusy] = useState(false);
  const [lastWhatsappLinks, setLastWhatsappLinks] = useState([]);

  const load = () => {
    apiFetch('/superadmin/notificaciones').then(setNotifs);
    apiFetch('/superadmin/tenants').then(setTenants);
  };
  useEffect(() => { load(); }, []);

  async function enviar(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await apiFetch('/superadmin/notificaciones', {
        method: 'POST',
        body: {
          ...form,
          tenant_id: form.tenant_id ? Number(form.tenant_id) : null,
        },
      });
      setLastWhatsappLinks(res.whatsapp_links || []);
      setForm(emptyForm);
      load();
    } catch (err) {
      alert(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-bold text-slate-900">Notificaciones de Plataforma a Acueductos</h2>
        <p className="text-sm text-slate-500">Envía avisos de cobro, mantenimientos o comunicados por correo (SMTP) y genera enlaces directos de WhatsApp.</p>
      </div>

      <form onSubmit={enviar} className="card space-y-4">
        <div className="flex items-center gap-2 text-sky-700 font-bold text-sm">
          <Bell className="w-4 h-4" /> Nueva Notificación
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="label">Acueducto Destinatario</label>
            <select className="input" value={form.tenant_id} onChange={(e) => setForm({ ...form, tenant_id: e.target.value })}>
              <option value="">Todos los acueductos activos</option>
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>{t.codigo} - {t.nombre}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label">Tipo de Aviso</label>
            <select className="input" value={form.tipo} onChange={(e) => setForm({ ...form, tipo: e.target.value })}>
              <option value="GENERAL">Comunicado General</option>
              <option value="COBRO_SAAS">Cobro / Recordatorio SaaS</option>
              <option value="MANTENIMIENTO">Mantenimiento / Actualización</option>
            </select>
          </div>
          <div>
            <label className="label">Canal</label>
            <select className="input" value={form.canal} onChange={(e) => setForm({ ...form, canal: e.target.value })}>
              <option value="PLATAFORMA_EMAIL">Correo + Registro en Plataforma</option>
              <option value="WHATSAPP_PLATAFORMA">WhatsApp + Registro en Plataforma</option>
              <option value="AMBOS">Correo + WhatsApp</option>
            </select>
          </div>
        </div>

        <div>
          <label className="label">Asunto *</label>
          <input
            className="input"
            required
            value={form.asunto}
            onChange={(e) => setForm({ ...form, asunto: e.target.value })}
            placeholder="Ej. Recordatorio pago mensual plataforma Diciembre 2026"
          />
        </div>

        <div>
          <label className="label">Mensaje *</label>
          <textarea
            className="input min-h-[100px]"
            required
            value={form.mensaje}
            onChange={(e) => setForm({ ...form, mensaje: e.target.value })}
            placeholder="Escriba el contenido completo de la notificación para los administradores del acueducto..."
          />
        </div>

        <div className="flex justify-end">
          <button type="submit" disabled={busy} className="btn-primary">
            <Send className="w-4 h-4" /> {busy ? 'Enviando...' : 'Registrar y Enviar Notificación'}
          </button>
        </div>

        {lastWhatsappLinks.length > 0 && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
            <p className="text-xs font-bold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" /> Enlaces rápidos para enviar también por WhatsApp:
            </p>
            <div className="flex flex-wrap gap-2">
              {lastWhatsappLinks.map((w) => (
                <a
                  key={w.tenant_id}
                  href={w.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white px-3 py-1.5 rounded-lg"
                >
                  <MessageCircle className="w-3.5 h-3.5" /> WhatsApp {w.codigo}
                </a>
              ))}
            </div>
          </div>
        )}
      </form>

      <div className="card overflow-x-auto space-y-3">
        <h3 className="font-bold text-slate-800">Historial de Notificaciones Enviadas</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-xs text-slate-500 uppercase">
              <th className="py-2.5">Fecha</th>
              <th className="py-2.5">Acueducto</th>
              <th className="py-2.5">Tipo / Canal</th>
              <th className="py-2.5">Asunto y Mensaje</th>
              <th className="py-2.5">Estado</th>
              <th className="py-2.5">Enviado por</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {notifs.map((n) => (
              <tr key={n.id} className="hover:bg-slate-50">
                <td className="py-3 text-xs text-slate-500 whitespace-nowrap">{fmtDate(n.created_at)}</td>
                <td className="py-3">
                  <span className="font-semibold text-slate-800">{n.tenant_codigo || 'TODOS'}</span>
                  {n.destinatarios && <p className="text-[11px] text-slate-400 truncate max-w-[180px]">{n.destinatarios}</p>}
                </td>
                <td className="py-3 text-xs">
                  <p className="font-semibold text-slate-700">{n.tipo}</p>
                  <p className="text-slate-400">{n.canal}</p>
                </td>
                <td className="py-3">
                  <p className="font-bold text-slate-900">{n.asunto}</p>
                  <p className="text-xs text-slate-600 line-clamp-2 max-w-md">{n.mensaje}</p>
                </td>
                <td className="py-3">
                  <span className={`badge ${n.estado_envio === 'ENVIADA_EMAIL' ? 'bg-emerald-100 text-emerald-700' : n.estado_envio === 'ERROR_EMAIL' ? 'bg-rose-100 text-rose-700' : 'bg-sky-100 text-sky-700'}`}>
                    <Mail className="w-3 h-3 mr-1 inline" /> {n.estado_envio}
                  </span>
                </td>
                <td className="py-3 text-xs text-slate-600">
                  <p className="font-medium">{n.enviado_por_nombre || 'Sistema'}</p>
                  <p className="text-[11px] text-slate-400">{n.enviado_por_rol}</p>
                </td>
              </tr>
            ))}
            {notifs.length === 0 && (
              <tr>
                <td colSpan={6} className="py-6 text-center text-slate-400 text-xs">Aún no se han enviado notificaciones desde la plataforma.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
