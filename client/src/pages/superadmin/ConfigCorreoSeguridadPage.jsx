import React, { useEffect, useState } from 'react';
import {
  Mail, ShieldCheck, Send, Save, CheckCircle2, AlertCircle, Server, KeyRound, Lock
} from 'lucide-react';
import { apiFetch } from '../../api/client';
import PasswordInput from '../../components/PasswordInput';

export default function ConfigCorreoSeguridadPage() {
  const [form, setForm] = useState({
    smtp_host: 'smtp.office365.com',
    smtp_port: 587,
    smtp_secure: false,
    smtp_user: 'miserviciospublicos@appfuture.net',
    smtp_pass: '',
    smtp_from_name: 'MiServiciosPúblicos — Appfuture Group',
    smtp_from_email: 'miserviciospublicos@appfuture.net',
    activo: true,
    politica_cambio_clave_activa: true,
    politica_cambio_clave_dias: 30,
    minutos_vigencia_codigo: 15,
    has_password: false,
  });

  const [testEmail, setTestEmail] = useState('miserviciospublicos@appfuture.net');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [errHint, setErrHint] = useState('');

  async function load() {
    setLoading(true);
    try {
      const cfg = await apiFetch('/superadmin/config-correo');
      if (cfg) {
        setForm((prev) => ({
          ...prev,
          ...cfg,
          smtp_pass: '',
        }));
        if (cfg.smtp_user) setTestEmail(cfg.smtp_user);
      }
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    setErrHint('');
    try {
      const res = await apiFetch('/superadmin/config-correo', {
        method: 'PUT',
        body: {
          ...form,
          smtp_port: Number(form.smtp_port || 587),
          politica_cambio_clave_dias: Number(form.politica_cambio_clave_dias || 30),
          minutos_vigencia_codigo: Number(form.minutos_vigencia_codigo || 15),
        },
      });
      setForm((prev) => ({ ...prev, ...res.config, smtp_pass: '' }));
      setMsg('Configuración SMTP de Microsoft 365 y política de seguridad guardadas correctamente.');
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleTest() {
    setTesting(true);
    setMsg('');
    setErr('');
    setErrHint('');
    try {
      const res = await fetch('/api/superadmin/config-correo/probar', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('msp_token') || ''}`,
        },
        body: JSON.stringify({
          email_destino: testEmail,
          smtp_host: form.smtp_host,
          smtp_port: Number(form.smtp_port || 587),
          smtp_secure: form.smtp_secure,
          smtp_user: form.smtp_user,
          smtp_pass: form.smtp_pass || undefined,
          smtp_from_name: form.smtp_from_name,
          smtp_from_email: form.smtp_from_email,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErr(data.error || 'Falló la prueba SMTP');
        if (data.hint) setErrHint(data.hint);
      } else {
        setMsg(`${data.message} (ID: ${data.messageId || 'OK'})`);
      }
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setTesting(false);
    }
  }

  if (loading) {
    return <div className="card p-8 text-center text-sm text-slate-500">Cargando configuración SMTP y seguridad...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-extrabold text-slate-900 flex items-center gap-2">
          <Mail className="w-6 h-6 text-sky-600" /> Correo SMTP (Microsoft 365) y Seguridad de Contraseñas
        </h2>
        <p className="text-xs text-slate-500 mt-1">
          Administra las credenciales del buzón institucional para envío de códigos de validación, cambios de clave cada 30 días y notificaciones SaaS.
        </p>
      </div>

      {msg && (
        <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <span>{msg}</span>
        </div>
      )}

      {err && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm space-y-1.5">
          <div className="flex items-start gap-2.5 font-semibold">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <span>{err}</span>
          </div>
          {errHint && (
            <p className="text-xs bg-white/80 border border-rose-200 rounded-xl p-3 text-rose-900 ml-7">
              <strong>Sugerencia Microsoft 365:</strong> {errHint}
            </p>
          )}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        {/* Bloque SMTP Microsoft 365 */}
        <div className="card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="font-bold text-slate-800 flex items-center gap-2">
              <Server className="w-4 h-4 text-sky-600" /> Credenciales SMTP de Salida (Microsoft 365)
            </h3>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.activo}
                onChange={(e) => setForm({ ...form, activo: e.target.checked })}
                className="rounded border-slate-300 text-sky-600"
              />
              Envío de correos habilitado
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="label">Servidor SMTP (Host) *</label>
              <input
                required
                className="input"
                value={form.smtp_host}
                onChange={(e) => setForm({ ...form, smtp_host: e.target.value })}
                placeholder="smtp.office365.com"
              />
            </div>

            <div>
              <label className="label">Puerto SMTP *</label>
              <input
                type="number"
                required
                className="input"
                value={form.smtp_port}
                onChange={(e) => setForm({ ...form, smtp_port: e.target.value })}
              />
            </div>

            <div>
              <label className="label">Cifrado de Conexión</label>
              <select
                className="input"
                value={form.smtp_secure ? 'SSL' : 'STARTTLS'}
                onChange={(e) => setForm({ ...form, smtp_secure: e.target.value === 'SSL' })}
              >
                <option value="STARTTLS">STARTTLS (Recomendado M365 Puerto 587)</option>
                <option value="SSL">SSL/TLS Directo (Puerto 465)</option>
              </select>
            </div>

            <div>
              <label className="label">Usuario / Correo Microsoft 365 *</label>
              <input
                required
                type="email"
                className="input"
                value={form.smtp_user}
                onChange={(e) => setForm({ ...form, smtp_user: e.target.value })}
                placeholder="miserviciospublicos@appfuture.net"
              />
            </div>

            <div>
              <label className="label">
                Contraseña SMTP {form.has_password ? '(guardada cifrada — deja vacío para conservar)' : '*'}
              </label>
              <PasswordInput
                showLock
                autoComplete="new-password"
                value={form.smtp_pass}
                onChange={(e) => setForm({ ...form, smtp_pass: e.target.value })}
                placeholder={form.has_password ? '•••••••• (guardada)' : 'Ingresa la contraseña'}
              />
            </div>

            <div>
              <label className="label">Correo Remitente (From) *</label>
              <input
                required
                type="email"
                className="input"
                value={form.smtp_from_email}
                onChange={(e) => setForm({ ...form, smtp_from_email: e.target.value })}
              />
            </div>

            <div className="md:col-span-3">
              <label className="label">Nombre del Remitente Visible</label>
              <input
                className="input"
                value={form.smtp_from_name}
                onChange={(e) => setForm({ ...form, smtp_from_name: e.target.value })}
                placeholder="MiServiciosPúblicos — Appfuture Group"
              />
            </div>
          </div>
        </div>

        {/* Bloque Política de Rotación de Contraseña */}
        <div className="card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h3 className="font-bold text-slate-800 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" /> Política de Cambio de Contraseña y Validación por Correo
            </h3>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={form.politica_cambio_clave_activa}
                onChange={(e) => setForm({ ...form, politica_cambio_clave_activa: e.target.checked })}
                className="rounded border-slate-300 text-emerald-600"
              />
              Exigir rotación periódica en plataforma web
            </label>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="label">Solicitar cambio obligatorio cada (días)</label>
              <input
                type="number"
                min="7"
                max="365"
                className="input"
                value={form.politica_cambio_clave_dias}
                onChange={(e) => setForm({ ...form, politica_cambio_clave_dias: e.target.value })}
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Por defecto: <strong>30 días</strong>. Aplica a usuarios web con código OTP enviado al correo (no bloquea la App Móvil en campo).
              </p>
            </div>

            <div>
              <label className="label">Vigencia del código de verificación (minutos)</label>
              <input
                type="number"
                min="5"
                max="60"
                className="input"
                value={form.minutos_vigencia_codigo}
                onChange={(e) => setForm({ ...form, minutos_vigencia_codigo: e.target.value })}
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Tiempo límite para que el usuario ingrese el código de 6 dígitos recibido en su correo.
              </p>
            </div>
          </div>

          <div className="flex justify-end pt-2">
            <button type="submit" disabled={saving} className="btn-primary px-6 py-2.5">
              <Save className="w-4 h-4" /> {saving ? 'Guardando...' : 'Guardar Configuración'}
            </button>
          </div>
        </div>
      </form>

      {/* Bloque Prueba en Vivo */}
      <div className="card p-6 space-y-3 bg-slate-50 border border-slate-200">
        <h3 className="font-bold text-slate-800 text-sm flex items-center gap-2">
          <KeyRound className="w-4 h-4 text-sky-600" /> Probar Conexión Microsoft 365 y Envío Real
        </h3>
        <p className="text-xs text-slate-600">
          Verifica la autenticación SMTP con Microsoft 365 y envía un correo de prueba real antes o después de guardar.
        </p>
        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="email"
            className="input flex-1 bg-white"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            placeholder="Correo destinatario de prueba"
          />
          <button
            type="button"
            disabled={testing}
            onClick={handleTest}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold transition shrink-0"
          >
            <Send className="w-4 h-4" /> {testing ? 'Probando SMTP...' : 'Enviar Correo de Prueba'}
          </button>
        </div>
      </div>
    </div>
  );
}
