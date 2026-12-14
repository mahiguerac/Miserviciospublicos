import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Droplets, ArrowLeft, Upload, FileText, Trash2, CheckCircle2,
  ShieldCheck, Sparkles, Building2, UserCheck, HelpCircle, AlertCircle
} from 'lucide-react';
import PasswordInput from '../components/PasswordInput';

const EVIDENCE_TYPES = [
  'RUT Actualizado del Acueducto',
  'Personería Jurídica / Cámara de Comercio',
  'Acta o Resolución de Nombramiento',
  'Factura / Foto de Sede o Tanque',
  'Otro soporte de verificación',
];

export default function RegistroAcueductoPage() {
  const currentYear = new Date().getFullYear();

  const [form, setForm] = useState({
    nombre_acueducto: '',
    nit: '',
    codigo_sugerido: '',
    tipo_entidad: 'ACUEDUCTO_RURAL',
    departamento: '',
    municipio: '',
    direccion: '',
    representante_nombre: '',
    representante_documento: '',
    email: '',
    telefono: '',
    whatsapp: '',
    admin_username: '',
    admin_password: '',
    admin_password_confirm: '',
    suscriptores_estimados: '100',
    servicios: ['ACUEDUCTO'],
    observaciones: '',
  });

  const [evidencias, setEvidencias] = useState([]); // { file, tipo }
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successData, setSuccessData] = useState(null);

  function toggleServicio(srv) {
    setForm((prev) => {
      const exists = prev.servicios.includes(srv);
      if (exists && prev.servicios.length === 1) return prev; // Al menos 1 servicio
      return {
        ...prev,
        servicios: exists ? prev.servicios.filter((s) => s !== srv) : [...prev.servicios, srv],
      };
    });
  }

  function handleFileAdd(e) {
    const picked = Array.from(e.target.files || []);
    if (!picked.length) return;
    setError('');
    setEvidencias((prev) => {
      const combined = [...prev];
      for (const file of picked) {
        if (combined.length >= 5) break;
        if (file.size > 10 * 1024 * 1024) {
          setError(`El archivo "${file.name}" supera el límite de 10 MB.`);
          continue;
        }
        combined.push({ file, tipo: EVIDENCE_TYPES[Math.min(combined.length, EVIDENCE_TYPES.length - 1)] });
      }
      return combined;
    });
    e.target.value = '';
  }

  function removeFile(idx) {
    setEvidencias((prev) => prev.filter((_, i) => i !== idx));
  }

  function updateFileTipo(idx, tipo) {
    setEvidencias((prev) => prev.map((item, i) => (i === idx ? { ...item, tipo } : item)));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');

    if (form.admin_password.length < 6) {
      return setError('La contraseña del administrador debe tener al menos 6 caracteres.');
    }
    if (form.admin_password !== form.admin_password_confirm) {
      return setError('Las contraseñas no coinciden.');
    }
    if (evidencias.length === 0) {
      return setError('Debes adjuntar al menos 1 archivo de evidencia (RUT, Personería Jurídica, Cámara de Comercio o soporte del acueducto).');
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k, v]) => {
        if (k === 'servicios') fd.append('servicios', JSON.stringify(v));
        else if (k !== 'admin_password_confirm') fd.append(k, v);
      });
      fd.append('tipos_evidencia', JSON.stringify(evidencias.map((ev) => ev.tipo)));
      evidencias.forEach((ev) => fd.append('evidencias', ev.file));

      const res = await fetch('/api/public/registro-acueducto', {
        method: 'POST',
        body: fd,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo enviar la solicitud.');
      setSuccessData(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col justify-between">
      {/* Header */}
      <header className="bg-slate-900 text-white border-b border-slate-800">
        <div className="max-w-5xl mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-sky-400 to-blue-600 flex items-center justify-center">
              <Droplets className="w-5 h-5 text-white" />
            </div>
            <div>
              <h1 className="font-bold text-base leading-tight">MiServiciosPúblicos</h1>
              <p className="text-[11px] text-sky-300">Inscripción de Acueducto — Plan Gratis 30 Días</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/ayuda"
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 transition"
            >
              <HelpCircle className="w-4 h-4" /> Centro de Ayuda
            </Link>
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white transition"
            >
              <ArrowLeft className="w-4 h-4" /> Volver al Login
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 py-8">
        {successData ? (
          <div className="bg-white rounded-3xl shadow-xl border border-emerald-200 p-8 text-center space-y-5">
            <div className="w-16 h-16 mx-auto rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <div>
              <span className="inline-block text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-100 text-emerald-800">
                Solicitud Enviada Correctamente
              </span>
              <h2 className="text-2xl font-extrabold text-slate-900 mt-3">
                ¡Gracias por inscribir a {successData.solicitud?.nombre_acueducto}!
              </h2>
              <p className="text-sm text-slate-600 mt-2 max-w-xl mx-auto">
                Nuestro equipo Superadministrador revisará los documentos de evidencia cargados para verificar la entidad
                y activar tu <strong>Plan Gratis de 30 Días con todas las funciones habilitadas</strong>.
              </p>
            </div>

            <div className="max-w-md mx-auto bg-slate-50 border border-slate-200 rounded-2xl p-4 text-left space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-500">Código de seguimiento:</span>
                <span className="font-mono font-bold text-sky-700">{successData.solicitud?.codigo_seguimiento}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Usuario administrador:</span>
                <span className="font-mono font-semibold text-slate-800">{successData.solicitud?.admin_username}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Evidencias adjuntas:</span>
                <span className="font-semibold text-emerald-700">{successData.evidencias_count} archivo(s)</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Estado actual:</span>
                <span className="font-bold text-amber-700">PENDIENTE DE APROBACIÓN</span>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap justify-center gap-3">
              <Link to="/login" className="btn-primary px-6 py-2.5">
                Ir al Inicio de Sesión
              </Link>
              <Link to="/ayuda" className="btn-secondary px-6 py-2.5">
                <HelpCircle className="w-4 h-4" /> Explorar Manual de Uso
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Banner informativo */}
            <div className="bg-gradient-to-r from-emerald-600 to-sky-700 text-white rounded-3xl p-6 shadow-lg">
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
                  <Sparkles className="w-6 h-6 text-emerald-200" />
                </div>
                <div>
                  <h2 className="text-xl font-extrabold">Plan Gratis 30 Días — Todo Habilitado</h2>
                  <p className="text-sm text-emerald-50 mt-1 leading-relaxed">
                    Completa este formulario y adjunta las evidencias que acrediten que se trata de un acueducto o empresa de
                    servicios públicos real. Una vez validado por el Superadministrador, podrás ingresar con tu usuario y usar todos los módulos sin costo durante 30 días.
                  </p>
                </div>
              </div>
            </div>

            {error && (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Bloque 1: Datos del Acueducto */}
            <div className="card p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <Building2 className="w-5 h-5 text-sky-600" />
                <h3 className="font-bold text-slate-800">1. Datos del Acueducto o Entidad</h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="md:col-span-2">
                  <label className="label">Nombre completo del Acueducto / Asociación / ESP *</label>
                  <input
                    required
                    className="input"
                    value={form.nombre_acueducto}
                    onChange={(e) => setForm({ ...form, nombre_acueducto: e.target.value })}
                    placeholder="Ej. Asociación de Usuarios Acueducto Vereda La Esperanza"
                  />
                </div>

                <div>
                  <label className="label">NIT (con dígito de verificación) *</label>
                  <input
                    required
                    className="input"
                    value={form.nit}
                    onChange={(e) => setForm({ ...form, nit: e.target.value })}
                    placeholder="Ej. 900123456-7"
                  />
                </div>

                <div>
                  <label className="label">Tipo de Entidad *</label>
                  <select
                    className="input"
                    value={form.tipo_entidad}
                    onChange={(e) => setForm({ ...form, tipo_entidad: e.target.value })}
                  >
                    <option value="ACUEDUCTO_RURAL">Acueducto Rural / Comunitario</option>
                    <option value="ACUEDUCTO_URBANO">Acueducto Urbano</option>
                    <option value="ESP_MULTISERVICIO">ESP Multiservicio (Agua/Alcantarillado/Aseo)</option>
                  </select>
                </div>

                <div>
                  <label className="label">Departamento *</label>
                  <input
                    required
                    className="input"
                    value={form.departamento}
                    onChange={(e) => setForm({ ...form, departamento: e.target.value })}
                    placeholder="Ej. Cundinamarca"
                  />
                </div>

                <div>
                  <label className="label">Municipio / Vereda *</label>
                  <input
                    required
                    className="input"
                    value={form.municipio}
                    onChange={(e) => setForm({ ...form, municipio: e.target.value })}
                    placeholder="Ej. Zipaquirá - Vereda San Jorge"
                  />
                </div>

                <div>
                  <label className="label">Dirección de sede</label>
                  <input
                    className="input"
                    value={form.direccion}
                    onChange={(e) => setForm({ ...form, direccion: e.target.value })}
                    placeholder="Dirección o ubicación de oficina"
                  />
                </div>

                <div>
                  <label className="label">Suscriptores aproximados</label>
                  <input
                    type="number"
                    min="1"
                    className="input"
                    value={form.suscriptores_estimados}
                    onChange={(e) => setForm({ ...form, suscriptores_estimados: e.target.value })}
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="label">Servicios que factura</label>
                  <div className="flex flex-wrap gap-3 mt-1">
                    {['ACUEDUCTO', 'ALCANTARILLADO', 'ASEO'].map((srv) => {
                      const active = form.servicios.includes(srv);
                      return (
                        <button
                          key={srv}
                          type="button"
                          onClick={() => toggleServicio(srv)}
                          className={`px-4 py-2 rounded-xl text-xs font-bold border transition ${
                            active
                              ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          {active ? '✓ ' : ''}{srv}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            {/* Bloque 2: Representante y Acceso */}
            <div className="card p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <UserCheck className="w-5 h-5 text-sky-600" />
                <h3 className="font-bold text-slate-800">2. Representante Legal y Usuario Administrador</h3>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="label">Nombre del Representante / Solicitante *</label>
                  <input
                    required
                    className="input"
                    value={form.representante_nombre}
                    onChange={(e) => setForm({ ...form, representante_nombre: e.target.value })}
                    placeholder="Nombre completo"
                  />
                </div>

                <div>
                  <label className="label">Cédula del Representante *</label>
                  <input
                    required
                    className="input"
                    value={form.representante_documento}
                    onChange={(e) => setForm({ ...form, representante_documento: e.target.value })}
                    placeholder="Número de documento"
                  />
                </div>

                <div>
                  <label className="label">Correo electrónico de contacto y acceso *</label>
                  <input
                    type="email"
                    required
                    className="input"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="admin@miacueducto.org"
                  />
                </div>

                <div>
                  <label className="label">Teléfono / Celular *</label>
                  <input
                    required
                    className="input"
                    value={form.telefono}
                    onChange={(e) => setForm({ ...form, telefono: e.target.value })}
                    placeholder="300 000 0000"
                  />
                </div>

                <div>
                  <label className="label">WhatsApp del Acueducto</label>
                  <input
                    className="input"
                    value={form.whatsapp}
                    onChange={(e) => setForm({ ...form, whatsapp: e.target.value })}
                    placeholder="Opcional (si es distinto al teléfono)"
                  />
                </div>

                <div>
                  <label className="label">Usuario Administrador deseado *</label>
                  <input
                    required
                    className="input"
                    value={form.admin_username}
                    onChange={(e) => setForm({ ...form, admin_username: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, '') })}
                    placeholder="ej. admin_esperanza"
                  />
                </div>

                <div>
                  <label className="label">Contraseña de acceso (mín. 6 caracteres) *</label>
                  <PasswordInput
                    name="admin-new-password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={form.admin_password}
                    onChange={(e) => setForm({ ...form, admin_password: e.target.value })}
                    placeholder="••••••••"
                  />
                </div>

                <div>
                  <label className="label">Confirmar contraseña *</label>
                  <PasswordInput
                    name="admin-confirm-password"
                    required
                    minLength={6}
                    autoComplete="new-password"
                    value={form.admin_password_confirm}
                    onChange={(e) => setForm({ ...form, admin_password_confirm: e.target.value })}
                    placeholder="••••••••"
                  />
                </div>
              </div>
            </div>

            {/* Bloque 3: Evidencias */}
            <div className="card p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-slate-800">3. Cargue Obligatorio de Evidencias de Verificación</h3>
              </div>

              <div className="p-4 rounded-2xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                <p className="font-bold">¿Qué archivos debes adjuntar para validar que eres un acueducto real?</p>
                <ul className="list-disc pl-5 space-y-0.5">
                  <li>RUT del acueducto / asociación (PDF o imagen legible).</li>
                  <li>Certificado de Personería Jurídica, Cámara de Comercio o Resolución de concesión de aguas.</li>
                  <li>Opcional adicional: Acta de nombramiento del representante, foto de recibo actual o de la planta/tanque.</li>
                </ul>
                <p className="text-sky-700 pt-1">
                  Formatos permitidos: <strong>PDF, JPG, PNG, WEBP</strong> • Mínimo 1 archivo, máximo 5 archivos (10 MB c/u).
                </p>
              </div>

              <label className="flex flex-col items-center justify-center border-2 border-dashed border-slate-300 hover:border-sky-500 rounded-2xl p-6 bg-slate-50 hover:bg-sky-50/40 cursor-pointer transition">
                <Upload className="w-8 h-8 text-sky-600 mb-2" />
                <span className="text-sm font-bold text-slate-700">
                  Haz clic para adjuntar evidencias ({evidencias.length}/5 archivos)
                </span>
                <span className="text-xs text-slate-500 mt-0.5">PDF, JPG, PNG o WEBP</span>
                <input
                  type="file"
                  multiple
                  accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/*"
                  onChange={handleFileAdd}
                  className="hidden"
                  disabled={evidencias.length >= 5}
                />
              </label>

              {evidencias.length > 0 && (
                <div className="space-y-2">
                  {evidencias.map((ev, idx) => (
                    <div
                      key={`${ev.file.name}-${idx}`}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-xl bg-white border border-slate-200"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText className="w-5 h-5 text-sky-600 shrink-0" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-800 truncate">{ev.file.name}</p>
                          <p className="text-[11px] text-slate-500">
                            {(ev.file.size / 1024).toFixed(0)} KB
                          </p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          className="input py-1.5 text-xs"
                          value={ev.tipo}
                          onChange={(e) => updateFileTipo(idx, e.target.value)}
                        >
                          {EVIDENCE_TYPES.map((t) => (
                            <option key={t} value={t}>{t}</option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={() => removeFile(idx)}
                          className="p-2 rounded-lg text-rose-600 hover:bg-rose-50"
                          title="Quitar archivo"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label className="label">Observaciones adicionales (opcional)</label>
                <textarea
                  rows={2}
                  className="input"
                  value={form.observaciones}
                  onChange={(e) => setForm({ ...form, observaciones: e.target.value })}
                  placeholder="Cuéntanos sobre tus ciclos de facturación, impresoras térmicas o necesidades especiales..."
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
              <p className="text-xs text-slate-500">
                Al enviar este formulario autorizas al equipo de Appfuture Group a verificar tus soportes para habilitar el Plan Gratis de 30 días.
              </p>
              <button
                type="submit"
                disabled={submitting}
                className="btn-primary px-7 py-3 text-sm w-full sm:w-auto shrink-0"
              >
                {submitting ? 'Enviando solicitud y evidencias...' : 'Enviar Solicitud de Plan Gratis 30 Días'}
              </button>
            </div>
          </form>
        )}
      </main>

      <footer className="bg-white border-t border-slate-200 py-4 text-center text-xs text-slate-500">
        Appfuture Group {currentYear} •{' '}
        <a href="mailto:support@appfuture.net" className="text-sky-700 hover:underline font-medium">
          support@appfuture.net
        </a>
      </footer>
    </div>
  );
}
