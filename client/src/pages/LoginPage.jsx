import React, { useState, useEffect } from 'react';
import { useNavigate, Link, useLocation } from 'react-router-dom';
import {
  Droplets, User, ArrowRight, Globe, Sparkles,
  Smartphone, Download, HelpCircle, Clock, ShieldCheck,
  Mail, KeyRound, CheckCircle2, ArrowLeft, AlertCircle
} from 'lucide-react';
import { useAuth, PLATFORM_ROLES, LOGOUT_REASON_KEY } from '../context/AuthContext';
import PasswordInput from '../components/PasswordInput';

const SAVED_USER_KEY = 'msp_saved_username';

export default function LoginPage() {
  const { login, completeLoginWithToken } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();

  const [username, setUsername] = useState(() => localStorage.getItem(SAVED_USER_KEY) || '');
  const [rememberUser, setRememberUser] = useState(() => Boolean(localStorage.getItem(SAVED_USER_KEY)));
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const [loading, setLoading] = useState(false);
  const [apkInfo, setApkInfo] = useState(null);
  const [inactivityNotice, setInactivityNotice] = useState(false);

  // Flujo de cambio / validación de contraseña por correo (obligatorio 30 días o voluntario)
  const [mode, setMode] = useState('LOGIN'); // LOGIN | VERIFY_CHANGE
  const [mandatoryChange, setMandatoryChange] = useState(false);
  const [changeReason, setChangeReason] = useState('');
  const [diasPolitica, setDiasPolitica] = useState(30);
  const [changeToken, setChangeToken] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpHint, setOtpHint] = useState('');

  const currentYear = new Date().getFullYear();

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const motivo = params.get('motivo');
    const savedReason = sessionStorage.getItem(LOGOUT_REASON_KEY);
    if (motivo === 'inactividad' || savedReason === 'inactividad') {
      setInactivityNotice(true);
      sessionStorage.removeItem(LOGOUT_REASON_KEY);
    }

    fetch('/api/public/apk/info')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.available) setApkInfo(data);
      })
      .catch(() => {});
  }, [location.search]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    setOtpHint('');
    setLoading(true);
    try {
      if (rememberUser && username.trim()) {
        localStorage.setItem(SAVED_USER_KEY, username.trim());
      } else {
        localStorage.removeItem(SAVED_USER_KEY);
      }

      const res = await login(username, password);
      if (res?.require_password_change) {
        setMandatoryChange(true);
        setChangeReason(res.reason || 'EXPIRADA_30_DIAS');
        setDiasPolitica(res.dias_politica || 30);
        setChangeToken(res.change_token || '');
        setIdentifier(res.user?.username || username);
        setMaskedEmail(res.email_masked || '');
        setCodeSent(false);
        setOtpCode('');
        setNewPassword('');
        setConfirmNewPassword('');
        setMode('VERIFY_CHANGE');
        return;
      }

      if (PLATFORM_ROLES.includes(res.rol)) navigate('/superadmin');
      else navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  function openRecoveryMode() {
    setError('');
    setInfoMsg('');
    setOtpHint('');
    setMandatoryChange(false);
    setChangeToken('');
    setIdentifier(username.trim());
    setMaskedEmail('');
    setCodeSent(false);
    setOtpCode('');
    setNewPassword('');
    setConfirmNewPassword('');
    setMode('VERIFY_CHANGE');
  }

  async function handleRequestCode() {
    setError('');
    setInfoMsg('');
    setOtpHint('');
    setOtpBusy(true);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (changeToken) headers.Authorization = `Bearer ${changeToken}`;
      const res = await fetch('/api/auth/solicitar-codigo-clave', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          identifier: changeToken ? undefined : identifier,
          proposito: mandatoryChange ? 'CAMBIO_CLAVE_30D' : 'RECUPERAR_CLAVE',
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.hint) setOtpHint(data.hint);
        throw new Error(data.error || 'No se pudo enviar el código de verificación.');
      }
      setMaskedEmail(data.email_masked || maskedEmail);
      setCodeSent(true);
      setInfoMsg(data.message || `Código enviado a ${data.email_masked}.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setOtpBusy(false);
    }
  }

  async function handleConfirmPasswordChange(e) {
    e.preventDefault();
    setError('');
    setInfoMsg('');
    if (newPassword.length < 8) {
      return setError('La nueva contraseña debe tener al menos 8 caracteres.');
    }
    if (newPassword !== confirmNewPassword) {
      return setError('Las nuevas contraseñas no coinciden.');
    }
    if (otpCode.trim().length !== 6) {
      return setError('Ingresa el código de 6 dígitos enviado a tu correo.');
    }

    setOtpBusy(true);
    try {
      const headers = { 'Content-Type': 'application/json' };
      if (changeToken) headers.Authorization = `Bearer ${changeToken}`;
      const res = await fetch('/api/auth/confirmar-cambio-clave', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          identifier: changeToken ? undefined : identifier,
          codigo: otpCode.trim(),
          newPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo validar el código y actualizar la contraseña.');

      completeLoginWithToken(data.token, data.user);
      if (PLATFORM_ROLES.includes(data.user.rol)) navigate('/superadmin');
      else navigate('/');
    } catch (err) {
      setError(err.message);
    } finally {
      setOtpBusy(false);
    }
  }

  const apkSizeMb = apkInfo?.size_bytes
    ? `${(apkInfo.size_bytes / (1024 * 1024)).toFixed(1)} MB`
    : '4.9 MB';

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-sky-950 to-slate-900 flex flex-col justify-between p-4 sm:p-6">
      <div className="flex-1 flex items-center justify-center">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Columna izquierda: Login o Cambio con Validación por Correo */}
          <div className="lg:col-span-5 bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col">
            <div className="bg-gradient-to-r from-sky-600 to-blue-700 p-7 text-white text-center">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-white/15 backdrop-blur flex items-center justify-center mb-3">
                <Droplets className="w-8 h-8 text-white" />
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight">MiServiciosPúblicos</h1>
              <p className="text-sky-100 text-xs mt-1">
                Plataforma Multitenant para Acueductos Rurales, Urbanos y ESP
              </p>
            </div>

            {mode === 'LOGIN' ? (
              <form
                method="post"
                action="/login"
                autoComplete="on"
                onSubmit={handleSubmit}
                className="p-7 space-y-4 flex-1 flex flex-col justify-center"
              >
                {inactivityNotice && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2.5">
                    <Clock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Sesión cerrada por inactividad</p>
                      <p className="mt-0.5">
                        Por seguridad, tu sesión se cerró automáticamente tras 30 minutos sin actividad. Ingresa nuevamente para continuar.
                      </p>
                    </div>
                  </div>
                )}

                {infoMsg && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{infoMsg}</span>
                  </div>
                )}

                {error && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                    {error}
                  </div>
                )}

                <div>
                  <label htmlFor="login-username" className="label">Usuario o Correo</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-3" />
                    <input
                      id="login-username"
                      name="username"
                      type="text"
                      required
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="ej. superadmin o admin_sanjorge"
                      className="input pl-10"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="label">Contraseña</label>
                  <PasswordInput
                    id="login-password"
                    name="password"
                    showLock
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-xs">
                  <label className="inline-flex items-center gap-2 text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={rememberUser}
                      onChange={(e) => setRememberUser(e.target.checked)}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    Recordar usuario
                  </label>
                  <button
                    type="button"
                    onClick={openRecoveryMode}
                    className="font-semibold text-sky-700 hover:text-sky-800 hover:underline"
                  >
                    Cambiar / olvidé mi clave
                  </button>
                </div>

                <button type="submit" disabled={loading} className="btn-primary w-full py-3 text-sm">
                  {loading ? 'Ingresando...' : 'Iniciar Sesión'} <ArrowRight className="w-4 h-4" />
                </button>

                <div className="pt-4 border-t border-slate-100 space-y-2 text-center">
                  <Link
                    to="/portal"
                    className="inline-flex items-center justify-center gap-2 text-xs font-semibold text-sky-700 hover:text-sky-800"
                  >
                    <Globe className="w-4 h-4" /> ¿Eres suscriptor? Consulta y descarga tu factura aquí
                  </Link>
                </div>
              </form>
            ) : (
              <div className="p-7 space-y-4 flex-1 flex flex-col justify-center">
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs space-y-1">
                  <p className="font-bold flex items-center gap-1.5">
                    <KeyRound className="w-4 h-4 text-amber-600" />
                    {mandatoryChange
                      ? changeReason === 'FORZADA_ADMIN'
                        ? 'Cambio de contraseña obligatorio'
                        : `Actualización de seguridad cada ${diasPolitica} días`
                      : 'Cambio / Recuperación con validación por correo'}
                  </p>
                  <p>
                    {mandatoryChange
                      ? `Por seguridad, tu contraseña superó los ${diasPolitica} días o requiere renovación. Valida tu identidad con el código que enviaremos a ${maskedEmail || 'tu correo registrado'}.`
                      : 'Solicita un código de 6 dígitos a tu correo registrado para validar y establecer tu nueva contraseña.'}
                  </p>
                </div>

                {infoMsg && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{infoMsg}</span>
                  </div>
                )}

                {error && (
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs space-y-1">
                    <div className="flex items-start gap-2 font-medium">
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>{error}</span>
                    </div>
                    {otpHint && <p className="text-[11px] text-rose-800 pl-6">{otpHint}</p>}
                  </div>
                )}

                {!changeToken && (
                  <div>
                    <label className="label">Usuario o Correo Registrado</label>
                    <input
                      className="input"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="ej. admin_sanjorge o correo@dominio.com"
                    />
                  </div>
                )}

                <button
                  type="button"
                  disabled={otpBusy}
                  onClick={handleRequestCode}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-800 border border-sky-200 text-xs font-bold transition"
                >
                  <Mail className="w-4 h-4" />
                  {otpBusy
                    ? 'Enviando código...'
                    : codeSent
                    ? `Reenviar código a ${maskedEmail || 'mi correo'}`
                    : `Enviar código de validación a ${maskedEmail || 'mi correo'}`}
                </button>

                {codeSent && (
                  <form autoComplete="on" onSubmit={handleConfirmPasswordChange} className="space-y-3 pt-1">
                    <input type="text" name="username" autoComplete="username" value={identifier} readOnly className="hidden" />
                    <div>
                      <label className="label">Código de 6 dígitos recibido en tu correo</label>
                      <input
                        required
                        maxLength={6}
                        inputMode="numeric"
                        className="input text-center font-mono text-base tracking-[0.35em]"
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="000000"
                      />
                    </div>
                    <div>
                      <label className="label">Nueva contraseña (mín. 8 caracteres)</label>
                      <PasswordInput
                        name="new-password"
                        showLock
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Nueva contraseña segura"
                      />
                    </div>
                    <div>
                      <label className="label">Confirmar nueva contraseña</label>
                      <PasswordInput
                        name="confirm-password"
                        showLock
                        required
                        minLength={8}
                        autoComplete="new-password"
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="Repite la nueva contraseña"
                      />
                    </div>
                    <button type="submit" disabled={otpBusy} className="btn-primary w-full py-2.5 text-sm">
                      {otpBusy ? 'Validando y guardando...' : 'Validar Código y Actualizar Contraseña'}
                    </button>
                  </form>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setMode('LOGIN');
                    setError('');
                    setInfoMsg('');
                    setOtpHint('');
                  }}
                  className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 pt-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" /> Volver al inicio de sesión
                </button>
              </div>
            )}
          </div>

          {/* Columna derecha: Plan Gratis 30 Días + Descarga APK + Ayuda */}
          <div className="lg:col-span-7 flex flex-col gap-4 justify-between">
            {/* Tarjeta Registro Plan Gratis 30 Días */}
            <div className="bg-white/10 backdrop-blur-md border border-white/15 rounded-3xl p-6 text-white shadow-xl">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                  <Sparkles className="w-3.5 h-3.5" /> Nuevo Acueducto
                </span>
                <span className="text-xs text-sky-200 font-medium flex items-center gap-1">
                  <ShieldCheck className="w-4 h-4 text-emerald-300" /> Validación segura de entidad real
                </span>
              </div>
              <h2 className="text-xl font-extrabold leading-snug">
                Inscribe tu Acueducto y obtén 30 días GRATIS con todo habilitado
              </h2>
              <p className="text-sm text-sky-100/90 mt-2 leading-relaxed">
                Gestiona suscriptores, lecturas en sitio con impresora térmica Bluetooth, facturación con QR Bancolombia Bre-B,
                recaudos, multas, cierres de período, solicitudes técnicas, contabilidad PUC y portal para suscriptores.
                Adjunta tus soportes (RUT, Personería o Cámara de Comercio) para activar tu prueba gratuita.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <Link
                  to="/registro"
                  className="inline-flex items-center gap-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-sm px-5 py-3 rounded-2xl shadow-lg transition"
                >
                  <Sparkles className="w-4 h-4" /> Solicitar Plan Gratis 30 Días
                </Link>
                <Link
                  to="/ayuda"
                  className="inline-flex items-center gap-2 bg-white/15 hover:bg-white/25 text-white font-semibold text-sm px-4 py-3 rounded-2xl border border-white/20 transition"
                >
                  <HelpCircle className="w-4 h-4 text-amber-300" /> Centro de Ayuda e Instructivo
                </Link>
              </div>
            </div>

            {/* Tarjeta App Móvil Android APK + Guía */}
            <div className="bg-slate-900/70 backdrop-blur-md border border-sky-400/25 rounded-3xl p-6 text-white shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3.5">
                  <div className="w-12 h-12 rounded-2xl bg-sky-500/20 border border-sky-400/30 flex items-center justify-center shrink-0">
                    <Smartphone className="w-6 h-6 text-sky-300" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-bold text-base">App Móvil Android (Offline + Bluetooth)</h3>
                      <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-sky-500/25 text-sky-200">
                        v{apkInfo?.version || '2.1'} • {apkSizeMb}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 mt-1 leading-relaxed">
                      Para recorredores en campo: captura ubicación GPS satelital, mapa interactivo gratuito, sesión continua sin cierre automático, SQLite offline,
                      impresión térmica 80mm / 105mm con QR y sincronización automática.
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2 bg-white/10 border border-white/15 text-amber-200 font-semibold text-xs px-3.5 py-2 rounded-xl">
                  <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                  Descarga del APK disponible al iniciar sesión (solo acueductos validados)
                </span>
                <Link
                  to="/ayuda?seccion=movil"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-sky-300 hover:text-white transition"
                >
                  <HelpCircle className="w-4 h-4" /> Ver instructivo de la App →
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Pie de página dinámico */}
      <footer className="mt-6 text-center text-xs text-slate-300/90 py-2">
        <span>Appfuture Group {currentYear}</span>
        <span className="mx-2 text-slate-500">•</span>
        <a
          href="mailto:support@appfuture.net"
          className="text-sky-300 hover:text-white underline underline-offset-2 transition"
        >
          support@appfuture.net
        </a>
      </footer>
    </div>
  );
}
